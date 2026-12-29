<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Same price columns as p2p_sourcing_product_suppliers (SupplierPricing output).
        Schema::create('p2p_rfq_item_suppliers', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('client_id');
            $table->unsignedBigInteger('rfq_item_id');
            $table->unsignedBigInteger('vendor_id');

            $table->string('origin', 16)->nullable();
            $table->string('currency_code', 8)->nullable();
            $table->decimal('exchange_rate', 14, 4)->nullable();
            $table->decimal('price', 14, 2)->nullable();
            $table->decimal('gst_percentage', 5, 2)->nullable();
            $table->string('gst_type', 8)->nullable();
            $table->decimal('cgst_amount', 14, 2)->nullable();
            $table->decimal('sgst_amount', 14, 2)->nullable();
            $table->decimal('igst_amount', 14, 2)->nullable();
            $table->decimal('gst_amount', 14, 2)->nullable();
            $table->decimal('total_amount', 14, 2)->nullable();
            $table->decimal('inr_amount', 14, 2)->nullable();
            $table->date('price_valid_till')->nullable();
            $table->unsignedBigInteger('mapped_by')->nullable();

            $table->timestamps();
            $table->softDeletes();

            $table->unique(['rfq_item_id', 'vendor_id']);
            $table->index('rfq_item_id');
            $table->index(['client_id', 'vendor_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('p2p_rfq_item_suppliers');
    }
};
