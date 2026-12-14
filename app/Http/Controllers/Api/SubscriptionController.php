<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Client;
use App\Models\Payment;
use App\Models\Permission;
use App\Models\Plan;
use App\Models\PlanModule;
use App\Models\Module;
use App\Models\User;
use App\Services\InvoiceMailer;
use App\Services\RazorpayService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class SubscriptionController extends Controller
{
    public function __construct(private InvoiceMailer $invoiceMailer) {}

    public function plans(Request $request)
    {
        if ($request->query('view') === 'card') {
            $plans = Plan::where('status', 'active')
                ->orderBy('sort_order')
                ->select('plans.*')
                ->selectSub(
                    "SELECT COALESCE(json_agg(json_build_object('id', m.id, 'name', m.name, 'pivot', json_build_object('access_level', pm.access_level)) ORDER BY pm.id), '[]'::json)::text
                       FROM plan_modules pm JOIN modules m ON m.id = pm.module_id
                      WHERE pm.plan_id = plans.id",
                    '__modules'
                )
                ->get()
                ->map(function ($p) {
                    $mods = json_decode($p->getAttribute('__modules') ?? '[]', true);
                    $p->offsetUnset('__modules');
                    return $p->toArray() + ['modules' => $mods];
                });

            return response()->json($plans);
        }

        $plans = Plan::where('status', 'active')
            ->with('modules:id,name,slug,icon')
            ->orderBy('sort_order')
            ->get();

        return response()->json($plans);
    }

    /* Every employee and branch user carries a client_id, so that alone
       guards nothing: without this, any of them could buy, downgrade or
       cancel the company plan and have activatePlan() hand them
       client_admin permission rows. */
    private function denyUnlessClientAdmin($user): ?\Illuminate\Http\JsonResponse
    {
        if (!$user?->client_id) {
            return response()->json(['message' => 'Only client admins can subscribe'], 403);
        }
        if ($user->user_type !== 'client_admin') {
            return response()->json(['message' => 'Only the client admin can change the plan.'], 403);
        }
        return null;
    }

    public function status(Request $request)
    {
        $user = $request->user();

        $client = $user->effectiveClient();
        if (in_array($user->user_type, ['employee', 'branch_user'], true) && $user->branch?->client) {
            $client = $user->branch->client;
        }
        if (!$client) {
            return response()->json(['has_plan' => false]);
        }
        $client->loadMissing('plan');

        $expired = $client->plan_expires_at && $client->plan_expires_at->isPast();

        return response()->json([
            'has_plan' => $client->plan_id !== null && $client->plan_type === 'paid',
            'expired' => $expired,
            'plan' => $client->plan,
            'plan_type' => $client->plan_type,
            'expires_at' => $client->plan_expires_at?->format('Y-m-d'),
        ]);
    }

    public function createOrder(Request $request, RazorpayService $razorpay)
    {
        $request->validate([
            'plan_id' => 'required|exists:plans,id',
            'payment_method' => 'required|in:upi,card,net_banking',
            'billing_cycle' => 'required|in:month,quarter,year',
            'kept_branch_ids' => 'nullable|array',
            'kept_branch_ids.*' => 'integer|exists:branches,id',
        ]);

        $user = $request->user();
        if ($denied = $this->denyUnlessClientAdmin($user)) {
            return $denied;
        }

        $plan = Plan::with('modules')->findOrFail($request->plan_id);
        $client = Client::findOrFail($user->client_id);

        $keptBranchIds = $this->resolveKeptBranchIds($request, $client, $plan);
        if ($keptBranchIds instanceof \Illuminate\Http\JsonResponse) {
            return $keptBranchIds;
        }

        [$amount, $gst, $total, $validFrom, $validUntil] = $this->computePricing($plan, $request->billing_cycle);

        if ($total <= 0) {
            $payment = $this->createPendingPayment(
                $client,
                $plan,
                $user,
                $amount,
                $gst,
                $total,
                $request->billing_cycle,
                $request->payment_method,
                $validFrom,
                $validUntil,
                razorpayOrderId: null,
                keptBranchIds: $keptBranchIds,
            );

            $this->activatePlan($payment, $plan, $client, $user);

            return response()->json([
                'free' => true,
                'message' => 'Free plan activated',
                'txn_id' => $payment->txn_id,
                'plan' => $plan->name,
                'total' => 0,
                'valid_until' => $validUntil->format('Y-m-d'),
            ]);
        }

        $receipt = 'rcpt_' . now()->format('YmdHis') . '_' . Str::random(6);

        try {
            $order = $razorpay->createOrder($total, $receipt, [
                'client_id' => (string) $client->id,
                'plan_id' => (string) $plan->id,
                'billing_cycle' => $request->billing_cycle,
            ]);
        } catch (\Throwable $e) {
            Log::error('Razorpay order creation failed', ['error' => $e->getMessage()]);
            return response()->json(['message' => 'Could not create payment order. Please try again.'], 502);
        }

        $payment = $this->createPendingPayment(
            $client,
            $plan,
            $user,
            $amount,
            $gst,
            $total,
            $request->billing_cycle,
            $request->payment_method,
            $validFrom,
            $validUntil,
            razorpayOrderId: $order['id'],
            keptBranchIds: $keptBranchIds,
        );

        return response()->json([
            'free' => false,
            'key' => $razorpay->key(),
            'order_id' => $order['id'],
            'amount' => $order['amount'],
            'currency' => $order['currency'],
            'payment_db_id' => $payment->id,
            'plan_name' => $plan->name,
            'billing_cycle' => $request->billing_cycle,
            'total' => $total,
            'prefill' => [
                'name' => $user->name,
                'email' => $user->email,
                'contact' => $user->phone ?? '',
            ],
            'org_name' => $client->org_name,
        ]);
    }

    public function cancelOrder(Request $request)
    {
        $request->validate([
            'razorpay_order_id' => 'required|string',
            'reason' => 'nullable|string|max:255',
        ]);

        $payment = Payment::where('order_id', $request->razorpay_order_id)->first();
        if (!$payment) {
            return response()->json(['ok' => true]);
        }

        $user = $request->user();
        if ($denied = $this->denyUnlessClientAdmin($user)) {
            return $denied;
        }
        if ($payment->client_id !== $user->client_id) {
            return response()->json(['message' => 'Forbidden'], 403);
        }

        if (in_array($payment->status, ['success', 'refunded', 'failed'])) {
            return response()->json(['ok' => true, 'status' => $payment->status]);
        }

        $payment->update([
            'status' => 'failed',
            'gateway_response' => array_merge($payment->gateway_response ?? [], [
                'cancelled_at' => now()->toIso8601String(),
                'cancel_reason' => $request->reason ?? 'user_cancelled',
            ]),
        ]);

        return response()->json(['ok' => true, 'status' => 'failed']);
    }

    public function verifyPayment(Request $request, RazorpayService $razorpay)
    {
        $request->validate([
            'razorpay_order_id' => 'required|string',
            'razorpay_payment_id' => 'required|string',
            'razorpay_signature' => 'required|string',
        ]);

        $payment = Payment::where('order_id', $request->razorpay_order_id)->first();
        if (!$payment) {
            return response()->json(['message' => 'Payment record not found'], 404);
        }

        $user = $request->user();
        if ($denied = $this->denyUnlessClientAdmin($user)) {
            return $denied;
        }
        if ($payment->client_id !== $user->client_id) {
            return response()->json(['message' => 'Forbidden'], 403);
        }

        if ($payment->status === 'success') {
            return response()->json([
                'message' => 'Plan already activated',
                'txn_id' => $payment->txn_id,
                'plan' => $payment->plan->name ?? null,
                'total' => $payment->total,
                'valid_until' => $payment->valid_until?->format('Y-m-d'),
            ]);
        }

        $valid = $razorpay->verifyPaymentSignature(
            $request->razorpay_order_id,
            $request->razorpay_payment_id,
            $request->razorpay_signature,
        );

        if (!$valid) {
            $payment->update([
                'status' => 'failed',
                'gateway_response' => array_merge($payment->gateway_response ?? [], [
                    'verify_error' => 'signature_mismatch',
                    'razorpay_payment_id' => $request->razorpay_payment_id,
                ]),
            ]);
            return response()->json(['message' => 'Payment signature verification failed'], 400);
        }

        $payment->update([
            'txn_id' => $request->razorpay_payment_id,
            'gateway_response' => array_merge($payment->gateway_response ?? [], [
                'razorpay_payment_id' => $request->razorpay_payment_id,
                'razorpay_signature' => $request->razorpay_signature,
                'verified_at' => now()->toIso8601String(),
            ]),
        ]);

        $plan = Plan::with('modules')->findOrFail($payment->plan_id);
        $client = Client::findOrFail($payment->client_id);

        $this->activatePlan($payment, $plan, $client, $user);

        return response()->json([
            'message' => 'Plan activated successfully',
            'txn_id' => $payment->fresh()->txn_id,
            'plan' => $plan->name,
            'total' => $payment->total,
            'valid_until' => $payment->valid_until->format('Y-m-d'),
        ]);
    }

    private function computePricing(Plan $plan, string $cycle): array
    {
        $basePrice = (float) $plan->price;
        $multiplier = match ($cycle) {
            'quarter' => 3,
            'year' => 12,
            default => 1,
        };
        $amount = $basePrice * $multiplier;

        if ($cycle === 'year' && $plan->yearly_discount > 0) {
            $amount = $amount * (1 - $plan->yearly_discount / 100);
        }

        $gst = round($amount * 0.18, 2);
        $total = round($amount + $gst, 2);

        $validFrom = now();
        $validUntil = match ($cycle) {
            'quarter' => now()->addMonths(3),
            'year' => now()->addYear(),
            default => now()->addMonth(),
        };

        return [round($amount, 2), $gst, $total, $validFrom, $validUntil];
    }

    private function createPendingPayment(
        Client $client,
        Plan $plan,
        $user,
        float $amount,
        float $gst,
        float $total,
        string $billingCycle,
        string $paymentMethod,
        $validFrom,
        $validUntil,
        ?string $razorpayOrderId,
        ?array $keptBranchIds = null,
    ): Payment {
        $gatewayResponse = $razorpayOrderId ? ['razorpay_order_id' => $razorpayOrderId] : [];
        if (!empty($keptBranchIds)) {
            $gatewayResponse['kept_branch_ids'] = array_values($keptBranchIds);
        }

        return Payment::create([
            'client_id' => $client->id,
            'plan_id' => $plan->id,
            'txn_id' => 'PENDING-' . strtoupper(Str::random(10)),
            'order_id' => $razorpayOrderId ?? ('FREE-' . now()->format('Ymd') . '-' . strtoupper(Str::random(6))),
            'amount' => $amount,
            'gst' => $gst,
            'discount' => 0,
            'total' => $total,
            'currency' => 'INR',
            'method' => $paymentMethod,
            'gateway' => 'razorpay',
            'billing_cycle' => $billingCycle,
            'valid_from' => $validFrom,
            'valid_until' => $validUntil,
            'auto_renew' => false,
            'status' => $total <= 0 ? 'success' : 'pending',
            'invoice_number' => 'INV-' . now()->format('Ymd') . '-' . strtoupper(Str::random(4)),
            'processed_by' => $user->id,
            'gateway_response' => $gatewayResponse,
        ]);
    }

    private function activatePlan(Payment $payment, Plan $plan, Client $client, $user): void
    {
        DB::transaction(function () use ($payment, $plan, $client, $user) {
            $payment->update(['status' => 'success']);

            $client->update([
                'plan_id' => $plan->id,
                'plan_type' => 'paid',
                'status' => 'active',
                'plan_expires_at' => $payment->valid_until,
            ]);

            Permission::where('user_id', $user->id)->delete();

            $planModules = PlanModule::where('plan_id', $plan->id)->get();
            $allModules = Module::where('is_active', true)->get();

            foreach ($allModules as $mod) {
                $planMod = $planModules->firstWhere('module_id', $mod->id);
                $isIncluded = $planMod && in_array($planMod->access_level, ['full', 'limited']);
                $isFull = $planMod && $planMod->access_level === 'full';

                if ($isIncluded || $mod->is_default) {
                    DB::table('permissions')->insert([
                        'user_id' => $user->id,
                        'client_id' => $client->id,
                        'branch_id' => $user->branch_id,
                        'role' => 'client_admin',
                        'module_id' => $mod->id,
                        'can_view' => true,
                        'can_add' => $isFull || $mod->is_default,
                        'can_edit' => $isFull || $mod->is_default,
                        'can_delete' => $isFull,
                        'can_export' => $isFull,
                        'can_import' => $isFull,
                        'can_approve' => $isFull,
                        'granted_by' => $user->id,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }

            $this->cascadePruneDownstreamPermissions($user->id, $client->id);
            $this->enforceBranchLimit($client, $plan, $payment);
        });

        $this->invoiceMailer->sendForPayment($payment->fresh());
    }

    private function cascadePruneDownstreamPermissions(int $adminUserId, int $clientId): int
    {
        $fields = ['can_view', 'can_add', 'can_edit', 'can_delete', 'can_export', 'can_import', 'can_approve'];

        $adminPerms = DB::table('permissions')
            ->where('user_id', $adminUserId)
            ->get(['module_id', ...$fields])
            ->keyBy('module_id');

        $downstreamUserIds = User::where('client_id', $clientId)
            ->whereIn('user_type', ['branch_user', 'employee'])
            ->pluck('id');

        $affected = 0;
        foreach ($downstreamUserIds as $duid) {
            $rows = DB::table('permissions')->where('user_id', $duid)->get();
            foreach ($rows as $row) {
                $admin = $adminPerms->get($row->module_id);

                if (!$admin) {
                    DB::table('permissions')->where('id', $row->id)->delete();
                    $affected++;
                    continue;
                }

                $updates = [];
                foreach ($fields as $f) {
                    if ($row->$f && !$admin->$f) {
                        $updates[$f] = false;
                    }
                }
                if (!empty($updates)) {
                    $updates['updated_at'] = now();
                    DB::table('permissions')->where('id', $row->id)->update($updates);
                    $affected++;
                }

                $stillHasAny = collect($fields)
                    ->some(fn($f) => array_key_exists($f, $updates) ? $updates[$f] : $row->$f);
                if (!$stillHasAny) {
                    DB::table('permissions')->where('id', $row->id)->delete();
                }
            }
        }
        return $affected;
    }

    private function enforceBranchLimit(Client $client, Plan $plan, Payment $payment): int
    {
        $maxBranches = (int) ($plan->max_branches ?? 0);
        if ($maxBranches <= 0) {
            return 0;
        }

        $keptIds = collect($payment->gateway_response['kept_branch_ids'] ?? [])
            ->map(fn($id) => (int) $id)
            ->filter()
            ->values()
            ->all();

        /* The auto-created Head Office is not a branch the client bought,
           so it neither counts against the cap nor gets retired by it. */
        $activeBranches = Branch::where('client_id', $client->id)
            ->where('status', 'active')
            ->excludingHeadOffice()
            ->orderBy('created_at')
            ->get(['id', 'status', 'created_at']);

        if ($activeBranches->count() <= $maxBranches) {
            return 0;
        }

        if (!empty($keptIds)) {
            $validKeptIds = $activeBranches->pluck('id')
                ->intersect($keptIds)
                ->take($maxBranches)
                ->values()
                ->all();

            $excess = $activeBranches->whereNotIn('id', $validKeptIds);
        } else {
            $excess = $activeBranches->slice($maxBranches);
        }

        if ($excess->isEmpty()) {
            return 0;
        }

        $excessIds = $excess->pluck('id')->all();

        Branch::whereIn('id', $excessIds)->update(['status' => 'inactive']);

        $userIds = User::whereIn('branch_id', $excessIds)->pluck('id');
        if ($userIds->isNotEmpty()) {
            DB::table('personal_access_tokens')
                ->where('tokenable_type', User::class)
                ->whereIn('tokenable_id', $userIds)
                ->delete();
        }

        return count($excessIds);
    }

    private function resolveKeptBranchIds(Request $request, Client $client, Plan $plan)
    {
        $maxBranches = (int) ($plan->max_branches ?? 0);
        if ($maxBranches <= 0) {
            return [];
        }

        /* Must match what GET /branches shows the user: the shrink prompt
           asks them to choose from that list, Head Office excluded. */
        $clientBranches = Branch::where('client_id', $client->id)
            ->where('status', 'active')
            ->excludingHeadOffice()
            ->get(['id']);

        $currentCount = $clientBranches->count();
        $shrinkRequired = $currentCount > $maxBranches;

        $submitted = collect($request->input('kept_branch_ids', []))
            ->map(fn($id) => (int) $id)
            ->filter()
            ->unique()
            ->values();

        if (!$shrinkRequired) {
            return $clientBranches->pluck('id')->intersect($submitted)->values()->all();
        }

        if ($submitted->isEmpty()) {
            return response()->json([
                'message' => "This plan allows up to {$maxBranches} branches but you currently have {$currentCount}. Select which branches to keep before downgrading.",
                'requires_branch_selection' => true,
                'max_branches' => $maxBranches,
                'current_branch_count' => $currentCount,
            ], 422);
        }

        $clientBranchIds = $clientBranches->pluck('id')->all();
        $foreign = $submitted->reject(fn($id) => in_array($id, $clientBranchIds, true));
        if ($foreign->isNotEmpty()) {
            return response()->json([
                'message' => 'Selected branches must belong to your organization.',
            ], 422);
        }

        if ($submitted->count() > $maxBranches) {
            return response()->json([
                'message' => "You can keep at most {$maxBranches} branches on this plan.",
                'max_branches' => $maxBranches,
            ], 422);
        }

        return array_values(array_unique(array_map('intval', $submitted->all())));
    }
}
