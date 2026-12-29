<?php

namespace App\Notifications;

use App\Models\P2p\Rfq;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Notification;

class RfqAssignedNotification extends Notification
{
    use Queueable;

    public function __construct(public Rfq $rfq)
    {
        $this->afterCommit();
    }

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toArray(object $notifiable): array
    {
        return [
            'kind' => 'rfq_assigned',
            'rfq_id' => $this->rfq->id,
            'code' => $this->rfq->code,
            'due_date' => optional($this->rfq->due_date)->toDateString(),
            'subject' => "RFQ {$this->rfq->code} assigned to you",
            'message' => 'Due '.optional($this->rfq->due_date)->format('d M Y'),
            'action_url' => '/p2p/rfqs',
        ];
    }
}
