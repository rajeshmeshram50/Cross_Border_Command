<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM-22: codes are unique per client and branch, but a NULL branch is never equal to another
| NULL in a unique index, so two client-level records could share a code. The new index treats
| a NULL branch as 0. Covers Segment, Authority and QC; the migration stops if duplicate
| client-level codes exist.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private array $tables = ['clm_segments', 'clm_authorities', 'clm_qc_documents'];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->tables as $table) {
            $dupes = DB::select("select count(*) as n from (select 1 from {$table} group by client_id, coalesce(branch_id, 0), code having count(*) > 1) d")[0]->n;
            if ((int) $dupes > 0) {
                throw new \RuntimeException("{$table} has {$dupes} duplicate code group(s). Clean them, then run this migration again.");
            }
        }
        foreach ($this->tables as $table) {
            DB::statement("create unique index if not exists {$table}_scope_code_unique on {$table} (client_id, (coalesce(branch_id, 0)), code)");
            // The old unique is a table constraint on some databases, an index on others.
            DB::statement("alter table {$table} drop constraint if exists {$table}_client_id_branch_id_code_unique");
            DB::statement("drop index if exists {$table}_client_id_branch_id_code_unique");
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->tables as $table) {
            DB::statement("drop index if exists {$table}_scope_code_unique");
            DB::statement("create unique index if not exists {$table}_client_id_branch_id_code_unique on {$table} (client_id, branch_id, code)");
        }
    }
};
