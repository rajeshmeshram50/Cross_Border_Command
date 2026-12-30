<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Reminder alert flow (Kryptone Provisional V3 + repeat until read):
 * due_at = reminder date + time (IST) as one instant; done_at / done_note; the alert state of the
 * one bell row each reminder keeps (phase, last ring, count, read); reschedule history.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales_reminders', function (Blueprint $table) {
            $table->timestamp('due_at')->nullable()->after('due_time');
            $table->timestamp('done_at')->nullable()->after('status');
            $table->text('done_note')->nullable()->after('done_at');
            $table->timestamp('edited_at')->nullable();
            $table->string('alert_phase', 10)->nullable();
            $table->timestamp('last_alert_at')->nullable();
            $table->unsignedInteger('alert_count')->default(0);
            $table->timestamp('alert_read_at')->nullable();
            $table->uuid('notification_id')->nullable();
            $table->index(['status', 'due_at']);
        });

        Schema::create('sales_reminder_reschedules', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('sales_reminder_id');
            $table->date('from_date')->nullable();
            $table->time('from_time')->nullable();
            $table->unsignedInteger('from_early_alert')->nullable();
            $table->date('to_date');
            $table->time('to_time');
            $table->unsignedInteger('to_early_alert')->nullable();
            $table->string('note', 300)->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamp('created_at')->nullable();
            $table->index('sales_reminder_id');
        });

        /* due_at from the date and time entered in IST (no time = 09:00). */
        DB::statement("
            UPDATE sales_reminders
               SET due_at = ((set_date::text || ' ' || COALESCE(due_time::text, '09:00:00'))::timestamp AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC'
             WHERE set_date IS NOT NULL
        ");
        DB::table('sales_reminders')->where('status', 'Done')->whereNull('done_at')->update(['done_at' => DB::raw('updated_at')]);
        /* Reminders already past due must not start ringing on the first run. */
        DB::table('sales_reminders')->where('due_at', '<', now())->update([
            'alert_phase' => 'overdue', 'last_alert_at' => now(), 'alert_read_at' => now(),
        ]);

        Schema::table('sales_reminders', function (Blueprint $table) {
            if (Schema::hasColumn('sales_reminders', 'notified_at')) {
                $table->dropIndex(['status', 'notified_at', 'set_date']);
                $table->dropColumn(['notified_at', 'early_notified_at']);
            }
        });
    }

    public function down(): void
    {
        Schema::table('sales_reminders', function (Blueprint $table) {
            $table->timestamp('early_notified_at')->nullable();
            $table->timestamp('notified_at')->nullable();
            $table->dropIndex(['status', 'due_at']);
            $table->dropColumn(['due_at', 'done_at', 'done_note', 'edited_at', 'alert_phase', 'last_alert_at', 'alert_count', 'alert_read_at', 'notification_id']);
        });
        Schema::dropIfExists('sales_reminder_reschedules');
    }
};
