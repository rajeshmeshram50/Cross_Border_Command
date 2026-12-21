<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Trade Document and Agreement masters relied on (client_id, branch_id, code) alone.
| In PostgreSQL NULL never equals NULL, so every client-level row (branch_id IS NULL)
| escaped that index and the same code could be inserted twice. Names and titles had
| no unique index at all, so the duplicate check was the application's alone and two
| parallel creates could both pass it.
|
| Each index below is partial and case-insensitive where the duplicate check is.
*/
return new class extends Migration
{
    /** table => [the column that must be unique within a scope] */
    private const TARGETS = [
        'clm_trade_doc_names'   => 'name',
        'clm_trade_doc_library' => 'title',
        'clm_agreement_types'   => 'name',
        'clm_agreement_library' => 'title',
    ];

    public function up(): void
    {
        $this->precheck();

        foreach (self::TARGETS as $table => $nameCol) {
            $short = $this->abbrev($table);

            // 1. code, for the rows the existing unique index lets through.
            DB::statement("CREATE UNIQUE INDEX IF NOT EXISTS {$short}_code_nobranch_uq
                ON {$table} (client_id, code) WHERE branch_id IS NULL");

            /* 2. the name / title. A library row is unique per type, a type master per
                  client, which is why the library indexes carry the type column. */
            $typeCol = $this->typeColumn($table);
            $extra = $typeCol ? ", LOWER(TRIM({$typeCol}))" : '';
            DB::statement("CREATE UNIQUE INDEX IF NOT EXISTS {$short}_name_branch_uq
                ON {$table} (client_id, branch_id, LOWER(TRIM({$nameCol})){$extra})
                WHERE branch_id IS NOT NULL");
            DB::statement("CREATE UNIQUE INDEX IF NOT EXISTS {$short}_name_nobranch_uq
                ON {$table} (client_id, LOWER(TRIM({$nameCol})){$extra})
                WHERE branch_id IS NULL");
        }
    }

    public function down(): void
    {
        foreach (array_keys(self::TARGETS) as $table) {
            $short = $this->abbrev($table);
            foreach (['code_nobranch_uq', 'name_branch_uq', 'name_nobranch_uq'] as $suffix) {
                DB::statement("DROP INDEX IF EXISTS {$short}_{$suffix}");
            }
        }
    }

    /* Names every clashing group before any index is built, so the migration stops with rows
       to fix instead of a bare "could not create unique index" from PostgreSQL. */
    private function precheck(): void
    {
        $problems = [];
        foreach (self::TARGETS as $table => $nameCol) {
            $extra = $this->typeColumn($table);
            $keyCols = "LOWER(TRIM({$nameCol}))" . ($extra ? ", LOWER(TRIM({$extra}))" : '');
            $label   = $nameCol . ($extra ? " + {$extra}" : '');

            foreach ([
                ["branch_id IS NOT NULL", "client_id, branch_id, {$keyCols}", 'branch_id'],
                // branch_id is not in this GROUP BY, so it cannot be selected raw.
                ["branch_id IS NULL",     "client_id, {$keyCols}",            'NULL AS branch_id'],
            ] as [$where, $group, $branchSelect]) {
                $rows = DB::select("SELECT client_id, {$branchSelect}, MIN({$nameCol}) AS sample,
                        COUNT(*) AS n, STRING_AGG(id::text, ', ' ORDER BY id) AS ids
                    FROM {$table} WHERE {$where}
                    GROUP BY {$group} HAVING COUNT(*) > 1 ORDER BY COUNT(*) DESC LIMIT 20");
                foreach ($rows as $r) {
                    $problems[] = sprintf('%s [%s] client %s, branch %s, "%s" x%d -> ids %s',
                        $table, $label, $r->client_id, $r->branch_id ?? 'none', $r->sample, $r->n, $r->ids);
                }
            }

            foreach (DB::select("SELECT client_id, code, COUNT(*) AS n, STRING_AGG(id::text, ', ' ORDER BY id) AS ids
                FROM {$table} WHERE branch_id IS NULL
                GROUP BY client_id, code HAVING COUNT(*) > 1 LIMIT 20") as $r) {
                $problems[] = sprintf('%s [code] client %s, no branch, "%s" x%d -> ids %s',
                    $table, $r->client_id, $r->code, $r->n, $r->ids);
            }
        }
        if ($problems) {
            throw new \RuntimeException("These rows are duplicates and must be renamed or removed first:\n  "
                . implode("\n  ", $problems) . "\nThen run the migration again.");
        }
    }

    /** The column a library row is unique within: its type. Empty for the type masters. */
    private function typeColumn(string $table): string
    {
        return match ($table) {
            'clm_trade_doc_library' => 'name',
            'clm_agreement_library' => 'agreement_type',
            default                 => '',
        };
    }

    /** PostgreSQL caps an identifier at 63 characters, so the table name is shortened. */
    private function abbrev(string $table): string
    {
        return [
            'clm_trade_doc_names'   => 'cl_tdn',
            'clm_trade_doc_library' => 'cl_tdl',
            'clm_agreement_types'   => 'cl_agt',
            'clm_agreement_library' => 'cl_agl',
        ][$table];
    }
};
