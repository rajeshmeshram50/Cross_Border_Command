<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/*
| Integrity and search for the six CLM compliance masters: clm_segments, clm_authorities,
| clm_qc_documents, clm_kyc_documents, clm_dd_documents, clm_trade_licenses.
|
| 1. Foreign key branch_id -> branches. client_id, created_by and updated_by already have
|    foreign keys from their create migrations; branch_id was a plain column.
|    Orphan branch_ids are cleared first (set to NULL, which is how branch-less rows read
|    today) so the constraint can be added.
| 2. CHECK constraints on the enum-like columns, added NOT VALID: the constraint is
|    enforced for every new or changed row at once, and existing rows are not scanned
|    while the lock is held. Run VALIDATE CONSTRAINT separately when ready.
| 3. pg_trgm GIN indexes on name and code. The list search is ILIKE '%term%', which a btree
|    cannot serve. Needs the pg_trgm extension; if the server refuses to create it, the
|    indexes are skipped and the reason is logged, the rest still applies.
|
| Built WITHOUT "concurrently" (same reason as the CredVault indexes). lock_timeout gives up
| after 10 s rather than queueing behind a long write; run the migration again then.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private array $tables = [
        'clm_segments', 'clm_authorities', 'clm_qc_documents',
        'clm_kyc_documents', 'clm_dd_documents', 'clm_trade_licenses',
    ];

    /** table => [constraint name => CHECK expression] */
    private array $checks = [
        'clm_segments' => [
            'clm_seg_reg_chk'     => "regulatory_status in ('highly', 'less')",
            'clm_seg_bc_chk'      => "buyer_consignee in ('allowed', 'not_allowed')",
            'clm_seg_status_chk'  => "status in ('active', 'inactive')",
        ],
        'clm_authorities'    => ['clm_auth_status_chk' => "status in ('active', 'inactive')"],
        'clm_qc_documents'   => [
            'clm_qc_type_chk'    => "doc_type in ('cert', 'comp')",
            'clm_qc_status_chk'  => "status in ('active', 'inactive')",
        ],
        'clm_kyc_documents'   => ['clm_kyc_status_chk' => "status in ('active', 'inactive')"],
        'clm_dd_documents'    => ['clm_dd_status_chk'  => "status in ('active', 'inactive')"],
        'clm_trade_licenses'  => ['clm_tl_status_chk'  => "status in ('active', 'inactive')"],
    ];

    /** Search columns for the trigram indexes. */
    private array $trgm = [
        'clm_segments'       => ['name', 'code'],
        'clm_authorities'    => ['name', 'code', 'description'],
        'clm_qc_documents'   => ['name', 'code', 'purpose'],
        'clm_kyc_documents'  => ['name', 'code'],
        'clm_dd_documents'   => ['name', 'code'],
        'clm_trade_licenses' => ['name', 'code'],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");

        // 1. branch_id foreign keys. Clear orphans first so the constraint can be added.
        foreach ($this->tables as $table) {
            DB::statement("update {$table} set branch_id = null
                where branch_id is not null and branch_id not in (select id from branches)");
            if (!$this->hasConstraint("{$table}_branch_id_foreign")) {
                DB::statement("alter table {$table} add constraint {$table}_branch_id_foreign
                    foreign key (branch_id) references branches (id) on delete set null");
            }
        }

        // 2. CHECK constraints, NOT VALID: enforced for new and changed rows, no table scan now.
        foreach ($this->checks as $table => $defs) {
            foreach ($defs as $name => $expr) {
                if (!$this->hasConstraint($name)) {
                    DB::statement("alter table {$table} add constraint {$name} check ({$expr}) not valid");
                }
            }
        }

        // 3. Trigram search. Extension first, then indexes; a refused extension skips only these.
        try {
            DB::statement('create extension if not exists pg_trgm');
            foreach ($this->trgm as $table => $cols) {
                foreach ($cols as $col) {
                    $name = "{$table}_{$col}_trgm";
                    DB::statement("create index if not exists {$name} on {$table} using gin ({$col} gin_trgm_ops)");
                }
            }
        } catch (\Throwable $e) {
            Log::warning('CLM master trigram indexes skipped: ' . $e->getMessage());
        }

        foreach ($this->tables as $table) {
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->trgm as $table => $cols) {
            foreach ($cols as $col) {
                DB::statement("drop index if exists {$table}_{$col}_trgm");
            }
        }
        foreach ($this->checks as $table => $defs) {
            foreach (array_keys($defs) as $name) {
                DB::statement("alter table {$table} drop constraint if exists {$name}");
            }
        }
        foreach ($this->tables as $table) {
            DB::statement("alter table {$table} drop constraint if exists {$table}_branch_id_foreign");
        }
    }

    private function hasConstraint(string $name): bool
    {
        return DB::selectOne('select 1 from pg_constraint where conname = ?', [$name]) !== null;
    }
};
