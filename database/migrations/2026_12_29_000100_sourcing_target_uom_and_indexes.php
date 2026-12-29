<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Sourcing Target Management: a unit for each product's target price, and the indexes its list and report filter on. */
return new class extends Migration
{
    private const INDEXES = [
        'p2p_sourcing_targets' => ['p2p_st_client_creator_idx' => ['client_id', 'created_by'], 'p2p_st_client_assignee_idx' => ['client_id', 'assignee_id']],
        'p2p_sourcing_products' => ['p2p_sp_target_idx' => ['sourcing_target_id']],
        'p2p_sourcing_product_suppliers' => ['p2p_sps_product_idx' => ['sourcing_product_id'], 'p2p_sps_source_supplier_idx' => ['source', 'supplier_id']],
    ];

    public function up(): void
    {
        if (! Schema::hasColumn('p2p_sourcing_products', 'uom')) {
            Schema::table('p2p_sourcing_products', fn (Blueprint $t) => $t->string('uom', 32)->nullable()->after('target_price'));
        }
        foreach (self::INDEXES as $table => $indexes) {
            foreach ($indexes as $name => $columns) {
                if (! Schema::hasIndex($table, $name)) {
                    Schema::table($table, fn (Blueprint $t) => $t->index($columns, $name));
                }
            }
        }
    }

    public function down(): void
    {
        foreach (self::INDEXES as $table => $indexes) {
            foreach (array_keys($indexes) as $name) {
                if (Schema::hasIndex($table, $name)) {
                    Schema::table($table, fn (Blueprint $t) => $t->dropIndex($name));
                }
            }
        }
        if (Schema::hasColumn('p2p_sourcing_products', 'uom')) {
            Schema::table('p2p_sourcing_products', fn (Blueprint $t) => $t->dropColumn('uom'));
        }
    }
};
