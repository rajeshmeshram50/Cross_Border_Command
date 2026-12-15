<?php

namespace App\Services\P2p\Supplier;

use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Support\Facades\DB;

/**
 * Several independent SELECTs in one round trip: each query becomes one
 * json_agg column of a single row, keeping its own order and bindings
 * (an Eloquent query keeps its global scopes, as its get() would apply them).
 *
 * JSON is not what PDO returns for every type: numeric comes back as a number,
 * timestamp as "Y-m-d\TH:i:s", json / jsonb as arrays. Callers convert what
 * they read, or select only integers, text, booleans and dates.
 */
final class JsonBatch
{
    /** @return array<string, array<int, array>> name => rows (associative arrays) */
    public static function get(array $queries): array
    {
        if (!$queries) return [];
        $parts = []; $bindings = [];
        foreach ($queries as $name => $q) {
            $base = $q instanceof EloquentBuilder ? $q->toBase() : $q;
            $parts[] = "(select coalesce(json_agg(t), '[]'::json) from ({$base->toSql()}) t) as \"{$name}\"";
            array_push($bindings, ...$base->getBindings());
        }
        $row = (array) DB::selectOne('select ' . implode(', ', $parts), $bindings);

        return array_map(fn ($v) => json_decode($v, true), $row);
    }
}
