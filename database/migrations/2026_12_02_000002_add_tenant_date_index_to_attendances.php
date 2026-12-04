<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The attendance list filters by client_id / branch_id and sorts by
 * attendance_date, but attendances had no index on the tenant columns, so every
 * list read the whole table. Read-only change: no data is touched.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('CREATE INDEX IF NOT EXISTS attendances_client_branch_date_idx ON attendances (client_id, branch_id, attendance_date DESC)');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS attendances_client_branch_date_idx');
    }
};
