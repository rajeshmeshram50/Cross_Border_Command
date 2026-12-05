<?php

namespace App\Models\Masters;

use Illuminate\Database\Eloquent\Relations\Pivot;

/**
 * The pivot behind LeavePlans::leaveTypes().
 *
 * Without it the relation hands back a bare Pivot, which carries no casts, so
 * config_json reaches the API as a JSON STRING. The setup wizard then drops it
 * (its merge only accepts an object) and every reload showed the default
 * config -- an added future year looked saved until the page was refreshed.
 *
 * LeavePlanLeaveType is not reused here: it is also queried standalone, where
 * Pivot's $incrementing = false and $guarded = [] would apply to writes.
 */
class LeavePlanLeaveTypePivot extends Pivot
{
    protected $table = 'leave_plan_leave_types';

    public $incrementing = true;

    protected $casts = [
        'config_json' => 'array',
        'is_setup' => 'boolean',
    ];
}
