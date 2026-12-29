<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('p2p_rfqs', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('client_id');
            $table->unsignedBigInteger('branch_id')->nullable();

            $table->string('code', 32);
            $table->string('category', 16);
            $table->string('sub', 24)->nullable();
            $table->string('type', 24)->nullable();

            $table->unsignedBigInteger('shipment_id')->nullable();
            $table->unsignedBigInteger('opportunity_id')->nullable();

            $table->date('due_date');
            $table->unsignedBigInteger('assignee_id')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();

            $table->timestamps();
            $table->softDeletes();

            $table->unique(['client_id', 'code']);
            $table->index(['client_id', 'branch_id', 'category', 'sub', 'type', 'id'], 'p2p_rfqs_list_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('p2p_rfqs');
    }
};
