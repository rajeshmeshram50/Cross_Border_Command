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
        foreach (self::TARGETS as $table => $nameCol) {
            $short = $this->abbrev($table);

            // 1. code, for the rows the existing unique index lets through.
            DB::statement("CREATE UNIQUE INDEX IF NOT EXISTS {$short}_code_nobranch_uq
                ON {$table} (client_id, code) WHERE branch_id IS NULL");

            /* 2. the name / title. A library row is unique per type, a type master per
                  client, which is why the library indexes carry the type column. */
            $extra = match ($table) {
                'clm_trade_doc_library' => ', LOWER(TRIM(name))',
                'clm_agreement_library' => ', LOWER(TRIM(agreement_type))',
                default                 => '',
            };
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
