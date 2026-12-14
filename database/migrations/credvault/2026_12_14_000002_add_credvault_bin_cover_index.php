<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Recycle Bin on a large bin (dev: 3-4 s per open).
|
| Opening the bin counts every item for its badges and summary, and finds the next item
| to be deleted, over all of the client's binned credentials. The list index
| (cv_cred_search_cover) only holds live rows (deleted_at is null), so these read every
| binned row from the table itself (~1 KB each: secret, fields, notes): 15,000 items read
| 5,000 pages, and on dev the bin is bigger than the database's cache, so from disk.
|
| This index holds only binned rows, with what those queries filter and search on, so
| they become index-only scans: 15,000 items read 650 pages (8x less), 0 table reads.
| Live rows are not in it, so saving and listing credentials do not maintain it.
|
| Normal build: moving credentials to / from the bin waits while it builds (seconds);
| lock_timeout gives up after 10 s if a long write holds the table (run again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        $old = DB::selectOne("select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass('cv_cred_bin_cover')");
        if ($old && !$old->v) DB::statement('drop index if exists cv_cred_bin_cover');

        DB::statement('create index if not exists cv_cred_bin_cover on credvault_credentials
            (client_id, deleted_at, id)
            include (vault, owner_id, deleted_by, scope, risk, branch_id, type, name, code, category_group)
            where deleted_at is not null');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_cred_bin_cover');
    }
};
