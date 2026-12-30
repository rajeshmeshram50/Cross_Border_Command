<?php

namespace App\Console\Commands;

use App\Models\SalesReminder;
use App\Models\User;
use App\Notifications\SalesReminderDueNotification;
use App\Support\UnreadNotifications;
use Carbon\Carbon;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Bell alerts for sales reminders (runs every minute). For a reminder due 12:00 with a
 * 15-minute early alert:
 *   11:45  LIVE     rings, then every 5 minutes while the alert is unread
 *   12:00  DUE NOW  rings once even if the LIVE alert was read
 *   12:05+ OVERDUE  every 5 minutes while unread, only 07:00–21:00 IST, up to 24 h after due
 * Reading the bell row (or "Got it", or Done / reschedule) stops the repeat. Each reminder keeps
 * one bell row, rewritten on every ring, so the bell does not fill up with copies.
 */
class SendSalesReminderAlerts extends Command
{
    protected $signature = 'sales:reminder-alerts';
    protected $description = 'Ring bell alerts for sales reminders: early (live), due and overdue, repeating until read';

    public const REPEAT_MINUTES = 5;
    public const STOP_AFTER_HOURS = 24;
    public const QUIET_START = '07:00';   // overdue repeats only inside this IST window
    public const QUIET_END   = '21:00';

    public function handle(): int
    {
        $now = now();
        $maxEarly = max(SalesReminder::EARLY_ALERTS);
        $rang = 0;

        SalesReminder::query()
            ->where('status', SalesReminder::STATUS_IN_PROGRESS)
            ->whereNotNull('due_at')
            ->where('due_at', '<=', $now->copy()->addMinutes($maxEarly))
            ->where('due_at', '>', $now->copy()->subHours(self::STOP_AFTER_HOURS))
            ->orderBy('id')
            ->chunkById(200, function ($rows) use ($now, &$rang) {
                $users = User::whereIn('id', $rows->pluck('created_by_user_id')->filter()->unique())->get()->keyBy('id');
                $bellRead = DB::table('notifications')->whereIn('id', $rows->pluck('notification_id')->filter())
                    ->pluck('read_at', 'id');

                foreach ($rows as $r) {
                    $user = $users->get($r->created_by_user_id);
                    if (!$user || $now->lt($r->alertStartsAt())) continue;

                    /* Read in the bell (or the row deleted) counts as read. */
                    if ($r->notification_id && !$r->alert_read_at && $r->last_alert_at) {
                        $readAt = $bellRead->get($r->notification_id, $bellRead->has($r->notification_id) ? null : $now);
                        if ($readAt) $r->alert_read_at = Carbon::parse($readAt);
                    }

                    if ($phase = $this->phaseToRing($r, $now)) {
                        $this->ring($r, $user, $phase, $now);
                        $rang++;
                    } elseif ($r->isDirty()) {
                        $r->saveQuietly();
                    }
                }
            });

        $this->info("Sales reminder alerts rung: {$rang}");
        return self::SUCCESS;
    }

    /** The phase to ring now, or null to stay quiet. */
    private function phaseToRing(SalesReminder $r, Carbon $now): ?string
    {
        $repeatDue = !$r->alert_read_at
            && (!$r->last_alert_at || $r->last_alert_at->lte($now->copy()->subMinutes(self::REPEAT_MINUTES)->addSeconds(30)));

        if ($now->lt($r->due_at)) {
            return $repeatDue ? SalesReminder::PHASE_LIVE : null;
        }
        /* The due-time ring happens once, read or not, the first run at or after the due time. */
        if (in_array($r->alert_phase, [null, SalesReminder::PHASE_LIVE], true)) {
            return SalesReminder::PHASE_DUE;
        }
        $hm = $now->copy()->tz(SalesReminder::TZ)->format('H:i');
        $awake = $hm >= self::QUIET_START && $hm < self::QUIET_END;
        return $repeatDue && $awake ? SalesReminder::PHASE_OVERDUE : null;
    }

    private function ring(SalesReminder $r, User $user, string $phase, Carbon $now): void
    {
        $r->forceFill([
            'alert_phase'   => $phase,
            'last_alert_at' => $now,
            'alert_count'   => (int) $r->alert_count + 1,
            'alert_read_at' => null,
            'notification_id' => $r->notification_id ?: (string) Str::uuid(),
        ]);
        $data = (new SalesReminderDueNotification($r, $phase, $this->message($r, $phase, $now)))->toArray($user);
        $json = json_encode($data, JSON_UNESCAPED_UNICODE);

        DB::transaction(function () use ($r, $user, $json, $now) {
            $updated = DB::table('notifications')->where('id', $r->notification_id)
                ->update(['data' => $json, 'read_at' => null, 'created_at' => $now, 'updated_at' => $now]);
            if (!$updated) {
                DB::table('notifications')->insert([
                    'id'              => $r->notification_id,
                    'type'            => SalesReminderDueNotification::class,
                    'notifiable_type' => $user->getMorphClass(),
                    'notifiable_id'   => $user->getKey(),
                    'data'            => $json,
                    'read_at'         => null,
                    'created_at'      => $now,
                    'updated_at'      => $now,
                ]);
            }
            $r->saveQuietly();
        });
        UnreadNotifications::forget($user);
    }

    private function message(SalesReminder $r, string $phase, Carbon $now): string
    {
        $mins = (int) ceil(abs($now->diffInSeconds($r->due_at, false)) / 60);
        $span = $mins >= 60 ? intdiv($mins, 60) . ' h' . ($mins % 60 ? ' ' . ($mins % 60) . ' min' : '') : "{$mins} min";
        $at = $r->due_at->copy()->tz(SalesReminder::TZ)->format('h:i A');
        return match ($phase) {
            SalesReminder::PHASE_LIVE    => "LIVE · due in {$span} ({$at})",
            SalesReminder::PHASE_DUE     => $mins > self::REPEAT_MINUTES ? "OVERDUE · {$span} late (was due {$at})" : "DUE NOW · {$at}",
            default                      => "OVERDUE · {$span} late (was due {$at})",
        };
    }
}
