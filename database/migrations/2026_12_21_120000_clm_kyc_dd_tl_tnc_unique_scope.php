<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| Codes and names for KYC, DD, Trade Licence and T&C library rows, same rule as the other CLM masters:
| - codes are unique per client and branch, and a client-level row (branch NULL) counts as branch 0;
| - names (KYC, DD, TL only) are unique per client for client-level rows, and per branch otherwise.
| The precheck stops the migration when existing rows already break a rule; clean them, then rerun.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    /** table => [code column?, name column?] */
    private array $tables = [
        'clm_kyc_documents'  => ['code' => true, 'name' => true],
        'clm_dd_documents'   => ['code' => true, 'name' => true],
        'clm_trade_licenses' => ['code' => true, 'name' => true],
        'clm_tnc_library'    => ['code' => true, 'name' => false],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->tables as $table => $cols) {
            if (!$this->tableReady($table, $cols)) continue;
            $this->precheck($table, $cols);
        }
        foreach ($this->tables as $table => $cols) {
            if (!$this->tableReady($table, $cols)) continue;
            if ($cols['code']) {
                DB::statement("create unique index if not exists {$table}_scope_code_unique on {$table} (client_id, (coalesce(branch_id, 0)), code)");
            }
            if ($cols['name']) {
                DB::statement("create unique index if not exists {$table}_client_name_unique on {$table} (client_id, (lower(trim(name)))) where branch_id is null");
                DB::statement("create unique index if not exists {$table}_branch_name_unique on {$table} (client_id, branch_id, (lower(trim(name)))) where branch_id is not null");
            }
            DB::statement("analyze {$table}");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->tables as $table => $cols) {
            DB::statement("drop index if exists {$table}_scope_code_unique");
            DB::statement("drop index if exists {$table}_client_name_unique");
            DB::statement("drop index if exists {$table}_branch_name_unique");
        }
    }

    private function tableReady(string $table, array $cols): bool
    {
        return \Illuminate\Support\Facades\Schema::hasTable($table)
            && \Illuminate\Support\Facades\Schema::hasColumn($table, 'client_id')
            && \Illuminate\Support\Facades\Schema::hasColumn($table, 'code')
            && (!$cols['name'] || \Illuminate\Support\Facades\Schema::hasColumn($table, 'name'));
    }

    /** Stops when rows already clash, naming the table, so nothing is half-applied. */
    private function precheck(string $table, array $cols): void
    {
        $problems = [];
        $codeDupes = DB::selectOne("select count(*) c from (select 1 from {$table} group by client_id, coalesce(branch_id, 0), code having count(*) > 1) d")->c;
        if ($codeDupes > 0) $problems[] = "{$codeDupes} duplicate code group(s)";
        if ($cols['name']) {
            $nameDupes = DB::selectOne("select count(*) c from (select 1 from {$table} where branch_id is null group by client_id, lower(trim(name)) having count(*) > 1
                union all select 1 from {$table} where branch_id is not null group by client_id, branch_id, lower(trim(name)) having count(*) > 1) d")->c;
            if ($nameDupes > 0) $problems[] = "{$nameDupes} duplicate name group(s)";
        }
        if ($problems) {
            throw new \RuntimeException("{$table}: " . implode(', ', $problems) . '. Fix the duplicates, then run the migration again.');
        }
    }
};
