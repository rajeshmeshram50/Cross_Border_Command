<?php

namespace App\Notifications;

use App\Models\SalesReminder;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Notification;

/**
 * The bell row of a sales reminder alert. A reminder keeps one row: each ring rewrites it
 * (new text, unread again, moved to the top) instead of adding rows — see sales:reminder-alerts.
 */
class SalesReminderDueNotification extends Notification
{
    use Queueable;

    /** $phase: live (before the due time), due (the due-time ring) or overdue. */
    public function __construct(public SalesReminder $reminder, public string $phase, public string $message)
    {
    }

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toArray(object $notifiable): array
    {
        $r = $this->reminder;
        $due = $r->due_at?->copy()->tz(SalesReminder::TZ);

        return [
            'kind'        => 'sales_reminder_alert',
            'phase'       => $this->phase,
            'reminder_id' => $r->id,
            'code'        => $r->code,
            'opp_id'      => $r->opp_id,
            'title'       => $r->subject,
            'subject'     => ($r->code ? "{$r->code} · " : '') . $r->subject,
            'message'     => $this->message . ($r->opp_id ? " · {$r->opp_id}" : ''),
            'due_at'      => $r->due_at?->toIso8601String(),
            'due_label'   => $due?->format('d-M-Y h:i A'),
            'alert_count' => (int) $r->alert_count,
            'popup'       => true,
            'action_url'  => '/sales/lead-worksheet',
        ];
    }
}
