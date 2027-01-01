<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Port of Discharge now has the same form as Port of Loading: Name, Code, Address, Status.
// country_id and city stay as they are for existing records.
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('master_port_of_discharge', 'address')) {
            Schema::table('master_port_of_discharge', function (Blueprint $table) {
                $table->text('address')->nullable()->after('code');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('master_port_of_discharge', 'address')) {
            Schema::table('master_port_of_discharge', function (Blueprint $table) {
                $table->dropColumn('address');
            });
        }
    }
};
