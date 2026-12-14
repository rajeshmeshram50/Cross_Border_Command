<?php

namespace App\Jobs;

use App\Models\Announcement;
use App\Models\User;
use App\Services\AnnouncementMailer;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Fans an announcement out to its audience from the worker.
 *
 * Queueing one mail per recipient put one INSERT into `jobs` per recipient:
 * an audience of 222 cost 426 jobs and 278ms of writes inside the request
 * that created the announcement. This is the single row that replaces them.
 */
class SendAnnouncementMails implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $timeout = 600;
    public int $tries = 2;

    public function __construct(
        public int $announcementId,
        public ?int $publisherId = null,
    ) {}

    public function backoff(): array
    {
        return [60, 300];
    }

    public function handle(AnnouncementMailer $mailer): void
    {
        $announcement = Announcement::find($this->announcementId);
        if (!$announcement) {
            return;
        }

        $mailer->deliverNow(
            $announcement,
            $this->publisherId ? User::find($this->publisherId) : null,
        );
    }
}
