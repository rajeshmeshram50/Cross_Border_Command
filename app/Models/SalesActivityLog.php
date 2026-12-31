<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * One Sales Matrix activity event. Append-only: saving an existing row or
 * deleting one throws, so the audit trail cannot be changed through Eloquent.
 */
class SalesActivityLog extends Model
{
    protected $table = 'sales_activity_logs';

    public const UPDATED_AT = null;

    protected $guarded = ['id'];

    protected $casts = [
        'old_values' => 'array',
        'new_values' => 'array',
        'created_at' => 'datetime',
    ];

    protected static function booted(): void
    {
        static::updating(function () {
            throw new \LogicException('Sales activity logs cannot be edited.');
        });
        static::deleting(function () {
            throw new \LogicException('Sales activity logs cannot be deleted.');
        });
    }

    /** Public event id shown on the page, e.g. EVT-100013. */
    public function eventId(): string
    {
        return self::eventIdFor((int) $this->id);
    }

    public static function eventIdFor(int $id): string
    {
        return 'EVT-' . (100000 + $id);
    }

    /** Row id from an event id ("EVT-100013" or "100013"); null when it is not one. */
    public static function idFromEventId(string $value): ?int
    {
        if (!preg_match('/^(?:EVT-?)?(\d{6,})$/i', trim($value), $m)) return null;
        $id = (int) $m[1] - 100000;
        return $id > 0 ? $id : null;
    }
}
