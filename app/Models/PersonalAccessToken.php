<?php

namespace App\Models;

use Laravel\Sanctum\PersonalAccessToken as SanctumPersonalAccessToken;

/**
 * Sanctum writes last_used_at on EVERY authenticated request — one extra
 * UPDATE round trip per API call (~100 ms against the remote DB). Nothing in
 * the app reads last_used_at (token expiry uses created_at / expires_at), so
 * the stamp is written at most once a minute instead.
 *
 * Only a save whose sole change is last_used_at is skipped; any other change
 * to the token saves normally.
 *
 * findToken() also reads the token's user with the user's client and branch
 * (and the branch's client) in the same query: Sanctum then reads the user,
 * and EnsureUserActive / TenantContext the client and branch, as separate
 * round trips (4 queries → 1 on every API call). The relations are set under
 * the same conditions in which those lazy loads ran, with the same rows
 * (soft-deleted ones excluded), so every check and every answer stays the same.
 */
class PersonalAccessToken extends SanctumPersonalAccessToken
{
    protected $table = 'personal_access_tokens';

    public const TOUCH_EVERY_SECONDS = 60;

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
        if (strpos($token, '|') === false) {
            return static::findWithUser('t.token = ?', hash('sha256', $token));
        }

        [$id, $token] = explode('|', $token, 2);
        if (!ctype_digit($id)) {
            return parent::findToken($id . '|' . $token);
        }

        $instance = static::findWithUser('t.id = ?', (int) $id);

        return $instance && hash_equals($instance->token, hash('sha256', $token)) ? $instance : null;
    }

    /** One round trip: the token row plus its user, the user's client and branch, and the branch's client. */
    private static function findWithUser(string $where, $binding): ?self
    {
        $userType = (new User)->getMorphClass();
        $row = static::query()->getConnection()->selectOne(
            'select t.*,
                case when u.id is null then null else row_to_json(u) end as "__u",
                case when c.id is null then null else row_to_json(c) end as "__c",
                case when b.id is null then null else row_to_json(b) end as "__b",
                case when bc.id is null then null else row_to_json(bc) end as "__bc"
             from personal_access_tokens t
             left join users u on t.tokenable_type = ? and u.id = t.tokenable_id and u.deleted_at is null
             left join clients c on c.id = u.client_id and c.deleted_at is null
             left join branches b on b.id = u.branch_id and b.deleted_at is null
             left join clients bc on bc.id = b.client_id and bc.deleted_at is null
             where ' . $where . ' limit 1',
            [$userType, $binding]
        );
        if (!$row) return null;

        $attrs = (array) $row;
        $json = [];
        foreach (['__u', '__c', '__b', '__bc'] as $k) {
            $json[$k] = $attrs[$k] === null ? null : json_decode($attrs[$k], true);
            unset($attrs[$k]);
        }

        $token = (new static)->newFromBuilder($attrs);
        if ($token->tokenable_type !== $userType) {
            return $token;   // another tokenable type: Sanctum lazy-loads it as before
        }
        if ($json['__u'] === null) {
            $token->setRelation('tokenable', null);
            return $token;
        }

        $user = (new User)->newFromBuilder(self::pdoShape($json['__u']));
        $branch = $json['__b'] === null ? null : (new Branch)->newFromBuilder(self::pdoShape($json['__b']));
        $client = $json['__c'] === null ? null : (new Client)->newFromBuilder(self::pdoShape($json['__c']));

        // Same relations the lazy loads would have set (User::effectiveClient, EnsureUserActive).
        if ($user->client_id) {
            $user->setRelation('client', $client);
        }
        if ($user->branch_id) {
            $user->setRelation('branch', $branch);
            if ($branch && !($user->client_id && $client)) {
                $branch->setRelation('client', $json['__bc'] === null ? null : (new Client)->newFromBuilder(self::pdoShape($json['__bc'])));
            }
        }

        $token->setRelation('tokenable', $user);

        return $token;
    }

    /**
     * row_to_json values back to what PDO returns for the same row: timestamps as
     * "Y-m-d H:i:s[.u]" (JSON writes a "T"), json columns as text.
     */
    private static function pdoShape(array $row): array
    {
        foreach ($row as $k => $v) {
            if (is_array($v)) {
                $row[$k] = json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            } elseif (is_string($v) && strlen($v) >= 19 && $v[10] === 'T'
                && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?$/', $v)) {
                $row[$k] = substr_replace($v, ' ', 10, 1);
            }
        }

        return $row;
    }
}
