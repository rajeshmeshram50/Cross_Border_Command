<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Mail\PlanReminderMail;
use App\Models\Client;
use App\Models\Payment;
use App\Models\Plan;
use App\Models\User;
use App\Services\InvoiceMailer;
use App\Support\Settings;
use Illuminate\Http\Request;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Pagination\Paginator;
use Illuminate\Support\Facades\Mail;

class PaymentController extends Controller
{
    public function __construct(private InvoiceMailer $invoiceMailer) {}

    public function index(Request $request)
    {
        $user = $request->user();

        $query = Payment::with(['client:id,org_name', 'plan:id,name,price', 'processedBy:id,name'])
            ->whereHas('client');

        if ($user->isClientAdmin()) {
            $query->where('client_id', $user->client_id);
        } elseif (!$user->isSuperAdmin()) {
            return response()->json(['data' => [], 'total' => 0]);
        }

        if ($search = $request->query('search')) {
            $query->where(function ($q) use ($search) {
                $q->where('txn_id', 'ilike', "%{$search}%")
                  ->orWhere('order_id', 'ilike', "%{$search}%")
                  ->orWhere('invoice_number', 'ilike', "%{$search}%")
                  ->orWhereHas('client', fn($c) => $c->where('org_name', 'ilike', "%{$search}%"));
            });
        }

        if ($status = $request->query('status')) {
            $query->where('status', $status);
        }

        if ($clientId = $request->query('client_id')) {
            $query->where('client_id', $clientId);
        }

        if ($from = $request->query('from')) {
            $query->whereDate('created_at', '>=', $from);
        }

        if ($to = $request->query('to')) {
            $query->whereDate('created_at', '<=', $to);
        }

        if ($request->query('view') === 'list') {
            return $this->listView($request, $query, $user);
        }

        $payments = $query->orderBy('created_at', 'desc')
            ->paginate($request->query('per_page', 15));

        return response()->json($payments);
    }

    private function listView(Request $request, $query, $user)
    {
        $query->setEagerLoads([]);
        $perPage = $request->query('per_page', 15) ?: 15;
        $page = Paginator::resolveCurrentPage('page');

        $rows = (clone $query)->orderBy('created_at', 'desc')
            ->select('payments.*')
            ->selectRaw('COUNT(*) OVER() AS __total')
            ->selectSub(Client::query()->selectRaw("json_build_object('id', id, 'org_name', org_name)::text")
                ->whereColumn('clients.id', 'payments.client_id')->limit(1), '__client')
            ->selectSub(Plan::query()->selectRaw("json_build_object('id', id, 'name', name, 'price', price::text)::text")
                ->whereColumn('plans.id', 'payments.plan_id')->limit(1), '__plan')
            ->selectSub(User::query()->selectRaw("json_build_object('id', id, 'name', name)::text")
                ->whereColumn('users.id', 'payments.processed_by')->limit(1), '__processed_by')
            ->forPage($page, $perPage)
            ->get();

        $total = $rows->isNotEmpty()
            ? (int) $rows->first()->__total
            : ($page > 1 ? (clone $query)->count() : 0);

        $rows->each(function ($r) {
            $rel = [];
            foreach (['client' => Client::class, 'plan' => Plan::class, 'processedBy' => User::class] as $name => $cls) {
                $col = $name === 'processedBy' ? '__processed_by' : "__{$name}";
                $raw = $r->getAttribute($col);
                $rel[$name] = $raw === null ? null : (new $cls)->setRawAttributes(json_decode($raw, true), true);
                $r->offsetUnset($col);
            }
            $r->offsetUnset('__total');
            foreach ($rel as $name => $model) $r->setRelation($name, $model);
        });

        $paginator = new LengthAwarePaginator($rows, $total, $perPage, $page, [
            'path' => Paginator::resolveCurrentPath(),
            'pageName' => 'page',
        ]);

        $out = $paginator->toArray();
        if ($request->boolean('include_stats')) {
            $scope = Payment::query()->whereHas('client');
            if ($user->isClientAdmin()) $scope->where('client_id', $user->client_id);
            $out['stats'] = $this->computeStats($scope);
        }

        return response()->json($out);
    }

