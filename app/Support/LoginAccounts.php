<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Support\Collection;

/**
 * Emails are unique per branch (see EmailGuard), so one address can own several
 * login accounts: in different organisations, or in different branches of the
 * same organisation. The sign-in, Google, face and password-reset endpoints use
 * this to narrow the accounts to the one the person picked, and to build the
 * picker when more than one is left.
 *
 * The picker sends back client_id and branch_id. Each key is applied only when
 * present in the request, so an older client that sends client_id alone still
 * works (and gets the picker again if that organisation has several branches).
 */
final class LoginAccounts
{
    /** Keep only the account matching the client_id / branch_id the person picked. */
    public static function narrow(Collection $users, Request $request): Collection
    {
        if ($request->exists('client_id')) {
            $c = self::intOrNull($request->input('client_id'));
            // Old clients omitted client_id for platform accounts and sent nothing
            // else, so a null client_id only filters when a branch was sent too.
            if ($c !== null || $request->exists('branch_id')) {
                $users = $users->filter(fn ($u) => self::intOrNull($u->client_id) === $c);
            }
        }
        if ($request->exists('branch_id')) {
            $b = self::intOrNull($request->input('branch_id'));
            $users = $users->filter(fn ($u) => self::intOrNull($u->branch_id) === $b);
        }
        return $users->values();
    }

    /** An organisation or branch created inside this many days is flagged "new". */
    public const NEW_FOR_DAYS = 30;

    /** One entry per account, for the "choose where to sign in" picker. */
    public static function choices(Collection $users): array
    {
        return $users
            ->unique(fn ($u) => self::key($u))
            ->map(function ($u) {
                $org = $u->effectiveClient()?->org_name
                    ?? ($u->user_type === 'super_admin' ? 'Platform Admin' : 'Organization');
                // Client admins / client users are organisation-level accounts even
                // though they sit on the Head Office branch — show them as such.
                $orgLevel = EmailGuard::userBucketBranch($u->user_type, $u->branch_id) === null;
                $branch = (!$orgLevel && $u->branch_id) ? ($u->branch?->name ?: 'Branch') : null;
                // Badge on the picker: somewhere the person was only just added,
                // which is usually the account they are reaching for.
                $born = $branch ? $u->branch?->created_at : $u->effectiveClient()?->created_at;
                return [
                    'is_new'      => $born ? $born->gt(now()->subDays(self::NEW_FOR_DAYS)) : false,
                    'client_id'   => $u->client_id,
                    'branch_id'   => $u->branch_id,
                    'org_name'    => $org,
                    'branch_name' => $branch,
                    'name'        => $branch ? "{$org} — {$branch}" : $org,
                ];
            })
            ->values()
            ->all();
    }

    /** How many distinct accounts (organisation + branch) the collection holds. */
    public static function distinctCount(Collection $users): int
    {
        return $users->map(fn ($u) => self::key($u))->unique()->count();
    }

    public static function message(Collection $users, string $action = 'sign in to'): string
    {
        $orgs = $users->map(fn ($u) => (int) ($u->client_id ?? 0))->unique()->count();
        return $orgs > 1
            ? "This email is registered with more than one organization or branch. Choose which one to {$action}."
            : "This email is registered in more than one branch. Choose which one to {$action}.";
    }

    /** The 409 body every endpoint returns when the person has to pick an account. */
    public static function selectionResponse(Collection $users, string $action = 'sign in to'): array
    {
        return [
            'needs_org_selection' => true,
            'message'             => self::message($users, $action),
            'organizations'       => self::choices($users),
        ];
    }

    private static function key($u): string
    {
        return (int) ($u->client_id ?? 0) . ':' . (int) ($u->branch_id ?? 0);
    }

    private static function intOrNull($v): ?int
    {
        return ($v === null || $v === '') ? null : (int) $v;
    }
}
