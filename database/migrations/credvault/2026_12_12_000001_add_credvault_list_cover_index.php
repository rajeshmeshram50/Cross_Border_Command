<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CredVault lists on a large vault (200,000 credentials for one user on dev).
|
| The list badges count every credential the viewer can see, and a page is found by
| walking them newest first. Both read the full table row (encrypted secret, fields,
| notes: about 1 KB a row), so one list call read ~200 MB.
|
| This index holds only what those queries filter, sort and search on, for live rows:
| the badges and the page ids then come from the index alone (index-only scan,
| ~50 MB at 220,000 rows instead of 213 MB). The list code reads the page's ids
| from it first, then only those rows.
|
| Built CONCURRENTLY so the table stays writable while it builds (no transaction).
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('create index concurrently if not exists cv_cred_search_cover on credvault_credentials
            (client_id, vault, updated_at, id)
            include (owner_id, scope, department_id, branch_id, name, code, username, url, category_group, type, risk, strength, has_password, twofa, created_at)
            where deleted_at is null');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement('drop index concurrently if exists cv_cred_search_cover');
    }
};
