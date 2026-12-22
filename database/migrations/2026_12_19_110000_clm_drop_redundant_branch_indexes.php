<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM-21: the single-column branch_id indexes on the Segment, Authority and QC masters are
| redundant. Every list and lookup filters by client_id first, and the (client_id, branch_id,
| ...) indexes already serve those queries.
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
            DB::statement("drop index if exists {$table}_branch_id_index");
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        foreach ($this->tables as $table) {
            DB::statement("create index if not exists {$table}_branch_id_index on {$table} (branch_id)");
        }
    }
};
