<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| ctc_contracts.last_message_at was created as timestamptz. Laravel writes the
| UTC clock time without an offset, so a database session in another time zone
| (Asia/Calcutta here) stored it shifted and the API showed it 5:30 h early.
| A plain timestamp, like submitted_at and the other dates, keeps the UTC value
| as written. The USING clause gives back the clock time that was written.
*/
return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;
        $type = DB::table('information_schema.columns')
            ->where('table_name', 'ctc_contracts')->where('column_name', 'last_message_at')->value('data_type');
        if ($type !== 'timestamp with time zone') return;
        DB::statement("ALTER TABLE ctc_contracts ALTER COLUMN last_message_at TYPE timestamp(0) without time zone USING (last_message_at AT TIME ZONE current_setting('TimeZone'))");
    }

    public function down(): void
    {
        // Nothing to undo: a plain timestamp is the intended type.
    }
};
