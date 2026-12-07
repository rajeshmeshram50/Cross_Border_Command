<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

/**
 * Settles leave notifications whose request was already decided.
 *
 * The notification drawer reads its badge from the `kind` stored on the row,
 * and a decision only ever created a NEW row for the requester — the
 * approver's "Action required" row kept saying "Waiting on you" for ever.
 * LeaveRequestController now settles them at decision time; this clears the
 * rows decided before that existed.
 *
 * Rows whose request is still pending are left alone, so nothing genuinely
 * awaiting action is hidden. `data` is a TEXT column here, so it is matched in
 * PHP rather than with JSON operators, which differ across drivers.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('notifications') || ! Schema::hasTable('leave_requests')) {
            return;
        }

        $open = ['submitted_to_approver', 'escalated_to_hr'];
        $decided = ['Approved' => 'approved', 'Rejected' => 'rejected', 'Cancelled' => 'cancelled'];

        \Illuminate\Notifications\DatabaseNotification::query()
            ->where('type', \App\Notifications\LeaveRequestNotification::class)
            ->get()
            ->each(function ($note) use ($open, $decided) {
                $data = is_array($note->data) ? $note->data : (json_decode((string) $note->data, true) ?: []);
                if (! in_array($data['kind'] ?? '', $open, true)) {
                    return;
                }

                $request = \App\Models\LeaveRequest::find($data['request_id'] ?? 0);
                if (! $request || ! isset($decided[$request->status])) {
                    return;   // still pending, or the request is gone
                }

                $data['kind'] = $decided[$request->status];
                $note->data = $data;
                $note->read_at = $note->read_at ?: now();
                $note->save();
            });
    }

    public function down(): void
    {
        // The original "waiting" state carried no more information than the
        // request's own status, so there is nothing worth restoring.
    }
};
