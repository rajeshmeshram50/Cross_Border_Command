<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Password Health keeps its computed index while the vault is unchanged
| (CredVaultController::healthIndexCached()). "Unchanged" is read on every call as the
| newest updated_at of the client's credentials and of its shares; credentials already
| have (client_id, updated_at). This is the same index for shares, so that read is one
| index lookup instead of a scan of every share of the client.
|
| Small table, normal build; lock_timeout gives up after 10 s if a long write holds it
| (run again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        DB::statement('create index if not exists cv_share_client_updated on credvault_shares (client_id, updated_at)');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_share_client_updated');
    }
};
