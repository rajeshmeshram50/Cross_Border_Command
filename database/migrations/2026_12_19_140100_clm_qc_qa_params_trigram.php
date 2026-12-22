<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/* Trigram index for the QC search on QA testing parameters (ILIKE '%term%'). */
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;
        DB::statement("set lock_timeout = '10s'");
        // pg_trgm needs to be allow-listed on Azure (server parameter azure.extensions): until it
        // is, the search runs without this index (ILIKE still works) and the migration goes on.
        try {
            DB::statement('create extension if not exists pg_trgm');
            DB::statement('create index if not exists clm_qc_documents_qa_params_trgm on clm_qc_documents using gin (qa_params gin_trgm_ops)');
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('CLM QC trigram index skipped: ' . $e->getMessage());
        }
        DB::statement('analyze clm_qc_documents');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;
        DB::statement('drop index if exists clm_qc_documents_qa_params_trgm');
    }
};
