<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\EmployeeExit;
use App\Models\Module;
use App\Mail\ExitFarewellMail;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;

class ExitController extends Controller
{
    private const DISPLAY_TZ = 'Asia/Kolkata';

    /** The employee's exit row as show() reads it; the overview reads it once for two of its parts. */
    public static function exitRowFor(Employee $employee): ?EmployeeExit
    {
        return EmployeeExit::with(['manager:id,first_name,middle_name,last_name,display_name,emp_code'])
            ->where('employee_id', $employee->id)
            ->first();
    }

    public function show(Request $request, $employee, $exitRow = false)
    {
        // The exit overview has the employee (and the exit row) already and hands them over.
        $employee = $employee instanceof Employee ? $employee : Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee);
        $row = $exitRow === false ? self::exitRowFor($employee) : $exitRow;
        if ($row && $row->rehired_at) {
            $row = null;
        }
        return response()->json($this->format($row, $employee));
    }

    private const EXITED_STATUSES = ['Resigned', 'Terminated', 'Inactive'];

    private function employeeIdsExiting(?int $clientId): array
    {
        return \App\Support\ExitInProgress::employeeIds($clientId);
    }

    private function wouldCycle(int $reportId, int $managerId): bool
    {
        $seen    = [];
        $current = $managerId;
        for ($depth = 0; $depth < 64 && $current; $depth++) {
            if ($current === $reportId) return true;
            if (isset($seen[$current])) return true;
            $seen[$current] = true;
            $current = (int) Employee::whereKey($current)->value('reporting_manager_id');
        }
        return false;
    }

    private function activeDirectReports(Employee $employee, bool $withNames = true)
    {
        return $this->activeDirectReportsQuery($employee)
            ->when($withNames, fn ($q) => $q->with(['department:id,name', 'designation:id,name']))
            ->get();
    }

    /** activeDirectReports() without its names, unread. */
    private function activeDirectReportsQuery(Employee $employee)
    {
        return Employee::query()
            ->where('reporting_manager_id', $employee->id)
            ->whereNotIn('status', self::EXITED_STATUSES)
            ->whereDoesntHave('exit', fn($q) => $q
                ->whereNull('rehired_at')
                ->where(fn($w) => $w
                    ->where('exit_case_status', 'Closed')
                    ->orWhere('final_employee_status', 'Exited')))
            ->orderBy('display_name');
    }

    private const CASE_COLUMNS = [
        'exit_type',
        'initiated_by',
        'reason_for_exit',
        'other_reason',
        'notice_date',
        'last_working_day',
        'reporting_manager_id',
        'comments',
        'business_impact',
        'replacement_required',
        'clearances',
        'asset_returns',
        'handover_notes',
        'validation',
        'final_employee_status',
        'profile_lock',
        'exit_case_status',
        'hr_sign_off',
        'stage_status',
        'current_stage',
        'completed_at',
        'notice_settlement_mode',
        'notice_payment_choice',
        'notice_days_required',
        'notice_days_served',
        'notice_days_unserved',
        'notice_settlement_basis',
        'notice_per_day_rate',
        'notice_settlement_amount',
        'notice_settlement_status',
        'notice_payment',
        'fnf',
        'blacklisted',
        'blacklist_reason',
        'documents_released',
        'documents_released_at',
        'documents_released_by',
        'rehired_at',
        'rehired_by',
        'rehire_restart_onboarding',
        'rehire_note',
    ];

    private function resetSpentCase(EmployeeExit $row): void
    {
        if (!$row->exists || !$row->rehired_at) {
            return;
        }
        $defaults = [
            'exit_case_status'          => 'Open',
            'current_stage'             => 1,
            'documents_released'        => false,
            'rehire_restart_onboarding' => false,
        ];
        foreach (self::CASE_COLUMNS as $col) {
            $row->{$col} = $defaults[$col] ?? null;
        }
    }

    public function upsert(Request $request, $employee)
    {
        $employee = Employee::withTrashed()->findOrFail($employee);
        /* One read answers both "is this a new case" and "which row": the
           exists() that used to precede it asked the same table the same
           thing, and nothing between the two writes to it. */
        $row = EmployeeExit::firstOrNew(['employee_id' => $employee->id]);
        $isNewCase = !$row->exists;
        $this->guardSameTenant($request, $employee, $isNewCase ? 'can_add' : 'can_edit');
        $this->guardNotSelf($request, $employee);
        $data = $this->validatePayload($request);

        $incomingNotice = $data['notice_date'] ?? null;
        $storedNotice   = $row->notice_date?->toDateString();
        $exitTypeNow    = $data['exit_type'] ?? $row->exit_type;
        if (
            $incomingNotice
            && \Carbon\Carbon::parse($incomingNotice)->toDateString() !== $storedNotice
            && !$this->servesNoNotice($exitTypeNow === null ? null : (string) $exitTypeNow)
            && \App\Support\ProbationGuard::noticePeriodApplies($employee, $incomingNotice)
            && \Carbon\Carbon::parse($incomingNotice)->startOfDay()->lte(\Carbon\Carbon::today())
        ) {
            abort(422, 'The notice start date must be tomorrow or later — notice cannot begin on a day that is already under way.');
        }

        if (!$row->exists && $employee->trashed()) {
            abort(422, 'This employee is disabled, so an exit cannot be started for them. Re-enable them from HR > Employees > Disabled Employees, then run the exit process.');
        }

        $this->resetSpentCase($row);

        $lockedType     = $this->lockedExitType($row);
        $wasReleased    = (bool) $row->documents_released;
        $storedLwd      = $row->last_working_day;
        $storedCase     = (string) ($row->exit_case_status ?? 'Open');
        $fnfIsPaid      = $row->exists && $this->isFnfPaid($row);
        $lockedFnf      = $fnfIsPaid ? $row->fnf : null;
        $lockedChoice   = $fnfIsPaid ? $row->notice_payment_choice : null;
        $row->fill($data);
        if ($fnfIsPaid) {
            $row->fnf                   = $lockedFnf;
            $row->notice_payment_choice = $lockedChoice;
        }

        if (!$fnfIsPaid && $this->isFnfPaid($row)) {
            $lwd = $row->last_working_day
                ? \Carbon\Carbon::parse($row->last_working_day)->toDateString()
                : null;
            if ($lwd && $lwd > \Carbon\Carbon::now(self::DISPLAY_TZ)->toDateString()) {
                abort(422, 'The Full & Final can only be settled from the last working day ('
                    . \Carbon\Carbon::parse($lwd)->format('d M Y')
                    . ') onwards — it prices the exit month up to that day.');
            }
        }

        $row->exit_case_status = $storedCase === 'Closed' ? 'Closed' : 'Open';
        $this->assertExitTypeUnchanged($lockedType, $row);
        $this->assertLastWorkingDayWithinNotice($row, $employee, $storedLwd);
        $this->stampDocumentRelease($row, $wasReleased, $request);
        $row->employee_id          = $employee->id;
        $row->client_id            = $employee->client_id;
        $row->branch_id            = $employee->branch_id;
        $row->reporting_manager_id = $employee->reporting_manager_id ?? $row->reporting_manager_id;
        $this->applyNoticeChoice($row);
        $row->notice_settlement_mode = $this->resolveSettlementMode(
            (string) ($row->exit_type ?? ''),
            $row->notice_payment_choice,
        );
        $this->applyNoticeWaiver($row, $employee);
        $this->applyTerminationBlacklist($row);
        if (!$row->exists) $row->created_by = $request->user()?->id;
        $row->save();

        /* ?lite=1: the exit wizard saves on every Save Draft / Next and never
           reads the saved record back from this reply, yet building it cost two
           more reads (the reporting manager and the salary structure). A caller
           that says so gets the acknowledgement alone; without the flag the
           reply is what it always was. */
        if ($request->boolean('lite')) {
            /* &with=exit: the save that starts an exit (Continue in the type
               picker) is followed at once by the wizard reading the record back
               (GET .../exit/overview?only=exit). The reply carries that read,
               made by the same code after the save, so the wizard opens after
               one round trip instead of two. If the read cannot be made, the
               reply is the plain acknowledgement and the wizard reads it itself. */
            if ($request->query('with') === 'exit') {
                $sub = Request::create('/api/employees/' . $employee->id . '/exit/overview', 'GET', ['only' => 'exit']);
                $sub->setUserResolver($request->getUserResolver());
                try {
                    $read = (new ExitDocumentBundleController())->overview($sub, (int) $employee->id);
                } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
                    $read = null;
                }
                // The read's own text, as the GET sends it, placed in the reply as is.
                $text = $read ? (string) $read->getContent() : '';
                if ($read && $read->getStatusCode() === 200 && str_starts_with($text, '{"exit":')) {
                    return (new \Illuminate\Http\JsonResponse(null, 200))
                        ->setJson('{"message":"Saved","overview":' . $text . '}');
                }
            }
            return response()->json(['message' => 'Saved']);
        }

        $row->load(['manager:id,first_name,middle_name,last_name,display_name,emp_code']);
        return response()->json([
            'message' => 'Saved',
            'exit'    => $this->format($row, $employee),
        ]);
    }

    public function complete(Request $request, $employee)
    {
        $employee = Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee, 'can_edit');
        $this->guardNotSelf($request, $employee);
        $data = $this->validatePayload($request);

        $row = DB::transaction(function () use ($request, $data, $employee) {
            Employee::withTrashed()->whereKey($employee->id)->lockForUpdate()->firstOrFail();

            /* The exit row and the people still reporting to this employee
               (checked further down) are read together, in one round trip;
               nothing below writes before either is used. The row read here is
               the one saved at the end, as firstOrNew() read it again before. */
            $together = \App\Support\FetchTogether::run([
                'exit'    => EmployeeExit::where('employee_id', $employee->id)->limit(1),
                'reports' => $this->activeDirectReportsQuery($employee),
            ]);
            $saved = $together['exit']
                ? \App\Support\FetchTogether::hydrate(EmployeeExit::class, $together['exit'])->first()
                : null;

            if ($saved && $saved->exit_case_status === 'Closed') {
                abort(409, 'This exit has already been completed.');
            }

            $mode   = $this->resolveSettlementMode(
                (string) ($data['exit_type'] ?? ''),
                $data['notice_payment_choice']
                    ?? $saved?->notice_payment_choice,
            );
            $amount = (float) ($data['notice_settlement_amount'] ?? 0);
            $status = (string) ($data['notice_settlement_status'] ?? 'NA');
            $noticeDate = $data['notice_date']
                ?? $saved?->notice_date;
            if (!\App\Support\ProbationGuard::noticePeriodApplies($employee, $noticeDate)) {
                $amount = 0.0;
            }
            if ($mode !== 'served' && $amount > 0 && $status !== 'Settled') {
                abort(422, $mode === 'recover'
                    ? 'The notice-period recovery from this employee is not settled yet — record the payment and approve it before completing the exit.'
                    : 'The notice-period payment to this employee is not settled yet — disburse the full amount before completing the exit.');
            }

            $gateLwd = !empty($data['last_working_day'])
                ? \Carbon\Carbon::parse($data['last_working_day'])->startOfDay()
                : (($stored = $saved?->last_working_day)
                    ? \Carbon\Carbon::parse($stored)->startOfDay()
                    : \Carbon\Carbon::now(self::DISPLAY_TZ)->startOfDay());
            $advCheck = $this->fnfAdvances($employee, $gateLwd);
            if (!($advCheck['all_complete'] ?? true)) {
                $refs = collect($advCheck['items'] ?? [])
                    ->filter(fn($i) => empty($i['complete']))
                    ->map(fn($i) => $i['reference'])
                    ->filter()->values()->all();
                abort(422, 'Company advance(s) not fully settled: ' . implode(', ', $refs)
                    . '. Settle, return the balance (with each payment approved), or raise the reimbursement before completing the exit.');
            }

            // The message names them by display name or code only.
            $orphans = \App\Support\FetchTogether::hydrate(Employee::class, $together['reports']);
            if ($orphans->isNotEmpty()) {
                $names = $orphans->take(5)
                    ->map(fn($e) => $e->display_name ?: $e->emp_code)
                    ->filter()->implode(', ');
                $more = $orphans->count() > 5 ? ' and ' . ($orphans->count() - 5) . ' more' : '';
                abort(422, $orphans->count() . ' employee(s) still report to this person (' . $names . $more
                    . '). Assign them a new reporting manager before completing the termination.');
            }

            $row = $saved ?? EmployeeExit::query()->newModelInstance(['employee_id' => $employee->id]);
            $this->resetSpentCase($row);
            $lockedType = $this->lockedExitType($row);
            $storedLwd  = $row->last_working_day;
            $fnfIsPaid    = $row->exists && $this->isFnfPaid($row);
            $lockedFnf    = $fnfIsPaid ? $row->fnf : null;
            $lockedChoice = $fnfIsPaid ? $row->notice_payment_choice : null;
            $row->fill($data);
            if ($fnfIsPaid) {
                $row->fnf                   = $lockedFnf;
                $row->notice_payment_choice = $lockedChoice;
            }
            $this->assertExitTypeUnchanged($lockedType, $row);
            $this->assertLastWorkingDayWithinNotice($row, $employee, $storedLwd);
            $row->employee_id          = $employee->id;
            $row->client_id            = $employee->client_id;
            $row->branch_id            = $employee->branch_id;
            $row->reporting_manager_id = $employee->reporting_manager_id ?? $row->reporting_manager_id;
            $this->applyNoticeChoice($row);
            $row->notice_settlement_mode = $mode;
            $this->applyNoticeWaiver($row, $employee);
            $this->applyTerminationBlacklist($row);
            if (!$row->exists) $row->created_by = $request->user()?->id;

            $row->exit_case_status = 'Closed';
            $row->current_stage    = 4;
            $row->completed_at     = now();
            $row->save();

            $employee->status = $this->resolveFinalStatus((string) ($row->exit_type ?? ''));
            $employee->save();

            if ($employee->user) {
                $employee->user->update(['status' => 'inactive', 'email_active' => false]);
                $employee->user->tokens()->delete();
            }

            if (!$employee->trashed()) {
                $employee->delete();
            }

            return $row;
        });

        $this->sendFarewellEmail($employee, $row);

        $row->load(['manager:id,first_name,middle_name,last_name,display_name,emp_code']);
        return response()->json([
            'message' => 'Exit completed — employee marked as exited and login disabled.',
            'exit'    => $this->format($row, $employee->fresh()),
        ]);
    }

    public function directReports(Request $request, $employee)
    {
        $employee = $employee instanceof Employee ? $employee : Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee);

        // count_only answers with id, name and code: the department and
        // designation names the full list shows are not read for it.
        $reports = $this->activeDirectReports($employee, !$request->boolean('count_only'));

        if ($request->boolean('count_only')) {
            return response()->json([
                'employee_id' => $employee->id,
                'reports'     => $reports->map(fn($e) => [
                    'id'       => $e->id,
                    'name'     => $e->display_name ?: trim(($e->first_name ?? '') . ' ' . ($e->last_name ?? '')),
                    'emp_code' => $e->emp_code,
                ])->values(),
                'managers'    => [],
                'login_users' => [],
            ]);
        }

        $exiting = $this->employeeIdsExiting($employee->client_id);

        $pool = Employee::query()
            ->where('client_id', $employee->client_id)
            ->whereNotIn('status', self::EXITED_STATUSES)
            ->where('id', '!=', $employee->id)
            ->whereDoesntHave('exit', fn($q) => $q
                ->whereNull('rehired_at')
                ->where(fn($w) => $w
                    ->where('exit_case_status', 'Closed')
                    ->orWhere('final_employee_status', 'Exited')))
            ->whereNotNull('designation_id')
            ->with(['department:id,name', 'designation:id,name'])
            ->orderBy('display_name')
            ->get()
            ->map(fn($e) => [
                'id'          => $e->id,
                'name'        => $e->display_name ?: trim(($e->first_name ?? '') . ' ' . ($e->last_name ?? '')),
                'emp_code'    => $e->emp_code,
                'department'  => $e->department?->name,
                'designation' => $e->designation?->name,
                'rank'        => \App\Support\PositionHierarchy::rankForDesignationName($e->designation?->name),
                'exiting'     => in_array((int) $e->id, $exiting, true),
                'incomplete_onboarding' => (int) ($e->onboarding_stage_completed ?? 0) < 6,
            ])
            ->values();

        $reportBranchIds = $reports->pluck('branch_id')->filter()->unique()->values()->all();
        if ($employee->branch_id) $reportBranchIds[] = (int) $employee->branch_id;
        $reportBranchIds = array_values(array_unique($reportBranchIds));

        $loginUsers = \App\Models\User::query()
            ->whereIn('user_type', ['client_admin', 'client_user', 'branch_user'])
            ->where('status', 'active')
            ->when($employee->client_id, fn($q) => $q->where('client_id', $employee->client_id))
            ->when($reportBranchIds !== [], fn($q) => $q->where(
                fn($w) => $w->whereNull('branch_id')->orWhereIn('branch_id', $reportBranchIds)
            ))
            ->orderBy('name')
            ->get(['id', 'name', 'user_type', 'designation'])
            ->map(fn($u) => [
                'id'          => $u->id,
                'kind'        => 'user',
                'name'        => $u->name,
                'emp_code'    => null,
                'department'  => null,
                'designation' => $u->designation ?: ucfirst(str_replace('_', ' ', $u->user_type)),
                'rank'        => \App\Support\PositionHierarchy::TOP_RANK,
                'exiting'     => false,
                'incomplete_onboarding' => false,
            ])
            ->values();

        return response()->json([
            'employee_id' => $employee->id,
            'login_users' => $loginUsers,
            'reports'     => $reports->map(fn($e) => [
                'id'          => $e->id,
                'name'        => $e->display_name ?: trim(($e->first_name ?? '') . ' ' . ($e->last_name ?? '')),
                'emp_code'    => $e->emp_code,
                'department'  => $e->department?->name,
                'designation' => $e->designation?->name,
                'rank'        => \App\Support\PositionHierarchy::rankForDesignationName($e->designation?->name),
            ])->values(),
            'managers'    => $pool,
        ]);
    }

    public function reassignReports(Request $request, $employee)
    {
        $employee = Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee, 'can_edit');

        $data = $request->validate([
            'assignments'                             => 'required|array|min:1',
            'assignments.*.employee_id'               => 'required|integer|exists:employees,id',
            'assignments.*.reporting_manager_id'      => 'nullable|integer|exists:employees,id',
            'assignments.*.reporting_manager_user_id' => 'nullable|integer|exists:users,id',
        ]);

        $reportIds = $this->activeDirectReports($employee)->pluck('id')->all();

        DB::transaction(function () use ($data, $employee, $reportIds) {
            foreach ($data['assignments'] as $a) {
                $reportId    = (int) $a['employee_id'];
                $managerId   = (int) ($a['reporting_manager_id'] ?? 0);
                $managerUser = (int) ($a['reporting_manager_user_id'] ?? 0);

                if (!in_array($reportId, $reportIds, true)) {
                    abort(422, 'One of the selected employees does not report to the employee being exited.');
                }
                if (($managerId > 0) === ($managerUser > 0)) {
                    abort(422, 'Choose exactly one new reporting manager — either an employee or a login user.');
                }

                if ($managerUser > 0) {
                    $u = \App\Models\User::find($managerUser);
                    if (
                        !$u
                        || !in_array($u->user_type, ['client_admin', 'client_user', 'branch_user'], true)
                        || (string) $u->status !== 'active'
                        || ($employee->client_id && (int) $u->client_id !== (int) $employee->client_id)
                    ) {
                        abort(422, 'The selected login user is not an active manager for this client.');
                    }
                    $report = Employee::findOrFail($reportId);
                    if (
                        $u->branch_id !== null && $report->branch_id !== null
                        && (int) $u->branch_id !== (int) $report->branch_id
                    ) {
                        abort(422, "{$u->name} belongs to a different branch and cannot manage "
                            . ($report->display_name ?: $report->emp_code) . '.');
                    }
                    $report->reporting_manager_user_id = $managerUser;
                    $report->reporting_manager_id = null;
                    $report->save();
                    continue;
                }

                if ($managerId === $employee->id) {
                    abort(422, 'The employee being exited cannot be chosen as the new reporting manager.');
                }
                if ($managerId === $reportId) {
                    abort(422, 'An employee cannot be their own reporting manager.');
                }

                $report  = Employee::findOrFail($reportId);
                $manager = Employee::findOrFail($managerId);

                if ((int) $manager->client_id !== (int) $employee->client_id) {
                    abort(422, 'The selected reporting manager belongs to another client.');
                }
                if (in_array((string) $manager->status, self::EXITED_STATUSES, true) || $manager->trashed()) {
                    abort(422, 'The selected reporting manager is not an active employee.');
                }

                if ((int) ($manager->onboarding_stage_completed ?? 0) < 6) {
                    $who = $manager->display_name ?: $manager->emp_code;
                    abort(422, "{$who} has not completed onboarding, so they cannot be made a reporting manager yet.");
                }

                if ($manager->designation_id === null) {
                    $who = $manager->display_name ?: $manager->emp_code;
                    abort(422, "{$who} has no designation set, so their position in the hierarchy cannot be verified. Set their designation on the employee record first.");
                }

                $reportRank  = \App\Support\PositionHierarchy::rankForDesignationName($report->designation?->name);
                $managerRank = \App\Support\PositionHierarchy::rankForDesignationName($manager->designation?->name);
                if (!\App\Support\PositionHierarchy::eligible($reportRank, $managerRank)) {
                    $who = $manager->display_name ?: $manager->emp_code;
                    abort(422, "{$who} cannot manage " . ($report->display_name ?: $report->emp_code)
                        . ' — a reporting manager must hold a higher position in the hierarchy.');
                }

                if (in_array($managerId, $this->employeeIdsExiting($employee->client_id), true)) {
                    $who = $manager->display_name ?: $manager->emp_code;
                    abort(422, "{$who} has an exit in progress and cannot take on reporting responsibilities.");
                }

                if ($this->wouldCycle($reportId, $managerId)) {
                    $who = $manager->display_name ?: $manager->emp_code;
                    abort(422, "{$who} already reports to " . ($report->display_name ?: $report->emp_code)
                        . ' (directly or through their chain) — this would create a reporting loop.');
                }

                $report->reporting_manager_id = $managerId;
                $report->reporting_manager_user_id = null;
                $report->save();
            }
        });

        $remaining = $this->activeDirectReports($employee);

        return response()->json([
            'message'   => count($data['assignments']) === 1
                ? 'Reporting manager updated.'
                : count($data['assignments']) . ' employees reassigned.',
            'remaining' => $remaining->count(),
        ]);
    }

    private function sendFarewellEmail(Employee $employee, EmployeeExit $row): void
    {
        try {
            $personal = trim((string) ($employee->email ?? ''));
            if ($personal === '') return;

            $orgName = \App\Models\Client::find($employee->client_id)?->org_name
                ?: config('mail.from.name', 'Our Company');

            $lwd = $row->last_working_day ? $row->last_working_day->format('jS M Y') : '';
            $name = $employee->display_name
                ?: trim(($employee->first_name ?? '') . ' ' . ($employee->last_name ?? ''));

            Mail::to($personal)->send(new ExitFarewellMail([
                'org_name'         => $orgName,
                'employee_name'    => $name ?: 'Employee',
                'last_working_day' => $lwd,
                'hr_email'         => config('mail.from.address', 'hr@company.com'),
                'hr_phone'         => '',
                'gender'           => (string) ($employee->gender ?? ''),
            ]));
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning(
                'Exit farewell email failed: ' . $e->getMessage(),
                ['employee_id' => $employee->id],
            );
        }
    }

    /**
     * The employee (deleted ones included) and their exit row, read in one
     * round trip: the Full & Final document's upload and download read both,
     * one after the other. Same rows; a missing employee is the same 404.
     * An id that is not plain digits is read the way it always was.
     */
    private function employeeWithExitRow($employee): array
    {
        if (!ctype_digit((string) $employee)) {
            $emp = Employee::withTrashed()->findOrFail($employee);
            return [$emp, EmployeeExit::where('employee_id', $emp->id)->first()];
        }

        $got = \App\Support\FetchTogether::run([
            'employee' => Employee::withTrashed()->whereKey((int) $employee)->limit(1),
            'exit'     => EmployeeExit::where('employee_id', (int) $employee)->limit(1),
        ]);
        if (!$got['employee']) {
            throw (new \Illuminate\Database\Eloquent\ModelNotFoundException())->setModel(Employee::class, $employee);
        }

        return [
            \App\Support\FetchTogether::hydrate(Employee::class, $got['employee'])->first(),
            $got['exit'] ? \App\Support\FetchTogether::hydrate(EmployeeExit::class, $got['exit'])->first() : null,
        ];
    }

    public function uploadFnfAttachment(Request $request, $employee)
    {
        [$employee, $paidRow] = $this->employeeWithExitRow($employee);
        $this->guardSameTenant($request, $employee, 'can_edit');
        $this->guardNotSelf($request, $employee);

        if ($paidRow && $this->isFnfPaid($paidRow)) {
            return response()->json([
                'message' => 'This Full & Final has already been paid — its document can no longer be replaced.',
                'errors'  => ['attachment' => ['The settlement is already paid.']],
            ], 422);
        }

        $request->validate([
            'attachment' => ['required', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:5120'],
        ], [
            'attachment.required' => 'Select the Full & Final document to upload.',
            'attachment.mimes'    => 'Only PDF, JPG or PNG files are accepted for the Full & Final document.',
            'attachment.max'      => 'The Full & Final document must be 5 MB or smaller.',
        ]);

        $file = $request->file('attachment');
        $path = $file->store('exit-fnf/' . $employee->id, 'public');

        // The row read for the paid check above is the row to write to.
        $row = $paidRow ?: EmployeeExit::query()->newModelInstance(['employee_id' => $employee->id]);
        $this->resetSpentCase($row);
        $row->employee_id = $employee->id;
        $row->client_id   = $row->client_id ?: $employee->client_id;
        $row->branch_id   = $row->branch_id ?: $employee->branch_id;
        $fnf = is_array($row->fnf) ? $row->fnf : [];
        $fnf['attachment'] = [
            'path' => $path,
            'name' => $file->getClientOriginalName(),
            'url'  => file_url($path),
            'uploaded_at' => now()->toIso8601String(),
        ];
        $row->fnf = $fnf;
        $row->save();

        return response()->json([
            'message'    => 'Full & Final document uploaded.',
            'attachment' => $fnf['attachment'],
        ]);
    }

    /**
     * The uploaded Full & Final document, sent from this server.
     *
     * On the deployed server the file lives on Azure Blob, another origin that
     * sends no CORS headers: the page's attempt to fetch it for saving was
     * blocked by the browser after a full round trip, and it fell back to
     * opening the file in a new tab. Streamed from here it is same-origin, so
     * the Download button saves it under its own name wherever it is stored.
     *
     * Same access as reading the exit. The stored path is part of the fnf blob
     * the page sends back on every save, so it is only honoured when it is a
     * file this employee's own upload wrote (exit-fnf/{employee id}/...).
     */
    public function downloadFnfAttachment(Request $request, $employee)
    {
        [$employee, $row] = $this->employeeWithExitRow($employee);
        $this->guardSameTenant($request, $employee);

        $att  = is_array($row?->fnf) ? ($row->fnf['attachment'] ?? null) : null;
        $path = is_array($att) ? ltrim(str_replace('\\', '/', trim((string) ($att['path'] ?? ''))), '/') : '';

        if ($path === ''
            || str_contains($path, '..')
            || !str_starts_with($path, 'exit-fnf/' . $employee->id . '/')) {
            abort(404, 'No Full & Final document has been uploaded for this employee.');
        }

        $disk = \Illuminate\Support\Facades\Storage::disk('public');
        $name = trim((string) ($att['name'] ?? '')) ?: basename($path);

        /* On Azure, exists(), then the Content-Type and the Content-Length
           download() asks for, were three calls to the blob service for the
           same blob properties, each a network round trip, before the file
           itself was fetched. They are read once here and handed to
           download(), which then asks for neither: the same headers. A
           missing blob is the same 404; any other failure is the exception
           exists() threw. Other disks as before. */
        $adapter = method_exists($disk, 'getAdapter') ? $disk->getAdapter() : null;
        if ($adapter instanceof \League\Flysystem\AzureBlobStorage\AzureBlobStorageAdapter) {
            $normal = (new \League\Flysystem\WhitespacePathNormalizer())->normalizePath($path);
            try {
                $attrs = $adapter->fileSize($normal);
            } catch (\League\Flysystem\UnableToRetrieveMetadata $e) {
                $cause = $e->getPrevious();
                if ($cause instanceof \MicrosoftAzure\Storage\Common\Exceptions\ServiceException && $cause->getCode() === 404) {
                    abort(404, 'The Full & Final document is missing on storage.');
                }
                throw \League\Flysystem\UnableToCheckFileExistence::forLocation($normal, $cause ?? $e);
            }
            return $disk->download($path, $name, [
                'Content-Type'   => $attrs->mimeType(),
                'Content-Length' => $attrs->fileSize(),
            ]);
        }

        if (!$disk->exists($path)) {
            abort(404, 'The Full & Final document is missing on storage.');
        }

        return $disk->download($path, $name);
    }

    public function rehire(Request $request, $employee)
    {
        $employee = Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee, 'can_edit');
        $this->guardNotSelf($request, $employee);

        $data = $request->validate([
            'restart_onboarding' => 'nullable|boolean',
            'note'               => 'nullable|string|max:500',
            'rejoining_date'     => [
                'nullable',
                'date',
                'after_or_equal:' . now()->toDateString(),
                'before_or_equal:' . now()->addYears(2)->toDateString(),
            ],
        ], [
            'rejoining_date.after_or_equal'  => 'The rejoining date cannot be in the past — it is the day this employee returns.',
            'rejoining_date.before_or_equal' => 'The rejoining date cannot be more than two years ahead.',
        ]);

        $exit = EmployeeExit::where('employee_id', $employee->id)
            ->whereNull('rehired_at')
            ->orderByDesc('id')
            ->first();

        abort_if(!$exit, 422, 'This employee has no exit on record to rehire from.');

        if ($why = self::rehireBlockedReason($exit, $employee)) {
            abort(422, $why);
        }

        $restart = (bool) ($data['restart_onboarding'] ?? false);

        DB::transaction(function () use ($employee, $exit, $request, $restart, $data) {
            if ($employee->trashed()) {
                $employee->restore();
            }
            $employee->status = 'Active';

            if (!empty($data['rejoining_date'])) {
                $employee->date_of_joining = $data['rejoining_date'];
                \App\Models\SalaryStructure::where('employee_id', $employee->id)
                    ->where('status', 'active')
                    ->update(['effective_from' => $data['rejoining_date']]);
            }

            if ($restart) {
                $employee->onboarding_stage_completed = 0;
            }
            $employee->save();

            if ($employee->user) {
                $u = $employee->user;
                // Another active login with this address in the same branch (emails are unique per branch).
                $clash = \App\Support\EmailGuard::taken(
                    'login',
                    $u->email,
                    $u->client_id,
                    ['table' => 'users', 'id' => $u->id],
                    $u->branch_id,
                );
                abort_if($clash, 409, 'This email is now used by another active employee — update this person’s email before rehiring.');
                $u->update(['status' => 'active', 'email_active' => true]);
            }

            $exit->rehired_at = now();
            $exit->rehired_by = $request->user()?->id;
            $exit->rehire_restart_onboarding = $restart;
            $exit->rehire_note = $data['note'] ?? null;
            $exit->save();
        });

        return response()->json([
            'message' => $restart
                ? 'Employee reactivated — onboarding has been reopened so their details can be updated.'
                : 'Employee reactivated and now shows in the active employee list.',
            'employee' => [
                'id'     => $employee->id,
                'status' => $employee->fresh()->status,
                'restart_onboarding' => $restart,
            ],
        ]);
    }

    public function fnfSummary(Request $request, $employee)
    {
        $employee = Employee::withTrashed()->findOrFail($employee);
        $this->guardSameTenant($request, $employee);

        /* The exit row, the three-table check, the payroll period, the
           advances and the claims were six round trips one after another. On
           PostgreSQL they go as two (FetchTogether): the exit row with the table
           check, then the period, advances and claims, which need the last
           working day and the check. Each keeps its own SQL; values a caller
           reads come back as text, the form PDO gives them, so every figure is
           computed from the same inputs. PayrollService is not touched: the
           employee it prices is read as before. Other drivers keep the old path. */
        $ahead = $this->fnfReadAhead($employee);
        $exit  = $ahead ? $ahead['exit'] : EmployeeExit::where('employee_id', $employee->id)->first();
        $lwd  = $exit?->last_working_day
            ? \Carbon\Carbon::parse($exit->last_working_day)->startOfDay()
            : \Carbon\Carbon::now(self::DISPLAY_TZ)->startOfDay();
        $rows = $ahead ? $this->fnfReadRest($employee, $lwd) : null;

        return response()->json(['data' => [
            'last_working_day' => $lwd->toDateString(),
            'payroll'          => $this->fnfEarnedSalary($employee, $lwd, $exit?->notice_date, $rows ? $rows['period'] : false),
            'advances'         => $this->fnfAdvances($employee, $lwd, $rows['advances'] ?? null),
            'claims'           => $this->fnfClaims($employee, $rows['claims'] ?? null),
        ]]);
    }

    private const FNF_TABLES = ['advance_requests', 'advance_recovery_ledger', 'expense_claims'];

    private const FNF_ADVANCE_COLUMNS = [
        'id', 'advance_no', 'advance_type', 'amount', 'used_for', 'recovery_start', 'recovery_mode',
        'recovery_months', 'monthly_emi', 'recovery_direct_payments', 'employee_settled_at', 'settle_type',
        'settle_balance', 'settle_approval_status', 'settle_returned_at', 'settle_return_scheduled_at',
        'settle_return_payments', 'settle_reimbursement_claim_id',
    ];

    private const FNF_CLAIM_COLUMNS = ['id', 'claim_no', 'title', 'category_name', 'amount', 'sanctioned_amount', 'total_paid'];

    /** PostgreSQL, no table prefix: the only setup FetchTogether and the one-query table check serve. */
    private function fnfCanReadAhead(): bool
    {
        return DB::connection()->getDriverName() === 'pgsql' && DB::connection()->getTablePrefix() === '';
    }

    /**
     * Round one of fnfSummary: the exit row's two dates and the table check.
     * The check is the query fnfTableExists() makes and is kept for this
     * request the same way. Null when the read-ahead does not apply.
     *
     * @return array{exit: ?EmployeeExit}|null
     */
    private function fnfReadAhead(Employee $employee): ?array
    {
        if (!$this->fnfCanReadAhead()) return null;

        $rows = \App\Support\FetchTogether::run([
            // Only the two dates are read; as text they are the strings PDO returns for a date column.
            'exit'   => EmployeeExit::where('employee_id', $employee->id)
                ->selectRaw('last_working_day::text as last_working_day, notice_date::text as notice_date')
                ->limit(1),
            'tables' => DB::table(DB::raw('pg_class c, pg_namespace n'))
                ->whereRaw("n.nspname = current_schema() and c.relname in (?, ?, ?) and c.relkind in ('r', 'p') and n.oid = c.relnamespace", self::FNF_TABLES)
                ->select('c.relname'),
        ]);

        $found = array_column($rows['tables'], 'relname');
        \App\Support\RequestMemo::put('exit:fnf-tables', array_combine(
            self::FNF_TABLES,
            array_map(fn ($n) => in_array($n, $found, true), self::FNF_TABLES),
        ));

        // Same casts as a model PDO filled: the dates come out as the Carbon values the exit row gives.
        $exit = $rows['exit'] ? (new EmployeeExit())->setRawAttributes($rows['exit'][0], true) : null;
        if ($exit) $exit->exists = true;

        return ['exit' => $exit];
    }

    /**
     * Round two: the payroll period of the exit month, the approved advances
     * and the open claims, each only where fnfEarnedSalary / fnfAdvances /
     * fnfClaims would read it. Numeric, json and timestamp columns are read
     * as text, the strings PDO hands back for them.
     *
     * @return array{period: ?\App\Models\PayrollPeriod, advances: ?\Illuminate\Support\Collection, claims: ?\Illuminate\Support\Collection}
     */
    private function fnfReadRest(Employee $employee, \Carbon\Carbon $lwd): array
    {
        $text = fn (array $cols, array $asIs) => implode(', ', array_map(
            fn ($c) => in_array($c, $asIs, true) ? "\"{$c}\"" : "\"{$c}\"::text as \"{$c}\"", $cols));

        $queries = [
            // warmAdjustments() reads the period's id, client, branch, month and year, all integers.
            'period' => $this->fnfPeriodQuery($employee, $lwd)->select(['id', 'client_id', 'branch_id', 'month', 'year'])->limit(1),
        ];
        if ($this->fnfTableExists('advance_requests')) {
            $queries['advances'] = $this->fnfAdvancesQuery($employee)
                ->selectRaw($text(self::FNF_ADVANCE_COLUMNS, ['id', 'recovery_months', 'settle_reimbursement_claim_id']));
        }
        if ($this->fnfTableExists('expense_claims')) {
            $queries['claims'] = $this->fnfClaimsQuery($employee)
                ->selectRaw($text(self::FNF_CLAIM_COLUMNS, ['id']));
        }

        $rows = \App\Support\FetchTogether::run($queries);
        $objects = fn (string $key) => isset($rows[$key]) ? collect(array_map(fn ($r) => (object) $r, $rows[$key])) : null;

        return [
            'period'   => $rows['period'] ? \App\Models\PayrollPeriod::hydrate([$rows['period'][0]])->first() : null,
            'advances' => $objects('advances'),
            'claims'   => $objects('claims'),
        ];
    }

    private function fnfPeriodQuery(Employee $employee, \Carbon\Carbon $lwd)
    {
        return \App\Models\PayrollPeriod::where('client_id', $employee->client_id)
            ->where('branch_id', $employee->branch_id)
            ->where('month', (int) $lwd->month)
            ->where('year', (int) $lwd->year);
    }

    private function fnfAdvancesQuery(Employee $employee)
    {
        return DB::table('advance_requests')
            ->where('employee_id', $employee->id)
            ->whereRaw('LOWER(hr_status) = ?', ['approved']);
    }

    private function fnfClaimsQuery(Employee $employee)
    {
        return DB::table('expense_claims')
            ->where('employee_id', $employee->id)
            ->whereRaw('LOWER(hr_status) = ?', ['approved'])
            ->where(fn($q) => $q->whereNull('settlement_status')
                ->orWhereRaw('LOWER(settlement_status) <> ?', ['paid']));
    }

    /** $period: false to look it up here, as before; otherwise the period fnfReadRest() found (or null). */
    private function fnfEarnedSalary(Employee $employee, \Carbon\Carbon $lwd, $resignationDate = null, $period = false): array
    {
        /* The exit-month calculation reads this employee's approved payroll
           adjustments five times (bonus, incentive, deduction and their lines),
           one query each. PayrollService already has warmAdjustments(), which
           the monthly run uses to read them once; it is called here, on this
           request's own service instance and for this one employee, so the
           five readers pick from the same rows. PayrollService is unchanged,
           and nothing outside this call sees the warmed instance.

           The period is found the way earnedSalaryForExitMonth() finds it; an
           unsaved one stands in when the month has no period yet, exactly as
           it does there. */
        $payroll = app(\App\Services\PayrollService::class);
        $period  = ($period === false ? $this->fnfPeriodQuery($employee, $lwd)->first() : $period)
            ?: new \App\Models\PayrollPeriod([
                'client_id' => $employee->client_id,
                'branch_id' => $employee->branch_id,
                'month'     => (int) $lwd->month,
                'year'      => (int) $lwd->year,
            ]);
        $payroll->warmAdjustments($period, [(int) $employee->id]);

        return $payroll->earnedSalaryForExitMonth($employee, $lwd, $resignationDate);
    }

    /**
     * Whether one of the three tables the F&F figures read is there.
     *
     * The figures asked the database about each table separately, three
     * catalogue queries on every open of the F&F stage. The database is still
     * asked on every request; it is asked about all three in one query (the
     * same test Schema::hasTable() makes, for PostgreSQL), and the answer is
     * kept for the rest of that request only.
     */
    private function fnfTableExists(string $table): bool
    {
        $present = \App\Support\RequestMemo::once('exit:fnf-tables', function () {
            $names = self::FNF_TABLES;
            if (DB::connection()->getDriverName() !== 'pgsql' || DB::connection()->getTablePrefix() !== '') {
                return array_combine($names, array_map(fn ($n) => \Illuminate\Support\Facades\Schema::hasTable($n), $names));
            }
            $found = array_map(fn ($r) => $r->relname, DB::select(
                'select c.relname from pg_class c, pg_namespace n where n.nspname = current_schema()'
                . " and c.relname in (?, ?, ?) and c.relkind in ('r', 'p') and n.oid = c.relnamespace",
                $names,
            ));
            return array_combine($names, array_map(fn ($n) => in_array($n, $found, true), $names));
        });

        return $present[$table] ?? \Illuminate\Support\Facades\Schema::hasTable($table);
    }

    /** $rows: the advances fnfReadRest() already read, or null to read them here. */
    private function fnfAdvances(Employee $employee, \Carbon\Carbon $lwd, $rows = null): array
    {
        if (!$this->fnfTableExists('advance_requests')) {
            return ['total' => 0.0, 'items' => [], 'all_complete' => true, 'incomplete_count' => 0];
        }

        $rows ??= $this->fnfAdvancesQuery($employee)->get(self::FNF_ADVANCE_COLUMNS);

        $hasReturnLedger = $this->fnfTableExists('advance_recovery_ledger');
        $items = [];
        $total = 0.0;
        $incomplete = 0;

        foreach ($rows as $r) {
            $amount = (float) $r->amount;
            if ($amount <= 0) continue;
            $usedFor = strtolower((string) ($r->used_for ?? 'self'));

            if ($usedFor !== 'company') {
                $recovered = 0.0;
                $directPaid = round(array_sum(array_map(
                    fn($p) => (float) ($p['amount'] ?? 0),
                    json_decode((string) ($r->recovery_direct_payments ?? '[]'), true) ?: []
                )), 2);
                if ($r->recovery_start) {
                    $start = \Carbon\Carbon::parse($r->recovery_start)->startOfDay();
                    if ($start->lte($lwd)) {
                        if ($r->recovery_mode === 'emi') {
                            $emi     = (float) ($r->monthly_emi ?: round($amount / max(1, (int) ($r->recovery_months ?: 1)), 2));
                            $elapsed = $start->copy()->startOfMonth()->diffInMonths($lwd->copy()->startOfMonth()) + 1;
                            $elapsed = min($elapsed, max(1, (int) ($r->recovery_months ?: 1)));
                            $recovered = min($amount, round($emi * $elapsed, 2));
                        } else {
                            $recovered = $amount;
                        }
                    }
                }
                $recovered   = round(min($amount, $recovered + $directPaid), 2);
                $outstanding = round($amount - $recovered, 2);
                if ($outstanding <= 0.005) continue;
                $total += $outstanding;
                $items[] = [
                    'id' => $r->id,
                    'reference' => $r->advance_no,
                    'type' => $r->advance_type,
                    'used_for' => 'self',
                    'amount' => round($amount, 2),
                    'recovered' => round($recovered, 2),
                    'outstanding' => $outstanding,
                    'settle_state' => 'self_recover',
                    'complete' => true,
                    'note' => $directPaid > 0.005
                        ? 'Balance after direct pay-off recovered from the final settlement.'
                        : 'Recover the outstanding balance from the final settlement.',
                ];
                continue;
            }

            $settled = (bool) $r->employee_settled_at && ($r->settle_approval_status === 'approved');
            $balance = round((float) $r->settle_balance, 2);

            if (!$settled) {
                $incomplete++;
                $items[] = [
                    'id' => $r->id,
                    'reference' => $r->advance_no,
                    'type' => $r->advance_type,
                    'used_for' => 'company',
                    'amount' => round($amount, 2),
                    'recovered' => 0.0,
                    'outstanding' => 0.0,
                    'settle_state' => 'not_settled',
                    'complete' => false,
                    'note' => 'Company advance not settled/approved yet — settle it before closing the exit.',
                ];
                continue;
            }

            $type = (string) ($r->settle_type ?? 'equal');

            if ($type === 'return') {
                $pays = json_decode((string) ($r->settle_return_payments ?? '[]'), true) ?: [];
                $approvedDirect = 0.0;
                foreach ($pays as $p) {
                    if (($p['status'] ?? 'approved') === 'approved') $approvedDirect += (float) ($p['amount'] ?? 0);
                }
                $payrollReturned = $hasReturnLedger
                    ? (float) DB::table('advance_recovery_ledger')
                        ->where('advance_request_id', $r->id)->where('stream', 'return')->sum('amount')
                    : 0.0;
                $returned    = round(min($balance, $approvedDirect + $payrollReturned), 2);
                $outstanding = round(max(0, $balance - $returned), 2);
                $complete    = (bool) $r->settle_returned_at || $outstanding <= 0.005;
                if (!$complete) $incomplete++;
                if ($outstanding > 0.005) $total += $outstanding;
                $items[] = [
                    'id' => $r->id,
                    'reference' => $r->advance_no,
                    'type' => $r->advance_type,
                    'used_for' => 'company',
                    'amount' => round($amount, 2),
                    'recovered' => $returned,
                    'outstanding' => $outstanding,
                    'settle_state' => $complete ? 'return_complete' : 'return_pending',
                    'complete' => $complete,
                    'note' => $complete
                        ? 'Unspent balance returned in full.'
                        : 'Employee still owes the unreturned balance — recover it in the F&F (or wait for approval of pending payments).',
                ];
                continue;
            }

            if ($type === 'reimburse') {
                $raised = (bool) $r->settle_reimbursement_claim_id;
                if (!$raised) $incomplete++;
                $items[] = [
                    'id' => $r->id,
                    'reference' => $r->advance_no,
                    'type' => $r->advance_type,
                    'used_for' => 'company',
                    'amount' => round($amount, 2),
                    'recovered' => round($amount, 2),
                    'outstanding' => 0.0,
                    'settle_state' => $raised ? 'reimburse_raised' : 'reimburse_pending',
                    'complete' => $raised,
                    'note' => $raised
                        ? 'Over-spend reimbursement raised — paid to the employee via the claims section.'
                        : 'Over-spend not yet raised as a reimbursement claim — raise it before closing the exit.',
                ];
                continue;
            }

            $items[] = [
                'id' => $r->id,
                'reference' => $r->advance_no,
                'type' => $r->advance_type,
                'used_for' => 'company',
                'amount' => round($amount, 2),
                'recovered' => round($amount, 2),
                'outstanding' => 0.0,
                'settle_state' => 'settled_equal',
                'complete' => true,
                'note' => 'Settled — spend equals the advance.',
            ];
        }

        return [
            'total'            => round($total, 2),
            'items'            => $items,
            'all_complete'     => $incomplete === 0,
            'incomplete_count' => $incomplete,
        ];
    }

    /** $rows: the claims fnfReadRest() already read, or null to read them here. */
    private function fnfClaims(Employee $employee, $rows = null): array
    {
        if (!$this->fnfTableExists('expense_claims')) {
            return ['total' => 0.0, 'items' => []];
        }

        $rows ??= $this->fnfClaimsQuery($employee)->get(self::FNF_CLAIM_COLUMNS);

        $items = [];
        $total = 0.0;
        foreach ($rows as $r) {
            $payable = (float) ($r->sanctioned_amount ?? 0) > 0
                ? (float) $r->sanctioned_amount
                : (float) $r->amount;
            $due = round($payable - (float) ($r->total_paid ?? 0), 2);
            if ($due <= 0.005) continue;

            $total += $due;
            $items[] = [
                'id'        => $r->id,
                'reference' => $r->claim_no,
                'title'     => $r->title ?: $r->category_name,
                'amount'    => round($payable, 2),
                'paid'      => round((float) ($r->total_paid ?? 0), 2),
                'due'       => $due,
            ];
        }

        return ['total' => round($total, 2), 'items' => $items];
    }

    private function resolveFinalStatus(string $exitType): string
    {
        return match ($exitType) {
            'Termination', 'Absconding' => 'Terminated',
            default                     => 'Resigned',
        };
    }

    private function assertLastWorkingDayWithinNotice(EmployeeExit $row, Employee $employee, $storedLwd): void
    {
        $lwd = $row->last_working_day;
        if (!$lwd || !$row->notice_date) {
            return;
        }
        $normalize = fn($d) => $d ? \Carbon\Carbon::parse($d)->toDateString() : null;
        if ($normalize($lwd) === $normalize($storedLwd)) {
            return;
        }
        if (!\App\Support\ProbationGuard::noticePeriodApplies($employee, $row->notice_date)) {
            return;
        }
        $days = $this->noticePeriodDays($employee);
        if ($days <= 0) {
            return;
        }

        $end = \Carbon\Carbon::parse($row->notice_date)->startOfDay()->addDays($days - 1);
        if (\Carbon\Carbon::parse($lwd)->startOfDay()->gt($end)) {
            abort(422, 'Last working day cannot be after the notice period end date ('
                . $end->format('j M Y') . '). It may be the same day, or earlier.');
        }
    }

    public static function rehireBlockedReason(?EmployeeExit $exit, ?Employee $employee): ?string
    {
        if (!$exit) {
            return 'This employee has no exit on record to rehire from.';
        }
        if (strcasecmp((string) $exit->blacklisted, 'Yes') === 0) {
            return 'This employee is blacklisted and cannot be rehired.';
        }

        $type = trim((string) ($exit->exit_type ?? ''));
        if ($type === '') {
            return 'No exit type on record — rehire is unavailable.';
        }
        if (strcasecmp($type, 'Termination') === 0) {
            return 'A terminated employee cannot be rehired from here — this needs a fresh hiring process.';
        }
        if (strcasecmp($type, 'Absconding') === 0) {
            return 'An employee who absconded cannot be rehired from here — this needs a fresh hiring process.';
        }

        if (strcasecmp($type, 'Resignation without notice period') === 0) {
            $asOf = $exit->notice_date ?: $exit->last_working_day;
            if ($asOf && \App\Support\ProbationGuard::isOnProbation($employee, \Carbon\Carbon::parse($asOf)->startOfDay())) {
                return 'This employee resigned during their probation period without serving notice — rehiring needs a fresh hiring process.';
            }
        }

        return null;
    }

    private function applyTerminationBlacklist(EmployeeExit $row): void
    {
        if (strcasecmp((string) ($row->exit_type ?? ''), 'Termination') !== 0) {
            return;
        }
        $row->blacklisted = 'Yes';
        if (trim((string) $row->blacklist_reason) === '') {
            $row->blacklist_reason = 'Blacklisted automatically — exit type: Termination.';
        }
    }

    private function noticePeriodDays(Employee $employee): int
    {
        $n = $employee->notice_period_days;
        if ($n !== null && $n !== '' && is_numeric($n)) {
            return (int) $n;
        }
        return preg_match('/(\d+)/', (string) $employee->notice_period, $m) ? (int) $m[1] : 0;
    }

    private function applyNoticeWaiver(EmployeeExit $row, Employee $employee): void
    {
        if (\App\Support\ProbationGuard::noticePeriodApplies($employee, $row->notice_date)) {
            return;
        }
        $row->notice_days_required     = 0;
        $row->notice_days_served       = 0;
        $row->notice_days_unserved     = 0;
        $row->notice_per_day_rate      = 0;
        $row->notice_settlement_amount = 0;
        $row->notice_settlement_status = 'NA';
    }

    private function stampDocumentRelease(EmployeeExit $row, bool $wasReleased, Request $request): void
    {
        $isReleased = (bool) $row->documents_released;

        if (!$this->isFnfSettled($row)) {
            $row->documents_released    = false;
            $row->documents_released_at = null;
            $row->documents_released_by = null;
            abort_if(
                $isReleased,
                422,
                'Exit documents cannot be released until the Full & Final settlement has been paid.'
            );
            return;
        }

        if ($isReleased === $wasReleased) {
            return;
        }
        $row->documents_released_at = $isReleased ? now() : null;
        $row->documents_released_by = $isReleased ? $request->user()?->id : null;
    }

    private function isFnfPaid(EmployeeExit $row): bool
    {
        $status = data_get($row->fnf, 'meta.payStatus');
        if (is_string($status) && strcasecmp($status, 'Paid') === 0) {
            return true;
        }
        $approval = data_get($row->fnf, 'meta.approval');
        $payDate  = data_get($row->fnf, 'meta.payDate');

        return is_string($approval) && strcasecmp($approval, 'Approved') === 0
            && is_string($payDate) && trim($payDate) !== '';
    }

    private function isFnfEmpty(EmployeeExit $row): bool
    {
        $earn = data_get($row->fnf, 'earn');
        $ded  = data_get($row->fnf, 'ded');

        return is_numeric($earn) && is_numeric($ded)
            && (float) $earn === 0.0 && (float) $ded === 0.0;
    }

    private function isFnfSettled(EmployeeExit $row): bool
    {
        return $this->isFnfPaid($row) || $this->isFnfEmpty($row);
    }

    private function lockedExitType(EmployeeExit $row): ?string
    {
        $existing = trim((string) ($row->exists ? $row->exit_type : ''));
        return $existing !== '' ? $existing : null;
    }

    private function assertExitTypeUnchanged(?string $locked, EmployeeExit $row): void
    {
        if ($locked === null) {
            return;
        }
        $incoming = trim((string) ($row->exit_type ?? ''));
        if ($incoming === '' || $incoming === $locked) {
            $row->exit_type = $locked;
            return;
        }
        abort(422, "The exit type cannot be changed once the exit has started (this case is a \"{$locked}\"). Cancel this exit and start a new one if the type is wrong.");
    }

    private const NO_NOTICE_TYPES = ['Resignation without notice period', 'Absconding'];

    private function servesNoNotice(?string $exitType): bool
    {
        return $exitType !== null
            && in_array($exitType, self::NO_NOTICE_TYPES, true);
    }

    private function resolveSettlementMode(string $exitType, ?string $noticeChoice = null): string
    {
        if ($this->servesNoNotice($exitType)) {
            return 'recover';
        }
        if ($exitType === 'Termination') {
            return $noticeChoice === 'no_pay' ? 'served' : 'pay_in_lieu';
        }
        return 'served';
    }

    private function applyNoticeChoice(EmployeeExit $row): void
    {
        if (strcasecmp((string) ($row->exit_type ?? ''), 'Termination') !== 0) {
            $row->notice_payment_choice = null;
            return;
        }
        if ($row->notice_payment_choice === 'no_pay') {
            $priced = round((float) ($row->notice_settlement_amount ?? 0), 2);

            $row->notice_days_required     = 0;
            $row->notice_days_served       = 0;
            $row->notice_days_unserved     = 0;
            $row->notice_per_day_rate      = 0;
            $row->notice_settlement_amount = 0;
            $row->notice_settlement_status = 'NA';

            $fnf = $row->fnf;
            if ($priced > 0 && is_array($fnf)) {
                foreach (['earn', 'net'] as $key) {
                    if (isset($fnf[$key]) && is_numeric($fnf[$key])) {
                        $fnf[$key] = round(max(0, (float) $fnf[$key] - $priced), 2);
                    }
                }
                $row->fnf = $fnf;
            }
        }
    }

    private function validatePayload(Request $request): array
    {
        $data = $request->validate([
            'exit_type'             => 'nullable|in:Resignation,Resignation without notice period,Termination,Retirement,End of Contract,Absconding,Other',
            'initiated_by'          => 'nullable|in:Employee,HR,Manager',
            'reason_for_exit'       => 'nullable|string|max:60',
            'other_reason'          => 'nullable|string|max:255',
            'notice_date'           => 'nullable|date',
            'last_working_day'      => 'nullable|date|after_or_equal:notice_date',
            'reporting_manager_id'  => 'nullable|integer|exists:employees,id',
            'comments'              => 'nullable|string|max:2000',
            'business_impact'       => 'nullable|in:Low,Medium,High,Critical',
            'replacement_required'  => 'nullable|in:Yes — Immediate,Yes — Within 30 days,Yes — Within 90 days,No',

            'clearances'            => 'nullable|array',
            'asset_returns'         => 'nullable|array',
            'handover_notes'        => 'nullable|string|max:5000',

            'documents_released'    => 'nullable|boolean',

            'validation'            => 'nullable|array',
            'final_employee_status' => 'nullable|in:Active,Inactive,Exited',
            'profile_lock'          => 'nullable|in:Locked,Unlocked',
            'exit_case_status'      => 'nullable|in:Open,Closed',
            'hr_sign_off'           => 'nullable|in:Pending,Approved,Rejected',
            'blacklisted'           => 'nullable|in:Yes,No',
            'blacklist_reason'      => 'nullable|string|max:500',

            'notice_payment_choice'    => 'nullable|in:pay,no_pay',
            'notice_days_required'     => 'nullable|integer|min:0|max:365',
            'notice_days_served'       => 'nullable|integer|min:0|max:365',
            'notice_days_unserved'     => 'nullable|integer|min:0|max:365',
            'notice_settlement_basis'  => 'nullable|in:gross,basic',
            'notice_per_day_rate'      => 'nullable|numeric|min:0|max:99999999.99',
            'notice_settlement_amount' => 'nullable|numeric|min:0|max:99999999.99',
            'notice_settlement_status' => 'nullable|in:NA,Pending,Settled,Rejected',
            'notice_payment'           => 'nullable|array',

            'fnf'                   => 'nullable|array',
            'fnf.meta.payDate'      => 'nullable|date|before_or_equal:' . \Carbon\Carbon::now(self::DISPLAY_TZ)->toDateString(),

            'stage_status'          => 'nullable|array',
            'current_stage'         => 'nullable|integer|min:1|max:6',
        ], [
            'fnf.meta.payDate.before_or_equal' => 'Payment Date cannot be a future date. Please select today or a previous date.',
            'fnf.meta.payDate.date'            => 'Enter a valid payment date.',
        ]);

        if ($request->has('fnf')) {
            $fnf = $request->input('fnf');
            $data['fnf'] = is_array($fnf) ? $fnf : null;
        }

        return $data;
    }

    private function guardSameTenant(Request $request, Employee $employee, string $flag = 'can_view'): void
    {
        $user = $request->user();
        if (!$user) abort(401);
        $this->authorizeExit($user, $flag);
        if ($user->isSuperAdmin()) return;
        if ($employee->client_id && $user->client_id !== $employee->client_id) {
            abort(403, 'Employee belongs to a different organization.');
        }
    }

    private function guardNotSelf(Request $request, Employee $employee): void
    {
        $user = $request->user();
        if (!$user) abort(401);

        $selfByUserId = $employee->user_id !== null && (int) $employee->user_id === (int) $user->id;
        $selfByCode   = filled($user->employee_code) && filled($employee->emp_code)
            && strcasecmp(trim($user->employee_code), trim($employee->emp_code)) === 0;

        $isSelf = $selfByUserId || $selfByCode;

        abort_if(
            $isSelf,
            403,
            'You cannot run your own exit process. Ask another user with Exit Management access to process your exit.'
        );
    }

    private function authorizeExit($user, string $flag): void
    {
        if ($user->isSuperAdmin()) return;
        $moduleId = Module::idForSlug('hr.exit');
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Exit Management module not enabled.');
        }
        // The user's grants are read once per request (the exit overview runs
        // three of these handlers in one request).
        $allowed = \App\Support\UserPermissions::allows($user->id, $moduleId, $flag);
        if (!$allowed) abort(403, "Missing {$flag} on hr.exit");
    }

    private function liveNoticeDaysRequired(?EmployeeExit $row, Employee $employee): ?int
    {
        $stored = $row?->notice_days_required;
        if (!$row) return $stored;

        $status = (string) ($row->notice_settlement_status ?? 'NA');
        if (in_array($status, ['Settled', 'Rejected'], true)) {
            return $stored === null ? null : (int) $stored;
        }
        if (!\App\Support\ProbationGuard::noticePeriodApplies($employee, $row->notice_date)) {
            return 0;
        }
        return $this->noticePeriodDays($employee);
    }

    private function format(?EmployeeExit $row, Employee $employee): array
    {
        $isClosed  = (string) ($row?->exit_case_status ?? 'Open') === 'Closed';
        $managerId = $isClosed
            ? ($row?->reporting_manager_id ?? $employee->reporting_manager_id)
            : ($employee->reporting_manager_id ?? $row?->reporting_manager_id);

        $manager = ($row?->manager && (int) $row->manager->id === (int) $managerId)
            ? $row->manager
            : null;
        if (!$manager && $managerId) {
            $manager = Employee::withTrashed()
                ->select('id', 'first_name', 'middle_name', 'last_name', 'display_name', 'emp_code', 'status', 'deleted_at')
                ->find($managerId);
        }

        $managerPayload = null;
        if ($manager) {
            $mgrDisabled = $manager->deleted_at !== null
                || in_array((string) $manager->status, ['Resigned', 'Terminated', 'Inactive'], true);
            $managerPayload = [
                'id'           => $manager->id,
                'display_name' => $manager->display_name
                    ?: trim(($manager->first_name ?? '') . ' ' . ($manager->last_name ?? '')),
                'emp_code'     => $manager->emp_code,
                'disabled'     => $mgrDisabled,
            ];
        } elseif ($employee->reporting_manager_user_id) {
            $employee->loadMissing('reportingManagerUser');
            $u = $employee->reportingManagerUser;
            if ($u) {
                $managerPayload = [
                    'id'           => null,
                    'display_name' => $u->name ?: $u->email,
                    'emp_code'     => null,
                ];
            }
        }

        return [
            'id'                    => $row?->id,
            'employee_id'           => $employee->id,
            'exit_type'             => $row?->exit_type,
            'initiated_by'          => $row?->initiated_by,
            'reason_for_exit'       => $row?->reason_for_exit,
            'other_reason'          => $row?->other_reason,
            'notice_date'           => $row?->notice_date?->toDateString(),
            'last_working_day'      => $row?->last_working_day?->toDateString(),
            'reporting_manager_id'  => $managerId,
            'reporting_manager'     => $managerPayload,
            'comments'              => $row?->comments,
            'business_impact'       => $row?->business_impact,
            'replacement_required'  => $row?->replacement_required,

            'notice_settlement_mode'   => $this->resolveSettlementMode(
                (string) ($row?->exit_type ?? ''),
                $row?->notice_payment_choice,
            ),
            'notice_payment_choice'    => $row?->notice_payment_choice,
            'notice_days_required'     => $this->liveNoticeDaysRequired($row, $employee),
            'notice_days_served'       => $row?->notice_days_served,
            'notice_days_unserved'     => $row?->notice_days_unserved,
            'notice_settlement_basis'  => $row?->notice_settlement_basis,
            'notice_per_day_rate'      => $row?->notice_per_day_rate,
            'notice_settlement_amount' => $row?->notice_settlement_amount,
            'notice_settlement_status' => $row?->notice_settlement_status ?? 'NA',
            'notice_payment'           => $row?->notice_payment ?? null,

            'fnf'                   => $row?->fnf ?? null,

            'clearances'            => $row?->clearances ?? [],
            'asset_returns'         => $row?->asset_returns ?? [],
            'handover_notes'        => $row?->handover_notes,
            'documents_released'    => (bool) ($row?->documents_released ?? false),
            'documents_released_at' => $row?->documents_released_at?->toIso8601String(),

            'validation'            => $row?->validation ?? [],
            'final_employee_status' => $row?->final_employee_status,
            'profile_lock'          => $row?->profile_lock,
            'exit_case_status'      => $row?->exit_case_status ?? 'Open',
            'hr_sign_off'           => $row?->hr_sign_off,
            'blacklisted'           => $row?->blacklisted,
            'blacklist_reason'      => $row?->blacklist_reason,

            'stage_status'          => $row?->stage_status ?? null,
            'current_stage'         => $row?->current_stage ?? 1,
            'completed_at'          => $row?->completed_at?->toIso8601String(),
            'employee_status'       => $employee->status,
            'updated_at'            => $row?->updated_at?->toIso8601String(),

            // The in-force structure is read once and priced twice; it was
            // fetched separately for each of these two figures.
            'monthly_basic'         => $this->resolveMonthlyBasic($employee, $structure = $this->inForceStructure($employee) ?? false),
            'monthly_gross'         => $this->resolveMonthlyGross($employee, $structure),
        ];
    }

    private function inForceStructure(Employee $employee): ?\App\Models\SalaryStructure
    {
        return app(\App\Services\PayrollService::class)
            ->activeStructure($employee, \Carbon\Carbon::now(self::DISPLAY_TZ));
    }

    /** $structure: null = look it up; false = already looked up, none in force. */
    private function resolveMonthlyBasic(Employee $employee, $structure = null): float
    {
        $structure ??= $this->inForceStructure($employee);
        if ($structure) {
            $basic = (float) $structure->basicAmount();
            if ($basic > 0) return round($basic, 2);
            $gross = (float) $structure->monthly_gross;
            if ($gross > 0) return round($gross * 0.5, 2);
        }

        $annual = (float) ($employee->annual_salary ?? 0);
        return $annual > 0 ? round(($annual / 12) * 0.5, 2) : 0.0;
    }

    private function resolveMonthlyGross(Employee $employee, $structure = null): float
    {
        $structure ??= $this->inForceStructure($employee);
        if ($structure) {
            $gross = (float) $structure->monthly_gross;
            if ($gross > 0) return round($gross, 2);
            $basic = (float) $structure->basicAmount();
            if ($basic > 0) return round($basic * 2, 2);
        }

        $annual = (float) ($employee->annual_salary ?? 0);
        return $annual > 0 ? round($annual / 12, 2) : 0.0;
    }
}
