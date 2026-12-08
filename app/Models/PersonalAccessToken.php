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
}
