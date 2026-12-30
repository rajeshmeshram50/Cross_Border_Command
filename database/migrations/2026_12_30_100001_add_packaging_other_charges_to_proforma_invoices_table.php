<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('proforma_invoices', function (Blueprint $table) {
            if (! Schema::hasColumn('proforma_invoices', 'packaging')) {
                $table->decimal('packaging', 14, 2)->default(0)->after('shipping');
            }
            if (! Schema::hasColumn('proforma_invoices', 'other_charges')) {
                $table->decimal('other_charges', 14, 2)->default(0)->after('packaging');
            }
        });
    }

    public function down(): void
    {
        Schema::table('proforma_invoices', function (Blueprint $table) {
            $table->dropColumn(['packaging', 'other_charges']);
        });
    }
};
