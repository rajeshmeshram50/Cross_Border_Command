<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Sales Matrix "Activity Logs" feed: one row per sales event (leads, customers,
 * consignees, quotations / PIs, meetings, sourcing, closing).
 *
 * Rows are never edited or deleted, so there are no foreign keys that could
 * cascade or null them out; names, role and codes are copied as they were at
 * the time. source_key stops the same event being saved twice (old-data import,
 * Zoho webhook + status poll).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('sales_activity_logs', function (Blueprint $table) {
            $table->id();

            $table->unsignedBigInteger('client_id');
            $table->unsignedBigInteger('branch_id')->nullable();
            $table->unsignedBigInteger('lead_id')->nullable();

            $table->unsignedBigInteger('user_id')->nullable();
            $table->string('actor_name', 191)->nullable();
            $table->string('actor_role', 191)->nullable();

            $table->string('module', 20);
            $table->string('action', 20);
            $table->string('severity', 10)->default('info');

            $table->string('record_type', 30)->nullable();
            $table->unsignedBigInteger('record_id')->nullable();
            $table->string('record_code', 64)->nullable();
            $table->string('record_name', 255)->nullable();
            $table->string('country', 128)->nullable();

            $table->text('detail')->nullable();
            $table->jsonb('old_values')->nullable();
            $table->jsonb('new_values')->nullable();

            $table->string('source_key', 120)->nullable()->unique();
            $table->timestamp('created_at')->useCurrent();

            $table->index(['client_id', 'created_at']);
            $table->index(['client_id', 'user_id', 'created_at']);
            $table->index('lead_id');
            $table->index(['record_type', 'record_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('sales_activity_logs');
    }
};
