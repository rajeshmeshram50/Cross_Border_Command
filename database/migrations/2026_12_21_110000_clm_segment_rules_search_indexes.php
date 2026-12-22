<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

// Trigram indexes on the rule text the DCP search matches, so an ILIKE search does not scan every rule.
return new class extends Migration
{
    // Outside a transaction: a refused CREATE EXTENSION must not abort the migration (see up()).
    public $withinTransaction = false;

    private array $indexes = [
        'clm_segment_rules_doc_sel_trgm'  => '(CAST(doc_selections AS TEXT))',
        'clm_segment_rules_auths_trgm'    => '(CAST(auths_json AS TEXT))',
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql' || !Schema::hasTable('clm_segment_rules')) return;
        // pg_trgm needs to be allow-listed on Azure (server parameter azure.extensions): until it
        // is, the search runs without these indexes (ILIKE still works) and the migration goes on.
        try {
            DB::statement('CREATE EXTENSION IF NOT EXISTS pg_trgm');
            foreach ($this->indexes as $name => $expr) {
                DB::statement("CREATE INDEX IF NOT EXISTS {$name} ON clm_segment_rules USING gin ({$expr} gin_trgm_ops)");
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('CLM segment rule trigram indexes skipped: ' . $e->getMessage());
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;
        foreach (array_keys($this->indexes) as $name) {
            DB::statement("DROP INDEX IF EXISTS {$name}");
        }
    }
};
