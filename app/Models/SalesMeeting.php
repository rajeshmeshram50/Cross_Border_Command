<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

class SalesMeeting extends Model
{
    use SoftDeletes;

    protected $table = 'sales_meetings';

    public const TYPE_VIRTUAL  = 'virtual';
    public const TYPE_PHYSICAL = 'physical';
    public const TYPES         = [self::TYPE_VIRTUAL, self::TYPE_PHYSICAL];

    public const STATUS_IN_PROGRESS = 'In Progress';
    public const STATUS_DONE        = 'Done';
    public const STATUS_POSTPONED   = 'Postponed';
    public const STATUS_CANCELLED   = 'Cancelled';
    public const STATUSES           = [
        self::STATUS_IN_PROGRESS,
        self::STATUS_DONE,
        self::STATUS_POSTPONED,
        self::STATUS_CANCELLED,
    ];

    public const POSTPONE_REASONS = [
        'Customer requested reschedule',
        'Customer unavailable on this date',
        'Our team member unavailable',
        'Travel / logistics issue',
        'Technical / connectivity issue',
        'Awaiting documents or information',
        'Public holiday / local event',
        'Other',
    ];

    public const CANCEL_REASONS = [
        'Customer not interested anymore',
        'Requirement already fulfilled',
        'Opportunity lost / disqualified',
        'Customer not reachable',
        'Duplicate meeting scheduled',
        'Meeting no longer required',
        'Other',
    ];

    public const PLATFORMS = [
        'Google Meet', 'Microsoft Teams', 'Zoom', 'Webex', 'Skype', 'WhatsApp Video', 'Other',
    ];

    /* Physical meetings send their meeting type in the platform field (same list as the form). */
    public const MEETING_TYPES = [
        'Client Office Visit', 'Our Office Meeting', 'Site / Factory Visit', 'Product Demo',
        'Trade Show / Exhibition', 'Business Lunch / Dinner', 'Negotiation Meeting', 'Other',
    ];

    protected $fillable = [
        'client_id', 'branch_id',
        'created_by_user_id', 'employee_id',
        'code',
        'opp_id', 'opp_date', 'customer', 'person_name', 'email', 'contact',
        'platform',
        'date', 'start_time', 'end_time',
        'link', 'venue', 'agenda',
        'status', 'type',
        'outcome', 'done_at',
        'postponed_count', 'history',
        'cancel_reason', 'cancel_note', 'cancelled_at', 'cancelled_by', 'cancelled_by_user_id',
    ];

    protected $casts = [
        'date'            => 'date:Y-m-d',
        'opp_date'        => 'date:Y-m-d',
        'done_at'         => 'datetime',
        'cancelled_at'    => 'datetime',
        'postponed_count' => 'integer',
        'history'         => 'array',
    ];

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

    /* Who cancelled: the logged-in user at the time, so the name shows even when an admin cancels another user's meeting. */
    public function canceller(): BelongsTo
    {
        return $this->belongsTo(User::class, 'cancelled_by_user_id');
    }

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class);
    }
}
