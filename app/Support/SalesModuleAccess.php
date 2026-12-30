<?php

namespace App\Support;

use App\Models\Module;

/**
 * Server-side module grant check for the sales opportunity APIs.
 *
 * The user must hold $perm (can_add / can_edit / can_delete) on at least one of
 * the given module slugs. Super admins always pass. A slug that is not seeded
 * on this install is skipped; when none of them is seeded the old behaviour
 * (no check) is kept, so a fresh install is not locked out.
 */
class SalesModuleAccess
{
    public const WORKPLACE    = 'sales.workplace';
    public const DISTRIBUTION = 'sales.lead_distribution';
    public const ACK_MASTER   = 'sales.lead_ack_master';

    public static function authorize($user, string $perm, string ...$slugs): void
    {
        if (!$user) abort(401);
        if (($user->user_type ?? null) === 'super_admin') return;

        $seeded = false;
        foreach ($slugs as $slug) {
            if (!Module::idForSlug($slug)) continue;
            $seeded = true;
            $grant = UserPermissions::forSlug((int) $user->id, $slug);
            if ($grant && $grant->{$perm}) return;
        }
        if (!$seeded) return;

        $action = match ($perm) {
            'can_add'    => 'add',
            'can_edit'   => 'edit',
            'can_delete' => 'delete',
            default      => str_replace('can_', '', $perm),
        };
        abort(response()->json([
            'status'  => false,
            'message' => "You do not have permission to {$action} here. Ask your admin for the {$action} right on this module.",
        ], 403));
    }
}