    private function computeStats($query): array
    {
        $row = $query->toBase()->selectRaw("
            SUM(total) FILTER (WHERE status = 'success') AS total_revenue,
            COUNT(*) AS total_transactions,
            COUNT(*) FILTER (WHERE status = 'success') AS successful,
            COUNT(*) FILTER (WHERE status = 'pending') AS pending,
            COUNT(*) FILTER (WHERE status = 'failed') AS failed,
            COUNT(*) FILTER (WHERE status = 'refunded') AS refunded,
            SUM(refund_amount) FILTER (WHERE status = 'refunded') AS refund_amount
        ")->first();

        return [
            'total_revenue' => (float) ($row->total_revenue ?? 0),
            'total_transactions' => (int) $row->total_transactions,
            'successful' => (int) $row->successful,
            'pending' => (int) $row->pending,
            'failed' => (int) $row->failed,
            'refunded' => (int) $row->refunded,
            'refund_amount' => (float) ($row->refund_amount ?? 0),
        ];
    }

    public function stats(Request $request)
    {
        $user = $request->user();
        // Same base scope as index(): only payments whose client still exists,
        // or the KPI total counts an orphan-client payment the All list hides
        // (the 99-vs-98 mismatch).
        $query = Payment::query()->whereHas('client');

        if ($user->isClientAdmin()) {
            $query->where('client_id', $user->client_id);
        } elseif (!$user->isSuperAdmin()) {
            return response()->json([]);
        }

        return response()->json($this->computeStats($query));
    }

    public function store(Request $request)
    {
        if (!$request->user()->isSuperAdmin()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'client_id' => 'required|exists:clients,id',
            'plan_id' => 'nullable|exists:plans,id',
            'txn_id' => 'nullable|string|max:100',
            'order_id' => 'nullable|string|max:100',
            'amount' => 'required|numeric|min:0',
            'gst' => 'nullable|numeric|min:0',
            'discount' => 'nullable|numeric|min:0',
            'total' => 'required|numeric|min:0',
            'currency' => 'nullable|string|max:10',
            'method' => 'required|in:upi,credit_card,debit_card,net_banking,wallet,cash,cheque',
            'gateway' => 'nullable|in:razorpay,stripe,paytm,manual',
            'status' => 'required|in:pending,success,failed,refunded',
            'billing_cycle' => 'nullable|in:monthly,quarterly,yearly',
            'valid_from' => 'nullable|date',
            'valid_until' => 'nullable|date',
            'auto_renew' => 'nullable|boolean',
            'notes' => 'nullable|string',
        ]);

        $invoiceNumber = 'INV-' . strtoupper(now()->format('ymdHis'));

        $payment = Payment::create([
            ...$request->only([
                'client_id', 'plan_id', 'txn_id', 'order_id',
                'amount', 'gst', 'discount', 'total', 'currency',
                'method', 'gateway', 'status', 'billing_cycle',
                'valid_from', 'valid_until', 'auto_renew', 'notes',
            ]),
            'invoice_number' => $invoiceNumber,
            'processed_by' => $request->user()->id,
        ]);

        $payment->load(['client', 'plan']);

        if ($payment->status === 'success') {
            $this->invoiceMailer->sendForPayment($payment);
        }

        return response()->json([
            'message' => 'Payment recorded successfully' . ($payment->status === 'success' ? '. Invoice sent to client email.' : ''),
            'payment' => $payment,
        ], 201);
    }

    public function show(Request $request, Payment $payment)
    {
        $this->authorizeViewPayment($request, $payment);
        $payment->load(['client:id,org_name,email', 'plan:id,name,price', 'processedBy:id,name']);
        return response()->json($payment);
    }

    public function destroy(Payment $payment)
    {
        if (!request()->user()->isSuperAdmin()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $payment->delete();
        return response()->json(['message' => 'Payment deleted successfully']);
    }

    public function sendReminder(Request $request, Payment $payment)
    {
        if (!$request->user()->isSuperAdmin()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $payment->load(['client', 'plan']);

        if (!$payment->client || !$payment->client->email) {
            return response()->json(['message' => 'Client email not found'], 422);
        }

        if (!Settings::shouldSendMail('planExp')) {
            return response()->json([
                'message' => 'Plan expiry notifications are disabled in Settings → Notifications.',
            ], 503);
        }

        try {
            $orgEmail = $payment->client->email;

            $adminUser = \App\Models\User::where('client_id', $payment->client->id)
                ->where('user_type', 'client_admin')
                ->first();

            $recipients = collect([$orgEmail]);
            if ($adminUser && $adminUser->email !== $orgEmail) {
                $recipients->push($adminUser->email);
            }

            Mail::to($recipients->toArray())->send(new PlanReminderMail($payment));

            return response()->json([
                'message' => 'Reminder sent to ' . $recipients->join(', '),
            ]);
        } catch (\Exception $e) {
            return response()->json(['message' => 'Failed to send reminder: ' . $e->getMessage()], 500);
        }
    }

    public function downloadInvoice(Request $request, Payment $payment)
    {
        $this->authenticateFromQuery($request);
        $this->authorizeViewPayment($request, $payment);

        $payment->load(['client', 'plan']);
        $path = $this->ensureInvoicePdf($payment);

        return response()->download($path, "{$payment->invoice_number}.pdf", [
            'Content-Type' => 'application/pdf',
        ]);
    }

    public function viewInvoice(Request $request, Payment $payment)
    {
        $this->authenticateFromQuery($request);
        $this->authorizeViewPayment($request, $payment);

        $payment->load(['client', 'plan']);
        $path = $this->ensureInvoicePdf($payment);

        return response()->file($path, [
            'Content-Type' => 'application/pdf',
        ]);
    }

    private function authenticateFromQuery(Request $request): void
    {
        if (!$request->user() && $request->query('token')) {
            $token = \Laravel\Sanctum\PersonalAccessToken::findToken($request->query('token'));
            if ($token) {
                $request->setUserResolver(fn() => $token->tokenable);
            } else {
                abort(401, 'Invalid token');
            }
        }

        if (!$request->user()) {
            abort(401, 'Unauthorized');
        }
    }

    private function authorizeViewPayment(Request $request, Payment $payment): void
    {
        $user = $request->user();
        if (!$user) abort(401, 'Unauthorized');
        if ($user->isSuperAdmin()) return;
        if ($user->isClientAdmin() && (int) $payment->client_id === (int) $user->client_id) return;
        abort(403, 'You do not have access to this payment.');
    }

    private function ensureInvoicePdf(Payment $payment): string
    {
        $path = $this->invoiceMailer->ensureInvoicePdf($payment);
        if (!file_exists($path)) {
            abort(404, 'Invoice not found');
        }
        return $path;
    }
}
