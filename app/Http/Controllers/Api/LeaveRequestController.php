<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\LeaveRequest;
use App\Models\Masters\LeaveTypes;
use App\Models\User;
use App\Notifications\LeaveRequestNotification;
use App\Support\NoticePeriodGuard;
use App\Support\OnboardingGuard;
use App\Support\ProbationGuard;
use Carbon\CarbonPeriod;
use Illuminate\Http\Request;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\Rule;

class LeaveRequestController extends Controller
{
    private const DISPLAY_TZ = 'Asia/Kolkata';

    /** Holiday rows by [group, client, branch], for this request: see holidayDatesInRange(). */
    private array $holidayRowsMemo = [];

    /* ?with_on_leave: the "on leave" list's query, built by approvals() without
       being run ('plan'), so the table's page can read its rows in the same
       round trips ($onLeaveQ); what was read is handed back to it ($onLeaveShared). */
    private ?string $onLeaveStage = null;
    private $onLeaveQ = null;
    private ?array $onLeaveShared = null;

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $employeeId = $request->integer('employee_id') ?: null;
        if (!$employeeId) {
            $own = Employee::find($user->employee_id);
            if (!$own) {
                return response()->json(['data' => []]
                    + ($request->integer('per_page') > 0 ? ['total' => 0] : []));
            }
            $employeeId = $own->id;
        }

        if ($user->user_type !== 'super_admin' && $user->client_id) {
            $targetClientId = Employee::where('id', $employeeId)->value('client_id');
            if ((int) $targetClientId !== (int) $user->client_id) {
                abort(404);
            }
        }

        $status = $request->input('status');
        $with = [
            'leaveType:id,name,short_code,type,paid_unpaid',
            'leavePlan:id,plan_name',
            'coverPerson:id,first_name,last_name,display_name',
            'approver:id,name',
        ];
        $q = LeaveRequest::query()
            ->where('employee_id', $employeeId)
            ->orderByDesc('from_date');

        /* Unpaged unless the caller asks (per_page), so this stays a drop-in
           for anything reading the whole history. */
        $perPage = (int) $request->integer('per_page');
        if ($perPage <= 0) {
            if ($status) $q->where('status', $status);

            return response()->json(['data' => $q->with($with)->get()]);
        }

        $perPage = min($perPage, 100);
        $page    = max(1, (int) $request->integer('page'));

        /* Search and sort run HERE, not in the client. The table they feed is
           now showing one page, so a client-side box would quietly search and
           sort that page alone and report it as the whole history. */
        if ($search = trim((string) $request->input('search', ''))) {
            $like = '%' . $search . '%';
            $q->where(function ($w) use ($like) {
                $w->where('status', 'ilike', $like)
                    ->orWhere('reason', 'ilike', $like)
                    ->orWhere('day_type', 'ilike', $like)
                    ->orWhereRaw('from_date::text ILIKE ?', [$like])
                    ->orWhereRaw('to_date::text ILIKE ?', [$like])
                    ->orWhereRaw("to_char(from_date, 'FMDD FMMon YYYY') ILIKE ?", [$like])
                    ->orWhereRaw("to_char(to_date, 'FMDD FMMon YYYY') ILIKE ?", [$like])
                    ->orWhereIn('leave_type_id', function ($sub) use ($like) {
                        $sub->select('id')->from('master_leave_types')
                            ->where('name', 'ilike', $like)
                            ->orWhere('short_code', 'ilike', $like);
                    })
                    ->orWhereIn('approved_by', function ($sub) use ($like) {
                        $sub->select('id')->from('users')->where('name', 'ilike', $like);
                    });
            });
        }

        /* Only the columns the table offers, matched by their column id. An id
           not in this list falls through to the default order rather than
           reaching the database. */
        $dir = strtolower((string) $request->input('dir')) === 'asc' ? 'asc' : 'desc';
        switch ((string) $request->input('sort')) {
            case 'dates':
                $q->reorder()->orderBy('from_date', $dir);
                break;
            case 'leave_type':
                $q->reorder()->orderBy(
                    \App\Models\Masters\LeaveTypes::select('name')
                        ->whereColumn('id', 'leave_requests.leave_type_id')
                        ->limit(1),
                    $dir,
                );
                break;
            case 'approver':
                $q->reorder()->orderBy(
                    \App\Models\User::select('name')
                        ->whereColumn('id', 'leave_requests.approved_by')
                        ->limit(1),
                    $dir,
                );
                break;
            case 'days':
                $q->reorder()->orderBy('days', $dir);
                break;
            case 'status':
                $q->reorder()->orderBy('status', $dir);
                break;
        }

        /* Counted BEFORE the status filter: the tab strip shows every status's
           total, so counting the filtered set would make each tab report its
           own number as the total for all of them. */
        $counts = null;
        if ($request->boolean('with_counts')) {
            $byStatus = (clone $q)->reorder()
                ->select('status', DB::raw('count(*) as n'))
                ->groupBy('status')
                ->pluck('n', 'status');
            $counts = [
                'All'       => (int) $byStatus->sum(),
                'Pending'   => (int) ($byStatus['Pending']   ?? 0),
                'Approved'  => (int) ($byStatus['Approved']  ?? 0),
                'Rejected'  => (int) ($byStatus['Rejected']  ?? 0),
                'Cancelled' => (int) ($byStatus['Cancelled'] ?? 0),
            ];
        }

        /* The pending cards above the history are a different set from the page
           below them, and an employee cannot hold an unbounded number of
           OPEN requests — so they ride along here rather than costing a second
           round trip. */
        $pending = null;
        if ($request->boolean('with_pending')) {
            $pending = LeaveRequest::query()
                ->where('employee_id', $employeeId)
                ->where('status', 'Pending')
                ->orderByDesc('from_date')
                ->limit(100)
                ->get();
        }

        /* The tab counts above are this same query grouped by status, so the
           page's total is already among them: the tab's own count, or their
           sum when no tab is chosen. Counted again only when they were not asked for. */
        if ($status) $q->where('status', $status);
        $total = isset($byStatus)
            ? (int) ($status ? ($byStatus[$status] ?? 0) : $byStatus->sum())
            : (clone $q)->reorder()->count();

        /* The page and the pending cards each loaded their four names with
           their own queries (up to eight). Both sets are loaded together. */
        $rows = $q->forPage($page, $perPage)->get();
        \App\Support\FetchTogether::eager($rows->concat($pending ?? [])->all(), $with);

