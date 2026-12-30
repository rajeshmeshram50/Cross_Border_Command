<?php

namespace App\Console\Commands;

use App\Models\SalesReminder;
use App\Models\User;
use App\Notifications\SalesReminderDueNotification;
use Carbon\Carbon;
use Illuminate\Console\Command;

/**
 * Bell notifications for sales reminders: one at the due time and, when an early alert is set,
 * one that many minutes before. Dates and times are entered in IST. A reminder without a due
 * time is due at 09:00 on its date. Each alert is sent once (notified_at / early_notified_at).
 */
class SendSalesReminderAlerts extends Command
{
    protected $signature = 'sales:reminder-alerts';
    protected $description = 'Send bell notifications for sales reminders that are due or about to be due';

    private const TZ = 'Asia/Kolkata';
    private const DEFAULT_TIME = '09:00';

    public function handle(): int
    {
        $now = now(self::TZ);
        $sent = 0;

        SalesReminder::query()
            ->where('status', SalesReminder::STATUS_IN_PROGRESS)
            ->whereNull('notified_at')
            ->whereDate('set_date', '<=', $now->copy()->addDay()->toDateString())
            ->orderBy('id')
            ->chunkById(200, function ($rows) use ($now, &$sent) {
                $users = User::whereIn('id', $rows->pluck('created_by_user_id')->filter()->unique())->get()->keyBy('id');
                foreach ($rows as $r) {
                    $user = $users->get($r->created_by_user_id);
                    $due  = Carbon::parse($r->set_date->toDateString() . ' ' . substr((string) ($r->due_time ?: self::DEFAULT_TIME), 0, 5), self::TZ);
                    $label = $due->format('d-M-Y h:i A');

                    if ($now->gte($due)) {
                        if ($user) $user->notify(new SalesReminderDueNotification($r, false, $label));
                        $r->forceFill(['notified_at' => now(), 'early_notified_at' => $r->early_notified_at ?? now()])->saveQuietly();
                        $sent++;
                        continue;
                    }
                    if ($r->early_alert_minutes && !$r->early_notified_at
                        && $now->gte($due->copy()->subMinutes($r->early_alert_minutes))) {
                        if ($user) $user->notify(new SalesReminderDueNotification($r, true, $label));
                        $r->forceFill(['early_notified_at' => now()])->saveQuietly();
                        $sent++;
                    }
                }
            });

        $this->info("Sales reminder alerts sent: {$sent}");
        return self::SUCCESS;
    }
}
