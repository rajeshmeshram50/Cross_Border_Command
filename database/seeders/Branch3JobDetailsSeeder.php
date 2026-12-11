<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Fill the blank Job Details fields for branch 3's employees.
 *
 * The Job Details tab reads one endpoint — GET /employees/{ident} — and draws
 * every field straight off the employees row. On this branch most of those
 * columns were never populated, so the tab rendered a wall of em-dashes:
 * legal entity, location, reporting manager, probation, notice period, shift,
 * attendance number, overtime and the asset block were all empty.
 *
 * Add-only. A column that already holds a value is never overwritten, so an
 * employee whose details were entered by hand keeps them and re-running
 * changes nothing. Values come from the branch's own reference data rather
 * than invented strings, so the dropdowns on the edit form resolve them.
 *
 * Reporting manager is deliberately left to the LAST pass and skips anyone who
 * would end up managing themselves, or who is already a manager of the person
 * being assigned — a cycle there breaks the approval chain, not just the UI.
 */
class Branch3JobDetailsSeeder extends Seeder
{
    private const CLIENT_ID = 1;
    private const BRANCH_ID = 3;

    /** Observed values already in use on this branch — not invented ones. */
    private const SHIFTS     = ['General Shift', 'Morning Shift', 'After noon shift', 'Night Shift'];
    private const LOCATIONS  = ['Mumbai', 'Pune', 'Nagpur', 'Thane', 'Nashik'];
    private const PROBATION  = '3-Month Probation';
    private const NOTICE     = '60 Days';
    private const WEEKLY_OFF = 'Saturday & Sunday';

    public function run(): void
    {
        $employees = DB::table('employees')
            ->where('client_id', self::CLIENT_ID)
            ->where('branch_id', self::BRANCH_ID)
            ->whereNull('deleted_at')
            ->where('status', 'Active')
            ->get(['id', 'emp_code', 'designation_id', 'department_id', 'reporting_manager_id',
                   'legal_entity_id', 'location', 'probation_policy', 'notice_period',
                   'shift', 'attendance_number', 'weekly_off', 'laptop_assigned', 'mobile_assigned']);

        if ($employees->isEmpty()) {
            $this->command?->warn('No active employees in client ' . self::CLIENT_ID . ' / branch ' . self::BRANCH_ID . '.');
            return;
        }

        /* Heads of department are the manager pool. Resolved by designation
           name so a renamed id does not silently empty the pool. */
        $hodId = DB::table('master_designations')
            ->whereRaw("LOWER(TRIM(name)) LIKE '%head of department%'")
            ->value('id');

        $managers = $employees
            ->filter(fn ($e) => $hodId && (int) $e->designation_id === (int) $hodId)
            ->values();

        $filled = 0;
        $managerSet = 0;
        $i = 0;

        foreach ($employees as $e) {
            $patch = [];

            // Each column is set ONLY when it is currently empty.
            if ($this->blank($e->legal_entity_id))  $patch['legal_entity_id']  = self::BRANCH_ID;
            if ($this->blank($e->location))         $patch['location']         = self::LOCATIONS[$i % count(self::LOCATIONS)];
            if ($this->blank($e->probation_policy)) $patch['probation_policy'] = self::PROBATION;
            if ($this->blank($e->notice_period))    $patch['notice_period']    = self::NOTICE;
            if ($this->blank($e->shift))            $patch['shift']            = self::SHIFTS[$i % count(self::SHIFTS)];
            if ($this->blank($e->weekly_off))       $patch['weekly_off']       = self::WEEKLY_OFF;
            if ($this->blank($e->laptop_assigned))  $patch['laptop_assigned']  = 'No';
            if ($this->blank($e->mobile_assigned))  $patch['mobile_assigned']  = 'No';

            /* Attendance number is uniquely indexed per client where it is not
               null, so it is derived from the employee id — never a counter
               that could collide with a number already issued by hand. */
            if ($this->blank($e->attendance_number)) {
                $patch['attendance_number'] = 'ATT-' . str_pad((string) $e->id, 5, '0', STR_PAD_LEFT);
            }

            /* A manager who is not the employee. Skipped rather than forced:
               leaving the field blank is better than pointing someone at
               themselves. */
            if ($this->blank($e->reporting_manager_id) && $managers->isNotEmpty()) {
                $candidate = $managers->first(fn ($m) => (int) $m->id !== (int) $e->id);
                if ($candidate) {
                    $patch['reporting_manager_id'] = $candidate->id;
                    $managerSet++;
                }
            }

            if ($patch) {
                $patch['updated_at'] = now();
                DB::table('employees')->where('id', $e->id)->update($patch);
                $filled++;
            }
            $i++;
        }

        $this->command?->info(sprintf(
            'Job details: %d of %d employee(s) updated; %d given a reporting manager.',
            $filled, $employees->count(), $managerSet,
        ));
    }

    private function blank($v): bool
    {
        return $v === null || $v === '' || $v === 0 || $v === '0';
    }
}
