<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/*
| Domestic / International for agreements, the same split the Trade Document library got.
| Existing rows become 'domestic', which is what the list showed before the split.
*/
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('clm_agreement_library')) return;

        if (!Schema::hasColumn('clm_agreement_library', 'document_scope')) {
            Schema::table('clm_agreement_library', function (Blueprint $table) {
                $table->string('document_scope', 20)->default('domestic')->after('agreement_type');
            });
        }
        // The two sub-tabs count and filter on this, always inside one client/branch.
        if (!$this->indexExists('clm_agreement_library_scope_idx')) {
            Schema::table('clm_agreement_library', function (Blueprint $table) {
                $table->index(['client_id', 'branch_id', 'document_scope'], 'clm_agreement_library_scope_idx');
            });
        }
    }

    public function down(): void
    {
        if (!Schema::hasTable('clm_agreement_library')) return;

        Schema::table('clm_agreement_library', function (Blueprint $table) {
            if ($this->indexExists('clm_agreement_library_scope_idx')) $table->dropIndex('clm_agreement_library_scope_idx');
            if (Schema::hasColumn('clm_agreement_library', 'document_scope')) $table->dropColumn('document_scope');
        });
    }

    private function indexExists(string $name): bool
    {
        foreach (Schema::getIndexes('clm_agreement_library') as $index) {
            if (($index['name'] ?? null) === $name) return true;
        }
        return false;
    }
};
