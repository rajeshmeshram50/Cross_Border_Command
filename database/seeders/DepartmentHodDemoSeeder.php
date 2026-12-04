<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * Test data for the branch-wise HOD: gives each department one Head of
 * Department in each branch, so the Department master's HOD column and
 * CredVault's Team Vault have something to show.
 *
 * One HOD per department PER BRANCH — that is the whole point of the column:
 * the same global department has a different head in every branch, and a dash
 * where none is mapped. A branch with fewer spare employees than departments
 * simply leaves the rest dashed, which is the case worth seeing too.
 *
 * Re-runnable: a department that already has an active HOD in that branch is
 * left alone, and only employees with no department of their own are taken.
 */
class DepartmentHodDemoSeeder extends Seeder
{
    private const HOD_LEVEL = 'head of department (hod)';

    public function run(): void
    {
        $hodId = DB::table('master_designations')
            ->whereRaw('LOWER(level) = ?', [self::HOD_LEVEL])
            ->orderBy('id')->value('id');

        if (! $hodId) {
            $this->command->error('No "Head of Department (HOD)" designation — run the 2026_12_04_110000 migration first.');
            return;
        }

        $clientIds = DB::table('employees')->whereNull('deleted_at')
            ->whereNotNull('client_id')->distinct()->pluck('client_id');

        foreach ($clientIds as $clientId) {
            $branchIds = DB::table('employees')->whereNull('deleted_at')
                ->where('client_id', $clientId)->whereNotNull('branch_id')
                ->distinct()->orderBy('branch_id')->pluck('branch_id');

            foreach ($branchIds as $branchId) {
                /* Departments this branch can see: the global ones plus its
                   client's own, same rule the master list uses. */
                $departments = DB::table('master_departments')
                    ->where(fn($q) => $q->whereNull('client_id')->orWhere('client_id', $clientId))
                    ->where(fn($q) => $q->whereNull('branch_id')->orWhere('branch_id', $branchId))
                    ->orderBy('id')->get(['id', 'name']);

                $free = DB::table('employees')->whereNull('deleted_at')
                    ->where('client_id', $clientId)->where('branch_id', $branchId)
                    ->whereNull('department_id')
                    ->whereRaw("LOWER(COALESCE(status, 'active')) = 'active'")
                    ->orderBy('id')->pluck('id');

                $next = 0;
                foreach ($departments as $dept) {
                    $taken = DB::table('employees')->whereNull('deleted_at')
                        ->where('branch_id', $branchId)
                        ->where('department_id', $dept->id)
                        ->where('designation_id', $hodId)
                        ->whereRaw("LOWER(COALESCE(status, 'active')) = 'active'")
                        ->exists();
                    if ($taken) {
                        $this->command->line(sprintf('  branch %-4s %-18s already has an HOD', $branchId, $dept->name));
                        continue;
                    }
                    if (! isset($free[$next])) {
                        $this->command->warn(sprintf('  branch %-4s %-18s no spare employee — stays dashed', $branchId, $dept->name));
                        continue;
                    }

                    $empId = $free[$next++];
                    DB::table('employees')->where('id', $empId)->update([
                        'department_id'  => $dept->id,
                        'designation_id' => $hodId,
                        'updated_at'     => now(),
                    ]);
                    $this->command->info(sprintf('  branch %-4s %-18s HOD = employee #%d', $branchId, $dept->name, $empId));
                }
            }
        }
    }
}
