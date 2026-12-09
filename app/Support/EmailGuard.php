<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;

/**
 * Central email-uniqueness check.
 *
 * Every scope in config/email_uniqueness.php declares a `tenant` mode:
 *
 *   'branch'  (default for every scope) — an address is unique inside ONE branch.
 *             The same address may be used again in a different branch, even of
 *             the same organisation.
 *               - A branch record (branch_id = B) clashes with rows of branch B and
 *                 with the organisation-level rows (branch_id NULL) of its client.
 *               - An organisation-level record (branch_id NULL, client_id = C), e.g.
 *                 a client admin, clashes with every row of client C, because it
 *                 sees all of that client's branches.
 *               - A platform-level record (client_id NULL, branch_id NULL), e.g. a
 *                 super admin, clashes only with other platform-level rows.
 *   'client'  (or true) — unique inside one organisation.
 *   'global'  (or false) — unique across the whole system.
 *
 * Pass EmailGuard::NEW_BRANCH as the branch id while the branch itself is being
 * created: nothing belongs to it yet, so only the organisation-level rows count.
 */
final class EmailGuard
{
    /** Branch id to use while that branch does not exist yet. */
    public const NEW_BRANCH = 0;

    /**
     * Rows that are organisation-level even though they carry a branch_id. A
     * client admin is created on the Head Office branch, yet it sees every
     * branch, so its address is unique across the whole organisation.
     */
    public const ORG_LEVEL_ROWS = [
        'users' => ['user_type' => ['client_admin', 'client_user']],
    ];

    /** Bucket branch for a user record: null (organisation-level) for client admins / client users. */
    public static function userBucketBranch(?string $userType, $branchId): ?int
    {
        if (in_array($userType, self::ORG_LEVEL_ROWS['users']['user_type'], true)) return null;
        return ($branchId === null || $branchId === '') ? null : (int) $branchId;
    }

    private static array $columns = [];
    private static array $branchClient = [];

    /** A table's columns only change when a migration runs. */
    private const COLUMNS_TTL_SECONDS = 86400;

    private static function columnsOf(string $table): array
    {
        if (!array_key_exists($table, self::$columns)) {
            try {
                self::$columns[$table] = Cache::remember(
                    'schema:cols:' . $table,
                    self::COLUMNS_TTL_SECONDS,
                    fn () => array_flip(Schema::getColumnListing($table)),
                );
            } catch (\Throwable $e) {
                self::$columns[$table] = [];
            }
        }
        return self::$columns[$table];
    }

    private static function hasColumn(string $table, string $column): bool
    {
        return isset(self::columnsOf($table)[$column]);
    }

    public static function normalise(?string $email): string
    {
        return mb_strtolower(trim((string) $email));
    }

    private static function mode(array $cfg): string
    {
        $t = $cfg['tenant'] ?? 'branch';
        if ($t === false || $t === 'global') return 'global';
        if ($t === true || $t === 'client') return 'client';
        return 'branch';
    }

    /** A branch record always belongs to its branch's client — fill it in when the caller only knows the branch. */
    private static function clientOfBranch(?int $clientId, ?int $branchId): ?int
    {
        if ($clientId !== null || !$branchId) return $clientId;
        if (!array_key_exists($branchId, self::$branchClient)) {
            $v = DB::table('branches')->where('id', $branchId)->value('client_id');
            self::$branchClient[$branchId] = $v === null ? null : (int) $v;
        }
        return self::$branchClient[$branchId];
    }

