<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Map Supplier: an overseas New Supplier's postal / ZIP code, on its directory row and its mappings. */
return new class extends Migration
{
    private const TABLES = ['p2p_suppliers', 'p2p_sourcing_product_suppliers'];

    public function up(): void
    {
        foreach (self::TABLES as $table) {
            if (! Schema::hasColumn($table, 'postal_code')) {
                Schema::table($table, fn (Blueprint $t) => $t->string('postal_code', 20)->nullable()->after('city'));
            }
        }
    }

    public function down(): void
    {
        foreach (self::TABLES as $table) {
            if (Schema::hasColumn($table, 'postal_code')) {
                Schema::table($table, fn (Blueprint $t) => $t->dropColumn('postal_code'));
            }
        }
    }
};
