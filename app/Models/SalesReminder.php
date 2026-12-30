<?php

namespace App\Models;

use App\Support\UnreadNotifications;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

class SalesReminder extends Model
{
    use SoftDeletes;

    protected $table = 'sales_reminders';

    public const STATUS_IN_PROGRESS = 'In Progress';
    public const STATUS_DONE        = 'Done';
    public const STATUSES           = [self::STATUS_IN_PROGRESS, self::STATUS_DONE];

    protected $fillable = [
        'client_id', 'branch_id',
        'created_by_user_id', 'employee_id', 'code',
        'opp_id', 'opp_date',
        'subject', 'set_date', 'due_time', 'early_alert_minutes', 'tat',
        'remark', 'notes', 'attachment_path', 'attachment_original_name',
        'status', 'due_at', 'done_at', 'done_note', 'edited_at',
        'alert_phase', 'last_alert_at', 'alert_count', 'alert_read_at', 'notification_id',
    ];

    /** Minutes before the due time that an early alert may be set to; 0 = no early alert. */
    public const EARLY_ALERTS = [0, 5, 10, 15, 30, 60, 120, 1440];

    /** Dates and times are entered in IST; a reminder without a time is due at 09:00. */
    public const TZ = 'Asia/Kolkata';
    public const DEFAULT_TIME = '09:00';

    /** Alert phases: before the due time (early alert window), the due ring, after it. */
    public const PHASE_LIVE    = 'live';
    public const PHASE_DUE     = 'due';
    public const PHASE_OVERDUE = 'overdue';

    /* Status shown on the list (V3 status(), plus Live for the early-alert window). */
    public const LIVE_UPCOMING  = 'Upcoming';
    public const LIVE_DUE_TODAY = 'Due Today';
    public const LIVE_LIVE      = 'Live';
    public const LIVE_OVERDUE   = 'Overdue';
    public const LIVE_DONE      = 'Done';

    protected $casts = [
        'opp_date' => 'date',
        'set_date' => 'date',
        'early_alert_minutes' => 'integer',
        'due_at'        => 'datetime',
        'done_at'       => 'datetime',
        'edited_at'     => 'datetime',
        'last_alert_at' => 'datetime',
        'alert_read_at' => 'datetime',
        'alert_count'   => 'integer',
    ];

    protected $hidden = ['alert_phase', 'last_alert_at', 'alert_read_at', 'notification_id'];

    protected $appends = ['attachment_url', 'live_status', 'alert'];

    /** The due instant for a date and time entered in IST. */
    public static function dueAtFor($date, ?string $time): Carbon
    {
        $d = $date instanceof \DateTimeInterface ? $date->format('Y-m-d') : substr((string) $date, 0, 10);
        return Carbon::parse($d . ' ' . substr($time ?: self::DEFAULT_TIME, 0, 5), self::TZ)->utc();
    }

    /** When the early alert starts (the due time when there is no early alert). */
    public function alertStartsAt(): ?Carbon
    {
        return $this->due_at?->copy()->subMinutes((int) ($this->early_alert_minutes ?? 0));
    }

    public function getLiveStatusAttribute(): string
    {
        if ($this->status === self::STATUS_DONE) return self::LIVE_DONE;
        if (!$this->due_at) return self::LIVE_UPCOMING;
        $now = now();
        if ($now->gte($this->due_at)) return self::LIVE_OVERDUE;
        if ($now->gte($this->alertStartsAt())) return self::LIVE_LIVE;
        return $this->due_at->copy()->tz(self::TZ)->isSameDay($now->copy()->tz(self::TZ))
            ? self::LIVE_DUE_TODAY : self::LIVE_UPCOMING;
    }

    /** Alert state for the screen: when alerts start, how many rang, whether the last one is read. */
    public function getAlertAttribute(): array
    {
        return [
            'starts_at'     => $this->alertStartsAt()?->toIso8601String(),
            'phase'         => $this->alert_phase,
            'count'         => (int) $this->alert_count,
            'last_alert_at' => $this->last_alert_at?->toIso8601String(),
            'read_at'       => $this->alert_read_at?->toIso8601String(),
            'ringing'       => $this->status !== self::STATUS_DONE && $this->last_alert_at && !$this->alert_read_at,
        ];
    }

    /**
     * Back to "not alerted yet" (new date/time/early alert, or reopened); the bell row it had
     * is marked read so the old alert stops showing as unread.
     */
    public function resetAlerts(): void
    {
        $this->markBellRead();
        $this->forceFill(['alert_phase' => null, 'last_alert_at' => null, 'alert_count' => 0, 'alert_read_at' => null]);
    }

    /** Marks this reminder's bell row read (Done, reschedule, delete). */
    public function markBellRead(): void
    {
        if (!$this->notification_id) return;
        $n = DB::table('notifications')->where('id', $this->notification_id)->whereNull('read_at')->update(['read_at' => now()]);
        if ($n && ($u = User::find($this->created_by_user_id))) UnreadNotifications::forget($u);
    }

    public function reschedules(): HasMany
    {
        return $this->hasMany(SalesReminderReschedule::class)->orderByDesc('id');
    }

    public function client(): BelongsTo
    {
        return $this->belongsTo(Client::class);
    }

    public function branch(): BelongsTo
    {
        return $this->belongsTo(Branch::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by_user_id');
    }

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class);
    }

    public function getAttachmentUrlAttribute(): ?string
    {
        return $this->attachment_path ? file_url($this->attachment_path) : null;
    }
}
