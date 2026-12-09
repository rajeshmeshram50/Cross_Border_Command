<?php

namespace App\Support;

use App\Models\Permission;

/**
 * A user's module grants, read once per request.
 *
 * Every controller asked the same table with its own `exists()` per module, so
 * a bundle that touches seven modules paid seven queries. The rows for one
 * user are small and are needed in full here, so they are fetched once and
 * answered from memory.
 *
 * Request-scoped (RequestMemo, cleared by SetTenantContext), so a permission
 * change takes effect on the very next request.
 */
class UserPermissions
{
    /** True when the user holds $perm (e.g. 'can_view') on $moduleId. */
    public static function allows(?int $userId, ?int $moduleId, string $perm): bool
    {
        if (!$userId || !$moduleId) {
            return false;
        }

        $byModule = self::forUser($userId);
        $row = $byModule[$moduleId] ?? null;

        return $row ? (bool) ($row->{$perm} ?? false) : false;
    }

    /** The user's permission rows, keyed by module id. */
    public static function forUser(int $userId): array
    {
        return RequestMemo::once(
            "perms:user:{$userId}",
            fn () => Permission::where('user_id', $userId)->get()->keyBy('module_id')->all(),
        );
    }
}
