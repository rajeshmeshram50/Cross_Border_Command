<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Audit Logs on a large log (dev: 3.6 s for a page).
|
| Every Audit Logs page also reads the summary cards, the most active user and the
| events per day over the whole date range (30 days by default). Those read user_id,
| credential_id, action and severity of every event in the range, and with only
| (client_id, created_at) indexed each event row is read from the table (detail, meta,
| user agent: the wide part). On dev the log is larger than the database's cache.
|
| This index holds those four columns, so the summary, top user and day counts are
| index-only scans, and (client_id, created_at, id) also gives the page its
| "newest first" order. ~75 bytes per event.
|
| Normal build: writing audit events waits while it builds (seconds); lock_timeout
| gives up after 10 s if a long write holds the table (run again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        $old = DB::selectOne("select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass('cv_audit_client_time_cover')");
        if ($old && !$old->v) DB::statement('drop index if exists cv_audit_client_time_cover');

        DB::statement('create index if not exists cv_audit_client_time_cover on credvault_audit_logs
            (client_id, created_at, id) include (user_id, credential_id, action, severity)');
        DB::statement('analyze credvault_audit_logs');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_audit_client_time_cover');
    }
};