    /**
     * Restrict $q to the rows that share a uniqueness bucket with a record of
     * ($clientId, $branchId) — see the class comment. Public so hand-written
     * checks (warehouse contact email, onboarding invite, …) apply the same rule.
     *
     * @param string|null $clientColumn column holding the client id (null: the table has none)
     * @param string|null $branchColumn column holding the branch id (null: the table has none)
     */
    public static function applyBucket($q, string $table, ?int $clientId, ?int $branchId, ?string $clientColumn = 'client_id', ?string $branchColumn = 'branch_id'): void
    {
        $clientId = self::clientOfBranch($clientId, $branchId);

        $cCol = $clientColumn && self::hasColumn($table, $clientColumn) ? "$table.$clientColumn" : null;
        $bCol = $branchColumn && self::hasColumn($table, $branchColumn) ? "$table.$branchColumn" : null;

        if (!$cCol && !$bCol) return; // table carries no tenancy — nothing to narrow by

        if ($clientId === null) {
            // Platform-level record: only other platform-level rows.
            if ($cCol) $q->whereNull($cCol);
            if ($bCol && $bCol !== $cCol) $q->whereNull($bCol);
            return;
        }

        if ($branchId === null) {
            // Organisation-level record: every row of the organisation.
            if ($cCol) {
                $q->where($cCol, $clientId);
            } else {
                $q->whereIn($bCol, DB::table('branches')->where('client_id', $clientId)->select('id'));
            }
            return;
        }

        // Branch record: same branch, plus the organisation-level rows of its client
        // (branch_id NULL, or a row type that is organisation-level by nature).
        if ($bCol) {
            $orgLevel = [];
            foreach ((self::ORG_LEVEL_ROWS[$table] ?? []) as $col => $vals) {
                if (self::hasColumn($table, $col)) $orgLevel["$table.$col"] = $vals;
            }
            $q->where(function ($w) use ($bCol, $cCol, $branchId, $clientId, $orgLevel) {
                $w->where($bCol, $branchId);
                if ($cCol) {
                    $w->orWhere(function ($o) use ($bCol, $cCol, $clientId, $orgLevel) {
                        $o->where($cCol, $clientId)->where(function ($lvl) use ($bCol, $orgLevel) {
                            $lvl->whereNull($bCol);
                            foreach ($orgLevel as $col => $vals) $lvl->orWhereIn($col, $vals);
                        });
                    });
                }
            });
        } else {
            $q->where($cCol, $clientId);
        }
    }

    public static function conflict(string $scope, ?string $email, ?int $clientId = null, array $ignore = [], ?int $branchId = null): ?array
    {
        $needle = self::normalise($email);
        if ($needle === '') return null;

        $cfg = config("email_uniqueness.scopes.$scope");
        if (!is_array($cfg) || empty($cfg['sources'])) return null;

        $mode     = self::mode($cfg);
        $clientId = self::clientOfBranch($clientId, $branchId);
        $ignores  = isset($ignore['table']) ? [$ignore] : $ignore;

        /* Same question, same answer, within one request. official_email
           mirrors email on an employee save, so both fields asked this with
           an identical value and each source was queried twice. (#127-#130) */
        $memoKey = 'emailguard:' . md5(json_encode([
            $scope, $needle, $mode, $clientId, $branchId, $ignores,
        ]));

        return RequestMemo::once($memoKey, function () use ($cfg, $needle, $mode, $clientId, $branchId, $ignores) {
            return self::findConflict($cfg, $needle, $mode, $clientId, $branchId, $ignores);
        });
    }

    /** The uncached body of conflict(). */
    private static function findConflict(array $cfg, string $needle, $mode, ?int $clientId, ?int $branchId, array $ignores): ?array
    {
        foreach ($cfg['sources'] as $src) {
            $q = self::sourceQuery($src, $needle, $mode, $clientId, $branchId, $ignores);
            if (!$q) continue;
            $table = $src['table'];

            $hit = $q->limit(1)->value("$table.id");
            if ($hit !== null) {
                return [
                    'label' => $cfg['label'] ?? 'another record',
                    'table' => $table,
                    'id'    => $hit,
                    'where' => self::whereText($mode, $clientId, $branchId),
                ];
            }
        }

        return null;
    }

