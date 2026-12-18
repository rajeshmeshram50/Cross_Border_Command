<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM compliance masters (Segment, Authority, QC, KYC, DD, Trade Licence) list by
| client + branch, newest first (orderBy id desc), and filter on status or regulatory
| status. The only indexes were (client_id, code) unique and single-column branch_id,
| so every list sorted and then read the full row.
|
| Keys follow the CredVault pattern: tenant + branch first (every read is scoped by
| both), then the sort or filter column. INCLUDE holds the list columns so the default
| page is an index-only scan.
|
| Built WITHOUT "concurrently" for the same reason as CredVault: it waits behind old
| transactions. A normal build blocks writes to these small tables for a moment. The
| lock_timeout gives up after 10 s instead of queueing; run the migration again then.
|
| Not indexed here: the "ilike %term%" search on name / code / purpose. A btree cannot
| serve a leading wildcard; that needs pg_trgm, a separate decision.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    /** table => [index name => column list SQL] */
    private array $indexes = [
        'clm_segments' => [
            'clm_seg_scope_id'      => '(client_id, branch_id, id desc) include (code, name, status, regulatory_status, buyer_consignee)',
            'clm_seg_scope_reg'     => '(client_id, branch_id, regulatory_status, id)',
        ],
        'clm_authorities' => [
            'clm_auth_scope_id'     => '(client_id, branch_id, id desc) include (code, name, description, status)',
            'clm_auth_scope_status' => '(client_id, branch_id, status, id)',
        ],
        'clm_qc_documents' => [
            'clm_qc_scope_id'       => '(client_id, branch_id, id desc) include (code, name, purpose, issued_by, doc_type, status)',
            'clm_qc_scope_type'     => '(client_id, branch_id, doc_type, id)',
        ],
        'clm_kyc_documents' => [
            'clm_kyc_scope_id'      => '(client_id, branch_id, id desc) include (code, name, authority, expiry, status)',
            'clm_kyc_scope_status'  => '(client_id, branch_id, status, id)',
        ],
        'clm_dd_documents' => [
            'clm_dd_scope_id'       => '(client_id, branch_id, id desc) include (code, name, authority, expiry, status)',
            'clm_dd_scope_status'   => '(client_id, branch_id, status, id)',
        ],
        'clm_trade_licenses' => [
            'clm_tl_scope_id'       => '(client_id, branch_id, id desc) include (code, name, authority, validity, status)',
            'clm_tl_scope_status'   => '(client_id, branch_id, status, id)',
        ],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->indexes as $table => $defs) {
            foreach ($defs as $name => $cols) {
                // A half-built index from an interrupted run is invalid; drop it before retrying.
                $old = DB::selectOne('select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass(?)', [$name]);
                if ($old && !$old->v) DB::statement("drop index if exists {$name}");
                DB::statement("create index if not exists {$name} on {$table} {$cols}");
            }
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->indexes as $defs) {
            foreach (array_keys($defs) as $name) {
                DB::statement("drop index if exists {$name}");
            }
        }
    }
};
