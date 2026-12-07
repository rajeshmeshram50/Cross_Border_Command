<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| Remove every Super Admin (global, client_id NULL) entry from the client-level
| masters. Only Countries, States, State Codes, Address Types and Organization
| Types stay global. Records that point at a removed entry are kept and their
| link is set to NULL; department permissions of a removed department are
| deleted (the column is NOT NULL and the row is meaningless without it).
| System-managed rows (is_system = true) are left alone.
*/
return new class extends Migration
{
    /** master table => [[referencing_table, column], ...] */
    private const MASTERS = [
        'master_company'               => [],
        'master_bank_accounts'         => [['quotations', 'bank_account_id'], ['proforma_invoices', 'bank_account_id']],
        'master_departments'           => [
            ['employees', 'department_id'], ['users', 'department_id'], ['employee_onboarding_invites', 'department_id'],
            ['hiring_requests', 'department_id'], ['recruitments', 'department_id'], ['p2p_services', 'department_id'],
            ['credvault_credentials', 'department_id'], ['credvault_credential_shares', 'recipient_department_id'],
            ['master_departments', 'parent_id'], ['master_roles', 'department_id'], ['master_designations', 'department_id'],
        ],
        'master_roles'                 => [['employees', 'primary_role_id'], ['employees', 'ancillary_role_id'], ['recruitments', 'primary_role_id'], ['master_kpis', 'role_id']],
        'master_designations'          => [['employees', 'designation_id'], ['recruitments', 'designation_id'], ['master_designations', 'reports_to_id']],
        'master_port_of_loading'       => [],
        'master_port_of_discharge'     => [],
        'master_hsn_codes'             => [['products', 'hsn_id'], ['p2p_services', 'hsn_id']],
        'master_gst_percentage'        => [['products', 'gst_id'], ['p2p_services', 'gst_id'], ['p2p_service_suppliers', 'gst_id']],
        'master_currencies'            => [],
        'master_uom'                   => [['products', 'uom_id'], ['p2p_services', 'uom_id']],
        'master_packaging_material'    => [['products', 'packaging_material_id'], ['p2p_services', 'packaging_id']],
        'master_conditions'            => [['products', 'condition_id'], ['p2p_services', 'condition_id']],
        'master_incoterms'             => [['shipment_orders', 'inco_term_id']],
        'master_vendor_behaviour'      => [['vendors', 'vendor_behaviour_id']],
        'master_applicable_types'      => [],
        'master_license_name'          => [],
        'master_document_type'         => [],
        'master_haz_class'             => [['products', 'haz_class_id'], ['p2p_services', 'haz_class_id']],
        'master_compliance_behaviours' => [['vendors', 'compliance_behaviour_id']],
        'master_assets'                => [['employees', 'laptop_master_asset_id'], ['employees', 'mobile_master_asset_id']],
        'master_asset_categories'      => [['master_assets', 'asset_type_id']],
        'master_payment_terms'         => [],
        'master_approval_authority'    => [],
        'master_procurement_category'  => [],
        'master_sourcing_type'         => [],
        'master_deviation_reason'      => [],
        'master_match_exception'       => [],
        'master_advance_payment_rules' => [],
        'master_exchange_rate_log'     => [],
        'master_goods_service_flag'    => [],
        'master_vendor_directory'      => [['master_assets', 'vendor_id']],
        'master_warehouse_master'      => [],
        'master_zone_master'           => [],
        'master_rack_type_master'      => [],
        'master_temp_class_master'     => [],
        'master_racks'                 => [],
        'master_shelf_master'          => [],
        'master_digital_twin'          => [],
        'master_freezers'              => [],
        'master_overtime_rates'        => [],
    ];

    public function up(): void
    {
        $superAdmins = DB::table('users')->where('user_type', 'super_admin')->pluck('id')->all();
        if (!$superAdmins) return;

        // Collect the ids to remove first, so cross-master links resolve against the full set.
        $ids = [];
        foreach (array_keys(self::MASTERS) as $table) {
            if (!Schema::hasTable($table) || !Schema::hasColumn($table, 'client_id') || !Schema::hasColumn($table, 'created_by')) continue;
            $q = DB::table($table)->whereNull('client_id')->whereIn('created_by', $superAdmins);
            if (Schema::hasColumn($table, 'is_system')) $q->where(fn ($w) => $w->where('is_system', false)->orWhereNull('is_system'));
            $list = $q->pluck('id')->all();
            if ($list) $ids[$table] = $list;
        }
        if (!$ids) return;

        DB::transaction(function () use ($ids) {
            foreach ($ids as $table => $list) {
                foreach (self::MASTERS[$table] as [$refTable, $column]) {
                    if (!Schema::hasTable($refTable) || !Schema::hasColumn($refTable, $column)) continue;
                    DB::table($refTable)->whereIn($column, $list)->update([$column => null]);
                }
            }

            if (isset($ids['master_departments']) && Schema::hasTable('department_permissions')) {
                DB::table('department_permissions')->whereIn('department_id', $ids['master_departments'])->delete();
            }

            if (isset($ids['master_assets']) && Schema::hasColumn('employees', 'other_master_asset_ids')) {
                $assetIds = array_map('intval', $ids['master_assets']);
                DB::table('employees')->whereNotNull('other_master_asset_ids')->orderBy('id')
                    ->select(['id', 'other_master_asset_ids'])
                    ->chunkById(500, function ($rows) use ($assetIds) {
                        foreach ($rows as $e) {
                            $list = json_decode($e->other_master_asset_ids, true) ?: [];
                            $kept = array_values(array_filter($list, fn ($a) => !in_array((int) $a, $assetIds, true)));
                            if (count($kept) !== count($list)) {
                                DB::table('employees')->where('id', $e->id)->update(['other_master_asset_ids' => json_encode($kept)]);
                            }
                        }
                    });
            }

            foreach ($ids as $table => $list) {
                DB::table($table)->whereIn('id', $list)->delete();
            }
        });
    }

    public function down(): void
    {
        // Irreversible: the removed entries were dummy data. Restore from a DB backup if needed.
    }
};
