<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| API performance: PostgreSQL does not index foreign-key columns on its own.
| These are the foreign-key and tenant columns (client_id, branch_id, vendor_id,
| product_id ...) that list / filter / join queries use but that had no index.
| Audit columns (created_by, updated_by, *_by) are left out on purpose.
|
| Each index is created only if the table and column exist and no index starts
| with that column yet, so the migration is safe on every environment.
*/
return new class extends Migration
{
    private const COLUMNS = [
        'activity_logs' => ['branch_id'],
        'advance_recovery_ledger' => ['branch_id', 'client_id'],
        'approval_queue' => ['branch_id'],
        'attendance_punches' => ['attendance_id'],
        'attendances' => ['branch_id', 'user_id'],
        'clients' => ['plan_id'],
        'clm_agreement_library' => ['branch_id'],
        'clm_agreement_types' => ['branch_id'],
        'clm_clause_library' => ['branch_id'],
        'clm_clause_types' => ['branch_id'],
        'clm_lead_doc_needs' => ['branch_id'],
        'clm_segment_rules' => ['branch_id', 'segment_id'],
        'clm_signature_requests' => ['branch_id', 'lead_id'],
        'clm_tnc_categories' => ['branch_id'],
        'clm_tnc_library' => ['branch_id'],
        'clm_trade_doc_library' => ['branch_id'],
        'clm_trade_doc_names' => ['branch_id'],
        'consignee_customer' => ['customer_id'],
        'consignees' => ['branch_id'],
        'credvault_audit_logs' => ['branch_id'],
        'customers' => ['branch_id'],
        'department_permissions' => ['branch_id', 'module_id'],
        'departments' => ['branch_id', 'head_user_id'],
        'device_terminals' => ['branch_id', 'client_id'],
        'expense_batch_payments' => ['branch_id', 'employee_id'],
        'hr_document_template_versions' => ['branch_id'],
        'hr_onboarding_doc_selections' => ['branch_id'],
        'hr_onboarding_docset_locks' => ['branch_id', 'client_id'],
        'lead_acknowledgements' => ['branch_id', 'lead_ack_reason_id'],
        'lead_assignment_histories' => ['branch_id'],
        'lead_product_shared_prices' => ['branch_id', 'lead_id'],
        'lead_products' => ['branch_id', 'product_id'],
        'lead_task_managers' => ['branch_id', 'lead_id'],
        'leads' => ['branch_id', 'consignee_id', 'customer_id', 'lead_ack_reason_id', 'salesperson_id'],
        'modules' => ['parent_id'],
        'p2p_po_item_qty_histories' => ['branch_id', 'product_id', 'purchase_order_item_id'],
        'p2p_po_payment_requests' => ['branch_id'],
        'p2p_po_payments' => ['branch_id'],
        'p2p_po_refund_adjustments' => ['branch_id'],
        'p2p_po_refund_recoveries' => ['branch_id', 'client_id'],
        'p2p_purchase_order_documents' => ['branch_id'],
        'p2p_purchase_order_items' => ['product_id'],
        'p2p_purchase_orders' => ['branch_id', 'proforma_invoice_id'],
        'p2p_sourcing_product_suppliers' => ['sourcing_product_id'],
        'p2p_sourcing_products' => ['product_id', 'sourcing_target_id'],
        'p2p_spi_activities' => ['branch_id'],
        'p2p_spi_po_fulfilments' => ['branch_id', 'product_id'],
        'p2p_spi_scan_logs' => ['branch_id'],
        'p2p_suppliers' => ['branch_id'],
        'payments' => ['plan_id'],
        'plan_modules' => ['module_id'],
        'procurement_products' => ['procurement_id', 'vendor_id'],
        'procurements' => ['assign_id', 'branch_id', 'lead_id'],
        'product_vendor_maps' => ['vendor_id'],
        'products' => ['branch_id'],
        'proforma_invoices' => ['consignee_id', 'customer_id', 'opp_id', 'sales_manager_id', 'source_quotation_id'],
        'quotations' => ['consignee_id', 'customer_id', 'opp_id', 'sales_manager_id'],
        'sales_meetings' => ['branch_id', 'employee_id'],
        'sales_reminders' => ['branch_id', 'employee_id'],
        'secops_alerts' => ['git_event_id', 'repository_id'],
        'secops_git_commits' => ['git_event_id'],
        'segment_doc_uploads' => ['branch_id'],
        'shipment_orders' => ['branch_id', 'proforma_invoice_id'],
        'user_details' => ['employee_id'],
        'users' => ['department_id'],
        'vendor_addresses' => ['country_id', 'state_id'],
        'vendor_currency_locks' => ['branch_id', 'vendor_id'],
        'vendor_documents' => ['license_type_id'],
        'vendor_product_mappings' => ['product_id'],
        'vendors' => ['branch_id', 'classification_id', 'compliance_behaviour_id', 'risk_level_id', 'segment_id', 'vendor_behaviour_id', 'vendor_type_id'],
    ];

    public function up(): void
    {
        foreach (self::COLUMNS as $table => $columns) {
            if (!Schema::hasTable($table)) continue;
            foreach ($columns as $column) {
                if (!Schema::hasColumn($table, $column) || $this->hasLeadingIndex($table, $column)) continue;
                DB::statement(sprintf('CREATE INDEX IF NOT EXISTS %s ON %s (%s)',
                    $this->name($table, $column), $this->q($table), $this->q($column)));
            }
        }
    }

    public function down(): void
    {
        foreach (self::COLUMNS as $table => $columns) {
            foreach ($columns as $column) {
                DB::statement('DROP INDEX IF EXISTS ' . $this->name($table, $column));
            }
        }
    }

    private function hasLeadingIndex(string $table, string $column): bool
    {
        return (bool) DB::selectOne(
            'SELECT 1 FROM pg_index i
               JOIN pg_class t ON t.oid = i.indrelid
               JOIN pg_namespace n ON n.oid = t.relnamespace
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
              WHERE n.nspname = current_schema() AND t.relname = ? AND a.attname = ?
              LIMIT 1',
            [$table, $column]
        );
    }

    private function name(string $table, string $column): string
    {
        $name = "perf_{$table}_{$column}_idx";
        return strlen($name) <= 63 ? $name : 'perf_' . substr(md5($table . '.' . $column), 0, 20) . '_idx';
    }

    private function q(string $ident): string
    {
        return '"' . str_replace('"', '""', $ident) . '"';
    }
};