    private static function whereText(string $mode, ?int $clientId, ?int $branchId): string
    {
        if ($mode === 'global' || $clientId === null) return 'in the system';
        if ($mode === 'client' || $branchId === null) return 'in this organisation';
        return 'in this branch';
    }

    private static function sourceQuery(array $src, string $needle, string $mode, ?int $clientId, ?int $branchId, array $ignores): ?\Illuminate\Database\Query\Builder
    {
        $table  = $src['table'];
        $column = $src['column'];

        if (!self::hasColumn($table, $column)) return null;

        $q = DB::table($table)->whereRaw("lower(trim($table.$column)) = ?", [$needle]);

        if (!empty($src['soft_deletes']) && self::hasColumn($table, 'deleted_at')) {
            $q->whereNull("$table.deleted_at");
        }
        foreach (($src['where'] ?? []) as $col => $val) {
            if (self::hasColumn($table, $col)) $q->where("$table.$col", $val);
        }

        $clientColumn = array_key_exists('tenant_column', $src) ? $src['tenant_column'] : 'client_id';
        $branchColumn = array_key_exists('branch_column', $src) ? $src['branch_column'] : 'branch_id';

        if ($mode === 'branch') {
            self::applyBucket($q, $table, $clientId, $branchId, $clientColumn, $branchColumn);
        } elseif ($mode === 'client' && $clientId !== null && $clientColumn && self::hasColumn($table, $clientColumn)) {
            $q->where(function ($w) use ($clientId, $table, $clientColumn) {
                $w->where("$table.$clientColumn", $clientId)->orWhereNull("$table.$clientColumn");
            });
        }

        foreach ($ignores as $ig) {
            if (($ig['table'] ?? null) === $table && !empty($ig['id'])) {
                $q->where("$table.id", '!=', $ig['id']);
            }
        }

        return $q;
    }

    public static function firstConflictAcross(array $scopes, ?string $email, ?int $clientId = null, array $ignore = [], ?int $branchId = null): ?array
    {
        $needle = self::normalise($email);
        if ($needle === '') return null;

        $clientId = self::clientOfBranch($clientId, $branchId);
        $ignores  = isset($ignore['table']) ? [$ignore] : $ignore;

        $parts = [];
        $bindings = [];
        $meta = [];

        foreach ($scopes as $scope) {
            $cfg = config("email_uniqueness.scopes.$scope");
            if (!is_array($cfg) || empty($cfg['sources'])) continue;
            $mode = self::mode($cfg);

            foreach ($cfg['sources'] as $src) {
                $q = self::sourceQuery($src, $needle, $mode, $clientId, $branchId, $ignores);
                if (!$q) continue;

                $sub = $q->select(DB::raw('1'));
                $i   = count($meta);
                $parts[]  = 'exists(' . $sub->toSql() . ') as h' . $i;
                $bindings = array_merge($bindings, $sub->getBindings());
                $meta[]   = [
                    'scope' => $scope,
                    'label' => $cfg['label'] ?? 'another record',
                    'table' => $src['table'],
                    'where' => self::whereText($mode, $clientId, $branchId),
                ];
            }
        }

        if (!$parts) return null;

        $row = (array) DB::selectOne('select ' . implode(', ', $parts), $bindings);

        foreach ($meta as $i => $m) {
            if (!empty($row['h' . $i])) {
                return ['label' => $m['label'], 'table' => $m['table'], 'id' => null, 'where' => $m['where']];
            }
        }

        return null;
    }

    public static function taken(string $scope, ?string $email, ?int $clientId = null, array $ignore = [], ?int $branchId = null): bool
    {
        return self::conflict($scope, $email, $clientId, $ignore, $branchId) !== null;
    }

    public static function message(array $conflict): string
    {
        return 'This email address is already used by ' . $conflict['label']
            . ' ' . ($conflict['where'] ?? 'in the system') . '. Please use a different address.';
    }
}
