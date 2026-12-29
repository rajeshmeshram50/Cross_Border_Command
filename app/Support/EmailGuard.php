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

    /* Every table's columns sit in ONE cache entry: with a database cache store each read is a
       query, and an employee / candidate save asks for about six tables. */
    private const COLUMNS_CACHE_KEY = 'schema:cols:emailguard';
    private static bool $columnsLoaded = false;

    private static function columnsOf(string $table): array
    {
        if (!self::$columnsLoaded) {
            self::$columnsLoaded = true;
            try {
                $all = Cache::get(self::COLUMNS_CACHE_KEY);
                if (is_array($all)) self::$columns = $all + self::$columns;
            } catch (\Throwable $e) { /* computed below */ }
        }
        if (!array_key_exists($table, self::$columns)) {
            try {
                self::$columns[$table] = array_flip(Schema::getColumnListing($table));
                Cache::put(self::COLUMNS_CACHE_KEY, self::$columns, self::COLUMNS_TTL_SECONDS);
            } catch (\Throwable $e) {
                return []; // not cached: a later call tries again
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
        return RequestMemo::once(
            self::memoKey($scope, $needle, $mode, $clientId, $branchId, $ignores),
            fn () => self::findConflict($cfg, $needle, $mode, $clientId, $branchId, $ignores),
        );
    }

    /** The per-request cache key. Shared so warm() and conflict() cannot drift. */
    private static function memoKey(string $scope, string $needle, string $mode, ?int $clientId, ?int $branchId, array $ignores): string
    {
        return 'emailguard:' . md5(json_encode([$scope, $needle, $mode, $clientId, $branchId, $ignores]));
    }

    /**
     * Answer conflict() for many addresses in one pass.
     *
     * A bulk import saves a row at a time, and the model's saving hook asks
     * conflict() per row — one query per source, per row. Importing 152
     * candidates cost 456 queries and 49s on a server where a round trip is
     * ~107ms. This asks each source once for every address and seeds the same
     * per-request cache conflict() reads, so the hook finds its answer in
     * memory and the result is identical either way.
     *
     * Seeding a MISS is as important as seeding a hit: without it the absent
     * keys would fall through and query again, one row at a time.
     */
    public static function warm(string $scope, array $emails, ?int $clientId = null, array $ignore = [], ?int $branchId = null): void
    {
        $cfg = config("email_uniqueness.scopes.$scope");
        if (!is_array($cfg) || empty($cfg['sources'])) return;

        $mode     = self::mode($cfg);
        $clientId = self::clientOfBranch($clientId, $branchId);
        $ignores  = isset($ignore['table']) ? [$ignore] : $ignore;

        $needles = [];
        foreach ($emails as $e) {
            $n = self::normalise($e);
            if ($n !== '') $needles[$n] = true;
        }
        $needles = array_keys($needles);
        if (!$needles) return;

        /* First source with a hit wins, exactly as findConflict() iterates —
           so later sources must not overwrite an earlier one's answer. */
        $found = [];
        foreach ($cfg['sources'] as $src) {
            $remaining = array_values(array_diff($needles, array_keys($found)));
            if (!$remaining) break;

            $q = self::sourceQueryMany($src, $remaining, $mode, $clientId, $branchId, $ignores);
            if (!$q) continue;

            $table  = $src['table'];
            $column = $src['column'];
            foreach ($q->get([DB::raw("lower(trim($table.$column)) as eg_needle"), DB::raw("$table.id as eg_id")]) as $hit) {
                $k = (string) $hit->eg_needle;
                if (isset($found[$k])) continue;
                $found[$k] = [
                    'label' => $cfg['label'] ?? 'another record',
                    'table' => $table,
                    'id'    => $hit->eg_id,
                    'where' => self::whereText($mode, $clientId, $branchId),
                ];
            }
        }

        foreach ($needles as $n) {
            $key = self::memoKey($scope, $n, $mode, $clientId, $branchId, $ignores);
            RequestMemo::once($key, fn () => $found[$n] ?? null);
        }
    }

    /** sourceQuery() for a set of addresses rather than one. */
    private static function sourceQueryMany(array $src, array $needles, string $mode, ?int $clientId, ?int $branchId, array $ignores): ?\Illuminate\Database\Query\Builder
    {
        $table  = $src['table'];
        $column = $src['column'];

        if (!self::hasColumn($table, $column)) return null;

        $q = DB::table($table)->whereIn(DB::raw("lower(trim($table.$column))"), $needles);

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

    /** The uncached body of conflict(). */
    /**
     * Answer several conflict() questions in ONE round trip.
     *
     * Each item is the argument list conflict() would be given:
     * [scope, email, clientId, ignore, branchId]. Every source query of every
     * question is the one findConflict() runs, they are sent together, and each
     * answer is worked out exactly as findConflict() does (the first source in
     * order with a hit) and kept under conflict()'s own per-request key, so the
     * conflict() calls that follow are answered without a query. A question
     * asked differently later simply misses that key and is asked as before.
     *
     * @param array<int, array{0:string,1:?string,2:?int,3:array,4:?int}> $asks
     */
    public static function warmTogether(array $asks): void
    {
        $plans = [];
        $queries = [];
        $n = 0;
        foreach ($asks as [$scope, $email, $clientId, $ignore, $branchId]) {
            $needle = self::normalise($email);
            if ($needle === '') continue;
            $cfg = config("email_uniqueness.scopes.$scope");
            if (!is_array($cfg) || empty($cfg['sources'])) continue;

            $mode     = self::mode($cfg);
            $clientId = self::clientOfBranch($clientId === null ? null : (int) $clientId, $branchId === null ? null : (int) $branchId);
            $branchId = $branchId === null ? null : (int) $branchId;
            $ignores  = isset($ignore['table']) ? [$ignore] : $ignore;
            $key      = self::memoKey($scope, $needle, $mode, $clientId, $branchId, $ignores);

            $srcKeys = [];
            foreach ($cfg['sources'] as $src) {
                $q = self::sourceQuery($src, $needle, $mode, $clientId, $branchId, $ignores);
                if (!$q) continue;
                $k = 'eg' . $n++;
                $queries[$k] = $q->select($src['table'] . '.id')->limit(1);
                $srcKeys[] = [$k, $src['table']];
            }
            $plans[] = [$key, $cfg, $srcKeys, $mode, $clientId, $branchId];
        }
        if (!$queries) return;

        $rows = FetchTogether::run($queries);
        foreach ($plans as [$key, $cfg, $srcKeys, $mode, $clientId, $branchId]) {
            $answer = null;
            foreach ($srcKeys as [$k, $table]) {
                $hit = $rows[$k][0]['id'] ?? null;
                if ($hit !== null) {
                    $answer = [
                        'label' => $cfg['label'] ?? 'another record',
                        'table' => $table,
                        'id'    => $hit,
                        'where' => self::whereText($mode, $clientId, $branchId),
                    ];
                    break;
                }
            }
            RequestMemo::once($key, fn () => $answer);
        }
    }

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
