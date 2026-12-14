<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Put the sick-leave type on branch 3's default leave plan.
 *
 * Branch3LeaveHolidaySeeder put 443 employees on the branch's default plan,
 * but that plan carries NO leave types — and the Leave tab is driven by the
 * types, not by the membership row, so every one of those profiles still read
 * "No leave types configured on your plan yet".
 *
 * A plan's type row only grants anything once `is_setup` is true AND
 * `config_json` holds an accrual block; a bare join row shows as unconfigured.
 * The config below is copied from the one working row in this tenant
 * (plan 1 / Annual Leave) with the quota changed, so it matches what the
 * Leave Plan screen itself writes rather than being invented here.
 *
 * Scope note: a plan is shared. Adding the type here grants it to EVERY
 * employee on that plan, which is the point — the branch default should carry
 * the branch's entitlements — but it is not a per-employee change, and there
 * is no way to make it one without moving that employee to a plan of their own.
 *
 * Add-only and safe to re-run: a type already on the plan is left untouched,
 * including its quota.
 */
class Branch3SickLeaveTypeSeeder extends Seeder
{
    private const CLIENT_ID = 1;
    private const BRANCH_ID = 3;

    /** Short code, not name — the type is recorded as "Seek Leave" here. */
    private const TYPE_CODE = 'SL';

    /** Days per year. Change this before running if the policy differs. */
    private const YEARLY_QUOTA = 12;

    public function run(): void
    {
        $type = DB::table('master_leave_types')
            ->where('client_id', self::CLIENT_ID)
            ->whereRaw('UPPER(TRIM(short_code)) = ?', [self::TYPE_CODE])
            ->first(['id', 'name', 'short_code']);

        if (!$type) {
            $this->command?->warn('Leave type "' . self::TYPE_CODE . '" not found — nothing done.');
            return;
        }

        $plan = DB::table('master_leave_plans')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->where('status', 'Active')
            ->orderByDesc('is_default')
            ->orderBy('id')
            ->first(['id', 'plan_name']);

        if (!$plan) {
            $this->command?->warn('No active leave plan in this branch — nothing done.');
            return;
        }

        $already = DB::table('leave_plan_leave_types')
            ->where('leave_plan_id', $plan->id)
            ->where('leave_type_id', $type->id)
            ->exists();

        if ($already) {
            $this->command?->info(sprintf(
                '"%s" is already on plan %d — left as it is.', $type->name, $plan->id,
            ));
            return;
        }

        $now = now();
        DB::table('leave_plan_leave_types')->insert([
            'leave_plan_id' => $plan->id,
            'leave_type_id' => $type->id,
            'is_setup'      => true,
            'quota_summary' => self::YEARLY_QUOTA . ' days/year',
            'eoy_summary'   => 'Reset to zero',
            'config_json'   => json_encode($this->config()),
            'created_at'    => $now,
            'updated_at'    => $now,
        ]);

        $members = DB::table('leave_plan_employees')->where('leave_plan_id', $plan->id)->count();

        $this->command?->info(sprintf(
            '"%s" (%s) added to plan %d "%s" at %d days/year — %d employee(s) on that plan.',
            $type->name, $type->short_code, $plan->id,
            mb_strimwidth($plan->plan_name, 0, 30, '…'), self::YEARLY_QUOTA, $members,
        ));
    }

    /** Same shape the Leave Plan screen writes; only the quota differs. */
    private function config(): array
    {
        $year  = (int) now()->year;
        $quota = [];
        for ($y = $year; $y < $year + 4; $y++) $quota[(string) $y] = self::YEARLY_QUOTA;

        return [
            'accrual' => [
                'unit' => 'days', 'unlimited' => false,
                'yearlyQuota' => self::YEARLY_QUOTA, 'quotaByYear' => $quota,
                'unlimitedYears' => [], 'mode' => 'immediate', 'frequency' => 'monthly',
                'dayOfMonth' => 1, 'variesEachMonth' => false,
                'attendanceDaysWorked' => 0, 'attendanceDaysAccrued' => 0,
                'leaveExpires' => ['enabled' => false, 'unit' => 'day', 'days' => 0],
                'restrictByAttendance' => false,
                'noAccrualIfOnLeaveFor' => ['enabled' => false, 'days' => 30],
                'noAccrualIfBalanceExceeds' => ['enabled' => false, 'days' => 20],
                'noAccrualIfJoiningAfter' => ['enabled' => false, 'day' => 4],
                'managersCanGrantExtra' => true,
                'employeeOverdraft' => ['enabled' => false, 'days' => 1],
                'accrueByTenure' => false,
            ],
            'leaveApp' => [
                'allowHalfDay' => true, 'priorNoticeNeeded' => false, 'limitBackdated' => true,
                'backdatedWithin' => ['enabled' => true, 'days' => 25],
                'backdatedBefore' => ['enabled' => false, 'day' => 1],
                'roundBalances' => ['enabled' => false, 'direction' => null, 'unit' => null],
                'commentMandatory' => true, 'preventSelfApply' => false,
                'attachmentsAfter' => ['enabled' => false, 'days' => 0],
                'earliestApply' => ['enabled' => false, 'days' => 0],
                'cannotUseSameYear' => false, 'preventFutureExpected' => true,
                'minIfBalanceMore' => ['enabled' => false, 'balance' => 0, 'minDays' => 0],
                'managerCannotOverride' => false,
                'maxPerMonth' => ['enabled' => false, 'days' => 0],
            ],
            'approval' => [
                'required' => true, 'approverRole' => 'reporting_manager',
                'autoApproveIfMissing' => false, 'doNotEmailEveryRequest' => false,
                'chain' => [['approver_kind' => 'reporting_manager', 'approver_role' => null]],
            ],
            'yearEnd' => [
                'encashmentAllowed' => false, 'carryForward' => 'reset', 'carryForwardCap' => 0,
                'carriedExpiresIn' => ['enabled' => false, 'days' => 90],
                'expiryUnchanged' => true, 'applyForNextYear' => false,
            ],
            'probation' => [
                'prorateFirstMonth' => ['enabled' => true, 'basis' => 'date'],
                'accrueDuringProbation' => false, 'afterProbationStart' => 'immediate',
                'waitingDays' => 10, 'prorateAfterProbationBasis' => 'date',
                'newJoinersAfter' => ['enabled' => true, 'days' => 0, 'basis' => 'joining_date'],
                'maxDuringProbation' => ['enabled' => false, 'days' => 0],
            ],
            'noticePeriod' => [
                'prorateOnExit' => false,
                'noticeExtension' => ['enabled' => true, 'times' => 0],
            ],
        ];
    }
}
