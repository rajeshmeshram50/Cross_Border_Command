<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Several independent SELECTs in ONE database round trip (PostgreSQL).
 *
 * Each query keeps its own SQL and bindings and becomes a sub-select whose rows
 * come back as a JSON array, in the query's own order. Against a remote database
 * every round trip costs tens of milliseconds, so reads that do not depend on each
 * other are sent together instead of one after another.
 */
class FetchTogether
{
    /**
     * @param array<string, EloquentBuilder|QueryBuilder> $queries key => query
     * @return array<string, array<int, array<string, mixed>>> key => rows
     */
    public static function run(array $queries): array
    {
        $parts = []; $bindings = []; $keys = []; $i = 0;
        foreach ($queries as $key => $q) {
            $base  = $q instanceof EloquentBuilder ? $q->toBase() : $q;
            $alias = 'q' . $i++;
            $keys[$alias] = $key;
            $parts[] = "(select coalesce(json_agg(t.r order by t.n), '[]'::json) from "
                . "(select row_to_json(x) as r, row_number() over () as n from ({$base->toSql()}) x) t) as {$alias}";
            array_push($bindings, ...$base->getBindings());
        }
        if (!$parts) return [];

        $row = DB::selectOne('select ' . implode(', ', $parts), $bindings);
        $out = [];
        foreach ($keys as $alias => $key) $out[$key] = json_decode($row->{$alias} ?? '[]', true) ?? [];

        return $out;
    }

    /**
     * Models from run() rows, as Eloquent builds them from PDO: row_to_json hands a
     * json column back decoded, so it is encoded again for the model's array cast;
     * timestamps arrive ISO formatted and parse to the same instant.
     */
    public static function hydrate(string $class, array $rows): Collection
    {
        return $class::hydrate(array_map(fn ($r) => array_map(fn ($v) => is_array($v) ? json_encode($v) : $v, $r), $rows));
    }
}
