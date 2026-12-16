<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Product Inventory Details (shelf life). All optional.
 *  - expires_after_days : days after stock is received (GRN) on which it expires
 *  - best_before_days / scrap_alert_days / send_alert_days : counted back from that
 *    expiry date, so each must be smaller than expires_after_days.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->unsignedInteger('expires_after_days')->nullable()->after('cold_chain_temp_max');
            $table->unsignedInteger('best_before_days')->nullable()->after('expires_after_days');
            $table->unsignedInteger('scrap_alert_days')->nullable()->after('best_before_days');
            $table->unsignedInteger('send_alert_days')->nullable()->after('scrap_alert_days');
        });
    }

    public function down(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->dropColumn(['expires_after_days', 'best_before_days', 'scrap_alert_days', 'send_alert_days']);
        });
    }
};
