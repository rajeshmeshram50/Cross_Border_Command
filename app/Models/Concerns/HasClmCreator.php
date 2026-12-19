<?php

namespace App\Models\Concerns;

use App\Models\User;
use App\Support\ClmClauseUsage;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/*
| Who created the row, for the "Created by" column. Used by the CLM compliance masters.
| Any save or delete also bumps the client's CLM version, so the cached counts and in-use sets
| are rebuilt on the next read.
*/
trait HasClmCreator
{
    public static function bootHasClmCreator(): void
    {
        static::saved(fn ($m) => ClmClauseUsage::bump($m->client_id !== null ? (int) $m->client_id : null));
        static::deleted(fn ($m) => ClmClauseUsage::bump($m->client_id !== null ? (int) $m->client_id : null));
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
