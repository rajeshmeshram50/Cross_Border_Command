<?php

namespace App\Models;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\PersonalAccessToken as SanctumPersonalAccessToken;

/**
 * Two savings on every authenticated API call (each round trip is ~100 ms against
 * the remote DB):
 *
 * 1. Sanctum writes last_used_at on EVERY request. Nothing in the app reads it
 *    (expiry uses created_at / expires_at), so it is written at most once a minute.
 *    Only a save whose sole change is last_used_at is skipped.
 *
 * 2. findToken() reads the token, its user, the user's client, branch and the
 *    branch's client in ONE query (was 4–5: Sanctum's token + user, then
 *    EnsureUserActive's client / branch checks). Each row is hydrated exactly as
 *    Eloquent would (same PDO types, same soft-delete rules), and set as the loaded
 *    relation, so $user->client / ->branch / ->branch->client need no extra query.
 *    Anything unusual (token without an id, a non-User token) uses Sanctum's own lookup.
 */
class PersonalAccessToken extends SanctumPersonalAccessToken
{
    protected $table = 'personal_access_tokens';

    public const TOUCH_EVERY_SECONDS = 60;

    /** Table alias => table. */
    private const PARTS = ['u' => 'users', 'c' => 'clients', 'b' => 'branches', 'bc' => 'clients'];

    public function save(array $options = [])
    {
        if ($this->exists && array_keys($this->getDirty()) === ['last_used_at']) {
            $prev = $this->getOriginal('last_used_at');
            $next = $this->last_used_at;

            if ($prev && $next && abs($next->getTimestamp() - $prev->getTimestamp()) < self::TOUCH_EVERY_SECONDS) {
                $this->setAttribute('last_used_at', $prev);

                return true;
            }
        }

        return parent::save($options);
    }

    public static function findToken($token)
    {
        if (!is_string($token) || !str_contains($token, '|')) {
            return parent::findToken($token);
        }
        [$id, $plain] = explode('|', $token, 2);
        if (!ctype_digit($id)) {
            return parent::findToken($token);
        }

        try {
            $cols = self::columns();
        } catch (\Throwable $e) {
            return parent::findToken($token);
        }

        $morph = (new User)->getMorphClass();
        $select = ['t.*'];
        foreach (self::PARTS as $a => $table) {
            foreach ($cols[$table] as $c) $select[] = "{$a}.\"{$c}\" as \"{$a}__{$c}\"";
        }
        $sql = 'select ' . implode(', ', $select) . ' from personal_access_tokens t'
            . ' left join users u on u.id = t.tokenable_id and t.tokenable_type = ? and u.deleted_at is null'
            . ' left join clients c on c.id = u.client_id and c.deleted_at is null'
            . ' left join branches b on b.id = u.branch_id and b.deleted_at is null'
            . ' left join clients bc on bc.id = b.client_id and bc.deleted_at is null'
            . ' where t.id = ? limit 1';

        $instance = new static;
        $row = (array) ($instance->getConnection()->selectOne($sql, [$morph, (int) $id]) ?? []);
        if (!$row) return null;

        $parts = ['t' => []];
        foreach ($row as $k => $v) {
            $p = strpos($k, '__');
            if ($p === false) { $parts['t'][$k] = $v; continue; }
            $parts[substr($k, 0, $p)][substr($k, $p + 2)] = $v;
        }

        $accessToken = $instance->newFromBuilder($parts['t']);
        if (!hash_equals((string) $accessToken->token, hash('sha256', $plain))) return null;

        // A token for another model type: let Sanctum load it the usual way.
        if ($accessToken->tokenable_type !== $morph) return $accessToken;

        $hydrate = fn (string $a, string $class) => ($parts[$a]['id'] ?? null) === null
            ? null
            : (new $class)->setConnection($instance->getConnectionName())->newFromBuilder($parts[$a]);

        // Set exactly the relations EnsureUserActive reads (client when client_id is set,
        // branch when branch_id is set, the branch's client only without a client_id),
        // so the user serialises the same as before.
        $user = $hydrate('u', User::class);
        if ($user) {
            if ($user->client_id) $user->setRelation('client', $hydrate('c', Client::class));
            if ($user->branch_id) {
                $branch = $hydrate('b', Branch::class);
                if ($branch && !$user->client_id) $branch->setRelation('client', $hydrate('bc', Client::class));
                $user->setRelation('branch', $branch);
            }
        }
        $accessToken->setRelation('tokenable', $user);

        return $accessToken;
    }

