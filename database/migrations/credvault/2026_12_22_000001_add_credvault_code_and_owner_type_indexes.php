<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Two small indexes for a large vault (dev: 418,000 credentials, 542 MB table).
|
| 1. cv_cred_code_seq (client, branch, code prefix, id): the next credential code (Add
|    form, every save) is the newest code of a prefix (CRD / CCRD) in a branch. It
|    walked ids backwards until it met that prefix: 12 s for CCRD on dev, where the
|    newest 400,000 credentials are CRD. credentialCodeQuery() adds the matching
|    split_part() condition. Includes deleted rows, as the code series does.
|
| 2. cv_cred_owner_type (client, owner, type) + code, name, for live rows: the import
|    preview and the import itself read "my credentials of this type" (duplicate names).
|    On a big account that read scattered table rows from disk (1-19 s on dev); it is
|    now answered from the index.
|
| Normal builds (not concurrently, see 000002): saving credentials waits while they
| build, under a minute on dev; lock_timeout gives up after 10 s if a long write holds
| the table (run again).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach (['cv_cred_code_seq', 'cv_cred_owner_type'] as $name) {
            $old = DB::selectOne('select i.indisvalid as v from pg_index i where i.indexrelid = to_regclass(?)', [$name]);
            if ($old && !$old->v) DB::statement("drop index if exists {$name}");
        }

        DB::statement("create index if not exists cv_cred_code_seq on credvault_credentials (client_id, branch_id, (split_part(code, '-', 1)), id)");
        DB::statement('create index if not exists cv_cred_owner_type on credvault_credentials (client_id, owner_id, type) include (code, name) where deleted_at is null');
        DB::statement('analyze credvault_credentials');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index if exists cv_cred_code_seq');
        DB::statement('drop index if exists cv_cred_owner_type');
    }
};
