<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM modules: foreign keys and indexes that were missing.
|
| 1. Foreign keys: clm_doc_code_counters.client_id and clm_lead_doc_needs (client, lead,
|    branch). Both tables were empty when this was written, so no rows need cleaning. Orphan
|    rows are still cleared first, so the migration also works on a later database.
| 2. Indexes for the contract and document masters (Document Control Panel, Trade Documents,
|    Agreements, Terms & Conditions, Clause Library): the list pages are scoped by
|    client + branch and sorted by id, and filter on status. Each gets
|    (client_id, branch_id, id) and (client_id, branch_id, status, id).
| 3. Trigram indexes on the name or title column, for the list search (ILIKE '%term%').
|
| Built WITHOUT "concurrently" (same reason as the earlier CLM index migrations). lock_timeout
| gives up after 10 s rather than queueing behind a long write; run it again then.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    /** table => [column, referenced table, on delete] */
    private array $foreignKeys = [
        'clm_doc_code_counters' => [
            ['client_id', 'clients', 'cascade'],
        ],
        'clm_lead_doc_needs' => [
            ['client_id', 'clients', 'cascade'],
            ['lead_id', 'leads', 'cascade'],
            ['branch_id', 'branches', 'set null'],
        ],
    ];

    /** index name => table, columns */
    private array $listIndexes = [
        'cl_dcp_scope_id'     => ['clm_segment_rules', '(client_id, branch_id, id)'],
        'cl_dcp_scope_status' => ['clm_segment_rules', '(client_id, branch_id, status, id)'],
        'cl_agt_scope_id'     => ['clm_agreement_types', '(client_id, branch_id, id)'],
        'cl_agt_scope_status' => ['clm_agreement_types', '(client_id, branch_id, status, id)'],
        'cl_agl_scope_id'     => ['clm_agreement_library', '(client_id, branch_id, id)'],
        'cl_agl_scope_status' => ['clm_agreement_library', '(client_id, branch_id, status, id)'],
        'cl_tdn_scope_id'     => ['clm_trade_doc_names', '(client_id, branch_id, id)'],
        'cl_tdn_scope_status' => ['clm_trade_doc_names', '(client_id, branch_id, status, id)'],
        'cl_tdl_scope_id'     => ['clm_trade_doc_library', '(client_id, branch_id, id)'],
        'cl_tdl_scope_status' => ['clm_trade_doc_library', '(client_id, branch_id, status, id)'],
        'cl_tnc_scope_id'     => ['clm_tnc_library', '(client_id, branch_id, id)'],
        'cl_tnc_scope_status' => ['clm_tnc_library', '(client_id, branch_id, status, id)'],
        'cl_tcat_scope_id'    => ['clm_tnc_categories', '(client_id, branch_id, id)'],
        'cl_tcat_scope_status'=> ['clm_tnc_categories', '(client_id, branch_id, status, id)'],
        'cl_clt_scope_id'     => ['clm_clause_types', '(client_id, branch_id, id)'],
        'cl_clt_scope_status' => ['clm_clause_types', '(client_id, branch_id, status, id)'],
        'cl_cll_scope_id'     => ['clm_clause_library', '(client_id, branch_id, id)'],
        'cl_cll_scope_status' => ['clm_clause_library', '(client_id, branch_id, status, id)'],
    ];

    /** index name => table, column (trigram, for ILIKE search) */
    private array $searchIndexes = [
        'cl_agt_name_trgm'  => ['clm_agreement_types', 'name'],
        'cl_agl_title_trgm' => ['clm_agreement_library', 'title'],
        'cl_tdn_name_trgm'  => ['clm_trade_doc_names', 'name'],
        'cl_tdl_name_trgm'  => ['clm_trade_doc_library', 'name'],
        'cl_tcat_name_trgm' => ['clm_tnc_categories', 'name'],
        'cl_clt_name_trgm'  => ['clm_clause_types', 'name'],
        'cl_cll_name_trgm'  => ['clm_clause_library', 'name'],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");

        foreach ($this->foreignKeys as $table => $fks) {
            foreach ($fks as [$col, $ref, $action]) {
                // Some databases predate a column; skip its key rather than fail the migration.
                if (!$this->hasColumn($table, $col)) continue;
                $name = "{$table}_{$col}_foreign";
                // Clear orphans first so the constraint can be added (set null where the column allows it).
                if ($action === 'set null') {
                    DB::statement("update {$table} set {$col} = null where {$col} is not null and {$col} not in (select id from {$ref})");
                } else {
                    DB::statement("delete from {$table} where {$col} is not null and {$col} not in (select id from {$ref})");
                }
                if (!$this->hasConstraint($name)) {
                    DB::statement("alter table {$table} add constraint {$name} foreign key ({$col}) references {$ref} (id) on delete {$action}");
                }
            }
        }

        foreach ($this->listIndexes as $name => [$table, $cols]) {
            DB::statement("create index if not exists {$name} on {$table} {$cols}");
        }

        try {
            DB::statement('create extension if not exists pg_trgm');
            foreach ($this->searchIndexes as $name => [$table, $col]) {
                DB::statement("create index if not exists {$name} on {$table} using gin ({$col} gin_trgm_ops)");
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('CLM search indexes skipped: ' . $e->getMessage());
        }

        foreach (array_unique(array_column(array_values($this->listIndexes), 0)) as $table) {
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach (array_keys($this->searchIndexes) as $name) {
            DB::statement("drop index if exists {$name}");
        }
        foreach (array_keys($this->listIndexes) as $name) {
            DB::statement("drop index if exists {$name}");
        }
        foreach ($this->foreignKeys as $table => $fks) {
            foreach ($fks as [$col]) {
                DB::statement("alter table {$table} drop constraint if exists {$table}_{$col}_foreign");
            }
        }
    }

    private function hasConstraint(string $name): bool
    {
        return DB::selectOne('select 1 from pg_constraint where conname = ?', [$name]) !== null;
    }

    private function hasColumn(string $table, string $column): bool
    {
        return DB::selectOne(
            'select 1 from information_schema.columns where table_schema = current_schema() and table_name = ? and column_name = ?',
            [$table, $column]
        ) !== null;
    }
};
