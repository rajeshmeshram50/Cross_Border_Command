<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/*
| Runs before 2026_12_21_120000_add_clm_doc_master_unique_indexes. Its precheck stops on
| duplicate names (dev: 27 groups across Trade Document Names, the Trade Document Library
| and the Agreement Library), so this makes them unique first, the same way
| 2026_12_18_125000_clm_names_dedupe_before_unique did for Authorities and QC:
| - The key is the one the unique indexes use: lower(trim(name / title)), plus
|   lower(trim(type)) for a library row; per client for client-level rows (branch NULL),
|   per client and branch otherwise.
| - In each group the earliest row (lowest id) keeps its name; later copies become
|   "<name> (dup <id>)" and are set to inactive.
| No row is deleted. References stay valid: library rows are referred to by id
| (e.g. clm_signature_requests.trade_doc_id), and a library row's document name / agreement
| type text still matches the kept row, which keeps its name.
| Codes are not touched (the precheck found no duplicate codes; if any appear it still
| reports them).
| down() cannot restore the old names; rename rows by hand if you need them back.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    /** table => [name column, type column a library row is unique within ('' = none)] */
    private const TARGETS = [
        'clm_trade_doc_names'   => ['name', ''],
        'clm_trade_doc_library' => ['title', 'name'],
        'clm_agreement_types'   => ['name', ''],
        'clm_agreement_library' => ['title', 'agreement_type'],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach (self::TARGETS as $table => [$nameCol, $typeCol]) {
            if (!\Illuminate\Support\Facades\Schema::hasTable($table)) continue;
            DB::transaction(fn () => $this->renameDuplicates($table, $nameCol, $typeCol));
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        // Renamed names are not restored automatically.
    }

    private function renameDuplicates(string $table, string $nameCol, string $typeCol): void
    {
        $key = "lower(trim({$nameCol}))" . ($typeCol ? ", lower(trim({$typeCol}))" : '');

        foreach ([
            ['branch_id is null',     "client_id, {$key}"],
            ['branch_id is not null', "client_id, branch_id, {$key}"],
        ] as [$where, $partition]) {
            $rows = DB::select("
                with d as (
                  select id, row_number() over (partition by {$partition} order by id) as rn
                  from {$table} where {$where}
                )
                select t.id, t.{$nameCol} as name from {$table} t join d on d.id = t.id where d.rn > 1 order by t.id");
            foreach ($rows as $row) {
                DB::update("update {$table} set {$nameCol} = left({$nameCol}, 230) || ' (dup ' || id || ')', status = 'inactive', updated_at = now() where id = ?", [$row->id]);
                Log::warning("CLM dedupe: {$table} id {$row->id} renamed from \"{$row->name}\"");
            }
        }
    }
};
