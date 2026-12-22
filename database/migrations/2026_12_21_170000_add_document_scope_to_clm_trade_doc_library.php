<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| Domestic / International for trade documents. The form had no field for it, so the
| scope was being pushed through doc_type and every save failed validation.
| Existing rows become 'domestic', which is what the list showed before the split.
*/
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('clm_trade_doc_library')) return;

        if (!Schema::hasColumn('clm_trade_doc_library', 'document_scope')) {
            Schema::table('clm_trade_doc_library', function (Blueprint $table) {
                $table->string('document_scope', 20)->default('domestic')->after('doc_type');
            });
        }
        /* doc_type held Certificate / Declaration / ..., but the form's Document Type field is
           the scope now and no longer sends one. Existing values stay; new rows may omit it. */
        DB::statement('ALTER TABLE clm_trade_doc_library ALTER COLUMN doc_type DROP NOT NULL');

        // The two sub-tabs count and filter on this, always inside one client/branch.
        if (!$this->indexExists('clm_trade_doc_library_scope_idx')) {
            Schema::table('clm_trade_doc_library', function (Blueprint $table) {
                $table->index(['client_id', 'branch_id', 'document_scope'], 'clm_trade_doc_library_scope_idx');
            });
        }
    }

    public function down(): void
    {
        if (!Schema::hasTable('clm_trade_doc_library')) return;

        Schema::table('clm_trade_doc_library', function (Blueprint $table) {
            if ($this->indexExists('clm_trade_doc_library_scope_idx')) $table->dropIndex('clm_trade_doc_library_scope_idx');
            if (Schema::hasColumn('clm_trade_doc_library', 'document_scope')) $table->dropColumn('document_scope');
        });
    }

    private function indexExists(string $name): bool
    {
        foreach (Schema::getIndexes('clm_trade_doc_library') as $index) {
            if (($index['name'] ?? null) === $name) return true;
        }
        return false;
    }
};
