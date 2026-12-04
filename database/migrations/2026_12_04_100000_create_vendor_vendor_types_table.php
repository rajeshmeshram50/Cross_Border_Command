<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| Supplier Management: a supplier can have more than one Supplier Type
| (e.g. Material/ Goods + Professional Services). vendors.vendor_type_id stays
| as the primary (first) type so PO / SPI / CLM code that reads one type keeps
| working; the full list lives in vendor_vendor_types.
*/
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('vendor_vendor_types')) {
            Schema::create('vendor_vendor_types', function (Blueprint $table) {
                $table->id();
                $table->foreignId('vendor_id')->constrained('vendors')->cascadeOnDelete();
                $table->foreignId('vendor_type_id')->constrained('master_vendor_types')->cascadeOnDelete();
                $table->timestamps();
                $table->unique(['vendor_id', 'vendor_type_id']);
                $table->index('vendor_type_id');
            });
        }

        $now = now();
        DB::table('vendors')->whereNotNull('vendor_type_id')->orderBy('id')
            ->select(['id', 'vendor_type_id'])
            ->chunkById(500, function ($rows) use ($now) {
                $insert = [];
                foreach ($rows as $v) {
                    $insert[] = ['vendor_id' => $v->id, 'vendor_type_id' => $v->vendor_type_id, 'created_at' => $now, 'updated_at' => $now];
                }
                DB::table('vendor_vendor_types')->insertOrIgnore($insert);
            });
    }

    public function down(): void
    {
        Schema::dropIfExists('vendor_vendor_types');
    }
};
