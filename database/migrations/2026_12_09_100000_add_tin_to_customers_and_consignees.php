<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Sales › Customer / Consignee: Tax Identification Number (TIN) for international
 * parties. The Add / Edit form asks for it, but there was no column, so it was lost.
 * Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['customers', 'consignees'] as $t) {
            if (!Schema::hasColumn($t, 'tin')) {
                Schema::table($t, function (Blueprint $table) {
                    $table->string('tin', 32)->nullable()->after('gst_number');
                });
            }
        }
    }

    public function down(): void
    {
        foreach (['customers', 'consignees'] as $t) {
            if (Schema::hasColumn($t, 'tin')) {
                Schema::table($t, fn (Blueprint $table) => $table->dropColumn('tin'));
            }
        }
    }
};
