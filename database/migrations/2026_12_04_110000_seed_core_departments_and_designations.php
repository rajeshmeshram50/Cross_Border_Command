<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Restores the departments and designations the system itself depends on,
 * written as the removed MasterDataSeeder wrote them — same names, codes and
 * descriptions — minus the parts that caused the bugs.
 *
 * Seeded GLOBALLY (client_id and branch_id NULL), like Countries and States:
 * every client and branch reads them through MasterVisibility's
 * `whereNull('client_id')->orWhere('client_id', $clientId)`, and tenants can
 * still add their own alongside.
 *
 * These names are not decoration — the code matches them:
 *   Sales / Purchase  ProductController and three product screens compare
 *                     `=== 'sales'` / `=== 'purchase'` to mask selling and
 *                     vendor fields. The spelling must stay exactly this.
 *   Sales / Legal     SalesVisibility::CUSTOMER_BOOK_DEPARTMENTS.
 *   Legal / IT        HrTemplateMatch picks the HR document category.
 *   Human Resources   Matched by nothing; seeded because every tenant needs it.
 *
 * Two deliberate differences from the old seeder:
 *   · `head` and `email` are left NULL. The old seeder wrote placeholder names
 *     ("Durgesh Urkude", "Sonal Pawar", …) which is what QA reported as dummy
 *     heads showing across branches. A global row cannot hold a per-branch
 *     head; it is read from the employee mapped to that department in that
 *     branch, and shows a dash until one is assigned.
 *   · Only the departments the code depends on, plus HR — not all ten.
 *
 * Re-runnable: each name is inserted only when no global row already holds it.
 */
return new class extends Migration
{
    /** name => [code, description] — codes kept from the original seeder. */
    private const DEPARTMENTS = [
        'Sales'           => ['DEPT-001', 'Revenue generation, client relations, order management'],
        'Human Resources' => ['DEPT-002', 'Recruitment, employee records, payroll, compliance'],
        'Purchase'        => ['DEPT-005', 'Procurement, vendor management, purchase orders'],
        'IT'              => ['DEPT-006', 'Infrastructure, system maintenance, application support'],
        'Legal'           => ['DEPT-007', 'Contract review, compliance, documentation'],
    ];

    /**
     * The designation IS its level. Five, as the original seeder had: the sixth
     * level, Director / CEO, is the Branch User, not an employee designation.
     */
    private const DESIGNATIONS = [
        'Head of Department (HOD)' => 'Department head, reports to the Branch Director (Branch User)',
        'Team Leader'              => 'Leads a team, reports to the HOD',
        'Executive'                => 'Individual contributor, reports to Team Leader',
        'Employee'                 => 'Standard employee',
        'Intern / Trainee'         => 'Trainee / intern',
    ];

    public function up(): void
    {
        $now = now();

        if (Schema::hasTable('master_departments')) {
            foreach (self::DEPARTMENTS as $name => [$code, $description]) {
                $exists = DB::table('master_departments')
                    ->whereNull('client_id')
                    ->whereRaw('LOWER(name) = ?', [strtolower($name)])
                    ->exists();
                if ($exists) {
                    continue;
                }
                DB::table('master_departments')->insert([
                    'client_id' => null, 'branch_id' => null,
                    'name' => $name, 'code' => $code, 'parent_id' => null,
                    'head' => null, 'email' => null, 'description' => $description,
                    'status' => 'Active', 'created_by' => null,
                    'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }

        if (Schema::hasTable('master_designations')) {
            foreach (self::DESIGNATIONS as $level => $description) {
                $exists = DB::table('master_designations')
                    ->whereNull('client_id')
                    ->whereRaw('LOWER(name) = ?', [strtolower($level)])
                    ->exists();
                if ($exists) {
                    continue;
                }
                DB::table('master_designations')->insert([
                    'client_id' => null, 'branch_id' => null,
                    'name' => $level, 'level' => $level,
                    'code' => null, 'department_id' => null, 'reports_to_id' => null,
                    'description' => $description, 'status' => 'Active', 'created_by' => null,
                    'created_at' => $now, 'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        /* Only the global rows this migration owns; a tenant's own department
           or designation of the same name is left alone. */
        if (Schema::hasTable('master_departments')) {
            DB::table('master_departments')->whereNull('client_id')
                ->whereIn('name', array_keys(self::DEPARTMENTS))->delete();
        }
        if (Schema::hasTable('master_designations')) {
            DB::table('master_designations')->whereNull('client_id')
                ->whereIn('name', array_keys(self::DESIGNATIONS))->delete();
        }
    }
};
