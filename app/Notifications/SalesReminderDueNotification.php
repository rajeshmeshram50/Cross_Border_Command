<?php

namespace App\Notifications;

use App\Models\SalesReminder;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Notification;

class SalesReminderDueNotification extends Notification
{
    use Queueable;

    /** $early: the early alert (before the due time); otherwise the alert at the due time. */
    public function __construct(public SalesReminder $reminder, public bool $early = false, public ?string $dueLabel = null)
    {
    }

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toArray(object $notifiable): array
    {
        $r = $this->reminder;
        $code = $r->code ?: ('Reminder #' . $r->id);
        $when = $this->dueLabel ? " · due {$this->dueLabel}" : '';

        return [
            'kind'        => $this->early ? 'sales_reminder_early' : 'sales_reminder_due',
            'reminder_id' => $r->id,
            'code'        => $r->code,
            'opp_id'      => $r->opp_id,
            'subject'     => ($this->early ? 'Upcoming reminder: ' : 'Reminder due: ') . $r->subject,
            'message'     => $code . ($r->opp_id ? " · {$r->opp_id}" : '') . $when,
            'action_url'  => '/sales/lead-worksheet',
        ];
    }
}
