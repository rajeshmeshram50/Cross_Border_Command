<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM-02 / CLM-11: one name per client and branch for Authority, QC and Segment, ignoring case
| and surrounding spaces. A NULL branch counts as branch 0, so client-level rows are unique too
| (CLM-22).
|
| Segment: the older unique index (name + status) is replaced. The rule is name only, whatever
| the regulatory status. The migration stops with a message if duplicate names exist; clean
| them first (see CLM_REVIEW.md).
|
| Built without "concurrently", with a 10-second lock timeout, like the other CLM indexes.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private array $indexes = [
        'clm_authorities' => 'clm_authorities_scope_name_unique',
        'clm_qc_documents' => 'clm_qc_documents_scope_name_unique',
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->indexes as $table => $name) {
            $dupes = DB::select("select count(*) as n from (select 1 from {$table} group by client_id, coalesce(branch_id, 0), lower(trim(name)) having count(*) > 1) d")[0]->n;
            if ((int) $dupes > 0) {
                throw new \RuntimeException("{$table} has {$dupes} duplicate name group(s). Clean them, then run this migration again.");
            }
        }
        foreach ($this->indexes as $table => $name) {
            if ($table === 'clm_segments') {
                DB::statement('drop index if exists clm_segments_client_branch_name_status_unique');
            }
            DB::statement("create unique index if not exists {$name} on {$table} (client_id, (coalesce(branch_id, 0)), (lower(trim(name))))");
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->indexes as $name) {
            DB::statement("drop index if exists {$name}");
        }
    }
};
