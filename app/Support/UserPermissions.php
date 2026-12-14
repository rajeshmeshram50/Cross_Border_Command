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

    /** The user's permission rows, keyed by module id. Each row carries its
     *  module's slug as __module_slug (a subselect in the same query), so a
     *  check by slug needs no separate module lookup; see forSlug(). */
    public static function forUser(int $userId): array
    {
        return RequestMemo::once(
            "perms:user:{$userId}",
            fn () => Permission::where('user_id', $userId)
                ->select('permissions.*')
                ->addSelect(['__module_slug' => \App\Models\Module::select('slug')
                    ->whereColumn('modules.id', 'permissions.module_id')
                    ->limit(1)])
                ->get()->keyBy('module_id')->all(),
        );
    }

    /** The user's permission row for the module with this slug, or null when
     *  they hold none (or the module doesn't exist). */
    public static function forSlug(int $userId, string $slug): ?Permission
    {
        $bySlug = RequestMemo::once("perms:user:{$userId}:by-slug", function () use ($userId) {
            $out = [];
            foreach (self::forUser($userId) as $row) {
                $s = $row->getAttribute('__module_slug');
                if ($s !== null && !isset($out[$s])) $out[$s] = $row;
            }
            return $out;
        });

        return $bySlug[$slug] ?? null;
    }
}
