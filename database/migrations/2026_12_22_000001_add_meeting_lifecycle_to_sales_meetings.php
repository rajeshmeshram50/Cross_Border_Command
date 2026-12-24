<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->text('outcome')->nullable()->after('agenda');
            $table->timestamp('done_at')->nullable();

            $table->unsignedSmallInteger('postponed_count')->default(0);
            $table->json('history')->nullable();

            $table->string('cancel_reason', 100)->nullable();
            $table->text('cancel_note')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->string('cancelled_by', 120)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('sales_meetings', function (Blueprint $table) {
            $table->dropColumn([
                'outcome', 'done_at', 'postponed_count', 'history',
                'cancel_reason', 'cancel_note', 'cancelled_at', 'cancelled_by',
            ]);
        });
    }
};