        return response()->json(
            ['data' => $rows, 'total' => $total]
            + ($counts !== null  ? ['counts'  => $counts]  : [])
            + ($pending !== null ? ['pending' => $pending] : [])
        );
    }

    /**
     * Preview the chargeable leave days for a date range BEFORE submitting, so the
     * Request Leave form shows the real number (week-offs/holidays excluded, sandwich
     * added) instead of a naive calendar count. Mirrors store()'s computeLeaveDays.
     */
    public function previewDays(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'employee_id' => ['nullable', 'integer'],
            'from_date'   => ['required', 'date'],
            'to_date'     => ['required', 'date'],
            'day_type'    => ['nullable', 'in:full,first_half,second_half'],
        ]);

        $employee = !empty($data['employee_id']) ? Employee::find($data['employee_id']) : null;
        if (!$employee) $employee = Employee::find($user->employee_id);
        if (!$employee) abort(422, 'Could not resolve target employee.');

        if ($user->user_type !== 'super_admin' && $user->client_id
            && (int) $employee->client_id !== (int) $user->client_id) {
            abort(403, 'You cannot preview leave for an employee outside your tenant.');
        }

        $from = Carbon::parse($data['from_date']);
        $to   = Carbon::parse($data['to_date']);
        if ($to->lt($from)) $to = $from->copy();
        $dayType = $data['day_type'] ?? 'full';

        $days = $this->computeLeaveDays($from, $to, $dayType, $employee, null, false, true);
        $calendar = ($dayType !== 'full' && $from->isSameDay($to)) ? 0.5 : ($from->diffInDays($to) + 1);

        return response()->json(['data' => [
            'days'          => $days,
            'calendar_days' => $calendar,
            'excluded'      => round(max(0, $calendar - $days), 2),
        ]]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'employee_id' => ['nullable', 'integer', 'exists:employees,id'],
            /* For a plain id the check reads the leave type through leaveTypeOnce(),
               the row the notice-period guard reads a few lines later, instead of a
               separate exists query: the same test (a global type, or one of this
               client's, for anyone but a super admin) and the same message.
               Anything else keeps the original rule. */
            'leave_type_id' => ['required', 'integer', (is_int($request->input('leave_type_id')) || (is_string($request->input('leave_type_id')) && $request->input('leave_type_id') !== '' && strlen($request->input('leave_type_id')) <= 18 && ctype_digit($request->input('leave_type_id'))))
                ? function ($attr, $value, $fail) use ($user) {
                    $t = $this->leaveTypeOnce((int) $value);
                    $ok = $t && ($user->user_type === 'super_admin' || $t->client_id === null || ($user->client_id !== null && (int) $t->client_id === (int) $user->client_id));
                    if (!$ok) $fail('validation.exists')->translate();
                }
                : Rule::exists('master_leave_types', 'id')->where(function ($q) use ($user) {
                    if ($user->user_type === 'super_admin') return;
                    $q->whereNull('client_id')->orWhere('client_id', $user->client_id);
                })],
            'from_date' => ['required', 'date'],
            'to_date' => ['required', 'date', 'after_or_equal:from_date', 'before_or_equal:' . now()->addYear()->toDateString()],
            'day_type' => ['nullable', Rule::in(['full', 'first_half', 'second_half'])],
            'reason' => ['nullable', 'string', 'max:2000'],
            'attachment_path' => ['nullable', 'string', 'max:1024'],
            'notify' => ['nullable', 'array'],
            'notify.employee_ids' => ['nullable', 'array'],
            // Existence is checked below in one query for the whole list (the rule ran one per id).
            'notify.employee_ids.*' => ['integer'],
            'handover_required' => ['nullable', 'boolean'],
            'cover_person_id' => ['nullable', 'integer', 'exists:employees,id'],
            'handover_notes' => ['nullable', 'string', 'max:5000'],
            'critical_tasks' => ['nullable', 'string', 'max:5000'],
            'avail_on_call' => ['nullable', 'boolean'],
            'emergency_number' => ['nullable', 'string', 'max:50'],
            'avail_note' => ['nullable', 'string', 'max:2000'],
        ]);

        $employee = null;
        if (!empty($data['employee_id'])) {
            $employee = $this->employeeOnce($data['employee_id']);
        }
        if (!$employee) {
            $employee = $this->employeeOnce($user->employee_id);
        }
        if (!$employee) {
            abort(422, 'Could not resolve target employee for this leave request.');
        }

        if ($user->user_type !== 'super_admin'
            && $user->client_id
            && (int) $employee->client_id !== (int) $user->client_id) {
            abort(403, 'You cannot file leave for an employee outside your tenant.');
        }

        $isAdmin = in_array($user->user_type, ['super_admin', 'client_admin'], true);
        $isSelf  = (int) ($employee->user_id ?? 0) === (int) $user->id;
        if (!$isAdmin && !$isSelf) {
            abort(403, 'You can only raise a leave request for yourself.');
        }

        OnboardingGuard::assertComplete($employee, 'raise a leave request', $isSelf);

        ProbationGuard::assertCanRaiseLeave($employee, $isSelf);

        NoticePeriodGuard::assertLeaveAllowed(
            $employee,
            $this->leaveTypeOnce($data['leave_type_id']),
            $isSelf,
        );

        $todayStr = now(self::DISPLAY_TZ)->toDateString();
        $fromStr  = Carbon::parse($data['from_date'])->toDateString();

        if ($fromStr < $todayStr) {
            abort(422, 'You cannot apply for leave in the past. Pick a date from tomorrow onward.');
        }

        if ($employee->date_of_joining) {
            $dojStr = Carbon::parse($employee->date_of_joining)->toDateString();
            if ($fromStr < $dojStr) {
                abort(422, "You cannot apply for leave before your joining date ({$dojStr}).");
            }
        }

        $from = Carbon::parse($data['from_date']);
        $to = Carbon::parse($data['to_date']);
        $dayType = $data['day_type'] ?? 'full';

        if (!$isAdmin && $fromStr === $todayStr
            && !($dayType === 'second_half' && $from->isSameDay($to))) {
            abort(422, 'Leave for today can only be applied for the second half of the day.');
        }
        if ($dayType !== 'full' && !$from->isSameDay($to)) {
            abort(422, 'Half-day requests are only valid for a single calendar day. Please pick the same from/to date or switch day type to "Full Day".');
        }

        $overlapQuery = LeaveRequest::where('employee_id', $employee->id)
            ->whereIn('status', ['Pending', 'Approved'])
            ->where('from_date', '<=', $to->toDateString())
            ->where('to_date',   '>=', $from->toDateString());

        if ($dayType !== 'full' && $from->isSameDay($to)) {
            $opposite = $dayType === 'first_half' ? 'second_half' : 'first_half';
            $day = $from->toDateString();
            $overlapQuery->where(function ($w) use ($opposite, $day) {
                $w->where('day_type', '!=', $opposite)
                  ->orWhere('from_date', '!=', $day)
                  ->orWhere('to_date', '!=', $day);
            });
        }
        $overlap = $overlapQuery->first();
        if ($overlap) {
            abort(422, "You already have a {$overlap->status} leave request for {$overlap->from_date} → {$overlap->to_date}. Cancel it before applying for overlapping dates.");
        }

        if (!empty($data['cover_person_id'])) {
            $coverClientId = Employee::where('id', $data['cover_person_id'])->value('client_id');
            if ($coverClientId !== null && (int) $coverClientId !== (int) $employee->client_id) {
                abort(422, 'Cover person must be in the same tenant.');
            }
        }
        $notifyIds = is_array($data['notify']['employee_ids'] ?? null)
            ? array_values(array_filter(array_map('intval', $data['notify']['employee_ids']), fn($v) => $v > 0))
            : [];
        if (!empty($notifyIds)) {
            /* One read for both checks. withTrashed() matches what the exists rule accepted; the
               tenant check, as before, looks at employees that are not deleted. */
            $notifyRows = Employee::withTrashed()->whereIn('id', $notifyIds)->get(['id', 'client_id', 'deleted_at'])->keyBy('id');
            foreach (array_values($data['notify']['employee_ids']) as $i => $rawId) {
                if ((int) $rawId > 0 && !$notifyRows->has((int) $rawId)) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        "notify.employee_ids.$i" => __('validation.exists', ['attribute' => "notify.employee_ids.$i"]),
                    ]);
                }
            }
            $crossTenant = $notifyRows->contains(fn ($e) => $e->deleted_at === null && (int) $e->client_id !== (int) $employee->client_id);
            if ($crossTenant) {
                abort(422, 'Notify list contains employees outside your tenant.');
            }
        }

        $planId = DB::table('leave_plan_employees')
            ->where('employee_id', $employee->id)
            ->value('leave_plan_id');
        if (!$planId && is_numeric($employee->leave_plan)) {
            $planId = (int) $employee->leave_plan;
        }

        if (!$planId) {
            abort(422, 'You are not assigned to a leave plan yet. Please contact HR.');
        }
        $ptConfigRaw = $this->planTypeConfigOnce($planId, $data['leave_type_id']);
        if ($ptConfigRaw === null) {
            abort(422, 'The selected leave type is not part of your assigned leave plan.');
        }

        $ptConfig  = json_decode((string) $ptConfigRaw, true);
        $accrual   = (is_array($ptConfig) ? $ptConfig['accrual'] ?? [] : []);
        $unlimited = \App\Support\LeaveCarry::isUnlimitedYear((array) $accrual, \App\Support\LeaveYear::of($from));

        $leaveApp = (is_array($ptConfig) ? $ptConfig['leaveApp'] ?? [] : []);

        // A leave whose dates are ALL weekly-offs/holidays is not a leave — the
        // employee is already off — so reject it instead of charging a day
        // (QA #256/#257). This is a plain off-day scan (weekly-off + holiday),
        // deliberately NOT routed through SandwichPolicy, so sandwich stays
        // untouched: bridged off-days are charged by the sandwich branch, never
        // raised as their own request, so no legitimate leave is blocked here.
        if (!$this->hasWorkingDay($from, $to, $employee)) {
            abort(422, 'The selected date(s) are all weekly-offs or holidays — no leave is needed for days you are already off.');
        }

        $days = $this->computeLeaveDays($from, $to, $dayType, $employee, null, false, true);

        if ($dayType !== 'full' && !(bool) ($ptConfig['leaveApp']['allowHalfDay'] ?? false)) {
            abort(422, 'This leave type does not allow half-day leave.');
        }
        if (!$unlimited) {
            $quotaDays = \App\Support\LeaveCarry::quotaForYear((array) $accrual, \App\Support\LeaveYear::of($from));
            $overdraft = !empty($accrual['employeeOverdraft']['enabled'])
                ? (float) ($accrual['employeeOverdraft']['days'] ?? 0)
                : 0.0;
            // Scope to THIS leave's calendar year — the quota is per year, so a
            // leave in one year must not be charged against another year's balance.
            $usedDays = (float) LeaveRequest::query()
                ->where('employee_id', $employee->id)
                ->where('leave_type_id', $data['leave_type_id'])
                ->whereIn('status', ['Approved', 'Pending'])
                ->whereYear('from_date', \App\Support\LeaveYear::of($from))
                ->sum('days');
            // Opening carry-forward from prior years (0 when the rule is reset).
            $carryIn = \App\Support\LeaveCarry::openingFor(
                (int) $employee->id, (int) $data['leave_type_id'], \App\Support\LeaveYear::of($from),
                (string) ($ptConfig['yearEnd']['carryForward'] ?? 'reset'),
                (float) ($ptConfig['yearEnd']['carryForwardCap'] ?? 0),
                (array) $accrual,
            );
            $available = max(0.0, ($quotaDays + $overdraft + $carryIn) - $usedDays);
            if ($days > $available) {
                $fmt = fn (float $n) => rtrim(rtrim(number_format($n, 2), '0'), '.');
                abort(422, "Not enough leave balance — only {$fmt($available)} day(s) available for this leave type, but you requested {$fmt($days)}.");
            }
        }

        $maxPerMonth = is_array($leaveApp['maxPerMonth'] ?? null) ? $leaveApp['maxPerMonth'] : [];
        $monthlyCap = (float) ($maxPerMonth['days'] ?? 0);
        if (!empty($maxPerMonth['enabled']) && $monthlyCap > 0) {
            $usedThisMonth = (float) LeaveRequest::query()
                ->where('employee_id', $employee->id)
                ->where('leave_type_id', $data['leave_type_id'])
                ->whereIn('status', ['Approved', 'Pending'])
                ->whereBetween('from_date', [
                    $from->copy()->startOfMonth()->toDateString(),
                    $from->copy()->endOfMonth()->toDateString(),
                ])
                ->sum('days');
            if ($usedThisMonth + $days > $monthlyCap) {
                $fmt = fn (float $n) => rtrim(rtrim(number_format($n, 2), '0'), '.');
                $remaining = max(0.0, $monthlyCap - $usedThisMonth);
                abort(422, "Monthly limit reached — this leave type allows at most {$fmt($monthlyCap)} day(s) per month. You've already used {$fmt($usedThisMonth)} this month, so only {$fmt($remaining)} more can be applied (you requested {$fmt($days)}).");
            }
        }

        $chain = $this->snapshotApprovalChain($employee, $planId, $data['leave_type_id'], $days);
        $startLevel = $this->firstActionableLevel($chain, 1);
        $autoApproved = $startLevel > count($chain) && count($chain) > 0;

        $row = LeaveRequest::create([
            'client_id' => $employee->client_id,
            'branch_id' => $employee->branch_id,
            'employee_id' => $employee->id,
            'leave_type_id' => $data['leave_type_id'],
            'leave_plan_id' => $planId,
            'from_date' => $from->toDateString(),
            'to_date' => $to->toDateString(),
            'days' => $days,
            'day_type' => $dayType,
            'reason' => $data['reason'] ?? null,
            'attachment_path' => $data['attachment_path'] ?? null,
            'notify' => $data['notify'] ?? null,
            'handover_required' => !empty($data['handover_required']),
            'cover_person_id' => $data['cover_person_id'] ?? null,
            'handover_notes' => $data['handover_notes'] ?? null,
            'critical_tasks' => $data['critical_tasks'] ?? null,
            'avail_on_call' => !empty($data['avail_on_call']),
            'emergency_number' => $data['emergency_number'] ?? null,
            'avail_note' => $data['avail_note'] ?? null,
            'status' => $autoApproved ? 'Approved' : 'Pending',
            'approval_chain' => $chain,
            'current_approval_level' => $startLevel,
            'approved_at' => $autoApproved ? now() : null,
            'approver_comment' => $autoApproved ? 'Auto-approved — every chain level was skipped by rule' : null,
            'created_by' => $user->id,
        ]);

        $this->notifyForSubmission($row, $employee);

        if ($autoApproved) {
            $this->notifyForDecision($row, $row->approver_comment);
        }

        return response()->json(['data' => $this->withTypeAndPlan($row)], 201);
    }

    public function colleagues(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $search = trim((string) $request->input('search', ''));
        $limit = max(1, min(20, (int) $request->integer('limit', 10)));

        $q = Employee::query()
            ->with(['designation:id,name'])
            ->where('status', 'Active');

        if ($user->user_type !== 'super_admin' && $user->client_id) {
            $q->where('client_id', $user->client_id);
        }

        if ($user->user_type !== 'super_admin') {
            $branchId = $user->branch_id ?: ($request->integer('branch_id') ?: null);
            if ($branchId) {
                $q->where('branch_id', $branchId);
            }
        }

        $selfId = $request->integer('employee_id')
            ?: $user->employee_id;
        if ($selfId) {
            $q->where('id', '!=', $selfId);
        }

        if ($search !== '') {
            $like = '%' . $search . '%';
            $q->where(function ($w) use ($like) {
                $w->where('display_name', 'ilike', $like)
                  ->orWhere('first_name', 'ilike', $like)
                  ->orWhere('last_name', 'ilike', $like)
                  ->orWhere('emp_code', 'ilike', $like)
                  ->orWhere('email', 'ilike', $like);
            });
        }

        $rows = $q->orderBy('first_name')->limit($limit)->get();

        $data = $rows->map(function ($e) {
            $name = trim($e->display_name ?: trim(($e->first_name ?? '') . ' ' . ($e->last_name ?? '')));
            return [
                'id' => $e->id,
                'name' => $name,
                'emp_code' => $e->emp_code,
                'designation' => $e->designation?->name,
                'photo_url' => null,
            ];
        });

        return response()->json(['data' => $data]);
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        /* The scoped row is the row: it was read a second time just to attach
           the relations, each of which was then its own query. They are loaded
           onto it together, in one round trip. */
        $row = $this->findScopedOrFail($id, $user);

        /* ?with_approvers=1: the review modal opens with this row and its
           approver chain, two requests at the same moment (the second on a
           connection of its own over HTTP/1.1). The chain is answered here, as
           /approvers answers it for this same row, under `approvers`. The
           approvers' names are read in the relations' round trip. */
        $withApprovers = $request->boolean('with_approvers');
        $apprAlso = $withApprovers ? $this->approverNameQueries($row) : [];

        $got = \App\Support\FetchTogether::eager([$row], [
            'employee:id,emp_code,first_name,last_name,display_name,department_id,designation_id,reporting_manager_id,email',
            'employee.department:id,name',
            'employee.designation:id,name',
            'employee.reportingManager:id,first_name,last_name,display_name,email',
            'leaveType:id,name,short_code,type,paid_unpaid',
            'leavePlan:id,plan_name',
            'coverPerson:id,first_name,last_name,display_name,emp_code',
            'approver:id,name',
            'creator:id,name',
            'sandwichWaiver:id,name',
        ], $apprAlso);

        $employee = Employee::find($row->employee_id);
        $applies  = $employee && \App\Support\SandwichPolicy::appliesTo($employee);

        $sandwichDays = 0.0;
        if ($applies) {
            $from = Carbon::parse($row->from_date);
            $to   = Carbon::parse($row->to_date);
            $type = (string) ($row->day_type ?: 'full');
            $sandwichDays = $this->computeLeaveDays($from, $to, $type, $employee, $row->id, false)
                          - $this->computeLeaveDays($from, $to, $type, $employee, $row->id, true);
        }

        $res = response()->json([
            'data' => $row,
            'meta' => [
                'sandwich_applicable' => $applies,
                'sandwich_days'       => round($sandwichDays, 2),
            ],
        ]);
        if (!$withApprovers) return $res;

        // The chain's reply, built from the scoped row already read, spliced in as text.
        $request->attributes->set('leave.approvers_pre', [
            'row'       => $row,
            'employees' => collect($got['appr_employees'] ?? [])->map(fn ($r) => (object) $r)->keyBy('id'),
            'users'     => collect($got['appr_users'] ?? [])->map(fn ($r) => (object) $r)->keyBy('id'),
        ]);
        $side = $this->approvers($request, $id);
        $own  = (string) $res->getContent();
        $list = (string) $side->getContent();
        if ($side->getStatusCode() !== 200 || !str_ends_with($own, '}') || !str_starts_with($list, '{')) return $res;

        return $res->setJson(substr($own, 0, -1) . ',"approvers":' . $list . '}');
    }

    /**
     * What approvers() reads for a row's chain: the named employees and users,
     * the columns its reply takes from them. For show()'s relations round trip.
     */
    private function approverNameQueries(LeaveRequest $row): array
    {
        $chain = $row->approval_chain ?? [];
        $out = [];
        $employeeIds = collect($chain)->pluck('approver_employee_id')->filter()->unique()->all();
        if ($employeeIds) {
            $out['appr_employees'] = Employee::query()->whereIn('id', $employeeIds)
                ->select(['id', 'first_name', 'last_name', 'display_name', 'email']);
        }
        $userIds = collect($chain)->pluck('approver_user_id')->filter()->unique()->all();
        if ($userIds) {
            $out['appr_users'] = \App\Models\User::query()->whereIn('id', $userIds)->select(['id', 'name', 'email']);
        }

        return $out;
    }

    /**
     * A date typed into the search box, as 'Y-m-d', or null when the term is
     * not a date. Accepts what the Date Range column shows (08-Dec-2026) as
     * well as the forms people type by hand. (#145)
     */
    private function searchAsDate(string $term): ?string
    {
        $term = trim($term);
        if ($term === '') return null;

        foreach (['Y-m-d', 'Y/m/d', 'd-m-Y', 'd/m/Y', 'd-M-Y', 'd M Y', 'd-F-Y', 'd F Y'] as $format) {
            // '!' zeroes the unparsed fields, so today's clock cannot leak in.
            $parsed = \DateTime::createFromFormat('!' . $format, $term);
            $errors = \DateTime::getLastErrors() ?: ['warning_count' => 0, 'error_count' => 0];
            if ($parsed !== false && !$errors['warning_count'] && !$errors['error_count']) {
                return $parsed->format('Y-m-d');
            }
        }
        return null;
    }

    /** "1", "1.5", "1 day", "2 days" or "half day" as a day count, else null. */
    private function searchAsDays(string $term): ?float
    {
        $term = strtolower(trim($term));
        if (preg_match('/^half(?:\s+day)?$/', $term)) return 0.5;
        if (preg_match('/^(\d+(?:\.\d+)?)\s*(?:days?)?$/', $term, $m)) return (float) $m[1];
        return null;
    }

    public function approvals(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        /* ?with_on_leave=YYYY-MM-DD: the HR Leave page opens with its table and
           its "on leave today" panel, two requests at the same moment (the
           second one on a connection of its own over HTTP/1.1). The reply
           carries, under `on_leave`, exactly what
           ?status=Approved&on_leave_on=<date> answers for the same user and
           branch, next to the table's own reply, which is unchanged. */
        $onLeaveOn = (string) $request->query('with_on_leave', '');
        if ($onLeaveOn !== '') {
            $sub = function (array $q) use ($request): Request {
                $r = Request::create($request->getPathInfo(), 'GET', $q);
                $r->setUserResolver($request->getUserResolver());
                return $r;
            };
            $query = $request->query();
            unset($query['with_on_leave']);
            $sideQuery = ['status' => 'Approved', 'on_leave_on' => $onLeaveOn];
            if ($request->query('branch_id') !== null) $sideQuery['branch_id'] = $request->query('branch_id');
            $validDate = (bool) preg_match('/^\d{4}-\d{2}-\d{2}$/', $onLeaveOn);

            /* The side list's query, built only (nothing is read): the table's
               page reads its rows and their relations in its own round trips.
               If anything stops that, each part reads for itself, as before. */
            if ($validDate) {
                $this->onLeaveStage = 'plan';
                try { $this->approvals($sub($sideQuery)); } catch (\Throwable $e) { $this->onLeaveQ = null; }
                finally { $this->onLeaveStage = null; }
            }
            try {
                $main = $this->approvals($sub($query));
            } finally {
                $this->onLeaveQ = null;
            }
            if (!$validDate || $main->getStatusCode() !== 200) { $this->onLeaveShared = null; return $main; }

            try {
                $side = $this->approvals($sub($sideQuery));
            } finally {
                $this->onLeaveShared = null;
            }

            // Spliced into the reply's own text, so neither part is decoded and re-encoded.
            $own = (string) $main->getContent();
            $list = (string) $side->getContent();
            if ($side->getStatusCode() !== 200 || !str_starts_with($own, '{') || !str_ends_with($own, '}') || !str_starts_with($list, '{')) return $main;

            return (new \Illuminate\Http\JsonResponse(null, 200))
                ->setJson(substr($own, 0, -1) . ($own === '{}' ? '' : ',') . '"on_leave":' . $list . '}');
        }

        $status = $request->input('status', 'Pending');
        $q = LeaveRequest::query()
            ->with([
                'employee:id,emp_code,first_name,last_name,display_name,department_id,reporting_manager_id,reporting_manager_user_id,branch_id,client_id',
                'employee.department:id,name',
                'employee.photoDocument:id,employee_id,document_key,file_path',
                'employee.reportingManager:id,first_name,middle_name,last_name,display_name',
                'employee.reportingManager.photoDocument:id,employee_id,document_key,file_path',
                'employee.reportingManagerUser:id,name',
                'leaveType:id,name,short_code,type,paid_unpaid',
            ])
            ->orderByDesc('created_at');

        $isAdminScope = $user->user_type === 'branch_user';
        $myEmployeeId = null;
        if (!$isAdminScope) {
            $myEmployeeId = $user->employee_id;
            if (!$myEmployeeId && !in_array($user->user_type, ['client_admin', 'client_user'], true)) {
                return response()->json(['data' => []]);
            }
            $uid  = (int) $user->id;
            $eid  = (int) $myEmployeeId;
            $q->where(function ($w) use ($myEmployeeId, $user, $uid, $eid) {
                if ($myEmployeeId) {
                    $w->where('employee_id', $myEmployeeId)
                      ->orWhereIn('employee_id', function ($sub) use ($myEmployeeId) {
                        $sub->select('id')->from('employees')->where('reporting_manager_id', $myEmployeeId);
                    });
                }
                $w->orWhere('approved_by', $user->id)
                  ->orWhere(function ($w2) use ($uid) {
                      $w2->where('approval_chain', 'ilike', '%"approver_user_id":' . $uid . ',%')
                         ->orWhere('approval_chain', 'ilike', '%"approver_user_id":' . $uid . '}%')
                         ->orWhere('approval_chain', 'ilike', '%"approver_user_id": ' . $uid . ',%')
                         ->orWhere('approval_chain', 'ilike', '%"approver_user_id": ' . $uid . '}%');
                  });
                if ($eid) {
                    $w->orWhere(function ($w2) use ($eid) {
                        $w2->where('approval_chain', 'ilike', '%"approver_employee_id":' . $eid . ',%')
                           ->orWhere('approval_chain', 'ilike', '%"approver_employee_id":' . $eid . '}%')
                           ->orWhere('approval_chain', 'ilike', '%"approver_employee_id": ' . $eid . ',%')
                           ->orWhere('approval_chain', 'ilike', '%"approver_employee_id": ' . $eid . '}%');
                    });
                }
            });
            if ($user->client_id) {
                $q->where('client_id', $user->client_id);
            }
        } elseif ($user->client_id) {
            $q->where('client_id', $user->client_id);
        }

        $branchId = $request->integer('branch_id') ?: null;
        if ($user->user_type === 'branch_user' && $user->branch_id) {
            $branchId = (int) $user->branch_id;
        }
        if ($branchId) {
            $q->where('branch_id', $branchId);
        }
        if ($search = trim((string) $request->input('search', ''))) {
            // Wildcards are literal: a typed '%' used to match every row.
            $like    = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\%', '\_'], $search) . '%';
            $onDate  = $this->searchAsDate($search);
            $forDays = $this->searchAsDays($search);

            $q->where(function ($w) use ($like, $onDate, $forDays) {
                $w->whereIn('employee_id', function ($sub) use ($like) {
                    $sub->select('id')->from('employees')
                        ->where(function ($x) use ($like) {
                            $x->where('first_name', 'ilike', $like)
                              ->orWhere('last_name', 'ilike', $like)
                              ->orWhere('display_name', 'ilike', $like)
                              ->orWhere('emp_code', 'ilike', $like);
                        });
                });
                // The box has always promised "type"; now it delivers it. (#145)
                $w->orWhereIn('leave_type_id', function ($sub) use ($like) {
                    $sub->select('id')->from('master_leave_types')
                        ->where('name', 'ilike', $like);
                });
                /* A typed date finds whoever was away ON it, not only a row
                   whose from_date equals it - the Date Range column is a
                   span, so that is what the user is pointing at. (#145) */
                if ($onDate !== null) {
                    $w->orWhere(function ($d) use ($onDate) {
                        $d->whereDate('from_date', '<=', $onDate)
                          ->whereDate('to_date', '>=', $onDate);
                    });
                }
                // "1 day" / "2 days" / "0.5" - the Duration column's wording. (#145)
                if ($forDays !== null) {
                    $w->orWhere('days', $forDays);
                }
                /* Status and Requested On are columns on this table too, and
                   the box searched neither — typing "Pending", the plainest
                   thing to look for on an approvals screen, found nothing.
                   (#145, second pass) */
                $w->orWhere('status', 'ilike', $like);
                if ($onDate !== null) {
                    $w->orWhereDate('created_at', $onDate);
                }
                // The Requested On cell reads "14 Dec 2026", so match that too.
                $w->orWhereRaw("to_char(created_at, 'FMDD FMMon YYYY') ILIKE ?", [$like]);
            });
        }

        if ($lt = trim((string) $request->input('leave_type', ''))) {
            $q->whereHas('leaveType', fn ($t) => $t->where('name', $lt));
        }
        if ($dept = trim((string) $request->input('department', ''))) {
            $q->whereHas('employee.department', fn ($d) => $d->where('name', $dept));
        }
        if ($pay = trim((string) $request->input('payroll', ''))) {
            $isUnpaid = fn ($t) => $t->where(fn ($w) => $w
                ->where('paid_unpaid', 'Unpaid')->orWhere('type', 'Unpaid Leave'));
            $isPaid = fn ($t) => $t->where(fn ($w) => $w
                ->where('paid_unpaid', '!=', 'Unpaid')->orWhereNull('paid_unpaid'))
                ->where(fn ($w) => $w->where('type', '!=', 'Unpaid Leave')->orWhereNull('type'));
            $q->whereHas('leaveType', $pay === 'Unpaid' ? $isUnpaid : $isPaid);
        }

        if ($onDate = trim((string) $request->input('on_leave_on', ''))) {
            $q->whereDate('from_date', '<=', $onDate)
              ->whereDate('to_date', '>=', $onDate);
        }

        $counts = null;
        $countsQ = ($request->boolean('with_counts') && $isAdminScope)
            ? (clone $q)->reorder()->select('status', DB::raw('count(*) as n'))->groupBy('status')
            : null;
        $countsOf = fn ($byStatus) => [
            'All'       => (int) $byStatus->sum(),
            'Pending'   => (int) ($byStatus['Pending']   ?? 0),
            'Approved'  => (int) ($byStatus['Approved']  ?? 0),
            'Rejected'  => (int) ($byStatus['Rejected']  ?? 0),
            'Cancelled' => (int) ($byStatus['Cancelled'] ?? 0),
        ];
        // A page with counts reads them with the page's names, below.
        if ($countsQ !== null && !$request->filled('per_page')) {
            $byStatus = $countsQ->pluck('n', 'status');
            $counts = $countsOf($byStatus);
        }

        // The per-tab counts are computed by PHP-filtering a second fetch of the
        // whole set. That fetch only needs status + the one employee column
        // visibleToViewer reads — not the display relations (department, photos,
        // leave type, manager user), which were a wasted ~6 queries on every
        // approver's list (QA 267-269).
        $countQuery = ($request->boolean('with_counts') && !$isAdminScope)
            ? (clone $q)->reorder()->setEagerLoads([])->with('employee:id,reporting_manager_id')
            : null;

        $unfilteredQ = clone $q;
        if ($status && $status !== 'All') {
            $q->where('status', $status);
        }

        $perPage = $request->filled('per_page')
            ? min(200, max(1, (int) $request->input('per_page')))
            : null;
        $page = max(1, (int) $request->input('page', 1));

        $visibleToViewer = function (LeaveRequest $row) use ($user, $myEmployeeId) {
            if ((int) $row->employee_id === (int) $myEmployeeId) return true;
            $chain = is_array($row->approval_chain) ? $row->approval_chain : [];
            if ($row->status === 'Pending') {
                $idx = max(0, ((int) ($row->current_approval_level ?? 1)) - 1);
                return $this->canActOnLevel($user, $chain, $idx, $row);
            }
            foreach (array_keys($chain) as $i) {
                if ($this->canActOnLevel($user, $chain, $i, $row)) return true;
            }
            return (int) $row->approved_by === (int) $user->id;
        };

        /* The relations of a page (employee, department, photos, manager, leave
           type) were one query each; FetchTogether loads each level of them in
           one round trip. */
        $rmPre = null;
        $viewerFiltered = false;
        if ($perPage && !$isAdminScope) {
            /* An approver's page: which rows they may see is decided in PHP, so
               every matching row was read with all its display relations, and
               the whole set read again for the tab counts. Now the set is read
               once with only what visibleToViewer() looks at (the employee's
               reporting manager comes along as a column), the counts and this
               tab's page are taken from it, and only the page's rows are read
               in full, the way the HR page is. Same rows, order, total, counts. */
            $withCounts = $request->boolean('with_counts');
            $light = ($withCounts ? (clone $unfilteredQ) : (clone $q))
                ->setEagerLoads([])
                ->select([
                    'leave_requests.id', 'leave_requests.employee_id', 'leave_requests.status',
                    'leave_requests.approval_chain', 'leave_requests.current_approval_level',
                    'leave_requests.approved_by',
                ])
                ->addSelect(['viewer_rm_id' => Employee::query()->select('reporting_manager_id')
                    ->whereColumn('employees.id', 'leave_requests.employee_id')->limit(1)])
                ->get()
                ->each(function (LeaveRequest $r) {
                    /* visibleToViewer() reads only the employee's reporting_manager_id;
                       a missing (or deleted) employee reads as no manager, as before. */
                    $e = new Employee();
                    $e->setRawAttributes(['id' => $r->employee_id, 'reporting_manager_id' => $r->viewer_rm_id], true);
                    $r->setRelation('employee', $e);
                })
                ->filter($visibleToViewer)->values();

            if ($withCounts) {
                $byStatus = $light->countBy(fn (LeaveRequest $r) => (string) $r->status);
                $counts = [
                    'All'       => $light->count(),
                    'Pending'   => (int) ($byStatus['Pending']   ?? 0),
                    'Approved'  => (int) ($byStatus['Approved']  ?? 0),
                    'Rejected'  => (int) ($byStatus['Rejected']  ?? 0),
                    'Cancelled' => (int) ($byStatus['Cancelled'] ?? 0),
                ];
                if ($status && $status !== 'All') {
                    $light = $light->filter(fn (LeaveRequest $r) => (string) $r->status === (string) $status)->values();
                }
            }

            $total   = $light->count();
            $pageIds = $light->slice(($page - 1) * $perPage, $perPage)->pluck('id')->all();
            $rows    = collect();
            if ($pageIds) {
                $pageQ = LeaveRequest::query()->with($q->getEagerLoads())->whereIn('id', $pageIds);
                [$rows, , $rmPre] = $this->approvalsPageTogether($pageQ, null);
                $at   = array_flip($pageIds);
                $rows = $rows->sortBy(fn (LeaveRequest $r) => $at[$r->id])->values();
            }
            $viewerFiltered = true;
        } elseif ($perPage && $isAdminScope && $countsQ !== null) {
            /* The HR list with its tab counts: the page, then its names with the
               counts, then the next level of names with everything the
               "RM unavailable" flag reads: three round trips instead of seven.
               This tab's total is the count for its status, or the sum of them. */
            [$rows, $byStatus, $rmPre] = $this->approvalsPageTogether($q->forPage($page, $perPage), $countsQ);
            $counts = $countsOf($byStatus);
            $total  = ($status && $status !== 'All') ? (int) ($byStatus[$status] ?? 0) : $counts['All'];
        } elseif ($perPage && $isAdminScope) {
            /* The tab totals above were counted under these same filters, so
               this tab's total is already known: the count for its status, or
               the sum of them all. It was asked of the table a second time. */
            $total = $counts === null
                ? (clone $q)->count()
                : (($status && $status !== 'All') ? (int) ($byStatus[$status] ?? 0) : $counts['All']);
            $rows  = \App\Support\FetchTogether::get($q->forPage($page, $perPage));
        } else {
            if ($this->onLeaveStage === 'plan') {
                // ?with_on_leave: only the query is wanted, see approvals() above.
                $this->onLeaveQ = clone $q;
                return response()->json([]);
            }
            if ($this->onLeaveShared !== null) {
                // ?with_on_leave: read with the table's page, with the same relations.
                [$rows, $rmPre] = $this->onLeaveShared;
                $this->onLeaveShared = null;
            } else {
                $rows = \App\Support\FetchTogether::get($q);
            }
            $total = null;
        }

        if (!$isAdminScope && !$viewerFiltered) {
            $rows = $rows->filter($visibleToViewer)->values();
        }

        if ($total === null) {
            if ($request->boolean('with_counts') && $counts === null) {
                $countRows = $countQuery
                    ? $countQuery->get()->filter($visibleToViewer)->values()
                    : $rows;
                $byStatus = $countRows->countBy(fn (LeaveRequest $r) => (string) $r->status);
                $counts = [
                    'All'       => $countRows->count(),
                    'Pending'   => (int) ($byStatus['Pending']   ?? 0),
                    'Approved'  => (int) ($byStatus['Approved']  ?? 0),
                    'Rejected'  => (int) ($byStatus['Rejected']  ?? 0),
                    'Cancelled' => (int) ($byStatus['Cancelled'] ?? 0),
                ];
            }

            $total = $rows->count();
            if ($perPage) {
                $rows = $rows->slice(($page - 1) * $perPage, $perPage)->values();
            }
        }

        $isHrScope = in_array($user->user_type, ['client_admin', 'branch_user'], true);
        $rmAway = $this->rmUnavailableMap($rows, $rmPre);
        $rows->each(function (LeaveRequest $row) use ($user, $isHrScope, $rmAway) {
            $chain = is_array($row->approval_chain) ? $row->approval_chain : [];
            $idx = max(0, ((int) ($row->current_approval_level ?? 1)) - 1);
            $away = (bool) ($rmAway[$row->id] ?? false);

            $row->rm_unavailable = $away;

            $row->can_act_now = $row->status === 'Pending'
                && ($this->canActOnLevel($user, $chain, $idx, $row) || $isHrScope);
        });

        return response()->json(array_filter([
            'data'     => $rows,
            'total'    => $total,
            'page'     => $perPage ? $page : 1,
            'per_page' => $perPage ?? $total,
            'counts'   => $counts,
        ], fn ($v) => $v !== null));
    }

    public function approve(Request $request, int $id)
    {
        return $this->setStatus($request, $id, 'Approved');
    }

    public function reject(Request $request, int $id)
    {
        return $this->setStatus($request, $id, 'Rejected');
    }

    public function hrView(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row = $this->findScopedOrFail($id, $user);

        $isHr = in_array($user->user_type, ['super_admin', 'client_admin', 'branch_user'], true);
        if ($isHr && $row->hr_viewed_at === null) {
            $row->hr_viewed_at = now();
            $row->hr_viewed_by = $user->id;
            $row->save();
        }

        return response()->json(['data' => $row]);
    }

    public function sandwichWaiver(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        if (!in_array($user->user_type, ['super_admin', 'client_admin', 'branch_user'], true)) {
            abort(403, 'Only HR or an administrator can waive the sandwich policy.');
        }

        $data = $request->validate([
            'waived' => 'required|boolean',
            'reason' => 'nullable|string|max:255',
        ]);

        $row = $this->findScopedOrFail($id, $user);
        $employee = Employee::find($row->employee_id);
        if (!$employee) abort(422, 'Leave has no employee on file.');

        if (!\App\Support\SandwichPolicy::appliesTo($employee)) {
            abort(422, "This employee's branch does not run the sandwich leave policy.");
        }

        $waived = (bool) $data['waived'];

        $response = DB::transaction(function () use ($row, $employee, $waived, $data, $user) {
            $before = (float) $row->days;

            $row->days = $this->computeLeaveDays(
                Carbon::parse($row->from_date),
                Carbon::parse($row->to_date),
                (string) ($row->day_type ?: 'full'),
                $employee,
                $row->id,
                $waived,
                true,
            );

            $row->sandwich_waived         = $waived;
            $row->sandwich_waived_by      = $waived ? $user->id : null;
            $row->sandwich_waived_at      = $waived ? now() : null;
            $row->sandwich_waiver_reason  = $waived ? ($data['reason'] ?? null) : null;
            $row->save();

            return response()->json([
                'data'         => $row->fresh(),
                'days_before'  => $before,
                'days_after'   => (float) $row->days,
                'message'      => $waived
                    ? 'Sandwich policy waived — leave re-sized to ' . (float) $row->days . ' day(s).'
                    : 'Sandwich policy re-applied — leave re-sized to ' . (float) $row->days . ' day(s).',
            ]);
        });

        $this->propagateToPayroll($row->employee_id);

        return $response;
    }

    public function cancel(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row = $this->findScopedOrFail($id, $user);
        $isOwner = Employee::where('id', $row->employee_id)->where('user_id', $user->id)->exists();
        if (!$isOwner && !in_array($user->user_type, ['super_admin', 'client_admin', 'branch_user'], true)) {
            abort(403, 'You can only cancel your own leave requests.');
        }
        if ($row->status !== 'Pending') {
            abort(422, 'Only Pending requests can be cancelled.');
        }
        $row->status = 'Cancelled';
        $row->save();

        $revertedDays = NoticePeriodGuard::revertExtension($row, $this->employeeOnce($row->employee_id));

        $this->notifyForCancellation($row);

        /* Payroll reads Approved leaves only, and only a Pending one can be cancelled, so the
           recompute changes nothing, unless the cancel moved the last working day back. */
        if ($revertedDays > 0) $this->propagateToPayroll($row->employee_id);

        return response()->json(['data' => $row]);
    }

    private function setStatus(Request $request, int $id, string $next)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row = $this->findScopedOrFail($id, $user);
        if ($row->status !== 'Pending') {
            abort(422, "Leave request is already {$row->status}.");
        }
        $data = $request->validate([
            'comment' => ['nullable', 'string'],
        ]);

        $chain = $row->approval_chain ?? [];
        $level = max(1, (int) ($row->current_approval_level ?? 1));
        $isSuperOverride = $user->user_type === 'super_admin';
        $isApproverForLevel = $this->canActOnLevel($user, $chain, $level - 1, $row);
        $isHr = in_array($user->user_type, ['client_admin', 'branch_user'], true);
        if (!$isApproverForLevel && !$isSuperOverride && !$isHr) {
            abort(403, 'You cannot act on this leave request yet — it is awaiting approval from the reporting manager.');
        }

        $ownEmployeeId = (int) ($user->employee_id ?? 0);
        if ($next === 'Approved' && $ownEmployeeId && (int) $row->employee_id === $ownEmployeeId) {
            abort(403, 'You cannot approve your own leave request.');
        }

        if (isset($chain[$level - 1])) {
            $chain[$level - 1]['status'] = $next;
            $chain[$level - 1]['acted_by'] = $user->id;
            $chain[$level - 1]['acted_at'] = now()->toISOString();
            $chain[$level - 1]['comment'] = $data['comment'] ?? null;
        }
        $row->approval_chain = $chain;

        if ($next === 'Rejected') {
            for ($i = $level; $i < count($chain); $i++) {
                $st = $chain[$i]['status'] ?? 'Pending';
                if (!in_array($st, ['Approved', 'Rejected'], true)) {
                    $chain[$i]['status'] = 'Skipped';
                }
            }
            $row->approval_chain = $chain;
            $row->status = 'Rejected';
            $row->approved_by = $user->id;
            $row->approved_at = now();
            $row->approver_comment = $data['comment'] ?? null;
        } else {
            $nextLevel = $this->firstActionableLevel($chain, $level + 1);
            if ($nextLevel > count($chain)) {
                $row->status = 'Approved';
                $row->approved_by = $user->id;
                $row->approved_at = now();
                $row->approver_comment = $data['comment'] ?? null;
            } else {
                $row->current_approval_level = $nextLevel;
            }
        }
        $row->save();

        $noticeDays = 0;
        if ($row->status === 'Approved') {
            $noticeDays = NoticePeriodGuard::applyExtension($row, Employee::find($row->employee_id));
        }

        $this->notifyForDecision($row, $data['comment'] ?? null);

        /* Payroll reads Approved leaves only. A reject moves a Pending request (never counted) to
           Rejected (never counted), so the recompute changed nothing; it runs for approvals only. */
        if ($row->status === 'Approved') {
            $this->propagateToPayroll($row->employee_id);
        }

        $res = response()->json([
            'data' => $row->fresh(['leaveType:id,name,short_code']),
            'notice_extension' => $noticeDays > 0 ? [
                'days'             => $noticeDays,
                'last_working_day' => NoticePeriodGuard::lastWorkingDayLabel(Employee::find($row->employee_id)),
            ] : null,
        ]);

        return $this->withApprovalsList($request, $res);
    }

    /**
     * ?with_list=1 on approve / reject: the approvals screen reloads its table
     * the moment the decision lands, a request of its own. That page is read
     * here, after the decision, as GET /leave-requests/approvals answers it for
     * the list_* parameters (status, search, page, per_page, with_counts,
     * branch_id), and spliced into the reply under `list`. The decision's own
     * reply is unchanged; without the flag nothing is added.
     */
    private function withApprovalsList(Request $request, $res)
    {
        if (!$request->boolean('with_list') || $res->getStatusCode() !== 200) return $res;

        $q = [];
        foreach (['status', 'search', 'page', 'per_page', 'with_counts', 'branch_id'] as $k) {
            $v = $request->input('list_' . $k);
            if ($v !== null && $v !== '') $q[$k] = $v;
        }
        $sub = Request::create('/api/leave-requests/approvals', 'GET', $q);
        $sub->setUserResolver($request->getUserResolver());
        try {
            $list = $this->approvals($sub);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException | \Illuminate\Validation\ValidationException $e) {
            return $res;
        }

        $own  = (string) $res->getContent();
        $side = (string) $list->getContent();
        if ($list->getStatusCode() !== 200 || !str_ends_with($own, '}') || !str_starts_with($side, '{')) return $res;

        return $res->setJson(substr($own, 0, -1) . ',"list":' . $side . '}');
    }

    private function propagateToPayroll(?int $employeeId): void
    {
        if (!$employeeId) return;
        try {
            app(\App\Services\PayrollService::class)->recomputeEmployeePayslips((int) $employeeId);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Leave→payroll propagation failed', [
                'employee_id' => $employeeId,
                'error'       => $e->getMessage(),
            ]);
        }
    }

    public function approvers(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        // show()'s with_approvers hands over the scoped row and the names it read (never client input).
        $pre = $request->attributes->get('leave.approvers_pre');
        $row = $pre['row'] ?? $this->findScopedOrFail($id, $user);
        $chain = $row->approval_chain ?? [];

        if ($pre !== null) {
            $employees = $pre['employees'];
            $users     = $pre['users'];
        } else {
            $employeeIds = collect($chain)->pluck('approver_employee_id')->filter()->unique()->all();
            // A chain names its approvers by employee or by user, rarely both: an
            // empty list was still sent to the database as a query that matches nothing.
            $employees = $employeeIds
                ? Employee::with('user:id,name,email')->whereIn('id', $employeeIds)->get()->keyBy('id')
                : Employee::query()->getModel()->newCollection();
            $userIds = collect($chain)->pluck('approver_user_id')->filter()->unique()->all();
            $users = $userIds
                ? \App\Models\User::whereIn('id', $userIds)->get(['id', 'name', 'email'])->keyBy('id')
                : (new \App\Models\User)->newCollection();
        }

        $out = [];
        foreach ($chain as $i => $entry) {
            $empId = $entry['approver_employee_id'] ?? null;
            $emp = $empId ? ($employees[$empId] ?? null) : null;
            $uId = $entry['approver_user_id'] ?? null;
            $u = $uId ? ($users[$uId] ?? null) : null;
            $name = $emp
                ? trim($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? '')))
                : ($u ? trim((string) $u->name) : ($entry['approver_label'] ?? 'Unassigned'));
            $out[] = [
                'level' => $entry['level'] ?? ($i + 1),
                'role' => $entry['approver_role'] ?? ucfirst(str_replace('_', ' ', $entry['approver_kind'] ?? 'Approver')),
                'kind' => $entry['approver_kind'] ?? 'reporting_manager',
                'employee_id' => $empId,
                'name' => $name,
                'email' => $emp?->email ?? $u?->email,
                'status' => $entry['status'] ?? 'Pending',
                'acted_at' => $entry['acted_at'] ?? null,
                'comment' => $entry['comment'] ?? null,
                'is_current' => ($i + 1) === (int) ($row->current_approval_level ?? 1)
                                && $row->status === 'Pending',
            ];
        }

        if (empty($out)) {
            $employee = Employee::find($row->employee_id);
            if ($employee && $employee->reporting_manager_id) {
                $rm = Employee::find($employee->reporting_manager_id);
                if ($rm) {
                    $out[] = [
                        'level' => 1,
                        'role' => 'Reporting Manager',
                        'kind' => 'reporting_manager',
                        'employee_id' => $rm->id,
                        'name' => trim($rm->display_name ?: trim(($rm->first_name ?? '') . ' ' . ($rm->last_name ?? ''))),
                        'email' => $rm->email,
                        'status' => 'Pending',
                        'acted_at' => null,
                        'comment' => null,
                        'is_current' => true,
                    ];
                }
            }
        }

        return response()->json(['data' => $out]);
    }

    private function snapshotApprovalChain(Employee $employee, ?int $planId, int $leaveTypeId, float $days = 0): array
    {
        $rawChain = null;
        if ($planId) {
            $pivot = $this->planTypeConfigOnce($planId, $leaveTypeId);
            if ($pivot) {
                $cfg = is_string($pivot) ? json_decode($pivot, true) : $pivot;
                $approval = $cfg['approval'] ?? null;
                if (is_array($approval['chain'] ?? null) && count($approval['chain']) > 0) {
                    $rawChain = $approval['chain'];
                } elseif (!empty($approval['required']) && !empty($approval['approverRole'])) {
                    $rawChain = [['approver_kind' => 'role', 'approver_role' => $approval['approverRole']]];
                }
            }
        }
        if ($rawChain === null) {
            $rawChain = [
                ['approver_kind' => 'reporting_manager'],
            ];
        }

        $rawChain = array_values(array_filter($rawChain, function ($r) {
            $kind = $r['approver_kind'] ?? ($r['kind'] ?? null);
            $role = strtolower((string) ($r['approver_role'] ?? ($r['role'] ?? '')));
            return !($kind === 'role' && $role === 'hr');
        }));
        if (empty($rawChain)) {
            $rawChain = [['approver_kind' => 'reporting_manager']];
        }

        $chain = [];
        foreach ($rawChain as $i => $r) {
            $kind = $r['approver_kind'] ?? ($r['kind'] ?? 'reporting_manager');
            $role = $r['approver_role'] ?? ($r['role'] ?? null);
            $userId = $r['approver_user_id'] ?? ($r['user_id'] ?? null);
            $empIdOverride = $r['approver_employee_id'] ?? ($r['employee_id'] ?? null);

            $resolvedEmpId = $empIdOverride;
            $resolvedUserId = $userId;
            if (!$resolvedEmpId && $kind === 'reporting_manager') {
                $resolvedEmpId = $employee->reporting_manager_id;
                if (!$resolvedEmpId && !$resolvedUserId) {
                    $resolvedUserId = $employee->reporting_manager_user_id;
                }
            }

            // Same question as an exists() on the table, and the row is the one the
            // approver lookup reads next.
            $resolvedExists = $resolvedEmpId
                ? $this->employeeOnce($resolvedEmpId) !== null
                : true;

            $skipIf = $r['skip_if'] ?? null;
            $shouldSkip = $this->evaluateSkipRule($skipIf, ['days' => $days]);
            $skipReason = $shouldSkip ? 'Auto-skipped by rule' : null;

            $loopsToSelf = false;
            if (!$shouldSkip) {
                if ($kind === 'reporting_manager'
                    && $resolvedEmpId
                    && (int) $resolvedEmpId === (int) $employee->id
                ) {
                    $loopsToSelf = true;
                } elseif ($kind === 'role'
                    && strtolower((string) $role) === 'reporting_manager'
                    && $employee->reporting_manager_id
                    && (int) $employee->reporting_manager_id === (int) $employee->id
                ) {
                    $loopsToSelf = true;
                } elseif ($empIdOverride
                    && (int) $empIdOverride === (int) $employee->id
                ) {
                    $loopsToSelf = true;
                } elseif ($resolvedUserId
                    && (int) $resolvedUserId === (int) ($employee->user_id ?? 0)
                ) {
                    $loopsToSelf = true;
                }
            }
            if ($loopsToSelf) {
                $shouldSkip = true;
                $skipReason = 'Auto-skipped — approver resolves to the requester (self-loop)';
            } elseif (!$shouldSkip
                && $resolvedEmpId
                && !$resolvedExists
            ) {
                if ($kind === 'reporting_manager') {
                    $skipReason = 'Reporting manager unavailable — awaiting HR review';
                } else {
                    $shouldSkip = true;
                    $skipReason = "Auto-skipped — approver employee #{$resolvedEmpId} no longer exists";
                }
            }

            $chain[] = [
                'level' => $i + 1,
                'approver_kind' => $kind,
                'approver_role' => $role,
                'approver_user_id' => $resolvedUserId,
                'approver_employee_id' => $resolvedEmpId,
                'approver_label' => $r['label'] ?? null,
                'skip_if' => $skipIf,
                'status' => $shouldSkip ? 'Skipped' : 'Pending',
                'acted_by' => null,
                'acted_at' => null,
                'comment' => $skipReason,
            ];
        }
        return $chain;
    }

    private function evaluateSkipRule(mixed $rule, array $ctx): bool
    {
        if (!is_array($rule) || empty($rule)) return false;
        $days = (float) ($ctx['days'] ?? 0);
        if (array_key_exists('days_lt', $rule)  && $days < (float) $rule['days_lt'])  return true;
        if (array_key_exists('days_lte', $rule) && $days <= (float) $rule['days_lte']) return true;
        if (array_key_exists('days_gt', $rule)  && $days > (float) $rule['days_gt'])  return true;
        if (array_key_exists('days_gte', $rule) && $days >= (float) $rule['days_gte']) return true;
        return false;
    }

    private function firstActionableLevel(array $chain, int $start): int
    {
        $i = max(1, $start);
        while ($i <= count($chain)) {
            $status = $chain[$i - 1]['status'] ?? 'Pending';
            if ($status === 'Pending') return $i;
            $i++;
        }
        return count($chain) + 1;
    }

    /**
     * The row's employee, taken from the eager load when it is there.
     *
     * canActOnLevel() runs once per row of the approvals list and used to call
     * Employee::find() each time - 18 rows, 18 full employee reads - while the
     * list query had already loaded the relation. Only reporting_manager_id is
     * read here, and that column is in the eager-loaded select.
     */
    /*
     * Read once per request.
     *
     * Filing one leave read the employee three times, the reporting manager
     * twice, the manager's login twice and the plan's config for the leave
     * type twice: the save, the approver lookup, the notification recipients
     * and the manager-away check each asked again. Nothing in a leave request
     * writes to employees, users or the plan config, so the first answer is the
     * one every later step would get. Kept in RequestMemo, which the request
     * middleware clears, so nothing outlives the request.
     */
    private function employeeOnce($id): ?Employee
    {
        if (!is_numeric($id)) return Employee::find($id);

        return \App\Support\RequestMemo::once('leave:employee:' . (int) $id, fn () => Employee::find($id));
    }

    private function leaveTypeOnce($id): ?LeaveTypes
    {
        if (!is_numeric($id)) return LeaveTypes::find($id);

        return \App\Support\RequestMemo::once('leave:type:' . (int) $id, fn () => LeaveTypes::find($id));
    }

    private function userOnce($id): ?User
    {
        if (!is_numeric($id)) return User::find($id);

        return \App\Support\RequestMemo::once('leave:user:' . (int) $id, fn () => User::find($id));
    }

    /** config_json of a plan's leave type, raw, as ->value('config_json') returns it. */
    private function planTypeConfigOnce($planId, $leaveTypeId)
    {
        return \App\Support\RequestMemo::once(
            'leave:plan-type-config:' . (int) $planId . ':' . (int) $leaveTypeId,
            fn () => DB::table('leave_plan_leave_types')
                ->where('leave_plan_id', $planId)
                ->where('leave_type_id', $leaveTypeId)
                ->value('config_json'),
        );
    }

    /** $row->load() of the two names the create response carries, in one round trip. */
    private function withTypeAndPlan(LeaveRequest $row): LeaveRequest
    {
        \App\Support\FetchTogether::eager([$row], ['leaveType:id,name,short_code', 'leavePlan:id,plan_name']);

        return $row;
    }

    private function rowEmployeeOf(?LeaveRequest $request): ?Employee
    {
        if (!$request) return null;
        if ($request->relationLoaded('employee')) return $request->getRelation('employee');

        return Employee::find($request->employee_id);
    }

    public function canActOnLevel($user, array $chain, int $idx, ?LeaveRequest $request = null): bool
    {
        if (!isset($chain[$idx])) return false;
        $entry = $chain[$idx];
        if (!empty($entry['approver_user_id']) && (int)$entry['approver_user_id'] === (int)$user->id) {
            return true;
        }
        if (!empty($entry['approver_employee_id'])) {
            $myEmpId = $user->employee_id;
            if ($myEmpId && (int)$entry['approver_employee_id'] === (int)$myEmpId) {
                return true;
            }
        }
        if (!empty($entry['approver_role'])) {
            $role = strtolower($entry['approver_role']);
            if ($role === 'hr' && in_array($user->user_type, ['branch_user', 'client_admin'], true)) {
                return true;
            }
            if ($role === 'branch_admin' && $user->user_type === 'branch_user') {
                return true;
            }
            if ($role === 'reporting_manager' && $request) {
                $emp = $this->rowEmployeeOf($request);
                if ($emp && $emp->reporting_manager_id) {
                    $myEmpId = $user->employee_id;
                    if ($myEmpId && (int)$emp->reporting_manager_id === (int)$myEmpId) return true;
                }
            }
        }
        if (($entry['approver_kind'] ?? '') === 'reporting_manager' && $request) {
            $emp = $this->rowEmployeeOf($request);
            if ($emp && $emp->reporting_manager_id) {
                $myEmpId = $user->employee_id;
                if ($myEmpId && (int)$emp->reporting_manager_id === (int)$myEmpId) return true;
            }
        }
        return false;
    }

    /**
     * True when at least one day in [from, to] is a working day for this
     * employee (not a weekly-off and not a holiday). Used to reject an all-off
     * leave at submit. Intentionally independent of SandwichPolicy.
     */
    private function hasWorkingDay(Carbon $from, Carbon $to, Employee $employee): bool
    {
        $weeklyOffLabel = (string) ($employee->weekly_off ?? '');
        $start = $from->copy()->startOfDay();
        $end   = $to->copy()->startOfDay();
        $holidaySet = $this->holidayDatesInRange($employee, $start, $end);

        foreach (CarbonPeriod::create($start, $end) as $d) {
            if (!\App\Support\WeekOff::isOff($weeklyOffLabel, $d)
                && !isset($holidaySet[$d->toDateString()])) {
                return true;
            }
        }
        return false;
    }

    private function computeLeaveDays(
        Carbon $from,
        Carbon $to,
        string $dayType,
        Employee $employee,
        ?int $ignoreRequestId = null,
        bool $sandwichWaived = false,
        bool $minOneDay = false,
    ): float {
        if ($dayType !== 'full' && $from->isSameDay($to)) return 0.5;

        $weeklyOffLabel = (string) ($employee->weekly_off ?? '');

        $pad     = \App\Support\SandwichPolicy::LOOKAROUND_DAYS;
        $padFrom = $from->copy()->subDays($pad);
        $padTo   = $to->copy()->addDays($pad);

        $holidaySet = $this->holidayDatesInRange($employee, $padFrom, $padTo);

        $isOff = fn (Carbon $d): bool => \App\Support\WeekOff::isOff($weeklyOffLabel, $d)
            || isset($holidaySet[$d->toDateString()]);

        $total = 0.0;
        foreach (CarbonPeriod::create($from->copy()->startOfDay(), $to->copy()->startOfDay()) as $d) {
            if (!$isOff($d)) $total += 1.0;
        }

        if (!$sandwichWaived && \App\Support\SandwichPolicy::appliesTo($employee)) {
            $approved = \App\Support\SandwichPolicy::approvedLeaveDates(
                (int) $employee->id, $padFrom, $padTo, $ignoreRequestId,
            );
            $rangeStart = $from->copy()->startOfDay();
            $rangeEnd   = $to->copy()->startOfDay();
            $isLeave = function (Carbon $d) use ($approved, $rangeStart, $rangeEnd): bool {
                $day = $d->copy()->startOfDay();
                if ($day->gte($rangeStart) && $day->lte($rangeEnd)) return true;
                return isset($approved[$day->toDateString()]);
            };
            $total += count(
                \App\Support\SandwichPolicy::chargeableOffDays($from, $to, $isOff, $isLeave)
            );
        }

        // A full-day leave over a real date range that lands entirely on
        // week-offs/holidays still costs at least one day — a leave is never
        // recorded as 0 days (QA #246/#247). Only the stored leave uses this
        // floor ($minOneDay); the internal sandwich-diff keeps the raw count,
        // and payroll recomputes its own span, so paid/LOP days are unaffected.
        if ($minOneDay && $dayType === 'full' && $from->lte($to) && $total < 1.0) {
            $total = 1.0;
        }

        return $total;
    }

    private function holidayDatesInRange(Employee $employee, Carbon $start, Carbon $end): array
    {
        if (!\App\Support\RequestMemo::once('leave:has-holidays-table', fn () => \Illuminate\Support\Facades\Schema::hasTable('holidays'))) return [];

        $groupId  = $employee->holiday_group_id ?? null;
        $clientId = $employee->client_id ?? null;
        $branchId = $employee->branch_id ?? null;

        /* The rows depend on the employee, not on the dates asked about, and a
           leave is costed twice (with and without the sandwich waiver), so the
           same calendar was read twice per request. */
        $memoKey = json_encode([$groupId, $clientId, $branchId]);
        $rows = $this->holidayRowsMemo[$memoKey] ??= DB::table('holidays')
            ->whereNull('deleted_at')
            ->where(function ($q) use ($groupId, $clientId, $branchId) {
                $q->where(function ($w) use ($clientId, $branchId) {
                    $w->whereNull('holiday_group_id');
                    $w->where('client_id', $clientId);
                    if ($branchId) {
                        $w->where(fn($b) => $b->whereNull('branch_id')->orWhere('branch_id', $branchId));
                    }
                });
                if ($groupId) {
                    $q->orWhere('holiday_group_id', $groupId);
                }
            })
            ->get(['date', 'is_recurring']);
        $out = [];
        foreach ($rows as $r) {
            if (!$r->date) continue;
            $d = Carbon::parse($r->date);

            if ($r->is_recurring) {
                foreach (range($start->year, $end->year) as $year) {
                    $anchored = Carbon::create($year, $d->month, $d->day);
                    if ($anchored->gte($start) && $anchored->lte($end)) {
                        $out[$anchored->toDateString()] = true;
                    }
                }
                continue;
            }

            if ($d->lt($start) || $d->gt($end)) continue;
            $out[$d->toDateString()] = true;
        }
        return $out;
    }

    /**
     * approvals()'s HR page with its tab counts in three round trips: the page
     * (on its own: its `days` is numeric, which only PDO hands back as the
     * string the reply has always carried), then its employee and leave type
     * with the counts, then the employees' department, photo, reporting
     * manager and manager user with the managers' photos and what
     * rmUnavailableMap() reads (the managers, which of them are on leave today
     * and the users whose status it checks). Same relations, columns and
     * matching as the with() list on $pageQ; same counts.
     *
     * @return array{0: \Illuminate\Support\Collection, 1: \Illuminate\Support\Collection, 2: array}
     */
    private function approvalsPageTogether($pageQ, $countsQ): array
    {
        $with = $pageQ->getEagerLoads();

        /* ?with_on_leave: the "on leave" list (built by approvals() with the same
           relations) is read with this page, its relations and the
           "RM unavailable" reads with this page's; handed back in $onLeaveShared. */
        $sideQ = $this->onLeaveQ;
        $this->onLeaveQ = null;
        if ($sideQ !== null && array_keys($sideQ->getEagerLoads()) !== array_keys($with)) $sideQ = null;

        if ($sideQ !== null) {
            $read = \App\Support\FetchTogether::run([
                'page' => (clone $pageQ)->setEagerLoads([]),
                'side' => (clone $sideQ)->setEagerLoads([]),
            ]);
            $rows     = \App\Support\FetchTogether::hydrate(LeaveRequest::class, $read['page']);
            $sideRows = \App\Support\FetchTogether::hydrate(LeaveRequest::class, $read['side']);
            $all      = $rows->concat($sideRows->all());
        } else {
            $rows = (clone $pageQ)->setEagerLoads([])->get();
            $all  = $rows;
        }

        $top = array_filter($with, fn ($k) => !str_contains($k, '.'), ARRAY_FILTER_USE_KEY);
        $got = \App\Support\FetchTogether::eager($all, $top, $countsQ !== null ? ['counts' => $countsQ] : []);
        $byStatus = collect($got['counts'] ?? [])->pluck('n', 'status');

        $employees = $all->map(fn ($r) => $r->relationLoaded('employee') ? $r->getRelation('employee') : null)->filter()->values();
        $rmEmpIds  = $employees->pluck('reporting_manager_id')->filter()->unique()->values()->all();
        $rmUserIds = $employees->pluck('reporting_manager_user_id')->filter()->unique()->values()->all();

        $also = [];
        if ($rmEmpIds) {
            $todayStr = now(self::DISPLAY_TZ)->toDateString();
            $also['rm_photos'] = \App\Models\EmployeeDocument::query()
                ->where('document_key', 'photo')->whereIn('employee_id', $rmEmpIds)
                ->select(['id', 'employee_id', 'document_key', 'file_path']);
            $also['managers'] = Employee::whereIn('id', $rmEmpIds)->select(['id', 'status', 'user_id']);
            $also['on_leave'] = LeaveRequest::whereIn('employee_id', $rmEmpIds)
                ->where('status', 'Approved')
                ->whereDate('from_date', '<=', $todayStr)
                ->whereDate('to_date', '>=', $todayStr)
                ->select('employee_id');
        }
        if ($rmEmpIds || $rmUserIds) {
            // The managers' own users and the employees' manager users, as rmUnavailableMap() gathers them.
            $also['users'] = User::query()->where(function ($w) use ($rmEmpIds, $rmUserIds) {
                if ($rmUserIds) $w->whereIn('id', $rmUserIds);
                if ($rmEmpIds)  $w->orWhereIn('id', Employee::whereIn('id', $rmEmpIds)->whereNotNull('user_id')->select('user_id')->toBase());
            })->select(['id', 'status']);
        }

        $nested = [];
        foreach ($with as $k => $c) {
            if (str_starts_with($k, 'employee.') && substr_count($k, '.') === 1) $nested[substr($k, 9)] = $c;
        }
        $more = \App\Support\FetchTogether::eager($employees, $nested, $also);

        // employee.reportingManager.photoDocument: a hasOne, so each manager gets its first photo row.
        if (isset($with['employee.reportingManager.photoDocument'])) {
            $docs = [];
            foreach ($more['rm_photos'] ?? [] as $d) $docs[(int) $d['employee_id']] ??= $d;
            foreach ($employees as $e) {
                $rm = $e->relationLoaded('reportingManager') ? $e->getRelation('reportingManager') : null;
                if (!$rm) continue;
                $d = $docs[(int) $rm->id] ?? null;
                $rm->setRelation('photoDocument', $d ? \App\Support\FetchTogether::hydrate(\App\Models\EmployeeDocument::class, [$d])->first() : null);
            }
        }

        $pre = [
            'managers' => $more['managers'] ?? [],
            'on_leave' => $more['on_leave'] ?? [],
            'users'    => collect($more['users'] ?? [])->map(fn ($r) => (object) $r)->keyBy('id'),
        ];
        if ($sideQ !== null) $this->onLeaveShared = [$sideRows, $pre];

        return [$rows, $byStatus, $pre];
    }

    /** $pre: what approvalsPageTogether() already read for these rows. */
    private function rmUnavailableMap($rows, ?array $pre = null): array
    {
        if ($rows->isEmpty()) return [];

        $empIds = $rows->pluck('employee_id')->filter()->unique()->values()->all();
        if (empty($empIds)) return [];

        /* The list loads each row's employee with these two columns already;
           when it has, they are read off the rows instead of from the table a
           second time. (Same employees: both reads leave out deleted ones.) */
        $loaded = $rows->every(function ($row) {
            if (!$row->relationLoaded('employee')) return false;
            $e = $row->getRelation('employee');
            return $e === null || (array_key_exists('reporting_manager_id', $e->getAttributes())
                && array_key_exists('reporting_manager_user_id', $e->getAttributes()));
        });
        $employees = $loaded
            ? $rows->map(fn ($row) => $row->getRelation('employee'))->filter()->keyBy('id')
            : Employee::whereIn('id', $empIds)
                ->get(['id', 'reporting_manager_id', 'reporting_manager_user_id'])
                ->keyBy('id');

        $rmEmpIds = $employees->pluck('reporting_manager_id')->filter()->unique()->values()->all();
        $rmUserIds = $employees->pluck('reporting_manager_user_id')->filter()->unique()->values()->all();

        /* The managers, and which of them are on approved leave today, depend
           only on the manager ids: asked together, in one round trip. */
        $todayStr = now(self::DISPLAY_TZ)->toDateString();
        $both = $pre !== null ? ['managers' => $pre['managers'], 'on_leave' => $pre['on_leave']] : ($rmEmpIds ? \App\Support\FetchTogether::run([
            'managers' => Employee::whereIn('id', $rmEmpIds)->select(['id', 'status', 'user_id']),
            'on_leave' => LeaveRequest::whereIn('employee_id', $rmEmpIds)
                ->where('status', 'Approved')
                ->whereDate('from_date', '<=', $todayStr)
                ->whereDate('to_date', '>=', $todayStr)
                ->select('employee_id'),
        ]) : ['managers' => [], 'on_leave' => []]);
        $rmEmployees = collect($both['managers'])->map(fn ($r) => (object) $r)->keyBy('id');

        if ($pre !== null) {
            $users = $pre['users'];
        } else {
            $userIds = array_values(array_unique(array_merge(
                $rmEmployees->pluck('user_id')->filter()->all(),
                $rmUserIds,
            )));
            $users = $userIds
                ? User::whereIn('id', $userIds)->get(['id', 'status'])->keyBy('id')
                : collect();
        }

        $onLeave = collect($both['on_leave'])->pluck('employee_id')->map(fn ($v) => (int) $v)->flip();

        $out = [];
        foreach ($rows as $row) {
            $emp = $employees->get($row->employee_id);
            if (!$emp) { $out[$row->id] = false; continue; }

            if ($emp->reporting_manager_id) {
                $rm = $rmEmployees->get($emp->reporting_manager_id);
                if (!$rm) { $out[$row->id] = true; continue; }
                if (strcasecmp((string) $rm->status, 'Active') !== 0) { $out[$row->id] = true; continue; }
                if ($rm->user_id) {
                    $u = $users->get($rm->user_id);
                    if ($u && strcasecmp((string) $u->status, 'active') !== 0) { $out[$row->id] = true; continue; }
                }
                $out[$row->id] = $onLeave->has((int) $emp->reporting_manager_id);
                continue;
            }

            if ($emp->reporting_manager_user_id) {
                $u = $users->get($emp->reporting_manager_user_id);
                $out[$row->id] = !$u || strcasecmp((string) $u->status, 'active') !== 0;
                continue;
            }

            $out[$row->id] = true;
        }

        return $out;
    }

    public function isReportingManagerUnavailable(LeaveRequest $row): bool
    {
        $emp = $this->employeeOnce($row->employee_id);
        if (!$emp) return false;
        $todayStr = now(self::DISPLAY_TZ)->toDateString();

        if ($emp->reporting_manager_id) {
            $rm = $this->employeeOnce($emp->reporting_manager_id);
            if (!$rm) return true;
            if (strcasecmp((string) $rm->status, 'Active') !== 0) return true;
            if ($rm->user_id) {
                $u = $this->userOnce($rm->user_id);
                if ($u && strcasecmp((string) $u->status, 'active') !== 0) return true;
            }
            $onLeave = LeaveRequest::where('employee_id', $rm->id)
                ->where('status', 'Approved')
                ->whereDate('from_date', '<=', $todayStr)
                ->whereDate('to_date', '>=', $todayStr)
                ->exists();
            return $onLeave;
        }

        if ($emp->reporting_manager_user_id) {
            $u = $this->userOnce($emp->reporting_manager_user_id);
            if (!$u) return true;
            return strcasecmp((string) $u->status, 'active') !== 0;
        }

        return true;
    }

    private function notifyForSubmission(LeaveRequest $row, Employee $employee): void
    {
        foreach ($this->resolveApproverNotifiables($row, 1, $employee) as $r) {
            $this->safeSend($r, new LeaveRequestNotification($row, 'submitted_to_approver'));
        }

        if ($this->isReportingManagerUnavailable($row)) {
            foreach ($this->resolveRoleRecipients('hr', $employee) as $r) {
                $this->safeSend($r, new LeaveRequestNotification($row, 'escalated_to_hr'));
            }
        }

        $ccIds = $this->extractNotifyEmployeeIds($row);
        // The CC employees in one query (was one find per id); same order, same skips.
        $ccRows = $ccIds ? Employee::whereIn('id', $ccIds)->get()->keyBy('id') : collect();
        foreach ($ccIds as $ccEmpId) {
            $cc = $ccRows->get((int) $ccEmpId);
            if (!$cc) continue;
            $n = LeaveRequestNotification::notifiableFromEmployee($cc);
            $this->safeSend($n instanceof AnonymousNotifiable ? $n->route('mail', $cc->email) : $n,
                new LeaveRequestNotification($row, 'cc_submitted'));
        }
    }

    private function notifyForDecision(LeaveRequest $row, ?string $comment): void
    {
        $employee = $this->employeeOnce($row->employee_id);
        if (!$employee) return;
        $employeeNotifiable = LeaveRequestNotification::notifiableFromEmployee($employee);
        $employeeNotifiable = $employeeNotifiable instanceof AnonymousNotifiable
            ? $employeeNotifiable->route('mail', $employee->email)
            : $employeeNotifiable;

        if ($row->status === 'Rejected') {
            $this->closeApproverNotifications($row, 'rejected');
            $this->safeSend($employeeNotifiable, new LeaveRequestNotification($row, 'rejected', $comment));
            return;
        }

        if ($row->status === 'Approved') {
            $this->closeApproverNotifications($row, 'approved');
            $this->safeSend($employeeNotifiable, new LeaveRequestNotification($row, 'approved', $comment));
            return;
        }

        /* Moving to the next level settles THIS level's ask, so the approver who
           just acted stops being told the request is waiting on them. */
        $this->closeApproverNotifications($row, 'approved');

        foreach ($this->resolveApproverNotifiables($row, (int)$row->current_approval_level, $employee) as $r) {
            $this->safeSend($r, new LeaveRequestNotification($row, 'submitted_to_approver'));
        }
    }

    private function notifyForCancellation(LeaveRequest $row): void
    {
        $employee = $this->employeeOnce($row->employee_id);
        if (!$employee) return;
        $this->closeApproverNotifications($row, 'cancelled');
        foreach ($this->resolveApproverNotifiables($row, (int)$row->current_approval_level, $employee) as $r) {
            $this->safeSend($r, new LeaveRequestNotification($row, 'cancelled'));
        }
    }

    /**
     * Settle the "Action required" rows this request raised.
     *
     * The drawer reads its badge from the kind stored on the notification, so
     * an approved request left its approver's row saying "Waiting on you" for
     * ever — the decision only ever created a NEW row for the requester. The
     * outcome is written onto the open rows and they are marked read.
     */
    private function closeApproverNotifications(LeaveRequest $row, string $outcome): void
    {
        try {
            /* Matched in PHP, not SQL: `data` is a TEXT column, so the JSON
               operators are not available on every driver this runs on. The
               set is small — unread leave notifications only. */
            /* Read or unread: the badge comes from `kind`, so an approver who
               opened the notification before acting must still see it settle. */
            /* Narrowed in SQL first, then matched in PHP exactly as before.
             *
             * This read EVERY notification of this type ever written, for
             * every client, and threw nearly all of them away in PHP. Harmless
             * at a few dozen rows; on a live database it is both slow and a
             * cross-tenant read.
             *
             * The two filters below can only ever EXCLUDE rows the PHP check
             * would have rejected anyway, so the outcome is unchanged:
             *   - a notification about this request cannot predate it;
             *   - its `data` must contain this request_id somewhere.
             * The LIKE is deliberately loose (it also matches 5050 for 505)
             * and stays a pre-filter only — the decisive comparison is still
             * the integer check below, which is why `data` being TEXT on some
             * drivers does not matter. */
            \Illuminate\Notifications\DatabaseNotification::query()
                ->where('type', LeaveRequestNotification::class)
                ->where('created_at', '>=', $row->created_at)
                ->where('data', 'like', '%"request_id":' . (int) $row->id . '%')
                ->get()
                ->each(function ($note) use ($row, $outcome) {
                    $data = is_array($note->data) ? $note->data : (json_decode((string) $note->data, true) ?: []);
                    if ((int) ($data['request_id'] ?? 0) !== (int) $row->id) return;
                    if (! in_array($data['kind'] ?? '', ['submitted_to_approver', 'escalated_to_hr'], true)) return;
                    $data['kind'] = $outcome;
                    $note->data = $data;
                    $note->read_at = $note->read_at ?: now();
                    $note->save();
                });
        } catch (\Throwable $e) {
            // A notification that will not settle must never fail the decision.
            Log::warning('Leave decision: could not settle approver notifications', [
                'request_id' => $row->id,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function resolveApproverNotifiables(LeaveRequest $row, int $level, Employee $employee): array
    {
        $chain = $row->approval_chain ?? [];
        $entry = $chain[$level - 1] ?? null;
        if (!$entry) {
            if ($employee->reporting_manager_id) {
                $rm = $this->employeeOnce($employee->reporting_manager_id);
                $r = $rm ? $this->employeeAsRecipient($rm) : null;
                return $r ? [$r] : [];
            }
            return [];
        }

        $kind = $entry['approver_kind'] ?? 'reporting_manager';

        if (!empty($entry['approver_user_id'])) {
            $u = $this->userOnce((int)$entry['approver_user_id']);
            return $u && $u->email ? [$u] : [];
        }

        if (!empty($entry['approver_employee_id'])) {
            $emp = $this->employeeOnce((int)$entry['approver_employee_id']);
            $r = $emp ? $this->employeeAsRecipient($emp) : null;
            return $r ? [$r] : [];
        }

        if ($kind === 'reporting_manager' && $employee->reporting_manager_id) {
            $rm = $this->employeeOnce($employee->reporting_manager_id);
            $r = $rm ? $this->employeeAsRecipient($rm) : null;
            return $r ? [$r] : [];
        }

        if ($kind === 'role' && !empty($entry['approver_role'])) {
            return $this->resolveRoleRecipients((string)$entry['approver_role'], $employee);
        }

        return [];
    }

    private function resolveRoleRecipients(string $role, Employee $employee): array
    {
        $role = strtolower($role);

        if ($role === 'reporting_manager') {
            if (!$employee->reporting_manager_id) return [];
            if ((int) $employee->reporting_manager_id === (int) $employee->id) return [];
            $rm = $this->employeeOnce($employee->reporting_manager_id);
            $r = $rm ? $this->employeeAsRecipient($rm) : null;
            return $r ? [$r] : [];
        }

        if (!in_array($role, ['hr', 'branch_admin'], true)) {
            return [];
        }

        $q = User::query()
            ->where('user_type', 'branch_user')
            ->whereNotNull('email');
        if ($employee->client_id) $q->where('client_id', $employee->client_id);
        if ($employee->branch_id) {
            $q->where('branch_id', $employee->branch_id);
        }

        return $q->get()->all();
    }

    private function employeeAsRecipient(Employee $emp): mixed
    {
        if ($emp->user_id) {
            $u = $this->userOnce($emp->user_id);
            if ($u && $u->email) return $u;
        }
        if (!empty($emp->email)) {
            return (new AnonymousNotifiable)->route('mail', $emp->email);
        }
        return null;
    }

    private function extractNotifyEmployeeIds(LeaveRequest $row): array
    {
        $notify = $row->notify;
        if (!is_array($notify)) return [];
        $ids = $notify['employee_ids'] ?? null;
        if (!is_array($ids)) return [];
        return array_values(array_filter(array_map('intval', $ids), fn($v) => $v > 0));
    }

    private function findScopedOrFail(int $id, $user): LeaveRequest
    {
        $row = LeaveRequest::findOrFail($id);
        if ($user->user_type !== 'super_admin'
            && $user->client_id
            && (int) $row->client_id !== (int) $user->client_id) {
            abort(404);
        }
        if (($user->user_type ?? null) === 'branch_user'
            && $user->branch_id
            && $row->branch_id
            && (int) $row->branch_id !== (int) $user->branch_id) {
            abort(404);
        }
        return $row;
    }

    /**
     * Notify on both channels, but only pay for one of them in the request.
     *
     * This sent BOTH channels with sendNow(), which bypasses the queue by
     * design — so although LeaveRequestNotification already implements
     * ShouldQueue, every send performed its SMTP handshake inside the HTTP
     * request. Approving a leave sends to the employee, or to each approver at
     * the next level, so one click paid for several round trips in series:
     * that is the 6-7s on approve and reject.
     *
     * The split: 'database' stays immediate, because it is a local insert and
     * the notification drawer is expected to show the result as soon as the
     * call returns. 'mail' goes on the queue, which is what the notification
     * asked for in the first place.
     *
     * Needs a queue worker running (`php artisan queue:work`); `composer dev`
     * already starts one locally. Without a worker the mail sits in the jobs
     * table instead of being delivered.
     */
    private function safeSend(mixed $notifiable, LeaveRequestNotification $notif): void
    {
        if (!$notifiable) return;

        $attempt = function (string $channel, callable $send) use ($notif): void {
            try {
                $send();
            } catch (\Throwable $e) {
                Log::warning("[leave-notify] {$channel} dispatch failed: " . $e->getMessage(), [
                    'request_id' => $notif->request->id ?? null,
                    'kind'       => $notif->kind ?? null,
                ]);
            }
        };

        /* The in-app notification is written here, in the request, and its text
           needs the employee's name and the leave type: it read both from the
           database for every recipient. They are attached for that write from
           what this request has already read, and detached again before the
           mail is queued, so the queued job is exactly what it was. */
        $req      = $notif->request;
        $attached = [];
        if (!$req->relationLoaded('employee'))  { $req->setRelation('employee', $this->employeeOnce($req->employee_id));     $attached[] = 'employee'; }
        if (!$req->relationLoaded('leaveType')) { $req->setRelation('leaveType', $this->leaveTypeOnce($req->leave_type_id)); $attached[] = 'leaveType'; }
        try {
            $attempt('database', fn () => Notification::sendNow($notifiable, $notif, ['database']));
        } finally {
            foreach ($attached as $rel) $req->unsetRelation($rel);
        }
        /* A mail-only clone: the third argument below is not a channel filter on
           send(), so the unrestricted notification queued its database channel as
           well and duplicated the in-app row written above. (QA #300) */
        $mailOnly = clone $notif;
        $mailOnly->onlyVia = ['mail'];
        $attempt('mail', fn () => Notification::send($notifiable, $mailOnly));
    }
}
