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

    /** A value read ahead (with others, in one round trip) for once() / get() to find. */
    public static function put(string $key, mixed $value): void
    {
        self::$values[$key] = $value;
    }

    /** The value put() or once() left under $key, or $default when there is none. */
    public static function get(string $key, mixed $default = null): mixed
    {
        return array_key_exists($key, self::$values) ? self::$values[$key] : $default;
    }

    public static function has(string $key): bool
    {
        return array_key_exists($key, self::$values);
    }

    public static function clear(): void
    {
        self::$values = [];
    }
}
