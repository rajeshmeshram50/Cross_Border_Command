<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Import / Backup / Export history pages (credvault_transfers; dev: ~101,000 rows, 100,000
| of them one seeded account's imports), and the "Shared by me" badge.
|
| 1. cv_transfer_user_kind (client, kind, user, id): a user's own history, newest first.
|    The page is its first 10 entries and the total a count of index entries; before, the
|    page and its total read every row of that history (~2 s cold on dev).
| 2. cv_transfer_kind_id (client, kind, id): the same for an admin, who sees the whole
|    company's history.
|
| 3. cv_cred_owner_id (client, owner, id) for live credentials: the "Shared by me" badge
|    (sent with every vault list, and so with every save / edit / delete) counts the shares
|    on the user's own credentials. It read each of those credentials' table rows to check
|    the owner (dev: 100,000 shares, 171 ms warm, ~1 s cold); now it is read off this
|    narrow index. Normal build: saving credentials waits while it builds (seconds to a
|    minute on dev).
|
| (The import name lookup index first built here moved to 000003 with a better key; on a
| database where this already ran, 000003 replaces it.)
|
| lock_timeout gives up after 10 s if a long write holds a table (run the migration again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach (['cv_transfer_user_kind', 'cv_transfer_kind_id', 'cv_cred_owner_id'] as $name) {
            $old = DB::selectOne('select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass(?)', [$name]);
            if ($old && !$old->v) DB::statement("drop index if exists {$name}");
        }

        DB::statement('create index if not exists cv_transfer_user_kind on credvault_transfers (client_id, kind, user_id, id)');
        DB::statement('create index if not exists cv_transfer_kind_id on credvault_transfers (client_id, kind, id)');
        DB::statement('vacuum analyze credvault_transfers');
        DB::statement('create index if not exists cv_cred_owner_id on credvault_credentials (client_id, owner_id, id) where deleted_at is null');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_transfer_user_kind');
        DB::statement('drop index if exists cv_transfer_kind_id');
        DB::statement('drop index if exists cv_cred_owner_id');
    }
};
