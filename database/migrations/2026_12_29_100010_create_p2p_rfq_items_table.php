<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('p2p_rfq_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('client_id');
            $table->unsignedBigInteger('rfq_id');

            // Material lines use product_id (Product Master); all other types use service_id (Service Master).
            $table->unsignedBigInteger('product_id')->nullable();
            $table->unsignedBigInteger('service_id')->nullable();

            $table->decimal('quantity', 14, 3);
            $table->string('uom', 32)->nullable();
            $table->decimal('target_price', 15, 2)->nullable();
            $table->string('currency', 3)->default('INR');
            $table->string('attachment', 512)->nullable();
            $table->unsignedSmallInteger('sort_order')->default(0);

            $table->timestamps();
            $table->softDeletes();

            $table->index('rfq_id');
            $table->index(['client_id', 'product_id']);
            $table->index(['client_id', 'service_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('p2p_rfq_items');
    }
};
