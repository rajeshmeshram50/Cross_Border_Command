<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/* `clients.plan_id` meant two things at once: the plan the client actually
   paid for, and the plan a super admin recommended on the client form. The
   second meaning moves here so the form can never overwrite a live plan. */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('clients', 'suggested_plan_id')) {
            Schema::table('clients', function (Blueprint $table) {
                $table->unsignedBigInteger('suggested_plan_id')->nullable()->after('plan_id');
            });
        }

        // Whatever plan_id holds today is what the form last picked, so it is
        // the suggestion for every client that has not paid for anything yet.
        DB::table('clients')->whereNull('suggested_plan_id')->update([
            'suggested_plan_id' => DB::raw('plan_id'),
        ]);
    }

    public function down(): void
    {
        if (Schema::hasColumn('clients', 'suggested_plan_id')) {
            Schema::table('clients', function (Blueprint $table) {
                $table->dropColumn('suggested_plan_id');
            });
        }
    }
};
