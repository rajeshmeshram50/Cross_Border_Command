<?php

namespace App\Support;

use App\Models\Module;
use App\Models\Permission;
use App\Models\User;

class ClmMasterAccess
{
    public static function denial(?User $user, $row, string $action, string $moduleSlug): ?string
    {
        $legacy = MasterVisibility::hierarchicalDenial($user, $row, $action);
        if ($legacy === null) {
            return null;
        }

        if (self::hasGrant($user, $moduleSlug, $action)) {
            return null;
        }

        $verb = $action === 'delete' ? 'delete' : 'edit';
        $label = self::moduleName($moduleSlug);

        return "You do not have permission to {$verb} {$label} records. "
             . 'Ask an administrator to grant it under Permissions.';
    }

    private static function hasGrant(?User $user, string $moduleSlug, string $action): bool
    {
        if (!$user) return false;

        $column = $action === 'delete' ? 'can_delete' : 'can_edit';

        $moduleId = self::moduleId($moduleSlug);
        if (!$moduleId) return false;

        return Permission::query()
            ->where('user_id', $user->id)
            ->where('module_id', $moduleId)
            ->where($column, true)
            ->exists();
    }

    /** View, add and import: admins pass; branch users and employees need the matching permission. */
    /** Branch a new record is saved under: an admin's switcher branch when it is their client's, else the user's own. */
    public static function saveBranchId($request, ?User $user): ?int
    {
        $requested = $request->integer('branch_id') ?: null;
        if ($requested && $user && in_array($user->user_type, ['super_admin', 'client_admin'], true)) {
            $query = \App\Models\Branch::query()->whereKey($requested);
            if ($user->user_type !== 'super_admin') $query->where('client_id', $user->client_id);
            if ($query->exists()) return $requested;
        }
        return $user?->branch_id ?: null;
    }

    /** What the user may do in one CLM module, so the page hides buttons the API would refuse. */
    public static function allowedActions(?User $user, string $moduleSlug): array
    {
        $keys = ['view', 'add', 'import', 'export', 'edit', 'delete'];
        if (!$user) return array_fill_keys($keys, false);
        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) {
            return array_fill_keys($keys, true);
        }
        $moduleId = self::moduleId($moduleSlug);
        $p = $moduleId ? Permission::query()->where('user_id', $user->id)->where('module_id', $moduleId)->first() : null;
        if (!$p) return array_fill_keys($keys, false);
        return [
            'view' => (bool) $p->can_view, 'add' => (bool) $p->can_add, 'import' => (bool) $p->can_import,
            'export' => (bool) $p->can_export, 'edit' => (bool) $p->can_edit, 'delete' => (bool) $p->can_delete,
        ];
    }

    /** allowedActions for many modules: one permissions query in all, not one per module. */
    public static function allowedActionsMany(?User $user, array $moduleSlugs): array
    {
        $keys = ['view', 'add', 'import', 'export', 'edit', 'delete'];
        $none = array_fill_keys($keys, false);
        if (!$user) return array_fill_keys($moduleSlugs, $none);
        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) {
            return array_fill_keys($moduleSlugs, array_fill_keys($keys, true));
        }
        $ids = [];
        foreach ($moduleSlugs as $slug) $ids[$slug] = self::moduleId($slug);
        $perms = Permission::query()->where('user_id', $user->id)
            ->whereIn('module_id', array_values(array_filter($ids)))->get()->keyBy('module_id');
        $out = [];
        foreach ($moduleSlugs as $slug) {
            $p = $ids[$slug] ? $perms->get($ids[$slug]) : null;
            $out[$slug] = !$p ? $none : [
                'view' => (bool) $p->can_view, 'add' => (bool) $p->can_add, 'import' => (bool) $p->can_import,
                'export' => (bool) $p->can_export, 'edit' => (bool) $p->can_edit, 'delete' => (bool) $p->can_delete,
            ];
        }
        return $out;
    }

    public static function accessDenial(?User $user, string $moduleSlug, string $action): ?string
    {
        if (!$user) return 'Sign in to continue.';
        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) return null;
        $column = ['view' => 'can_view', 'add' => 'can_add', 'import' => 'can_import', 'edit' => 'can_edit', 'delete' => 'can_delete'][$action] ?? null;
        $moduleId = self::moduleId($moduleSlug);
        if ($column && $moduleId && Permission::query()
            ->where('user_id', $user->id)->where('module_id', $moduleId)->where($column, true)->exists()) {
            return null;
        }
        $verb = ['view' => 'view', 'add' => 'add', 'import' => 'import', 'edit' => 'edit', 'delete' => 'delete'][$action] ?? 'use';
        return "You do not have permission to {$verb} " . self::moduleName($moduleSlug) . ' records. '
             . 'Ask an administrator to grant it under Permissions.';
    }

    private static array $moduleCache = [];

    private static function moduleId(string $slug): ?int
    {
        if (!array_key_exists($slug, self::$moduleCache)) {
            self::$moduleCache[$slug] = Module::idForSlug($slug);
        }
        return self::$moduleCache[$slug] ? (int) self::$moduleCache[$slug] : null;
    }

    private static function moduleName(string $slug): string
    {
        return (string) (Module::where('slug', $slug)->value('name') ?: 'these');
    }
}
