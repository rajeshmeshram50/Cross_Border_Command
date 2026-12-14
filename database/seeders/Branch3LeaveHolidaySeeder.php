<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Leave plan + holiday calendar for FY 2026-27, for one branch.
 *
 * Branch 3 of client 1 had 474 active employees of whom 61 carried no holiday
 * group and 443 were on no leave plan, so their profiles showed "No Holiday
 * Calendar assigned" and an empty Leave tab. The holiday group itself only ran
 * to December 2026 — the January-to-March tail of the financial year was
 * missing entirely.
 *
 * Three passes, each add-only and safe to re-run:
 *   1. top the holiday group up to the end of FY 26-27;
 *   2. give every employee without a holiday group the branch's group;
 *   3. put every employee without a leave plan on the branch's default.
 *
 * Nothing already set is overwritten: an employee on a different group or a
 * different plan keeps it, and a holiday already on a date is left alone. The
 * scope is a constant below rather than a guess at "every branch", because the
 * right group and the right plan differ per branch and picking them wrongly is
 * worse than doing nothing.
 */
class Branch3LeaveHolidaySeeder extends Seeder
{
    private const CLIENT_ID = 1;
    private const BRANCH_ID = 3;

    /** The group holidays actually live in; the branch's other group is empty. */
    private const HOLIDAY_GROUP = 'Indian Employee';

    /**
     * FY 2026-27 — 1 Apr 2026 to 31 Mar 2027.
     *
     * Only the fixed-date national holidays are listed. The lunar festivals
     * (Holi, Diwali, Eid, Janmashtami) move year to year and are deliberately
     * NOT guessed here: a wrong date in a holiday calendar is worse than a
     * missing one, because leave is calculated against it. Add those from the
     * published almanac once confirmed, or import them through
     * HR > Holiday > Import.
     */
    private const FY_2026_27 = [
        // date          type           name
        ['2026-10-02', 'Public',     'Gandhi Jayanti'],
        ['2027-01-26', 'Public',     'Republic Day'],
        ['2027-03-26', 'Restricted', 'Good Friday'],
    ];

    public function run(): void
    {
        $groupId = DB::table('holiday_groups')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(self::HOLIDAY_GROUP)])
            ->value('id');

        if (!$groupId) {
            $this->command?->warn(sprintf(
                'Holiday group "%s" not found in client %d / branch %d — nothing done.',
                self::HOLIDAY_GROUP, self::CLIENT_ID, self::BRANCH_ID,
            ));
            return;
        }

        $this->seedHolidays((int) $groupId);
        $this->assignHolidayGroup((int) $groupId);
        $this->assignLeavePlan();
    }

    /** Add the FY's missing dates. A date already in the group is left as it is. */
    private function seedHolidays(int $groupId): void
    {
        $existing = DB::table('holidays')
            ->where('holiday_group_id', $groupId)
            ->whereNull('deleted_at')
            ->pluck('date')
            ->map(fn ($d) => substr((string) $d, 0, 10))
            ->flip();

        /* The code sequence is read once and handed out in memory. Re-reading
           every code per row is what made the holiday import take seconds. */
        $max = 0;
        foreach (DB::table('holidays')->where('client_id', self::CLIENT_ID)->pluck('code') as $c) {
            if (preg_match('/^HOL-(\d+)$/i', (string) $c, $m)) $max = max($max, (int) $m[1]);
        }

        $now  = now();
        $rows = [];
        foreach (self::FY_2026_27 as [$date, $type, $name]) {
            if ($existing->has($date)) continue;
            $max++;
            $rows[] = [
                'client_id'        => self::CLIENT_ID,
                'branch_id'        => self::BRANCH_ID,
                'holiday_group_id' => $groupId,
                'code'             => 'HOL-' . str_pad((string) $max, 3, '0', STR_PAD_LEFT),
                'name'             => $name,
                'date'             => $date,
                'type'             => $type,
                'is_recurring'     => false,
                'description'      => 'FY 2026-27',
                'created_at'       => $now,
                'updated_at'       => $now,
            ];
        }

        if ($rows) DB::table('holidays')->insert($rows);

        $this->command?->info(sprintf(
            'Holidays: %d added, %d already present (group %d).',
            count($rows), count(self::FY_2026_27) - count($rows), $groupId,
        ));
    }

    /** Only employees carrying no group at all — an existing one is never moved. */
    private function assignHolidayGroup(int $groupId): void
    {
        $n = DB::table('employees')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->whereNull('deleted_at')
            ->where('status', 'Active')
            ->whereNull('holiday_group_id')
            ->update(['holiday_group_id' => $groupId, 'updated_at' => now()]);

        $this->command?->info("Holiday group: {$n} employee(s) assigned to group {$groupId}.");
    }

    /**
     * Put the unassigned on the branch's default plan.
     *
     * leave_plan_employees has a unique index on employee_id — one plan per
     * employee — so anyone already on a plan is skipped rather than moved.
     * The plan picked must carry leave types; see the query below.
     */
    private function assignLeavePlan(): void
    {
        /* A plan with NO leave types attached grants nothing: the profile still
           reads "No leave plan / types assigned yet", because the Leave tab is
           driven by the types, not by the membership row. This branch's flagged
           default is exactly such a plan, so is_default alone is not a safe
           rule — require types first, and only then prefer the default. */
        $plan = DB::table('master_leave_plans')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->where('status', 'Active')
            ->whereExists(fn ($q) => $q->selectRaw('1')
                ->from('leave_plan_leave_types')
                ->whereColumn('leave_plan_leave_types.leave_plan_id', 'master_leave_plans.id'))
            ->orderByDesc('is_default')
            ->orderBy('id')
            ->first(['id', 'plan_name', 'is_default']);

        if (!$plan) {
            $this->command?->warn(
                'No active leave plan in this branch has any leave type attached — '
                . 'employees left unassigned. Add types to a plan first '
                . '(HR > Leave > Leave Plans), then re-run.'
            );
            return;
        }

        $unassigned = DB::table('employees')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->whereNull('deleted_at')
            ->where('status', 'Active')
            ->whereNotIn('id', fn ($q) => $q->select('employee_id')->from('leave_plan_employees'))
            ->pluck('id');

        $now  = now();
        $rows = $unassigned->map(fn ($id) => [
            'leave_plan_id' => $plan->id,
            'employee_id'   => $id,
            'assigned_at'   => $now,
            'assigned_by'   => null,
            'created_at'    => $now,
            'updated_at'    => $now,
        ])->all();

        // Chunked: 443 rows in one statement is thousands of bound parameters.
        foreach (array_chunk($rows, 200) as $chunk) {
            DB::table('leave_plan_employees')->insert($chunk);
        }

        $this->command?->info(sprintf(
            'Leave plan: %d employee(s) assigned to "%s" (id %d%s).',
            count($rows), $plan->plan_name, $plan->id, $plan->is_default ? ', the default' : '',
        ));
    }
}
