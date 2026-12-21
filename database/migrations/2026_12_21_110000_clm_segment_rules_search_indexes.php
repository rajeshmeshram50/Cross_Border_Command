<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

// Trigram indexes on the rule text the DCP search matches, so an ILIKE search does not scan every rule.
return new class extends Migration
{
    private array $indexes = [
        'clm_segment_rules_doc_sel_trgm'  => '(CAST(doc_selections AS TEXT))',
        'clm_segment_rules_auths_trgm'    => '(CAST(auths_json AS TEXT))',
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql' || !Schema::hasTable('clm_segment_rules')) return;
        DB::statement('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        foreach ($this->indexes as $name => $expr) {
            DB::statement("CREATE INDEX IF NOT EXISTS {$name} ON clm_segment_rules USING gin ({$expr} gin_trgm_ops)");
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
