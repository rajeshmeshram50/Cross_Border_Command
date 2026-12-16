<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Sales › Consignee: Consignee Category (`type`), from the Customer Category master —
 * the design has it on the form and in the list filter, but there was no column, so
 * the value was dropped. Same-as-Customer consignees take their customer's category.
 * Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('consignees', 'type')) {
            Schema::table('consignees', function (Blueprint $table) {
                $table->string('type', 64)->nullable()->after('legal_name');
            });
        }

        // Existing Same-as-Customer copies get their customer's category now.
        DB::statement("update consignees c set type = cu.type from customers cu
            where c.same_as_customer = true and c.customer_id = cu.id and c.type is null and cu.type is not null");
    }

    public function down(): void
    {
        if (Schema::hasColumn('consignees', 'type')) {
            Schema::table('consignees', fn (Blueprint $table) => $table->dropColumn('type'));
        }
    }
};
