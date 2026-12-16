<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;

/**
 * Column lists of tables without a catalog query on every request: Schema::getColumnListing()
 * and hasColumn() read pg_catalog each time (one round trip each, ~45–100 ms on the remote DB).
 *
 * Kept per process and in the file cache. The key carries the modification time of the
 * migration folders, so a deploy that adds a migration (a new file changes the folder's
 * mtime) reads the columns fresh; `php artisan cache:clear` also clears it.
 */
class TableColumns
{
    /** @var array<string, list<string>> */
    private static array $memo = [];

    /** @return list<string> Column names; [] when the table does not exist (as getColumnListing). */
    public static function of(string $table): array
    {
        if (isset(self::$memo[$table])) return self::$memo[$table];

        $key = 'table-columns:' . $table . ':' . self::schemaStamp();
        $cols = Cache::store('file')->get($key);
        if (!is_array($cols)) {
            $cols = Schema::getColumnListing($table);
            if ($cols) Cache::store('file')->put($key, $cols, now()->addDay());   // a missing table is not remembered
        }

        return self::$memo[$table] = $cols;
    }

    /** Same answer as Schema::hasColumn (case-insensitive). */
    public static function has(string $table, string $column): bool
    {
        return in_array(strtolower($column), array_map('strtolower', self::of($table)), true);
    }

    /** Same answer as Schema::hasTable for tables that have columns (every real table). */
    public static function tableExists(string $table): bool
    {
        return self::of($table) !== [];
    }

    private static function schemaStamp(): string
    {
        static $stamp = null;
        if ($stamp !== null) return $stamp;
        $t = 0;
        foreach ([database_path('migrations'), database_path('migrations/credvault')] as $dir) {
            $t = max($t, (int) @filemtime($dir));
        }
        return $stamp = (string) $t;
    }
}
