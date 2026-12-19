<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;

/*
| Version number per client for the clause "in use" check. A template save bumps it, so the
| list reads one cache value instead of querying every template table on each request.
*/
class ClmClauseUsage
{
    public static function version(int $clientId): int
    {
        return (int) Cache::get(self::key($clientId), 0);
    }

    public static function bump(?int $clientId): void
    {
        if (!$clientId) return;
        Cache::forever(self::key($clientId), self::version($clientId) + 1);
    }

    private static function key(int $clientId): string
    {
        return 'clm:clause:usage:ver:' . $clientId;
    }
}
