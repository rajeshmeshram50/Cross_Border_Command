<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* Records who cancelled a meeting by user id, not by name. Not run yet. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->unsignedBigInteger('cancelled_by_user_id')->nullable()->after('cancelled_by');
        });
    }

    public function down(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->dropColumn('cancelled_by_user_id');
        });
    }
};
