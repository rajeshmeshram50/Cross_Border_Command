<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/*
| Runs before 2026_12_18_130000 (the name unique indexes). Existing duplicate names on the
| Authority and QC masters would stop that migration, so this one makes them unique first:
| - Client-level: the earliest row keeps the name; later copies are renamed.
| - Branch: within a branch the earliest row keeps the name; later copies are renamed.
| - Branch row that repeats a client-level name is renamed.
| A renamed row becomes "<name> (dup <id>)" and is set to inactive. No row is deleted, and
| references stay valid because QC and segment rules store ids or codes, not names.
| Segment is not touched (CLM-11).
| down() cannot restore the old names; rename rows by hand if you need them back.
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
            DB::transaction(fn () => $this->renameDuplicates($table));
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        // Renamed names are not restored automatically.
    }

    private function renameDuplicates(string $table): void
    {
        $this->rename($table, "
            with d as (
              select id, row_number() over (partition by client_id, lower(trim(name)) order by id) as rn
              from {$table} where branch_id is null
            )
            select {$table}.id, {$table}.name from {$table} join d on d.id = {$table}.id where d.rn > 1
        ");

        $this->rename($table, "
            with d as (
              select id, row_number() over (partition by client_id, branch_id, lower(trim(name)) order by id) as rn
              from {$table} where branch_id is not null
            )
            select {$table}.id, {$table}.name from {$table} join d on d.id = {$table}.id where d.rn > 1
        ");

        $this->rename($table, "
            select t.id, t.name from {$table} t
            where t.branch_id is not null and exists (
              select 1 from {$table} c
              where c.client_id = t.client_id and c.branch_id is null
                and lower(trim(c.name)) = lower(trim(t.name))
            )
        ");
    }

    /** Renames the rows the select returns, logging each one. */
    private function rename(string $table, string $selectSql): void
    {
        $rows = DB::select($selectSql);
        foreach ($rows as $row) {
            DB::update(
                "update {$table} set name = left(name, 240) || ' (dup ' || id || ')', status = 'inactive' where id = ?",
                [$row->id]
            );
            Log::warning("CLM dedupe: {$table} id {$row->id} renamed from \"{$row->name}\"");
        }
    }
};
