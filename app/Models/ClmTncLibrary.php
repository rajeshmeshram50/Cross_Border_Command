<?php

namespace App\Models;

use App\Models\Concerns\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClmTncLibrary extends Model
{
    use BelongsToTenant;
    protected $table = 'clm_tnc_library';

    protected static function booted(): void
    {
        static::saved(fn (self $m) => \App\Support\ClmClauseUsage::bump((int) $m->client_id));
        static::deleted(fn (self $m) => \App\Support\ClmClauseUsage::bump((int) $m->client_id));
    }

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'segment', 'segment_ids', 'regulatory', 'category', 'scope', 'party', 'content', 'status',
        'created_by', 'updated_by',
    ];

    public const SCOPE_SEGMENT = 'segment';
    public const SCOPE_GLOBAL = 'global';

    protected $casts = ['segment_ids' => 'array'];

    public function client(): BelongsTo { return $this->belongsTo(Client::class); }
}
