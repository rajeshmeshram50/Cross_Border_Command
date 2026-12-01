<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Contract Required was dropped from the new Service Management design (no
 * field in the form, no column in the list), so the backing column goes too.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('p2p_services', 'contract_required')) {
            Schema::table('p2p_services', function (Blueprint $t) {
                $t->dropColumn('contract_required');
            });
        }
    }

    public function down(): void
    {
        if (!Schema::hasColumn('p2p_services', 'contract_required')) {
            Schema::table('p2p_services', function (Blueprint $t) {
                $t->boolean('contract_required')->default(false);
            });
        }
    }
};
