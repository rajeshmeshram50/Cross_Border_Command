<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Announcement;
use App\Models\Attendance;
use App\Models\Branch;
use App\Models\Client;
use App\Models\ClmAgreementLibrary;
use App\Models\ClmClauseLibrary;
use App\Models\ClmDdDocument;
use App\Models\ClmKycDocument;
use App\Models\ClmQcDocument;
use App\Models\ClmSegment;
use App\Models\ClmSignatureRequest;
use App\Models\ClmTncLibrary;
use App\Models\ClmTradeDocLibrary;
use App\Models\ClmTradeLicense;
use App\Models\Employee;
use App\Models\ExpenseClaim;
use App\Models\Lead;
use App\Models\LeaveRequest;
use App\Models\Module;
use App\Models\Payment;
use App\Models\Permission;
use App\Models\Product;
use App\Models\ProformaInvoice;
use App\Models\Quotation;
use App\Models\User;
use App\Models\Vendor;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class DashboardController extends Controller
{
    public function adminStats()
    {
        return response()->json(Cache::remember('dashboard:admin-stats', now()->addSeconds(60), function () {
            return $this->computeAdminStats();
        }));
    }

    private function computeAdminStats(): array
    {
        $now = now();
        $months = [];
        for ($i = 5; $i >= 0; $i--) $months[$i] = now()->subMonths($i);
        $inMonth = 'extract(year from "created_at") = ? and extract(month from "created_at") = ?';

        // Every client count (totals, sign-ups, 6-month growth) in one round trip (was 11 queries).
        $clientExprs = [
            'total'      => ['count(*)', []],
            'active'     => ['count(*) filter (where status = ?)', ['active']],
            'inactive'   => ['count(*) filter (where status <> ?)', ['active']],
            'new_month'  => ['count(*) filter (where created_at >= ?)', [$now->copy()->startOfMonth()]],
            'last_month' => ['count(*) filter (where created_at between ? and ?)', [$now->copy()->subMonthNoOverflow()->startOfMonth(), $now->copy()->startOfMonth()]],
        ];
        foreach ($months as $i => $m) $clientExprs["g{$i}"] = ["count(*) filter (where {$inMonth})", [$m->year, $m->month]];
        $clientAgg = $this->aggregates(Client::query(), $clientExprs);

        // Every payment total (revenue, statuses, 6-month trend) in one round trip (was 18 queries).
        $payExprs = [
            'revenue' => ['sum(total) filter (where status = ?)', ['success']],
            'monthly' => ['sum(total) filter (where status = ? and created_at >= ?)', ['success', now()->startOfMonth()]],
            'total'   => ['count(*) filter (where status in (?, ?))', ['success', 'pending']],
            'success' => ['count(*) filter (where status = ?)', ['success']],
            'pending' => ['count(*) filter (where status = ?)', ['pending']],
            'failed'  => ['count(*) filter (where status = ?)', ['failed']],
        ];
        foreach ($months as $i => $m) {
            $payExprs["r{$i}"] = ["sum(total) filter (where status = ? and {$inMonth})", ['success', $m->year, $m->month]];
            $payExprs["c{$i}"] = ["count(*) filter (where status = ? and {$inMonth})", ['success', $m->year, $m->month]];
        }
        $payAgg = $this->aggregates(Payment::query(), $payExprs);

        $totalClients = (int) $clientAgg['total'];
        $activeClients = (int) $clientAgg['active'];
        $inactiveClients = (int) $clientAgg['inactive'];
        $totalUsers = User::count();
        $totalBranches = Branch::query()
            ->where(function ($q) {
                $q->where('code', '!=', 'HO')
                    ->orWhere('name', 'not ilike', '% — Head Office');
            })
            ->count();

        $totalRevenue = (float) $payAgg['revenue'];
        $monthlyRevenue = (float) $payAgg['monthly'];

        $totalPayments = (int) $payAgg['total'];
        $successPayments = (int) $payAgg['success'];
        $pendingPayments = (int) $payAgg['pending'];
        $failedPayments = (int) $payAgg['failed'];

        $planDistribution = Client::select('plan_type', DB::raw('count(*) as count'))
            ->groupBy('plan_type')
            ->get()
            ->mapWithKeys(fn($item) => [$item->plan_type => $item->count])
            ->toArray();

        $planBreakdown = Client::leftJoin('plans', 'clients.plan_id', '=', 'plans.id')
            ->select(DB::raw("COALESCE(plans.name, 'Free') as plan_name"), DB::raw('count(*) as count'))
            ->groupBy('plan_name')
            ->orderByDesc('count')
            ->get()
            ->toArray();

        $revenueTrend = [];
        foreach ($months as $i => $month) {
            $revenueTrend[] = [
                'month' => $month->format('M Y'),
                'short' => $month->format('M'),
                'revenue' => (float) $payAgg["r{$i}"],
                'count' => (int) $payAgg["c{$i}"],
            ];
        }

        $clientGrowth = [];
        foreach ($months as $i => $month) {
            $clientGrowth[] = [
                'month' => $month->format('M'),
                'clients' => (int) $clientAgg["g{$i}"],
            ];
        }

        $userTypes = User::select('user_type', DB::raw('count(*) as count'))
            ->groupBy('user_type')
            ->get()
            ->mapWithKeys(fn($item) => [$item->user_type => $item->count])
            ->toArray();

        $recentClients = Client::with('plan:id,name')
            ->withCount([
                'branches as branches_count' => function ($q) {
                    $q->where(function ($inner) {
                        $inner->where('code', '!=', 'HO')
                            ->orWhere('name', 'not ilike', '% — Head Office');
                    });
                },
                'users',
            ])
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['id', 'org_name', 'email', 'status', 'plan_id', 'plan_type', 'created_at', 'profile_photo']);

        $recentPayments = Payment::with(['client:id,org_name', 'plan:id,name'])
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['id', 'client_id', 'plan_id', 'total', 'status', 'method', 'invoice_number', 'created_at']);

        $topClients = Payment::where('status', 'success')
            ->select('client_id', DB::raw('SUM(total) as total_revenue'), DB::raw('COUNT(*) as payments_count'))
            ->groupBy('client_id')
            ->orderByDesc('total_revenue')
            ->limit(5)
            ->with('client:id,org_name')
            ->get();

        $orgTypes = Client::select('org_type', DB::raw('count(*) as count'))
            ->groupBy('org_type')
            ->orderByDesc('count')
            ->get()
            ->toArray();

        $toMonthly = function ($price, $period): float {
            $price = (float) $price;
            $p = strtolower((string) $period);
            if (str_contains($p, 'year') || str_contains($p, 'annual')) return $price / 12;
            if (str_contains($p, 'quarter')) return $price / 3;
            if (str_contains($p, 'week')) return $price * 4.345;
            return $price;
        };
        $mrr = 0.0;
        $payingClients = 0;
        $expiringSoon = 0;
        $expiredSubs = 0;
        $mrrByPlan = [];
        Client::with('plan:id,name,price,period')
            ->where('status', 'active')
            ->whereNotNull('plan_id')
            ->get(['id', 'plan_id', 'plan_expires_at'])
            ->each(function ($c) use (&$mrr, &$payingClients, &$expiringSoon, &$expiredSubs, &$mrrByPlan, $toMonthly, $now) {
                $price = (float) ($c->plan->price ?? 0);
                if ($price > 0) {
                    $m = $toMonthly($price, $c->plan->period ?? 'month');
                    $mrr += $m;
                    $payingClients++;
                    $pname = $c->plan->name ?? 'Other';
                    $mrrByPlan[$pname] = ($mrrByPlan[$pname] ?? 0) + $m;
                }
                if ($c->plan_expires_at) {
                    if ($c->plan_expires_at->lt($now)) $expiredSubs++;
                    elseif ($c->plan_expires_at->lte($now->copy()->addDays(30))) $expiringSoon++;
                }
            });
        $arr  = $mrr * 12;
        $arpu = $payingClients > 0 ? $mrr / $payingClients : 0;

        $newThisMonth = (int) $clientAgg['new_month'];
        $newLastMonth = (int) $clientAgg['last_month'];
        $signupGrowth = $newLastMonth > 0
            ? (int) round((($newThisMonth - $newLastMonth) / $newLastMonth) * 100)
            : ($newThisMonth > 0 ? 100 : 0);

        $churnRate = $totalClients > 0 ? round(($expiredSubs / $totalClients) * 100, 1) : 0;

        $mrrByPlanRows = [];
        foreach ($mrrByPlan as $name => $amount) {
            $mrrByPlanRows[] = ['plan' => $name, 'mrr' => round($amount, 2)];
        }
        usort($mrrByPlanRows, fn($a, $z) => $z['mrr'] <=> $a['mrr']);

        return [
            'plan_distribution' => $planDistribution,
            'saas' => [
                'mrr'                  => round($mrr, 2),
                'arr'                  => round($arr, 2),
                'arpu'                 => round($arpu, 2),
                'paying_clients'       => $payingClients,
                'free_clients'         => max(0, $totalClients - $payingClients),
                'active_subscriptions' => $payingClients,
                'new_this_month'       => $newThisMonth,
                'new_last_month'       => $newLastMonth,
                'signup_growth'        => $signupGrowth,
                'expiring_soon'        => $expiringSoon,
                'expired'              => $expiredSubs,
                'churn_rate'           => $churnRate,
                'mrr_by_plan'          => $mrrByPlanRows,
            ],
            'counts' => [
                'total_clients' => $totalClients,
                'active_clients' => $activeClients,
                'inactive_clients' => $inactiveClients,
                'total_users' => $totalUsers,
                'total_branches' => $totalBranches,
                'total_payments' => $totalPayments,
                'success_payments' => $successPayments,
                'pending_payments' => $pendingPayments,
                'failed_payments' => $failedPayments,
            ],
            'revenue' => [
                'total' => $totalRevenue,
                'monthly' => $monthlyRevenue,
            ],
            'plan_distribution' => $planDistribution,
            'plan_breakdown' => $planBreakdown,
            'revenue_trend' => $revenueTrend,
            'client_growth' => $clientGrowth,
            'user_types' => $userTypes,
            'org_types' => $orgTypes,
            'recent_clients' => $recentClients,
            'recent_payments' => $recentPayments,
            'top_clients' => $topClients,
        ];
    }

    public function clientStats(Request $request)
    {
        $user = $request->user();
        $clientId = $user->client_id;

        if (!$clientId) {
            return response()->json(['message' => 'No client associated'], 422);
        }

        $branchId = $request->integer('branch_id') ?: null;
        if ($branchId && !Branch::where('client_id', $clientId)->where('id', $branchId)->exists()) {
            $branchId = null;
        }
        $userBranch = null;
        if ($user->user_type === 'branch_user') {
            $userBranch = $user->branch_id
                ? Branch::where('client_id', $clientId)->find($user->branch_id)
                : null;
            if (!$userBranch) {
                $branchId = -1;
            } else {
                $branchId = $user->branch_id;
            }
        }

        $cacheKey = 'dashboard:client-stats:' . $clientId
            . ':branch:' . ($branchId ?? 'all')
            . ':role:' . $user->user_type;
        return response()->json(Cache::remember($cacheKey, now()->addSeconds(60), function () use ($request, $clientId, $branchId, $userBranch) {
            return $this->computeClientStats($request, $clientId, $branchId, $userBranch);
        }));
    }

    /**
     * Several aggregates of one base query in a single round trip (each DB query costs ~100 ms on
     * dev): ['key' => ['count(*) filter (where status = ?)', ['active']]] -> ['key' => value].
     * The base keeps its wheres and global scopes, so each value equals the separate query it replaces.
     */
    private function aggregates($base, array $exprs): array
    {
        $parts = [];
        $bindings = [];
        foreach ($exprs as $key => [$sql, $b]) {
            $parts[] = $sql . ' as "' . $key . '"';
            array_push($bindings, ...$b);
        }
        $q = $base instanceof \Illuminate\Database\Eloquent\Builder ? $base->toBase() : $base;
        return (array) $q->selectRaw(implode(', ', $parts), $bindings)->first();
    }

    private function computeClientStats(Request $request, int $clientId, ?int $branchId, ?Branch $userBranch): array
    {
        $user = $request->user();

        $canViewPayments = $user->user_type !== 'branch_user';

        $client = Client::with('plan')->find($clientId);

        $branchesBase = fn() => Branch::where('client_id', $clientId)
            ->where('code', '!=', 'HO')
            ->when($branchId, fn($q) => $q->where('id', $branchId));
        $agg = $this->aggregates($branchesBase(), [
            'total'  => ['count(*)', []],
            'active' => ['count(*) filter (where status = ?)', ['active']],
        ]);
        $totalBranches = (int) $agg['total'];
        $activeBranches = (int) $agg['active'];

        $usersBase = fn() => User::withTrashed()->where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));
        $agg = $this->aggregates($usersBase(), [
            'total'  => ['count(*)', []],
            'active' => ['count(*) filter (where deleted_at is null and status = ?)', ['active']],
        ]);
        $totalUsers = (int) $agg['total'];
        $activeUsers = (int) $agg['active'];

        if ($canViewPayments) {
            $agg = $this->aggregates(Payment::where('client_id', $clientId), [
                'total'   => ['count(*)', []],
                'success' => ['count(*) filter (where status = ?)', ['success']],
                'pending' => ['count(*) filter (where status = ?)', ['pending']],
                'paid'    => ['sum(total) filter (where status = ?)', ['success']],
            ]);
            $totalPayments = (int) $agg['total'];
            $successPayments = (int) $agg['success'];
            $pendingPayments = (int) $agg['pending'];
            $totalPaid = (float) $agg['paid'];
        } else {
            $totalPayments = 0;
            $successPayments = 0;
            $pendingPayments = 0;
            $totalPaid = 0.0;
        }

        $planName = $client?->plan?->name ?? 'Free';
        $planExpiry = $client?->plan_expires_at;
        $daysRemaining = $planExpiry ? max(0, (int) now()->diffInDays($planExpiry, false)) : null;
        $planStatus = $planExpiry ? ($planExpiry->isPast() ? 'expired' : 'active') : 'no_plan';

        $recentPayments = $canViewPayments
            ? Payment::with('plan:id,name')
            ->where('client_id', $clientId)
            ->orderByDesc('created_at')
            ->limit(5)
            ->get(['id', 'plan_id', 'total', 'status', 'method', 'invoice_number', 'valid_from', 'valid_until', 'created_at'])
            : collect();

        $branches = Branch::where('client_id', $clientId)
            ->where('code', '!=', 'HO')
            ->when($branchId, fn($q) => $q->where('id', $branchId))
            ->withCount(['users', 'employees'])
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'status', 'city', 'state', 'email', 'phone']);

        $payMonths = $canViewPayments
            ? $this->monthlyBuckets(
                Payment::where('client_id', $clientId)->where('status', 'success'),
                'created_at',
                'total',
            )
            : [];

        $paymentTrend = [];
        for ($i = 5; $i >= 0; $i--) {
            $month = now()->subMonths($i);
            $paymentTrend[] = [
                'month'  => $month->format('M'),
                'amount' => (float) ($payMonths[$month->format('Y-m')]->val ?? 0),
            ];
        }

        $userRoles = User::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId))
            ->select('user_type', DB::raw('count(*) as count'))
            ->groupBy('user_type')
            ->get()
            ->mapWithKeys(fn($item) => [$item->user_type => $item->count])
            ->toArray();

        $empBase = fn() => Employee::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));

        $empStatusRows = $empBase()
            ->select('status', DB::raw('count(*) as count'))
            ->groupBy('status')
            ->pluck('count', 'status')
            ->toArray();
        $empStatusLabels = ['Active', 'Inactive', 'On Leave', 'Probation', 'Notice Period', 'Resigned', 'Terminated'];
        $empStatus = [];
        foreach ($empStatusLabels as $label) {
            $empStatus[] = ['name' => $label, 'value' => (int) ($empStatusRows[$label] ?? 0)];
        }

        $empAgg = $this->aggregates($empBase(), [
            'total'      => ['count(*)', []],
            'new_month'  => ['count(*) filter (where date_of_joining is not null and date_of_joining >= ?)', [now()->startOfMonth()]],
            'new_30d'    => ['count(*) filter (where date_of_joining is not null and date_of_joining >= ?)', [now()->subDays(30)->toDateString()]],
            'faces'      => ['count(*) filter (where face_registered_at is not null)', []],
        ]);
        $totalEmployees    = (int) $empAgg['total'];
        $activeEmployees   = (int) ($empStatusRows['Active'] ?? 0);
        $onLeaveEmployees  = (int) ($empStatusRows['On Leave'] ?? 0);
        $probationEmployees = (int) ($empStatusRows['Probation'] ?? 0);
        $noticeEmployees   = (int) ($empStatusRows['Notice Period'] ?? 0);
        $exitedEmployees   = (int) (($empStatusRows['Resigned'] ?? 0) + ($empStatusRows['Terminated'] ?? 0));

        $newJoinersMonth = (int) $empAgg['new_month'];
        $newJoinersLast30 = (int) $empAgg['new_30d'];

        $empGenderRows = $empBase()
            ->whereNotNull('gender')
            ->select('gender', DB::raw('count(*) as count'))
            ->groupBy('gender')
            ->pluck('count', 'gender')
            ->toArray();
        $empGender = [
            ['name' => 'Male',   'value' => (int) ($empGenderRows['Male']   ?? 0)],
            ['name' => 'Female', 'value' => (int) ($empGenderRows['Female'] ?? 0)],
            ['name' => 'Other',  'value' => (int) ($empGenderRows['Other']  ?? 0)],
        ];

        $empByDeptRows = Employee::query()
            ->leftJoin('master_departments', 'employees.department_id', '=', 'master_departments.id')
            ->where('employees.client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('employees.branch_id', $branchId))
            ->select(DB::raw("COALESCE(master_departments.name, 'Unassigned') as name"), DB::raw('count(*) as count'))
            ->groupBy('name')
            ->orderByDesc('count')
            ->limit(8)
            ->get()
            ->map(fn($r) => ['name' => $r->name, 'count' => (int) $r->count])
            ->toArray();

        $empByDesigRows = Employee::query()
            ->join('master_designations', 'employees.designation_id', '=', 'master_designations.id')
            ->where('employees.client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('employees.branch_id', $branchId))
            ->whereNotNull('master_designations.name')
            ->where('master_designations.name', '!=', '')
            ->select(DB::raw('master_designations.name as name'), DB::raw('count(*) as count'))
            ->groupBy('master_designations.name')
            ->orderByDesc('count')
            ->limit(5)
            ->get()
            ->map(fn($r) => ['name' => $r->name, 'count' => (int) $r->count])
            ->toArray();

        $joinMonths = $this->monthlyBuckets(
            $empBase()->whereNotNull('date_of_joining'),
            'date_of_joining',
        );

        $joiningTrend = [];
        for ($i = 5; $i >= 0; $i--) {
            $month = now()->subMonths($i);
            $joiningTrend[] = [
                'month' => $month->format('M'),
                'count' => (int) ($joinMonths[$month->format('Y-m')]->cnt ?? 0),
            ];
        }

        $tenureBuckets = ['<1 yr' => 0, '1-3 yr' => 0, '3-5 yr' => 0, '5-10 yr' => 0, '10+ yr' => 0];
        // Joining and birth dates in one read (was two plucks).
        $dateRows = $empBase()
            ->where(fn ($w) => $w->whereNotNull('date_of_joining')->orWhereNotNull('date_of_birth'))
            ->get(['date_of_joining', 'date_of_birth']);
        $tenureRows = $dateRows->pluck('date_of_joining')->filter(fn ($d) => $d !== null)->values();
        foreach ($tenureRows as $d) {
            $years = Carbon::parse($d)->diffInYears(now());
            if ($years < 1)       $tenureBuckets['<1 yr']++;
            elseif ($years < 3)   $tenureBuckets['1-3 yr']++;
            elseif ($years < 5)   $tenureBuckets['3-5 yr']++;
            elseif ($years < 10)  $tenureBuckets['5-10 yr']++;
            else                  $tenureBuckets['10+ yr']++;
        }
        $tenure = collect($tenureBuckets)
            ->map(fn($v, $k) => ['name' => $k, 'count' => $v])
            ->values()
            ->toArray();

        $ageBuckets = ['18-25' => 0, '26-35' => 0, '36-45' => 0, '46-55' => 0, '56+' => 0];
        $ageRows = $dateRows->pluck('date_of_birth')->filter(fn ($d) => $d !== null)->values();
        foreach ($ageRows as $d) {
            $age = Carbon::parse($d)->diffInYears(now());
            if ($age < 26)        $ageBuckets['18-25']++;
            elseif ($age < 36)    $ageBuckets['26-35']++;
            elseif ($age < 46)    $ageBuckets['36-45']++;
            elseif ($age < 56)    $ageBuckets['46-55']++;
            else                  $ageBuckets['56+']++;
        }
        $ageDistribution = collect($ageBuckets)
            ->map(fn($v, $k) => ['name' => $k, 'count' => $v])
            ->values()
            ->toArray();

        $avgTenureYears = 0.0;
        if ($tenureRows->isNotEmpty()) {
            $sum = 0.0;
            foreach ($tenureRows as $d) {
                $sum += Carbon::parse($d)->floatDiffInYears(now());
            }
            $avgTenureYears = round($sum / $tenureRows->count(), 1);
        }

        $facesRegistered = (int) $empAgg['faces'];

        $today = Carbon::now();
        $rangeEnd = $today->copy()->addDays(30);
        $upcomingEvents = collect();
        $eventRows = $empBase()
            ->whereNotIn('status', ['Inactive', 'Resigned', 'Terminated'])
            ->whereNotNull(DB::raw('COALESCE(date_of_birth, date_of_joining)'))
            ->get(['id', 'display_name', 'emp_code', 'date_of_birth', 'date_of_joining']);
        foreach ($eventRows as $row) {
            foreach (['birthday' => $row->date_of_birth, 'anniversary' => $row->date_of_joining] as $kind => $d) {
                if (!$d) continue;
                try {
                    $base = Carbon::parse($d);
                    $thisYear = $base->copy()->setYear($today->year);
                    $occur = $thisYear->lt($today->copy()->subDay())
                        ? $thisYear->copy()->addYear()
                        : $thisYear;
                    if ($occur->between($today->copy()->subDays(1), $rangeEnd)) {
                        $years = $today->year - $base->year + ($occur->year > $today->year ? 1 : 0);
                        $upcomingEvents->push([
                            'employee_id' => $row->id,
                            'emp_code'    => $row->emp_code,
                            'name'        => $row->display_name,
                            'kind'        => $kind,
                            'on'          => $occur->toDateString(),
                            'years'       => $kind === 'anniversary' ? max(0, $years) : null,
                        ]);
                    }
                } catch (\Throwable $e) {
                }
            }
        }
        $upcomingEvents = $upcomingEvents->sortBy('on')->take(6)->values();

        $employeeAnalytics = [
            'totals' => [
                'total'           => $totalEmployees,
                'active'          => $activeEmployees,
                'on_leave'        => $onLeaveEmployees,
                'probation'       => $probationEmployees,
                'notice_period'   => $noticeEmployees,
                'exited'          => $exitedEmployees,
                'new_this_month'  => $newJoinersMonth,
                'new_last_30d'    => $newJoinersLast30,
                'avg_tenure_yrs'  => $avgTenureYears,
                'faces_registered' => $facesRegistered,
            ],
            'status'           => $empStatus,
            'gender'           => $empGender,
            'by_department'    => $empByDeptRows,
            'by_designation'   => $empByDesigRows,
            'joining_trend'    => $joiningTrend,
            'tenure'           => $tenure,
            'age_distribution' => $ageDistribution,
            'upcoming_events'  => $upcomingEvents,
        ];

        $leadBase = fn() => Lead::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));
        $qtBase = fn() => Quotation::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));
        $piBase = fn() => ProformaInvoice::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));

        // The eight lead counts in one round trip ("won" = won_at set or stage >= 6).
        $leadAgg = $this->aggregates($leadBase(), [
            'total'     => ['count(*)', []],
            'qualified' => ['count(*) filter (where qualified = true and disqualified = false)', []],
            'disq'      => ['count(*) filter (where disqualified = true)', []],
            'won'       => ['count(*) filter (where won_at is not null or lead_stage_id >= 6)', []],
            'key'       => ['count(*) filter (where key_opportunity = true)', []],
            'active'    => ['count(*) filter (where qualified = true and disqualified = false and won_at is null and lead_stage_id < 6)', []],
            'engaged'   => ['count(*) filter (where lead_stage_id > 1)', []],
            'new_month' => ['count(*) filter (where created_at >= ?)', [now()->startOfMonth()]],
        ]);
        $totalLeads     = (int) $leadAgg['total'];
        $qualifiedLeads = (int) $leadAgg['qualified'];
        $disqLeads      = (int) $leadAgg['disq'];
        $wonLeads       = (int) $leadAgg['won'];
        $keyOpps        = (int) $leadAgg['key'];
        $activeOpps     = (int) $leadAgg['active'];
        $engagedLeads   = (int) $leadAgg['engaged'];
        $newLeadsMonth  = (int) $leadAgg['new_month'];

        $curMode = $qtBase()->whereNotNull('currency')->where('currency', '!=', '')
            ->select('currency', DB::raw('count(*) c'))->groupBy('currency')->orderByDesc('c')->value('currency');
        $curUpper = strtoupper((string) $curMode);
        $currencySymbol = str_contains($curUpper, 'USD') ? '$'
            : (str_contains($curUpper, 'EUR') ? '€'
                : (str_contains($curUpper, 'GBP') ? '£'
                    : (str_contains($curUpper, 'AED') ? 'AED '
                        : '₹')));

        $stageRows = $leadBase()
            ->select('lead_stage_id', DB::raw('count(*) as count'))
            ->groupBy('lead_stage_id')
            ->pluck('count', 'lead_stage_id')
            ->toArray();
        $stageMap = [
            1 => 'Inquiry Received',
            2 => 'Acknowledgement',
            3 => 'Product Sourcing',
            4 => 'Price Shared',
            5 => 'Quotation vs PI',
            6 => 'Victory',
        ];
        $pipeline = [];
        foreach ($stageMap as $id => $label) {
            $pipeline[] = ['stage' => $label, 'count' => (int) ($stageRows[$id] ?? 0)];
        }

        $qtAgg = $this->aggregates($qtBase(), [
            'total'     => ['count(*)', []],
            'value'     => ['sum(grand_total) filter (where status <> ?)', ['cancelled']],
            'converted' => ['count(*) filter (where status = ?)', ['converted_to_pi']],
        ]);
        $totalQuotations     = (int) $qtAgg['total'];
        $quotationValue      = (float) $qtAgg['value'];
        $convertedQuotations = (int) $qtAgg['converted'];
        $conversionRate      = $totalQuotations > 0 ? (int) round(($convertedQuotations / $totalQuotations) * 100) : 0;

        $piAgg = $this->aggregates($piBase(), [
            'total' => ['count(*)', []],
            'value' => ['sum(grand_total) filter (where status <> ?)', ['cancelled']],
        ]);
        $totalPis = (int) $piAgg['total'];
        $piValue  = (float) $piAgg['value'];

        $leadsTrend = [];
        $sparkLeads = [];
        $sparkQuotations = [];
        $sparkPis = [];
        $sparkValue = [];
        $leadMonths = $this->monthlyBuckets($leadBase(), 'created_at');
        $qtMonths   = $this->monthlyBuckets($qtBase(), 'created_at', 'grand_total');
        $piMonths   = $this->monthlyBuckets($piBase(), 'created_at');

        for ($i = 5; $i >= 0; $i--) {
            $month = now()->subMonths($i);
            $ym    = $month->format('Y-m');

            $leadCount = (int) ($leadMonths[$ym]->cnt ?? 0);
            $leadsTrend[]  = ['month' => $month->format('M'), 'count' => $leadCount];
            $sparkLeads[]  = $leadCount;

            $sparkQuotations[] = (int) ($qtMonths[$ym]->cnt ?? 0);
            $sparkValue[]      = (float) ($qtMonths[$ym]->val ?? 0);

            $sparkPis[] = (int) ($piMonths[$ym]->cnt ?? 0);
        }

        $recentLeads = $leadBase()
            ->with('customer:id,company_name')
            ->orderByDesc('id')
            ->limit(6)
            ->get(['id', 'opp_code', 'lead_stage_id', 'customer_id', 'sender_company', 'qualified', 'disqualified', 'won_at', 'created_at'])
            ->map(fn($l) => [
                'id'           => $l->id,
                'opp_code'     => $l->opp_code,
                'customer'     => $l->customer?->company_name ?: ($l->sender_company ?: '—'),
                'stage'        => $stageMap[$l->lead_stage_id] ?? '—',
                'stage_id'     => (int) $l->lead_stage_id,
                'won'          => $l->won_at !== null,
                'disqualified' => (bool) $l->disqualified,
                'created_at'   => optional($l->created_at)->toDateString(),
            ]);

        $topCustomers = $qtBase()
            ->where('status', '!=', 'cancelled')
            ->whereNotNull('customer_id')
            ->select('customer_id', DB::raw('SUM(grand_total) as value'), DB::raw('COUNT(*) as quotations'))
            ->groupBy('customer_id')
            ->orderByDesc('value')
            ->limit(5)
            ->with('customer:id,company_name')
            ->get()
            ->map(fn($r) => [
                'customer'   => $r->customer?->company_name ?? '—',
                'value'      => (float) $r->value,
                'quotations' => (int) $r->quotations,
            ]);

        $prodBase = fn() => Product::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));
        $venBase = fn() => Vendor::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));

        $prodStatus = $prodBase()->select('status', DB::raw('count(*) as c'))->groupBy('status')->pluck('c', 'status')->toArray();
        $venStatus  = $venBase()->select('status', DB::raw('count(*) as c'))->groupBy('status')->pluck('c', 'status')->toArray();

        // Total, new this month and the four funnel steps: one round trip each for products and vendors.
        $funnelAgg = fn ($base) => $this->aggregates($base, [
            'total'     => ['count(*)', []],
            'new_month' => ['count(*) filter (where created_at >= ?)', [now()->startOfMonth()]],
            's1' => ['count(*) filter (where step_completed >= 1)', []],
            's2' => ['count(*) filter (where step_completed >= 2)', []],
            's3' => ['count(*) filter (where step_completed >= 3)', []],
            's4' => ['count(*) filter (where step_completed >= 4)', []],
        ]);
        $prodAgg = $funnelAgg($prodBase());
        $venAgg  = $funnelAgg($venBase());
        $prodFunnel = [
            ['stage' => 'Core',    'count' => (int) $prodAgg['s1']],
            ['stage' => 'Sales',   'count' => (int) $prodAgg['s2']],
            ['stage' => 'Quality', 'count' => (int) $prodAgg['s3']],
            ['stage' => 'Vendors', 'count' => (int) $prodAgg['s4']],
        ];
        $venFunnel = [
            ['stage' => 'Identity',  'count' => (int) $venAgg['s1']],
            ['stage' => 'Contacts',  'count' => (int) $venAgg['s2']],
            ['stage' => 'KYC',       'count' => (int) $venAgg['s3']],
            ['stage' => 'Products',  'count' => (int) $venAgg['s4']],
        ];

        $venByType = Vendor::query()
            ->leftJoin('master_vendor_types', 'vendors.vendor_type_id', '=', 'master_vendor_types.id')
            ->where('vendors.client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('vendors.branch_id', $branchId))
            ->whereNull('vendors.deleted_at')
            ->select(DB::raw("COALESCE(master_vendor_types.name, 'Unassigned') as name"), DB::raw('count(*) as count'))
            ->groupBy('name')
            ->orderByDesc('count')
            ->limit(5)
            ->get()
            ->map(fn($r) => ['name' => $r->name, 'count' => (int) $r->count])
            ->toArray();

        $procurementAnalytics = [
            'products' => [
                'total'          => (int) $prodAgg['total'],
                'active'         => (int) ($prodStatus['active'] ?? 0),
                'inactive'       => (int) ($prodStatus['inactive'] ?? 0),
                'draft'          => (int) ($prodStatus['draft'] ?? 0),
                'new_this_month' => (int) $prodAgg['new_month'],
                'status' => [
                    ['name' => 'Active',   'value' => (int) ($prodStatus['active'] ?? 0)],
                    ['name' => 'Inactive', 'value' => (int) ($prodStatus['inactive'] ?? 0)],
                    ['name' => 'Draft',    'value' => (int) ($prodStatus['draft'] ?? 0)],
                ],
                'funnel' => $prodFunnel,
            ],
            'vendors' => [
                'total'          => (int) $venAgg['total'],
                'active'         => (int) ($venStatus['active'] ?? 0),
                'inactive'       => (int) ($venStatus['inactive'] ?? 0),
                'draft'          => (int) ($venStatus['draft'] ?? 0),
                'new_this_month' => (int) $venAgg['new_month'],
                'status' => [
                    ['name' => 'Active',   'value' => (int) ($venStatus['active'] ?? 0)],
                    ['name' => 'Inactive', 'value' => (int) ($venStatus['inactive'] ?? 0)],
                    ['name' => 'Draft',    'value' => (int) ($venStatus['draft'] ?? 0)],
                ],
                'funnel'  => $venFunnel,
                'by_type' => $venByType,
            ],
        ];

        $sigBase = fn() => ClmSignatureRequest::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));

        $sigStatusRows = $sigBase()->select('status', DB::raw('count(*) as c'))->groupBy('status')->pluck('c', 'status')->toArray();
        $sigTypeRows   = $sigBase()->select('document_type', DB::raw('count(*) as c'))->groupBy('document_type')->pluck('c', 'document_type')->toArray();

        $totalSignatures   = (int) $sigBase()->count();
        $sigCompleted      = (int) ($sigStatusRows['completed'] ?? 0);
        $sigInProgress     = (int) ($sigStatusRows['inprogress'] ?? 0);
        $sigDeclined       = (int) (($sigStatusRows['declined'] ?? 0) + ($sigStatusRows['recalled'] ?? 0) + ($sigStatusRows['expired'] ?? 0));
        $sigCompletionRate = $totalSignatures > 0 ? (int) round(($sigCompleted / $totalSignatures) * 100) : 0;

        $sigStatus = [
            ['name' => 'Completed',   'value' => $sigCompleted],
            ['name' => 'In Progress', 'value' => $sigInProgress],
            ['name' => 'Declined',    'value' => (int) ($sigStatusRows['declined'] ?? 0)],
            ['name' => 'Recalled',    'value' => (int) ($sigStatusRows['recalled'] ?? 0)],
            ['name' => 'Draft',       'value' => (int) ($sigStatusRows['draft'] ?? 0)],
        ];
        $typeLabels = ['quotation' => 'Quotation', 'proforma_invoice' => 'Proforma Inv', 'agreement' => 'Agreement', 'trade_doc' => 'Trade Doc'];
        $sigByType = [];
        foreach ($typeLabels as $k => $lbl) {
            $sigByType[] = ['name' => $lbl, 'count' => (int) ($sigTypeRows[$k] ?? 0)];
        }

        // The eight library counts as sub-selects of one query (each keeps its model's global scopes).
        $libDefs = [
            'kyc'    => ['KYC Documents',        ClmKycDocument::class],
            'dd'     => ['Due Diligence',        ClmDdDocument::class],
            'qc'     => ['Quality & Compliance', ClmQcDocument::class],
            'tl'     => ['Trade Licenses',       ClmTradeLicense::class],
            'agr'    => ['Agreements',           ClmAgreementLibrary::class],
            'td'     => ['Trade Documents',      ClmTradeDocLibrary::class],
            'clause' => ['Clauses',              ClmClauseLibrary::class],
            'tnc'    => ['Terms & Conditions',   ClmTncLibrary::class],
        ];
        $libQuery = DB::query();
        foreach ($libDefs as $icon => [, $model]) {
            $libQuery->selectSub($model::where('client_id', $clientId)->toBase()->selectRaw('count(*)'), $icon);
        }
        $libCounts = (array) $libQuery->first();
        $library = [];
        foreach ($libDefs as $icon => [$name]) {
            $library[] = ['name' => $name, 'count' => (int) ($libCounts[$icon] ?? 0), 'icon' => $icon];
        }

        $segBase = fn() => ClmSegment::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId));
        $segAgg = $this->aggregates($segBase(), [
            'total'  => ['count(*)', []],
            'highly' => ['count(*) filter (where regulatory_status = ?)', ['highly']],
        ]);
        $totalSegments     = (int) $segAgg['total'];
        $highlyRegSegments = (int) $segAgg['highly'];

        $clmAnalytics = [
            'signatures' => [
                'total'           => $totalSignatures,
                'completed'       => $sigCompleted,
                'in_progress'     => $sigInProgress,
                'declined'        => $sigDeclined,
                'completion_rate' => $sigCompletionRate,
                'status'          => $sigStatus,
                'by_type'         => $sigByType,
            ],
            'library'  => $library,
            'segments' => [
                'total'            => $totalSegments,
                'highly_regulated' => $highlyRegSegments,
            ],
        ];

        $byBranch = [];
        if ($branchId === null) {
            $branchRows = Branch::where('client_id', $clientId)
                ->where('code', '!=', 'HO')
                ->orderBy('name')
                ->get(['id', 'name', 'code', 'status', 'city', 'state']);
            // Per-branch employee / user counts in two grouped reads (was two queries per branch).
            $ids = $branchRows->pluck('id')->all();
            $empByBranch = $ids ? Employee::where('client_id', $clientId)->whereIn('branch_id', $ids)
                ->groupBy('branch_id')->selectRaw('branch_id, count(*) as c')->pluck('c', 'branch_id')->all() : [];
            $userByBranch = $ids ? User::where('client_id', $clientId)->whereIn('branch_id', $ids)
                ->groupBy('branch_id')->selectRaw('branch_id, count(*) as c')->pluck('c', 'branch_id')->all() : [];
            foreach ($branchRows as $b) {
                $byBranch[] = [
                    'name'       => $b->name,
                    'code'       => $b->code,
                    'status'     => $b->status,
                    'city'       => $b->city,
                    'state'      => $b->state,
                    'employees'  => (int) ($empByBranch[$b->id] ?? 0),
                    'users'      => (int) ($userByBranch[$b->id] ?? 0),
                ];
            }
            usort($byBranch, fn($a, $z) => ($z['users'] <=> $a['users']) ?: ($z['employees'] <=> $a['employees']));
        }

        $totalModules = (int) Module::count();
        $access = [];
        $permAgg = Permission::where('client_id', $clientId)
            ->when($branchId, fn($q) => $q->where('branch_id', $branchId))
            ->where('can_view', true)
            ->select(
                'user_id',
                DB::raw('COUNT(DISTINCT module_id) as modules_count'),
                DB::raw('SUM(CASE WHEN can_edit = true THEN 1 ELSE 0 END) as edit_count'),
                DB::raw('SUM(CASE WHEN can_approve = true THEN 1 ELSE 0 END) as approve_count')
            )
            ->groupBy('user_id')
            ->get();
        if ($permAgg->isNotEmpty()) {
            $userRows = User::withTrashed()
                ->whereIn('id', $permAgg->pluck('user_id')->all())
                ->get(['id', 'name', 'user_type', 'branch_id'])
                ->keyBy('id');
            $branchNameMap = Branch::where('client_id', $clientId)->pluck('name', 'id');
            foreach ($permAgg as $row) {
                $u = $userRows->get($row->user_id);
                if (!$u) continue;
                $access[] = [
                    'user_id'     => (int) $u->id,
                    'name'        => $u->name,
                    'role'        => $u->user_type,
                    'branch'      => $branchNameMap[$u->branch_id] ?? null,
                    'modules'     => (int) $row->modules_count,
                    'can_edit'    => (int) $row->edit_count,
                    'can_approve' => (int) $row->approve_count,
                ];
            }
            usort($access, fn($a, $z) => $z['modules'] <=> $a['modules']);
            $access = array_slice($access, 0, 60);
        }

        $salesAnalytics = [
            'totals' => [
                'total_leads'     => $totalLeads,
                'active_opps'     => $activeOpps,
                'qualified'       => $qualifiedLeads,
                'disqualified'    => $disqLeads,
                'won'             => $wonLeads,
                'engaged'         => $engagedLeads,
                'key_opps'        => $keyOpps,
                'new_this_month'  => $newLeadsMonth,
                'quotations'      => $totalQuotations,
                'quotation_value' => $quotationValue,
                'pis'             => $totalPis,
                'pi_value'        => $piValue,
                'conversion_rate' => $conversionRate,
                'currency_symbol' => $currencySymbol,
            ],
            'pipeline'      => $pipeline,
            'leads_trend'   => $leadsTrend,
            'recent_leads'  => $recentLeads,
            'top_customers' => $topCustomers,
            'spark' => [
                'leads'      => $sparkLeads,
                'quotations' => $sparkQuotations,
                'pis'        => $sparkPis,
                'value'      => $sparkValue,
            ],
        ];

        return [
            'client' => [
                'org_name' => $client?->org_name,
                'logo' => $client?->logo,
                'primary_color' => $client?->primary_color,
                'status' => $client?->status,
            ],
            'plan' => [
                'name' => $planName,
                'status' => $planStatus,
                'expires_at' => $planExpiry?->format('Y-m-d'),
                'days_remaining' => $daysRemaining,
                'price' => $client?->plan?->price ?? 0,
            ],
            'counts' => [
                'total_branches' => $totalBranches,
                'active_branches' => $activeBranches,
                'total_employees' => $totalEmployees,
                'active_employees' => $activeEmployees,
                'total_users' => $totalUsers,
                'active_users' => $activeUsers,
                'total_payments' => $totalPayments,
                'success_payments' => $successPayments,
                'pending_payments' => $pendingPayments,
                'total_paid' => $totalPaid,
            ],
            'branches' => $branches,
            'recent_payments' => $recentPayments,
            'payment_trend' => $paymentTrend,
            'user_roles' => $userRoles,
            'access' => [
                'total_modules' => $totalModules,
                'users' => $access,
            ],
            'employees' => $employeeAnalytics,
            'sales' => $salesAnalytics,
            'procurement' => $procurementAnalytics,
            'clm' => $clmAnalytics,
            'by_branch' => $byBranch,
            'can_view_payments' => $canViewPayments,
            'filter' => [
                'branch_id' => $branchId,
            ],
        ];
    }

    public function employeeStats(Request $request)
    {
        $user = $request->user();
        if (!$user) {
            return response()->json(['message' => 'Unauthorized'], 401);
        }

        $emp = Employee::with(['department', 'designation', 'reportingManager', 'photoDocument'])
            ->where('user_id', $user->id)
            ->first();

        $clientId = $user->client_id;
        $branchId = $user->branch_id;
        $employeeId = $emp?->id;

        $manager = $emp?->reportingManager;
        $me = [
            'employee_id'     => $employeeId,
            'display_name'    => $emp?->display_name ?: trim(($emp?->first_name ?? '') . ' ' . ($emp?->last_name ?? '')) ?: $user->name,
            'emp_code'        => $emp?->emp_code,
            'photo_url'       => $emp?->photo_url,
            'status'          => $emp?->status ?: 'Active',
            'department_name' => $emp?->department?->name,
            'designation_name' => $emp?->designation?->name,
            'manager_id'      => $manager?->id,
            'manager_name'    => $manager?->display_name,
            'manager_photo'   => $manager?->photo_url,
            'date_of_joining' => $emp?->date_of_joining?->toDateString(),
            'email'           => $user->email,
            'mobile'          => $emp?->mobile,
            'profile_completion_pct' => $this->profileCompletion($emp),
        ];

        $myExpensesPending = 0;
        $myExpensesApproved = 0;
        $myExpensesRejected = 0;
        $recentExpenses = collect();
        $pendingApprovals = collect();
        $approvalsPending = 0;

        if ($employeeId) {
            $myExpensesPending = ExpenseClaim::where('employee_id', $employeeId)
                ->where(function ($w) {
                    $w->where('manager_status', 'pending')->orWhere('hr_status', 'pending');
                })
                ->whereNotIn('manager_status', ['rejected'])
                ->whereNotIn('hr_status', ['rejected'])
                ->count();
            $myExpensesApproved = ExpenseClaim::where('employee_id', $employeeId)
                ->where('manager_status', 'approved')
                ->where('hr_status', 'approved')
                ->count();
            $myExpensesRejected = ExpenseClaim::where('employee_id', $employeeId)
                ->where(function ($w) {
                    $w->where('manager_status', 'rejected')->orWhere('hr_status', 'rejected');
                })
                ->count();

            $recentExpenses = ExpenseClaim::where('employee_id', $employeeId)
                ->orderByDesc('expense_date')
                ->orderByDesc('id')
                ->limit(5)
                ->get(['id', 'claim_no', 'title', 'category_name', 'amount', 'currency', 'expense_date', 'status', 'manager_status', 'hr_status'])
                ->map(fn($c) => [
                    'id'           => $c->id,
                    'claim_no'     => $c->claim_no,
                    'title'        => $c->title,
                    'category'     => $c->category_name,
                    'amount'       => (float) $c->amount,
                    'currency'     => $c->currency ?: 'INR',
                    'expense_date' => optional($c->expense_date)->toDateString(),
                    'status'       => $this->rollupExpenseStatus($c->manager_status, $c->hr_status),
                ]);

            $approvalsPending = ExpenseClaim::where('manager_id', $employeeId)
                ->where('manager_status', 'pending')
                ->count();
            $pendingApprovals = ExpenseClaim::where('manager_id', $employeeId)
                ->where('manager_status', 'pending')
                ->with(['employee:id,display_name,emp_code'])
                ->orderByDesc('created_at')
                ->limit(5)
                ->get(['id', 'claim_no', 'title', 'amount', 'currency', 'employee_id', 'category_name', 'created_at'])
                ->map(fn($c) => [
                    'id'         => $c->id,
                    'claim_no'   => $c->claim_no,
                    'title'      => $c->title,
                    'category'   => $c->category_name,
                    'amount'     => (float) $c->amount,
                    'currency'   => $c->currency ?: 'INR',
                    'filed_by'   => optional($c->employee)->display_name,
                    'emp_code'   => optional($c->employee)->emp_code,
                    'created_at' => optional($c->created_at)->toDateString(),
                ]);
        }

        $expenseStatus      = ['approved' => $myExpensesApproved, 'pending' => $myExpensesPending, 'rejected' => $myExpensesRejected];
        $totalClaimedAmount = 0.0;
        $expenseTrend       = [];
        $attendanceSummary  = null;
        $leaveByType        = [];
        $leaveStatus        = ['approved' => 0, 'pending' => 0, 'rejected' => 0];

        if ($employeeId) {
            $trendStart = Carbon::now()->startOfMonth()->subMonths(5);
            $buckets = [];
            for ($i = 0; $i < 6; $i++) {
                $m = $trendStart->copy()->addMonths($i);
                $buckets[$m->format('Y-m')] = ['month' => $m->format('M'), 'amount' => 0.0];
            }
            ExpenseClaim::where('employee_id', $employeeId)
                ->where('expense_date', '>=', $trendStart->toDateString())
                ->get(['amount', 'expense_date'])
                ->each(function ($c) use (&$buckets) {
                    if (!$c->expense_date) return;
                    $k = $c->expense_date->format('Y-m');
                    if (isset($buckets[$k])) $buckets[$k]['amount'] += (float) $c->amount;
                });
            $expenseTrend = array_values($buckets);
            $totalClaimedAmount = (float) ExpenseClaim::where('employee_id', $employeeId)->sum('amount');

            $monthStart = Carbon::now()->startOfMonth();
            $present = $leaveDays = $absent = $halfDay = 0;
            Attendance::where('employee_id', $employeeId)
                ->where('attendance_date', '>=', $monthStart->toDateString())
                ->get(['attendance_date', 'status', 'check_in_at'])
                ->each(function ($a) use (&$present, &$leaveDays, &$absent, &$halfDay) {
                    $s = strtolower((string) $a->status);
                    if (str_contains($s, 'half'))           $halfDay++;
                    elseif (str_contains($s, 'leave'))      $leaveDays++;
                    elseif (str_contains($s, 'absent'))     $absent++;
                    elseif (str_contains($s, 'present') || $a->check_in_at) $present++;
                });
            $periodStart = ($emp && $emp->date_of_joining && Carbon::parse($emp->date_of_joining)->gt($monthStart))
                ? Carbon::parse($emp->date_of_joining)->startOfDay()
                : $monthStart->copy();
            $todayEod    = Carbon::now()->startOfDay();
            $workingDays = 0;
            if ($periodStart->lte($todayEod)) {
                for ($d = $periodStart->copy(); $d->lte($todayEod); $d->addDay()) {
                    if (!$d->isWeekend()) $workingDays++;
                }
            }
            $marked = $present + $leaveDays + $absent + $halfDay;

            $attendanceSummary = [
                'month'        => $monthStart->format('F Y'),
                'present'      => $present,
                'leave'        => $leaveDays,
                'absent'       => $absent,
                'half_day'     => $halfDay,
                'total'        => $marked,
                'working_days' => $workingDays,
            ];

            $yearStart = Carbon::now()->startOfYear();
            $byType = [];
            LeaveRequest::where('employee_id', $employeeId)
                ->where('from_date', '>=', $yearStart->toDateString())
                ->with(['leaveType:id,name,short_code'])
                ->get(['id', 'leave_type_id', 'days', 'status', 'from_date'])
                ->each(function ($lr) use (&$byType, &$leaveStatus) {
                    $st = strtolower((string) $lr->status);
                    $isApproved = str_contains($st, 'approv');
                    if ($isApproved)                                              $leaveStatus['approved']++;
                    elseif (str_contains($st, 'reject') || str_contains($st, 'declin')) $leaveStatus['rejected']++;
                    elseif (str_contains($st, 'pend'))                            $leaveStatus['pending']++;
                    if ($isApproved) {
                        $name = $lr->leaveType?->name ?: $lr->leaveType?->short_code ?: 'Leave';
                        $byType[$name] = ($byType[$name] ?? 0) + (float) $lr->days;
                    }
                });
            foreach ($byType as $name => $days) {
                $leaveByType[] = ['type' => $name, 'days' => round($days, 1)];
            }
            usort($leaveByType, fn($a, $b) => $b['days'] <=> $a['days']);
        }

        $teamPeers = collect();
        $teamSize  = 0;
        $teamKind  = 'none';
        if ($emp) {
            $reportsBase = Employee::where('reporting_manager_id', $employeeId)
                ->where('client_id', $clientId)
                ->where('id', '!=', $employeeId)
                ->whereNotIn('status', ['Inactive', 'Resigned', 'Terminated']);
            $reportsCount = (clone $reportsBase)->count();

            if ($reportsCount > 0) {
                $teamKind  = 'reports';
                $teamSize  = $reportsCount;
                $teamPeers = (clone $reportsBase)
                    ->with(['designation', 'photoDocument'])
                    ->orderBy('display_name')
                    ->limit(6)
                    ->get(['id', 'emp_code', 'display_name', 'designation_id', 'reporting_manager_id']);
            } elseif ($emp->reporting_manager_id) {
                $siblingsBase = Employee::where('reporting_manager_id', $emp->reporting_manager_id)
                    ->where('client_id', $clientId)
                    ->where('id', '!=', $employeeId)
                    ->whereNotIn('status', ['Inactive', 'Resigned', 'Terminated']);
                $teamKind  = 'peers';
                $teamSize  = (clone $siblingsBase)->count();
                $teamPeers = (clone $siblingsBase)
                    ->with(['designation', 'photoDocument'])
                    ->orderBy('display_name')
                    ->limit(6)
                    ->get(['id', 'emp_code', 'display_name', 'designation_id', 'reporting_manager_id']);
            } elseif ($emp->department_id) {
                $deptBase = Employee::where('department_id', $emp->department_id)
                    ->where('client_id', $clientId)
                    ->when($branchId, fn($q) => $q->where('branch_id', $branchId))
                    ->where('id', '!=', $employeeId)
                    ->whereNotIn('status', ['Inactive', 'Resigned', 'Terminated']);
                $teamKind  = 'department';
                $teamSize  = (clone $deptBase)->count();
                $teamPeers = (clone $deptBase)
                    ->with(['designation', 'photoDocument'])
                    ->orderBy('display_name')
                    ->limit(6)
                    ->get(['id', 'emp_code', 'display_name', 'designation_id']);
            }

            $teamPeers = $teamPeers->map(fn($p) => [
                'id'               => $p->id,
                'emp_code'         => $p->emp_code,
                'display_name'     => $p->display_name,
                'photo_url'        => $p->photo_url,
                'designation_name' => $p->designation?->name,
            ]);
        }

        $announcements = collect();
        if ($clientId) {
            $viewerId = $emp && $emp->id ? (int) $emp->id : 0;
            $empDesig = ($emp && $emp->designation_id !== null) ? (int) $emp->designation_id : null;
            $empRoles = $emp ? array_values(array_unique(array_map('intval', array_filter(array_merge(
                [$emp->primary_role_id, $emp->ancillary_role_id],
                is_array($emp->ancillary_role_ids) ? $emp->ancillary_role_ids : [],
            ), fn($v) => $v !== null && $v !== '')))) : [];

            $announcements = Announcement::query()
                ->where('client_id', $clientId)
                ->when($branchId, fn($q) => $q->where(function ($w) use ($branchId) {
                    $w->whereNull('branch_id')->orWhere('branch_id', $branchId);
                }))
                ->whereRaw('LOWER(status) = ?', ['active'])
                ->orderByDesc('created_at')
                ->get(['id', 'title', 'description', 'created_at', 'audience_type', 'audience_role_ids', 'audience_designation_ids', 'exclude_employee_ids'])
                ->filter(function ($a) use ($viewerId, $empDesig, $empRoles) {
                    $excl = is_array($a->exclude_employee_ids) ? array_map('intval', $a->exclude_employee_ids) : [];
                    if ($viewerId && in_array($viewerId, $excl, true)) return false;

                    $type = (string) $a->audience_type;
                    if ($type === 'roles') {
                        $roles = is_array($a->audience_role_ids) ? array_map('intval', $a->audience_role_ids) : [];
                        return !empty($roles) && !empty(array_intersect($empRoles, $roles));
                    }
                    if ($type === 'designations') {
                        $desigs = is_array($a->audience_designation_ids) ? array_map('intval', $a->audience_designation_ids) : [];
                        return $empDesig !== null && in_array($empDesig, $desigs, true);
                    }
                    return true;
                })
                ->take(5)
                ->map(fn($a) => [
                    'id'         => $a->id,
                    'title'      => $a->title,
                    'snippet'    => mb_strimwidth(strip_tags((string) $a->description), 0, 140, '…'),
                    'body'       => (string) $a->description,
                    'created_at' => optional($a->created_at)->toDateString(),
                ])
                ->values();
        }

        $upcomingEvents = collect();
        if ($clientId) {
            $today = Carbon::now();
            $rangeEnd = $today->copy()->addDays(30);
            $teamRows = Employee::where('client_id', $clientId)
                ->when($branchId, fn($q) => $q->where('branch_id', $branchId))
                ->whereNotIn('status', ['Inactive', 'Resigned', 'Terminated'])
                ->whereNotNull(DB::raw('COALESCE(date_of_birth, date_of_joining)'))
                ->get(['id', 'display_name', 'date_of_birth', 'date_of_joining']);
            foreach ($teamRows as $row) {
                foreach (['birthday' => $row->date_of_birth, 'anniversary' => $row->date_of_joining] as $kind => $d) {
                    if (!$d) continue;
                    try {
                        $base = Carbon::parse($d);
                        $thisYear = $base->copy()->setYear($today->year);
                        $occur = $thisYear->lt($today->copy()->subDay())
                            ? $thisYear->copy()->addYear()
                            : $thisYear;
                        if ($occur->between($today->copy()->subDays(1), $rangeEnd)) {
                            $years = $today->year - $base->year + ($occur->year > $today->year ? 1 : 0);
                            $upcomingEvents->push([
                                'employee_id' => $row->id,
                                'name'        => $row->display_name,
                                'kind'        => $kind,
                                'on'          => $occur->toDateString(),
                                'years'       => $kind === 'anniversary' ? max(0, $years) : null,
                            ]);
                        }
                    } catch (\Throwable $e) {
                    }
                }
            }
            $upcomingEvents = $upcomingEvents->sortBy('on')->take(6)->values();
        }

        $onboarding = null;
        if ($emp && (int) $emp->onboarding_stage_completed < 4) {
            $stages = ['Basic Details', 'Job Details', 'Work Details', 'Compensation'];
            $current = max(0, min(4, (int) $emp->onboarding_stage_completed));
            $onboarding = [
                'current_stage'  => $current,
                'total_stages'   => 4,
                'percent'        => (int) round(($current / 4) * 100),
                'next_label'     => $stages[$current] ?? null,
            ];
        }

        $compensation = null;
        if ($emp && $emp->enable_payroll) {
            $compensation = [
                'annual_salary'    => $emp->annual_salary !== null ? (float) $emp->annual_salary : null,
                'salary_frequency' => $emp->salary_frequency,
                'salary_structure' => $emp->salary_structure,
                'tax_regime'       => $emp->tax_regime,
                'effective_from'   => optional($emp->salary_effective_from)->toDateString(),
            ];
        }

        $daysSinceJoining = $emp?->date_of_joining
            ? max(0, (int) $emp->date_of_joining->diffInDays(Carbon::now()))
            : null;

        return response()->json([
            'me' => $me,
            'kpis' => [
                'my_expenses_pending'  => $myExpensesPending,
                'my_expenses_approved' => $myExpensesApproved,
                'my_expenses_rejected' => $myExpensesRejected,
                'approvals_pending'    => $approvalsPending,
                'team_size'            => $teamSize,
                'days_since_joining'   => $daysSinceJoining,
            ],
            'compensation'      => $compensation,
            'analytics'         => [
                'expense_status'   => $expenseStatus,
                'total_claimed'    => $totalClaimedAmount,
                'expense_trend'    => $expenseTrend,
                'attendance'       => $attendanceSummary,
                'leave_by_type'    => $leaveByType,
                'leave_status'     => $leaveStatus,
            ],
            'recent_expenses'   => $recentExpenses,
            'pending_approvals' => $pendingApprovals,
            'team_kind'         => $teamKind,
            'team_peers'        => $teamPeers,
            'announcements'     => $announcements,
            'upcoming_events'   => $upcomingEvents,
            'onboarding'        => $onboarding,
        ]);
    }

    private function monthlyBuckets($query, string $dateCol, ?string $sumCol = null, int $months = 6): array
    {
        $from = now()->subMonths($months - 1)->startOfMonth();
        $sum  = $sumCol ? "COALESCE(SUM({$sumCol}), 0)" : '0';

        $rows = $query
            ->where($dateCol, '>=', $from)
            ->selectRaw("to_char({$dateCol}, 'YYYY-MM') as ym, COUNT(*) as cnt, {$sum} as val")
            ->groupByRaw("to_char({$dateCol}, 'YYYY-MM')")
            ->get();

        $out = [];
        foreach ($rows as $r) $out[(string) $r->ym] = $r;
        return $out;
    }

    private function rollupExpenseStatus(?string $managerStatus, ?string $hrStatus): string
    {
        if ($managerStatus === 'rejected' || $hrStatus === 'rejected') return 'Rejected';
        if ($managerStatus === 'approved' && $hrStatus === 'approved') return 'Approved';
        return 'Pending';
    }

    private function profileCompletion(?Employee $emp): int
    {
        if (!$emp) return 0;
        $fields = [
            'first_name',
            'last_name',
            'gender',
            'date_of_birth',
            'email',
            'mobile',
            'department_id',
            'designation_id',
            'date_of_joining',
            'address_line1',
            'city',
            'country_id',
        ];
        $hit = 0;
        foreach ($fields as $f) {
            $v = $emp->{$f};
            if ($v !== null && $v !== '' && $v !== 0) $hit++;
        }
        return (int) round(($hit / count($fields)) * 100);
    }
}
