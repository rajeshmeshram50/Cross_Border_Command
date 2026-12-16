<?php

namespace App\Support;

use Closure;
use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Facades\Cache;

/**
 * Master / form bundles: cached per user under a global version that every master
 * change bumps. The store is config('cache.master_bundle') (CACHE_MASTER_BUNDLE_STORE),
 * the default store when unset. On the database store a warm bundle still costs two
 * DB round trips (version, then bundle) and a cold one three; on a single-server
 * install set it to `file` (or `redis` when there is one) to take those off every
 * bundle call. Every bump and read goes through the same store, so invalidation
 * is unchanged.
 */
class MasterBundleCache
{
    private const VERSION_KEY = 'master-bundle:version';

    public static function store(): Repository
    {
        return Cache::store(config('cache.master_bundle') ?: null);
    }

    public static function version(): int
    {
        return (int) self::store()->get(self::VERSION_KEY, 0);
    }

    public static function key(string $base, $userId): string
    {
        return $base . ':user:' . ($userId ?? 'guest') . ':v' . self::version();
    }

    /* Shared by every user whose lookups come out the same: same client, user type,
       branch and branch filter. Those are the only inputs the branch-scoped lookups read. */
    public static function scopeKey(string $base, $user, $requestBranchId = null): string
    {
        $scope = implode(':', [
            $user?->client_id ?? 'none',
            $user?->user_type ?? 'guest',
            $user?->branch_id ?? 'none',
            $requestBranchId ?? 'none',
        ]);

        return $base . ':scope:' . $scope . ':v' . self::version();
    }

    public static function remember(string $key, $ttl, Closure $build): mixed
    {
        return self::store()->remember($key, $ttl, $build);
    }

    /** True when the store is not the database one: a read then costs no DB round trip. */
    public static function offDatabase(): bool
    {
        $store = config('cache.master_bundle') ?: config('cache.default');

        return config("cache.stores.$store.driver") !== 'database';
    }

    public static function bump(): void
    {
        self::store()->forever(self::VERSION_KEY, self::version() + 1);
    }
}
