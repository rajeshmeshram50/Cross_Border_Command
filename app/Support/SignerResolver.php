<?php

namespace App\Support;

use App\Models\Employee;
use App\Models\User;

final class SignerResolver
{
    public static function resolve(string $roleName, Employee $emp): array
    {
        $r = strtolower(trim($roleName));

        if (str_contains($r, 'reporting')) {
            if ($emp->reporting_manager_id) {
                // Sending one document resolves its signers twice (the workflow, then the
                // document's own tokens): the manager is read once per request.
                $mgr = RequestMemo::once(
                    'signer:manager:' . (int) $emp->reporting_manager_id,
                    fn () => Employee::with(['user', 'designation'])->find($emp->reporting_manager_id),
                );
                if ($mgr) {
                    return [$mgr->resolved_user_id, $mgr->display_name ?? 'Reporting Manager', self::designationOf($mgr)];
                }
            }
            if ($emp->reporting_manager_user_id) {
                $u = RequestMemo::once('signer:user:' . (int) $emp->reporting_manager_user_id, fn () => User::find($emp->reporting_manager_user_id));
                if ($u) {
                    return [$u->id, $u->name ?: ('Reporting Manager (' . $u->email . ')'), self::designationForUser($u->id)];
                }
            }
            return [null, 'Reporting Manager (unassigned)', null];
        }

        if (str_contains($r, 'employee')) {
            return [$emp->resolved_user_id, $emp->display_name ?? 'Employee', self::designationOf($emp)];
        }

        /* The CEO signs for the branch the employee works in — each branch here
           is its own company — so the document goes to that branch's admin, and
           only falls back to the client admin when the branch has none. */
        if (str_contains($r, 'ceo')) {
            $admin = self::branchAdmin($emp) ?? self::clientAdmin($emp);
            return [
                $admin?->id,
                $admin?->name ?? 'CEO (unassigned)',
                $admin ? self::designationForUser($admin->id) : null,
            ];
        }

        if (str_contains($r, 'client')) {
            $admin = self::clientAdmin($emp);
            return [
                $admin?->id,
                $admin?->name ?? 'Client (unassigned)',
                $admin ? self::designationForUser($admin->id) : null,
            ];
        }

        return [null, $roleName ?: 'Unassigned', null];
    }

    /** The branch's own admin. Ordered, so two admins cannot swap between sends. */
    private static function branchAdmin(Employee $emp): ?User
    {
        if (!$emp->branch_id) return null;

        // Per request: one send resolves its signers twice (workflow, then the document's tokens).
        return RequestMemo::once('signer:branch-admin:' . (int) $emp->client_id . ':' . (int) $emp->branch_id, fn () => User::where('client_id', $emp->client_id)
            ->where('branch_id', $emp->branch_id)
            ->where('user_type', 'branch_user')
            ->where('status', 'active')
            ->orderBy('id')
            ->first());
    }

    private static function clientAdmin(Employee $emp): ?User
    {
        if (!$emp->client_id) return null;

        return RequestMemo::once('signer:client-admin:' . (int) $emp->client_id, fn () => User::where('client_id', $emp->client_id)
            ->where('user_type', 'client_admin')
            ->where('status', 'active')
            ->orderBy('id')
            ->first());
    }

    public static function designationOf(Employee $emp): ?string
    {
        return $emp->designation?->name ?: null;
    }

    public static function designationForUser(int $userId): ?string
    {
        return RequestMemo::once('signer:designation:' . $userId, function () use ($userId) {
            $emp = Employee::with('designation')->where('user_id', $userId)->first();
            return $emp ? self::designationOf($emp) : null;
        });
    }

    public static function name(string $roleName, Employee $emp): string
    {
        return self::resolve($roleName, $emp)[1];
    }
}
