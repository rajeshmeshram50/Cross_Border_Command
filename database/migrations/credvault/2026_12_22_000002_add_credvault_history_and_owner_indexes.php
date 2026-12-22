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
| 4. cv_cred_owner_namekey (client, owner, type, name key) + code, name, for live
|    credentials: the import preview and the import look up only the names in the file
|    (ownNamesQuery(); the key is CredVaultController::NAME_KEY_SQL) instead of reading
|    every credential of the type (300,000 names on dev). cv_cred_namekey_st gives the
|    planner the key's statistics (it does not use a partial index's own). It replaces
|    cv_cred_owner_type (000001), built for that same read, which it covers (same leading
|    and included columns).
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
        foreach (['cv_transfer_user_kind', 'cv_transfer_kind_id', 'cv_cred_owner_id', 'cv_cred_owner_namekey'] as $name) {
            $old = DB::selectOne('select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass(?)', [$name]);
            if ($old && !$old->v) DB::statement("drop index if exists {$name}");
        }

        DB::statement('create index if not exists cv_transfer_user_kind on credvault_transfers (client_id, kind, user_id, id)');
        DB::statement('create index if not exists cv_transfer_kind_id on credvault_transfers (client_id, kind, id)');
        DB::statement('vacuum analyze credvault_transfers');
        DB::statement('create index if not exists cv_cred_owner_id on credvault_credentials (client_id, owner_id, id) where deleted_at is null');
        $key = "(case when coalesce(name, '') ~ '[^ -~]' then '' else lower(btrim(coalesce(name, ''))) end)";   // = NAME_KEY_SQL
        DB::statement("create index if not exists cv_cred_owner_namekey on credvault_credentials (client_id, owner_id, type, {$key}) include (code, name) where deleted_at is null");
        DB::statement("create statistics if not exists cv_cred_namekey_st on ({$key}) from credvault_credentials");
        DB::statement('drop index if exists cv_cred_owner_type');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_transfer_user_kind');
        DB::statement('drop index if exists cv_transfer_kind_id');
        DB::statement('drop index if exists cv_cred_owner_id');
        DB::statement('drop index if exists cv_cred_owner_namekey');
        DB::statement('drop statistics if exists cv_cred_namekey_st');
        DB::statement('create index if not exists cv_cred_owner_type on credvault_credentials (client_id, owner_id, type) include (code, name) where deleted_at is null');
    }
};
