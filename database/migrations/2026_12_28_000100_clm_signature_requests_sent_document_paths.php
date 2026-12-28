<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* The PDFs sent to Zoho, kept at send time so a sent but unsigned document can be previewed. */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('clm_signature_requests', 'sent_document_paths')) {
            Schema::table('clm_signature_requests', function (Blueprint $t) {
                $t->json('sent_document_paths')->nullable();
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('clm_signature_requests', 'sent_document_paths')) {
            Schema::table('clm_signature_requests', function (Blueprint $t) {
                $t->dropColumn('sent_document_paths');
            });
        }
    }
};
