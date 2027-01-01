<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* When each user last opened the clarification chat of a CTC agreement: the Share Response count
   (C2C, Agreements We Sent, Agreements To Approve) shows only the messages after it. */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('ctc_chat_reads')) return;
        Schema::create('ctc_chat_reads', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('client_id');
            $t->unsignedBigInteger('contract_id');
            $t->unsignedBigInteger('user_id');
            $t->timestamp('read_at');
            $t->timestamps();
            $t->unique(['contract_id', 'user_id']);
            $t->index(['client_id', 'user_id']);
            $t->foreign('contract_id')->references('id')->on('ctc_contracts')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ctc_chat_reads');
    }
};
