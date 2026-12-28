<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* Edited versions of a deal's trade documents and agreements (content, header, footer, signature field positions). */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('clm_document_versions')) return;

        Schema::create('clm_document_versions', function (Blueprint $t) {
            $t->id();
            $t->unsignedBigInteger('client_id');
            $t->unsignedBigInteger('branch_id')->nullable();
            $t->foreignId('lead_id')->constrained('leads')->cascadeOnDelete();
            $t->string('doc_kind', 20);              // trade_doc | agreement
            $t->unsignedBigInteger('doc_id');        // library row id
            $t->string('party', 20)->default('');    // customer | consignee | '' (both)
            $t->unsignedInteger('version_no');
            $t->longText('content')->nullable();
            $t->json('header_config')->nullable();
            $t->json('footer_config')->nullable();
            $t->json('signature_fields')->nullable();
            $t->string('note', 500)->nullable();
            $t->timestamp('reviewed_at')->nullable();
            $t->unsignedBigInteger('reviewed_by')->nullable();
            $t->unsignedBigInteger('created_by')->nullable();
            $t->timestamps();

            $t->unique(['lead_id', 'doc_kind', 'doc_id', 'party', 'version_no'], 'clm_doc_versions_unique');
            $t->index(['client_id', 'lead_id'], 'clm_doc_versions_client_lead');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clm_document_versions');
    }
};