    /**
     * Sign-in: every account that owns this email, each with its client, its branch
     * and the branch's client already attached, in ONE query (was 3, or 4 when a
     * branch belongs to another organisation than the user row). Same join and same
     * hydration as findToken(), so each model is exactly what Eloquent would build.
     *
     * Matches User::with(['client', 'branch'])->where('email', ..)->get(): both
     * relations are always set (null when the row is missing or soft-deleted), and
     * the branch's client is the user's own client when they are the same row.
     *
     * Returns null when the column list cannot be read; the caller then uses Eloquent.
     */
    public static function usersByEmail(string $email): ?\Illuminate\Database\Eloquent\Collection
    {
        try {
            $cols = self::columns();
        } catch (\Throwable $e) {
            return null;
        }

        $parts = array_diff_key(self::PARTS, ['u' => true]);
        $select = [];
        foreach ($cols['users'] as $c) $select[] = "u.\"{$c}\"";
        foreach ($parts as $a => $table) {
            foreach ($cols[$table] as $c) $select[] = "{$a}.\"{$c}\" as \"{$a}__{$c}\"";
        }
        $sql = 'select ' . implode(', ', $select) . ' from users u'
            . ' left join clients c on c.id = u.client_id and c.deleted_at is null'
            . ' left join branches b on b.id = u.branch_id and b.deleted_at is null'
            . ' left join clients bc on bc.id = b.client_id and bc.deleted_at is null'
            // Oldest account first. The Eloquent query had no ORDER BY, so the picker's
            // order followed where the rows physically sat and moved after any update.
            . ' where u.email = ? and u.deleted_at is null order by u.id';

        $instance = new static;
        // The name Eloquent stamps on a model it loads (not null), so the rows are indistinguishable.
        $connName = $instance->getConnection()->getName();
        $users = [];
        foreach ($instance->getConnection()->select($sql, [$email]) as $row) {
            $split = ['u' => []];
            foreach ((array) $row as $k => $v) {
                $p = strpos($k, '__');
                if ($p === false) { $split['u'][$k] = $v; continue; }
                $split[substr($k, 0, $p)][substr($k, $p + 2)] = $v;
            }
            $hydrate = fn (string $a, string $class) => ($split[$a]['id'] ?? null) === null
                ? null
                : (new $class)->setConnection($connName)->newFromBuilder($split[$a]);

            $user = $hydrate('u', User::class);
            $client = $hydrate('c', Client::class);
            $branch = $hydrate('b', Branch::class);
            if ($branch) {
                $same = $client && (int) $branch->client_id === (int) $client->id;
                $branch->setRelation('client', $same ? $client : $hydrate('bc', Client::class));
            }
            $user->setRelation('client', $client);
            $user->setRelation('branch', $branch);
            $users[] = $user;
        }

        return new \Illuminate\Database\Eloquent\Collection($users);
    }

    /**
     * Sign-in: drop the user's old tokens and issue the new one in ONE statement
     * (was a delete and an insert). The row is what createToken() writes: same
     * name, sha256 of the plain token, abilities ["*"], no expiry. Returns the
     * "id|plain" string the browser stores. Any failure falls back to the two calls.
     */
    public static function replaceFor(User $user, string $name): string
    {
        try {
            $plain = $user->generateTokenString();
            $instance = new static;
            $now = $instance->freshTimestampString();
            $morph = $user->getMorphClass();
            $rows = $instance->getConnection()->select(
                'with gone as (delete from personal_access_tokens where tokenable_type = ? and tokenable_id = ?)'
                . ' insert into personal_access_tokens (name, token, abilities, expires_at, tokenable_id, tokenable_type, updated_at, created_at)'
                . ' values (?, ?, ?, null, ?, ?, ?, ?) returning id',
                [$morph, $user->getKey(), $name, hash('sha256', $plain), json_encode(['*']), $user->getKey(), $morph, $now, $now],
                false
            );
            $id = $rows[0]->id ?? null;
            if ($id) return $id . '|' . $plain;
        } catch (\Throwable $e) {
            // fall through
        }

        $user->tokens()->delete();

        return $user->createToken($name)->plainTextToken;
    }

    /**
     * Column names of the joined tables (one information_schema read, then cached on
     * disk). The key changes whenever a migration file is added, so a new column is
     * picked up on the next request after a deploy.
     */
    private static function columns(): array
    {
        $tables = array_values(array_unique(array_merge(['personal_access_tokens'], self::PARTS)));
        $conn = (new static)->getConnection();
        $key = 'pat-join-cols:' . md5($conn->getDatabaseName() . '|' . @filemtime(database_path('migrations')) . '|' . implode(',', $tables));

        return Cache::store('file')->rememberForever($key, function () use ($conn, $tables) {
            $out = array_fill_keys($tables, []);
            $rows = $conn->select(
                'select table_name, column_name from information_schema.columns where table_schema = current_schema() and table_name in ('
                . implode(',', array_fill(0, count($tables), '?')) . ') order by table_name, ordinal_position',
                $tables
            );
            foreach ($rows as $r) $out[$r->table_name][] = $r->column_name;
            foreach ($tables as $t) if (!$out[$t]) throw new \RuntimeException("No columns for {$t}");

            return $out;
        });
    }
}
