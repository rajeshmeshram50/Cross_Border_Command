<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;

/**
 * The bell's two numbers, cached per user so they can ride along on responses
 * the app is already sending instead of costing a poll of their own.
 *
 * A new notification shows up within the TTL; marking one read clears the key,
 * so the user's own action is reflected at once.
 */
class UnreadNotifications
{
    public const TTL_SECONDS = 30;

    public static function key($user): string
    {
        return 't:' . (int) ($user->client_id ?? 0) . ':u:' . (int) $user->id . ':notif';
    }

    /** @return array{count:int,total:int} */
    public static function counts($user): array
    {
        return self::store()->remember(self::key($user), self::TTL_SECONDS, function () use ($user) {
            $row = $user->notifications()->toBase()->reorder()
                ->selectRaw('count(*) as total, count(*) filter (where read_at is null) as unread')
                ->first();

            return [
                'count' => (int) ($row->unread ?? 0),
                'total' => (int) ($row->total ?? 0),
            ];
        });
    }

    public static function forget($user): void
    {
        self::store()->forget(self::key($user));
    }

    /** See config/cache.php 'notifications' — a local store so a cache hit costs no DB round trip. */
    private static function store(): \Illuminate\Contracts\Cache\Repository
    {
        return Cache::store(config('cache.notifications') ?: null);
    }
}
