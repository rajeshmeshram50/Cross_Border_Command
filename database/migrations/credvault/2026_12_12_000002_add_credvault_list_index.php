<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CredVault lists, tab badges and search on a large vault (dev: 418,000 credentials,
| a 542 MB table on a database with 256 MB of cache).
|
| The badges count every credential the viewer can see, and a page's ids are found
| newest first; both read the whole table row (encrypted secret, fields, notes: about
| 1 KB a row). This index holds only what those queries filter, sort and search on, for
| live rows, so they become index-only scans (~4x less to read).
|
| Built WITHOUT "concurrently" on purpose: a concurrent build waits for every older
| transaction to end, and on dev it waited hours behind abandoned queries. A normal
| build blocks saving credentials (not reading them) while it runs, about 1-3 minutes
| at this size. lock_timeout makes it give up after 10 s instead of queueing behind a
| long write; run the migration again in that case. A half-built index left by an
| earlier interrupted concurrent build is dropped first.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        $old = DB::selectOne("select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass('cv_cred_search_cover')");
        if ($old && !$old->v) DB::statement('drop index if exists cv_cred_search_cover');

        DB::statement('create index if not exists cv_cred_search_cover on credvault_credentials
            (client_id, vault, updated_at, id)
            include (owner_id, scope, department_id, branch_id, name, code, username, url, category_group, type, risk, strength, has_password, twofa, created_at)
            where deleted_at is null');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_cred_search_cover');
    }
};
