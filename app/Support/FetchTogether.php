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

    /**
     * $q->get(), $q->paginate() and $q->first() for a query built with with():
     * the rows are fetched as usual, then their relations all at once by eager().
     * Drop-in: the query, the rows and the loaded relations are the same.
     */
    public static function get(EloquentBuilder $q, array|string $columns = ['*']): Collection
    {
        $with = self::takeEagerLoads($q);
        $rows = $q->get($columns);
        self::eager($rows, $with);

        return $rows;
    }

    public static function paginate(EloquentBuilder $q, ?int $perPage = null, array|string $columns = ['*'], string $pageName = 'page', ?int $page = null, ?int $total = null)
    {
        $with = self::takeEagerLoads($q);
        $rows = $q->paginate($perPage, $columns, $pageName, $page, $total);
        self::eager($rows->items(), $with);

        return $rows;
    }

    public static function first(EloquentBuilder $q, array|string $columns = ['*'])
    {
        $with = self::takeEagerLoads($q);
        $row  = $q->first($columns);
        if ($row) self::eager([$row], $with);

        return $row;
    }

    private static function takeEagerLoads(EloquentBuilder $q): array
    {
        $with = $q->getEagerLoads();
        $q->setEagerLoads([]);

        return $with;
    }

    /**
     * Eager loading, with every relation fetched in ONE round trip instead of one
     * query per relation. Takes what with() takes ('department:id,name', or
     * name => closure) and leaves the models exactly as with() would: same
     * relation queries, same constraints, same matching.
     *
     * A page of ten rows with eight lookups (department, role, manager, ...) was
     * nine queries; it is two.
     *
     * Loaded the ordinary way instead, so the result never differs:
     *  - polymorphic, many-to-many and has-through relations;
     *  - a relation whose rows carry a decimal value: JSON hands it back as a
     *    float, where PDO gives the string with its scale ("10.50").
     * Timestamps come back ISO formatted and are put into PDO's form.
     *
     * @param iterable<int, \Illuminate\Database\Eloquent\Model> $models
     */
    /**
     * @param array<string, EloquentBuilder|QueryBuilder> $alsoRun further reads that do not depend on
     *        the relations, sent in the same round trip; their rows are returned by key (as run() does).
     *        Optional: without it nothing changes for the caller.
     * @return array<string, array<int, array<string, mixed>>> the rows of $alsoRun
     */
    public static function eager(iterable $models, array $relations, array $alsoRun = []): array
    {
        $models = $models instanceof Collection ? $models->all() : (is_array($models) ? $models : iterator_to_array($models, false));
        $models = array_values(array_filter($models));
        if (!$models || !$relations) return $alsoRun ? self::run($alsoRun) : [];

        $first    = $models[0];
        $loads    = $first->newQuery()->with($relations)->getEagerLoads();
        $ordinary = [];
        $together = [];
        $nested   = [];
        $queries  = [];

        foreach ($loads as $name => $constraints) {
            // 'manager.designation': loaded from the managers, once they are in.
            if (str_contains($name, '.')) {
                [$parent, $rest] = explode('.', $name, 2);
                $nested[$parent][$rest] = $constraints;
                continue;
            }

            $relation = \Illuminate\Database\Eloquent\Relations\Relation::noConstraints(fn () => $first->newInstance()->{$name}());
            /* get() on these adds to the select (pivot / through keys), which the
               bare query here would miss; MorphTo resolves per type. */
            if ($relation instanceof \Illuminate\Database\Eloquent\Relations\MorphTo
                || $relation instanceof \Illuminate\Database\Eloquent\Relations\BelongsToMany
                || $relation instanceof \Illuminate\Database\Eloquent\Relations\HasOneOrManyThrough) { $ordinary[$name] = $constraints; continue; }

            $relation->addEagerConstraints($models);
            $constraints($relation);
            $together[$name] = [$relation, $constraints];
            $queries[$name]  = $relation->getQuery();
        }

        $extraKeys = [];
        foreach ($alsoRun as $k => $q) {
            $extraKeys[$k] = '__also:' . $k;
            $queries[$extraKeys[$k]] = $q;
        }
        $rows = self::run($queries);
        $extra = [];
        foreach ($extraKeys as $k => $key) $extra[$k] = $rows[$key] ?? [];

        foreach ($together as $name => [$relation, $constraints]) {
            $set = $rows[$name] ?? [];
            foreach ($set as $i => $r) {
                foreach ($r as $col => $v) {
                    if (is_float($v)) {
                        $ordinary[$name] = $constraints;
                        foreach ($nested[$name] ?? [] as $rest => $c) $ordinary[$name . '.' . $rest] = $c;
                        unset($nested[$name]);
                        continue 3;
                    }
                    if (is_string($v) && isset($v[18]) && $v[10] === 'T' && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/', $v)) {
                        $set[$i][$col] = preg_replace('/([+-]\d\d):00$/', '$1', substr_replace($v, ' ', 10, 1));
                    }
                }
            }
            $related = self::hydrate(get_class($relation->getRelated()), $set);
            $relation->match($relation->initRelation($models, $name), $related, $name);
        }

        foreach ($nested as $parent => $children) {
            if (!isset($together[$parent]) || isset($ordinary[$parent])) {
                foreach ($children as $rest => $c) $ordinary[$parent . '.' . $rest] = $c;
                if (isset($loads[$parent])) $ordinary[$parent] ??= $loads[$parent];
                continue;
            }
            $loaded = [];
            foreach ($models as $m) {
                $r = $m->getRelation($parent);
                if ($r instanceof \Illuminate\Database\Eloquent\Model) $loaded[] = $r;
                elseif ($r instanceof Collection) array_push($loaded, ...$r->all());
            }
            self::eager($loaded, $children);
        }

        if ($ordinary) {
            (new \Illuminate\Database\Eloquent\Collection($models))->load($ordinary);
        }

        return $extra;
    }
}
