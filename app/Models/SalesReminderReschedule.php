<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One reschedule of a sales reminder: the old and new date / time / early alert, with a note. */
class SalesReminderReschedule extends Model
{
    public const UPDATED_AT = null;

    protected $table = 'sales_reminder_reschedules';

    protected $fillable = [
        'sales_reminder_id', 'from_date', 'from_time', 'from_early_alert',
        'to_date', 'to_time', 'to_early_alert', 'note', 'created_by',
    ];

    protected $casts = [
        'from_date' => 'date:Y-m-d',
        'to_date'   => 'date:Y-m-d',
        'from_early_alert' => 'integer',
        'to_early_alert'   => 'integer',
    ];

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
