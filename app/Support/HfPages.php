<?php

namespace App\Support;

final class HfPages
{
    public const LIMIT = 2000;

    public static function parse(?string $text): array
    {
        $pages = [];
        $text = preg_replace('/\s*-\s*/', '-', (string) $text);
        foreach (preg_split('/[\s,]+/', $text, -1, PREG_SPLIT_NO_EMPTY) as $part) {
            if (!preg_match('/^(\d+)(?:-(\d+))?$/', $part, $m)) {
                continue;
            }
            $a = (int) $m[1];
            $b = isset($m[2]) ? (int) $m[2] : $a;
            if ($a > $b) {
                [$a, $b] = [$b, $a];
            }
            for ($p = max(1, $a), $end = min(self::LIMIT, $b); $p <= $end; $p++) {
                $pages[$p] = true;
            }
        }
        $list = array_keys($pages);
        sort($list);
        return $list;
    }

    public static function scope(array $cfg): ?string
    {
        $scope = $cfg['pages'] ?? null;
        return in_array($scope, ['all', 'first', 'custom'], true) ? $scope : null;
    }

    public static function pages(array $cfg): array
    {
        return match (self::scope($cfg)) {
            'first'  => [1],
            'custom' => self::parse($cfg['custom_pages'] ?? ''),
            default  => [],
        };
    }

    public static function firstOnly(array $cfg): bool
    {
        $scope = self::scope($cfg);
        return $scope === 'first' || ($scope === 'custom' && self::pages($cfg) === [1]);
    }
}
