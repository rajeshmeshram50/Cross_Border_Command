<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM-02 / CLM-22: name rule for Authority and QC, ignoring case and surrounding spaces.
| - A client-level name (branch NULL) is unique across the client, so no branch can reuse it.
| - A branch name is unique inside its branch, and must not repeat a client-level name.
| - Different branches may use the same branch name.
| The branch-vs-client-level half is not an index; FiltersClmMasterList::clmNameScope() checks it.
| The precheck below stops on existing clashes. Segment is not covered (CLM-11: old data kept).
|
| Built without "concurrently", with a 10-second lock timeout, like the other CLM indexes.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private array $tables = ['clm_authorities', 'clm_qc_documents'];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->tables as $table) {
            $this->precheck($table);
        }
        foreach ($this->tables as $table) {
            DB::statement("drop index if exists {$table}_scope_name_unique");
            DB::statement("create unique index if not exists {$table}_client_name_unique on {$table} (client_id, (lower(trim(name)))) where branch_id is null");
            DB::statement("create unique index if not exists {$table}_branch_name_unique on {$table} (client_id, branch_id, (lower(trim(name)))) where branch_id is not null");
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->tables as $table) {
            DB::statement("drop index if exists {$table}_client_name_unique");
            DB::statement("drop index if exists {$table}_branch_name_unique");
            DB::statement("create unique index if not exists {$table}_scope_name_unique on {$table} (client_id, (coalesce(branch_id, 0)), (lower(trim(name))))");
        }
    }

    /** Stops the migration when existing rows already break the rule; clean them, then rerun. */
    private function precheck(string $table): void
    {
        $row = DB::selectOne("
            select
              (select count(*) from (select 1 from {$table} where branch_id is null
                 group by client_id, lower(trim(name)) having count(*) > 1) d) as client_dupes,
              (select count(*) from (select 1 from {$table} where branch_id is not null
                 group by client_id, branch_id, lower(trim(name)) having count(*) > 1) d) as branch_dupes,
              (select count(*) from {$table} c where c.branch_id is null and exists (
                 select 1 from {$table} b where b.client_id = c.client_id and b.branch_id is not null
                 and lower(trim(b.name)) = lower(trim(c.name)))) as cross_clashes
        ");

        if ((int) $row->client_dupes + (int) $row->branch_dupes + (int) $row->cross_clashes > 0) {
            throw new \RuntimeException(sprintf(
                '%s: %d client-level duplicate group(s), %d branch duplicate group(s), %d client-level row(s) clashing with a branch name. Clean them, then run this migration again.',
                $table, $row->client_dupes, $row->branch_dupes, $row->cross_clashes
            ));
        }
    }
};
