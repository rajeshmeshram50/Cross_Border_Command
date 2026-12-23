<?php

namespace App\Support;

use Illuminate\Support\Facades\Storage;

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

    public static function firstHeader(array $cfg): ?array
    {
        $first = $cfg['first_page'] ?? null;
        if (!is_array($first)) {
            return null;
        }
        $path = trim((string) ($first['logo_path'] ?? ''));
        return [
            'title'       => (string) ($first['title'] ?? ''),
            'subtitle'    => (string) ($first['subtitle'] ?? ''),
            'note'        => trim((string) ($first['note'] ?? '')),
            'show_logo'   => array_key_exists('show_logo', $first) ? (bool) $first['show_logo'] : true,
            'show_title'  => array_key_exists('show_title', $first) ? (bool) $first['show_title'] : true,
            'logo_path'   => $path !== '' ? $path : null,
            'logo_height' => max(24, min(200, (int) ($first['logo_height'] ?? $cfg['logo_height'] ?? 62))),
        ];
    }

    public static function logoBase64(?string $path): string
    {
        $path = trim((string) $path);
        if ($path === '') {
            return '';
        }
        foreach (array_unique([(string) config('filesystems.default'), 'public']) as $name) {
            try {
                $disk = Storage::disk($name);
                if ($disk->exists($path)) {
                    return base64_encode((string) $disk->get($path));
                }
            } catch (\Throwable $e) {
            }
        }
        return '';
    }
}
