<?php

namespace App\Models;

use App\Models\Concerns\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClmSegment extends Model
{
    use \App\Models\Concerns\HasClmCreator;

    use BelongsToTenant;

    protected static function booted(): void
    {
        static::saved(static fn () => \App\Support\SegmentGuard::forgetResolved());
        static::deleted(static fn () => \App\Support\SegmentGuard::forgetResolved());
    }

    public const REG_HIGHLY = 'highly';
    public const REG_LESS   = 'less';
    public const REG_VALUES = [self::REG_HIGHLY, self::REG_LESS];

    /* What the list and the export print for each stored value. The search
       matches these as well, so "Low Regulatory" finds the "less" rows. */
    public const REG_LABELS = [self::REG_HIGHLY => 'High Regulatory', self::REG_LESS => 'Low Regulatory'];

    public const BC_ALLOWED     = 'allowed';
    public const BC_NOT_ALLOWED = 'not_allowed';
    public const BC_VALUES      = [self::BC_ALLOWED, self::BC_NOT_ALLOWED];

    public const STATUS_ACTIVE   = 'active';
    public const STATUS_INACTIVE = 'inactive';
    public const STATUSES        = [self::STATUS_ACTIVE, self::STATUS_INACTIVE];

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'name',
        'regulatory_status', 'buyer_consignee', 'status',
        'created_by', 'updated_by',
    ];

    public function client(): BelongsTo
    {
        return $this->belongsTo(Client::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function updater(): BelongsTo
    {
        return $this->belongsTo(User::class, 'updated_by');
    }
}
