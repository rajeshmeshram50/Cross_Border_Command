<?php

namespace App\Support;

/**
 * Values resolved once per request. The recruitment overview bundle calls four
 * controllers in one request, and each re-derived the same permission check and
 * re-ran the same status sweep; keyed here, they happen once.
 *
 * Cleared by SetTenantContext, alongside TenantContext.
 */
class RequestMemo
{
    private static array $values = [];

    /** @param callable():mixed $resolve */
    public static function once(string $key, callable $resolve): mixed
    {
        if (!array_key_exists($key, self::$values)) {
            self::$values[$key] = $resolve();
        }

        return self::$values[$key];
    }

    public static function clear(): void
    {
        self::$values = [];
    }
}
