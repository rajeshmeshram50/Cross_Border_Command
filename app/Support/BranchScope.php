<?php

namespace App\Support;

use App\Models\Branch;
use Illuminate\Http\Request;

/**
 * Which branch a request works in. A branch user is locked to their own branch. Anyone else (for example
 * a company admin) may pick a branch with branch_id, but only a branch that belongs to their company.
 */
final class BranchScope
{
    public static function forRequest($user, Request $request): ?int
    {
        if ($user->branch_id) {
            return (int) $user->branch_id;
        }

        $requested = $request->integer('branch_id') ?: null;
        if ($requested === null) {
            return null;
        }

        $owned = Branch::where('client_id', $user->client_id)->whereKey($requested)->exists();
        abort_unless($owned, 403, 'That branch does not belong to your company.');

        return $requested;
    }
}
