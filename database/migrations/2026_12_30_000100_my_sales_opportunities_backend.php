<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('lead_remarks')) {
            Schema::create('lead_remarks', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('client_id')->nullable();
                $table->unsignedBigInteger('branch_id')->nullable();
                $table->unsignedBigInteger('lead_id');
                $table->text('remark');
                $table->unsignedSmallInteger('stage')->nullable();
                $table->unsignedBigInteger('created_by')->nullable();
                $table->timestamps();

                $table->index(['lead_id', 'created_at']);
                $table->index('client_id');
            });

            DB::statement("
                INSERT INTO lead_remarks (client_id, branch_id, lead_id, remark, stage, created_by, created_at, updated_at)
                SELECT client_id, branch_id, id, remark, LEAST(GREATEST(COALESCE(lead_stage_id, 1), 1), 6),
                       COALESCE(salesperson_id, created_by), COALESCE(updated_at, created_at, NOW()), COALESCE(updated_at, created_at, NOW())
                  FROM leads
                 WHERE remark IS NOT NULL AND TRIM(remark) <> '' AND deleted_at IS NULL
            ");
        }

        Schema::table('lead_task_managers', function (Blueprint $table) {
            $table->string('mobile_no')->nullable()->change();
            $table->string('email')->nullable()->change();
            if (!Schema::hasColumn('lead_task_managers', 'buying_plan_option')) {
                $table->string('buying_plan_option', 40)->nullable()->after('buying_plan');
            }
            if (!Schema::hasColumn('lead_task_managers', 'order_value_currency')) {
                $table->string('order_value_currency', 8)->nullable()->after('order_value');
            }
            if (!Schema::hasColumn('lead_task_managers', 'attachment_size')) {
                $table->unsignedBigInteger('attachment_size')->nullable()->after('attachment_original');
            }
        });

        Schema::table('sales_reminders', function (Blueprint $table) {
            if (!Schema::hasColumn('sales_reminders', 'code')) {
                $table->string('code', 20)->nullable()->after('employee_id');
            }
            if (!Schema::hasColumn('sales_reminders', 'due_time')) {
                $table->time('due_time')->nullable()->after('set_date');
            }
            if (!Schema::hasColumn('sales_reminders', 'early_alert_minutes')) {
                $table->unsignedInteger('early_alert_minutes')->nullable()->after('due_time');
            }
            if (!Schema::hasColumn('sales_reminders', 'notes')) {
                $table->text('notes')->nullable()->after('remark');
            }
            if (!Schema::hasColumn('sales_reminders', 'early_notified_at')) {
                $table->timestamp('early_notified_at')->nullable();
            }
            if (!Schema::hasColumn('sales_reminders', 'notified_at')) {
                $table->timestamp('notified_at')->nullable();
            }
            $table->index(['client_id', 'opp_id']);
            $table->index(['status', 'notified_at', 'set_date']);
        });

        DB::statement("
            UPDATE sales_reminders r SET code = 'REM-' || LPAD(x.n::text, 3, '0')
              FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY client_id, branch_id ORDER BY id) AS n FROM sales_reminders) x
             WHERE x.id = r.id AND r.code IS NULL
        ");
        /* Reminders already past their date must not raise a burst of alerts on the first run. */
        DB::table('sales_reminders')->whereNull('notified_at')->where('set_date', '<', now('Asia/Kolkata')->toDateString())
            ->update(['notified_at' => now(), 'early_notified_at' => now()]);
    }

    public function down(): void
    {
        Schema::table('sales_reminders', function (Blueprint $table) {
            $table->dropIndex(['client_id', 'opp_id']);
            $table->dropIndex(['status', 'notified_at', 'set_date']);
            $table->dropColumn(['code', 'due_time', 'early_alert_minutes', 'notes', 'early_notified_at', 'notified_at']);
        });
        Schema::table('lead_task_managers', function (Blueprint $table) {
            $table->dropColumn(['buying_plan_option', 'order_value_currency', 'attachment_size']);
        });
        Schema::dropIfExists('lead_remarks');
    }
};
