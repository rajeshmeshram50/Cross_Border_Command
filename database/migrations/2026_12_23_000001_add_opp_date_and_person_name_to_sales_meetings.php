<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* Opportunity date (optional) and the person's name, kept apart from the customer / company name. Not run yet. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->date('opp_date')->nullable()->after('opp_id');
            $table->string('person_name', 255)->nullable()->after('customer');
        });
    }

    public function down(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->dropColumn(['opp_date', 'person_name']);
        });
    }
};
