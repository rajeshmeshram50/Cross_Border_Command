<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Import preview and import: "my credentials of this type with a name in the file"
| (CredVaultController::ownNamesQuery()). Before, both read every credential of the type
| (300,000 names on dev, 0.3-0.4 s each time).
|
| cv_cred_owner_namekey2 (client, owner, type, name key) + code, name, for live rows. The
| key is CredVaultController::NAME_KEY_SQL (the name's ASCII letters and digits, lowered
| without a locale) — the two texts must stay identical or the index is not used.
| cv_cred_namekey2_st gives the planner the key's statistics (it does not read a partial
| index's own).
|
| Replaces cv_cred_owner_namekey (an earlier key, built by 000002 where it ran: it sent
| every name with a non-ASCII character, e.g. "·", to a full scan) and cv_cred_owner_type
| (000001), built for that same read and covered by this one (same leading and included
| columns).
|
| Normal build (not concurrently): saving credentials waits while it builds, about a
| minute on dev; lock_timeout gives up after 10 s if a long write holds the table (run
| the migration again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private const KEY = "regexp_replace(translate(coalesce(name, ''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\u{0130}\u{212A}', 'abcdefghijklmnopqrstuvwxyzik'), '[^a-z0-9]+', '', 'g')";

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        $old = DB::selectOne("select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass('cv_cred_owner_namekey2')");
        if ($old && !$old->v) DB::statement('drop index if exists cv_cred_owner_namekey2');

        $key = self::KEY;
        DB::statement("create index if not exists cv_cred_owner_namekey2 on credvault_credentials (client_id, owner_id, type, ({$key})) include (code, name) where deleted_at is null");
        DB::statement("create statistics if not exists cv_cred_namekey2_st on ({$key}) from credvault_credentials");
        DB::statement('drop index if exists cv_cred_owner_namekey');
        DB::statement('drop statistics if exists cv_cred_namekey_st');
        DB::statement('drop index if exists cv_cred_owner_type');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_cred_owner_namekey2');
        DB::statement('drop statistics if exists cv_cred_namekey2_st');
        DB::statement('create index if not exists cv_cred_owner_type on credvault_credentials (client_id, owner_id, type) include (code, name) where deleted_at is null');
    }
};
