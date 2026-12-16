<?php

namespace App\Services\Products;

use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasOneOrMany;
use Illuminate\Database\Eloquent\Relations\MorphTo;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Collection;

/**
 * Several independent SELECTs in ONE database round trip. On the remote DB every
 * query costs ~45-100 ms of network time, so N small reads cost N round trips
 * even when each one takes 1 ms on the server.
 *
 * The queries are sent as sub-selects of a single statement, each one aggregated
 * with json_agg, and the rows are turned back into exactly what PDO returns for
 * the same query run alone (ints and booleans native, everything else the
 * Postgres text form), so models hydrate with the same attributes as before.
 *
 *  - Eloquent builders (and eager-loaded relations) are typed from the catalog of
 *    their table, fetched in the same round trip. A column of a type not listed in
 *    PDO_TYPES makes that one query run on its own instead (same rows, one more trip).
 *  - Plain query builders are decoded as JSON: use them only for columns that are
 *    integers, booleans or text (cast anything else to ::text in the select).
 *
 * Eager loads run level by level (all relations of a level in one round trip) with
 * Laravel's own relation objects: same constraints, scopes, matching and order.
 */
final class RoundTrip
{
    /** Postgres type (regtype) => how PDO returns it. */
    private const PDO_TYPES = [
        'smallint'                    => 'int',
        'integer'                     => 'int',
        'bigint'                      => 'int',
        'boolean'                     => 'bool',
        'timestamp without time zone' => 'timestamp',
        'date'                        => 'text',
        'numeric'                     => 'text',
        'text'                        => 'text',
        'character varying'           => 'text',
        'character'                   => 'text',
    ];

    /**
     * Runs the queries in one round trip.
     *  - Eloquent builder → Eloquent collection, with the builder's eager loads loaded
     *    (batched across all builders, one more round trip per relation level).
     *  - Query builder    → collection of stdClass rows (see class note on types).
     *
     * @param  array<string, EloquentBuilder|QueryBuilder>  $queries
     * @return array<string, Collection>
     */
    public static function get(array $queries): array
    {
        $jobs = [];
        foreach ($queries as $key => $query) {
            $jobs[$key] = $query instanceof EloquentBuilder ? self::modelJob($query) : self::plainJob($query);
        }
        self::run($jobs);

        $out = [];
        $loads = [];
        foreach ($queries as $key => $query) {
            if (!$query instanceof EloquentBuilder) {
                $out[$key] = collect($jobs[$key]['rows']);
                continue;
            }
            $builder = $jobs[$key]['builder'];
            $models = $builder->getModel()->hydrate($jobs[$key]['rows'])->all();
            if ($models) {
                $loads[] = [$models, $builder->getEagerLoads()];
            }
            $out[$key] = $query->applyAfterQueryCallbacks($builder->getModel()->newCollection($models));
        }
        self::loadLevels($loads, []);

        return $out;
    }

    /**
     * Eager loads $eagerLoads (as returned by Builder::getEagerLoads()) on $models.
     * $extra queries ride along in the first round trip; their results are returned.
     *
     * @param  array<int, Model>  $models
     * @param  array<string, EloquentBuilder|QueryBuilder>  $extra
     * @return array<string, Collection>
     */
    public static function load(array $models, array $eagerLoads, array $extra = []): array
    {
        return self::loadLevels($models ? [[$models, $eagerLoads]] : [], $extra);
    }

    /** @param  array<int, array{0: array<int, Model>, 1: array<string, \Closure>}>  $groups */
    private static function loadLevels(array $groups, array $extra): array
    {
        $extraOut = [];

        while ($groups || $extra) {
            $jobs = [];
            $pending = [];
            foreach ($extra as $key => $query) {
                $jobs["x:$key"] = $query instanceof EloquentBuilder ? self::modelJob($query) : self::plainJob($query);
            }

            foreach ($groups as [$models, $eagerLoads]) {
                foreach ($eagerLoads as $name => $constraints) {
                    if (str_contains($name, '.')) {
                        continue;   // nested: loaded on the related models, one level down
                    }
                    // Same steps as Eloquent\Builder::eagerLoadRelation / getRelation.
                    $parent = reset($models);
                    $relation = Relation::noConstraints(fn () => $parent->newInstance()->$name());
                    $nested = [];
                    foreach ($eagerLoads as $n => $c) {
                        if (str_contains($n, '.') && str_starts_with($n, $name . '.')) {
                            $nested[substr($n, strlen($name . '.'))] = $c;
                        }
                    }
                    if ($nested) {
                        $relation->getQuery()->with($nested);
                    }
                    $relation->addEagerConstraints($models);
                    $constraints($relation);

                    $id = count($pending);
                    $pending[$id] = [$relation, $models, $name];
                    if (!self::eagerKeysWereEmpty($relation)) {
                        $jobs["r:$id"] = self::relationJob($relation);
                    }
                }
            }

            self::run($jobs);

            foreach ($extra as $key => $query) {
                $job = $jobs["x:$key"];
                $extraOut[$key] = $query instanceof EloquentBuilder
                    ? $query->applyAfterQueryCallbacks($job['builder']->getModel()->newCollection(
                        $job['builder']->getModel()->hydrate($job['rows'])->all()
                    ))
                    : collect($job['rows']);
            }
            $extra = [];

            $groups = [];
            foreach ($pending as $id => [$relation, $models, $name]) {
                if (!isset($jobs["r:$id"])) {
                    $related = $relation->getRelated()->newCollection();
                } else {
                    $builder = $jobs["r:$id"]['builder'];
                    $relatedModels = $builder->getModel()->hydrate($jobs["r:$id"]['rows'])->all();
                    if ($relation instanceof BelongsToMany) {
                        (fn () => $this->hydratePivotRelation($relatedModels))->call($relation);
                    }
                    if ($relatedModels && $builder->getEagerLoads()) {
                        $groups[] = [$relatedModels, $builder->getEagerLoads()];
                    }
                    $related = $relation->getQuery()->applyAfterQueryCallbacks(
                        $relation->getRelated()->newCollection($relatedModels)
                    );
                }
                $relation->match($relation->initRelation($models, $name), $related, $name);
            }
        }

        return $extraOut;
    }

    private static function eagerKeysWereEmpty(Relation $relation): bool
    {
        return (fn () => $this->eagerKeysWereEmpty)->call($relation);
    }

    private static function modelJob(EloquentBuilder $query): array
    {
        $builder = $query->applyScopes();

        return ['builder' => $builder, 'base' => $builder->getQuery(), 'types' => [$builder->getModel()->getTable() => '']];
    }

    private static function relationJob(Relation $relation): array
    {
        if ($relation instanceof MorphTo || !($relation instanceof BelongsTo || $relation instanceof HasOneOrMany || $relation instanceof BelongsToMany)) {
            throw new \LogicException('RoundTrip: unsupported relation ' . get_class($relation));
        }

        $builder = $relation->getQuery()->applyScopes();
        $types = [$builder->getModel()->getTable() => ''];

        if ($relation instanceof BelongsToMany) {
            // Same select as BelongsToMany::get(): related columns + pivot_* columns.
            $columns = $builder->getQuery()->columns ? [] : ['*'];
            $builder->addSelect((fn () => $this->shouldSelect($columns))->call($relation));
            $types[$relation->getTable()] = 'pivot_';
        }

        return ['builder' => $builder, 'base' => $builder->getQuery(), 'types' => $types];
    }

    private static function plainJob(QueryBuilder $query): array
    {
        return ['builder' => null, 'base' => $query, 'types' => null];
    }

    /** Fills $jobs[*]['rows'] — one round trip for all of them (plus one per query that can't be typed). */
    private static function run(array &$jobs): void
    {
        if (!$jobs) {
            return;
        }

        $connection = reset($jobs)['base']->getConnection();
        $selects = [];
        $bindings = [];
        $tables = [];
        $i = 0;
        foreach ($jobs as $key => &$job) {
            $base = $job['base'];
            if ($base->getConnection()->getName() !== $connection->getName() || $base->groupLimit !== null) {
                $job['rows'] = $base->get()->all();   // not batchable: run as before
                continue;
            }
            $job['alias'] = 'q' . $i++;
            $sql = $base->toSql();
            $bindings = array_merge($bindings, $base->getBindings());

            if ($job['types'] === null) {
                $selects[] = "(select coalesce(json_agg(t), '[]') from ({$sql}) t) as \"{$job['alias']}\"";
            } else {
                // Every value as text (json_each_text keeps the column order); typed below from the catalog.
                $selects[] = "(select coalesce(json_agg((select json_object_agg(e.key, e.value) from json_each_text(row_to_json(t)) e)), '[]') from ({$sql}) t) as \"{$job['alias']}\"";
                $tables += array_flip(array_keys($job['types']));
            }
        }
        unset($job);

        if (!$selects) {
            return;
        }

        $tableNames = array_keys($tables);
        foreach ($tableNames as $n => $table) {
            $selects[] = "(select json_object_agg(attname, atttypid::regtype::text) from pg_attribute where attrelid = ?::regclass and attnum > 0 and not attisdropped) as \"t{$n}\"";
            $bindings[] = $table;
        }

        $row = (array) $connection->selectOne('select ' . implode(', ', $selects), $bindings);

        $catalog = [];
        foreach ($tableNames as $n => $table) {
            $catalog[$table] = json_decode($row["t{$n}"] ?? 'null', true) ?: [];
        }

        foreach ($jobs as &$job) {
            if (!isset($job['alias'])) {
                continue;
            }
            $raw = json_decode($row[$job['alias']], true);

            if ($job['types'] === null) {
                $job['rows'] = $job['base']->applyAfterQueryCallbacks(collect(array_map(fn ($r) => (object) $r, $raw)))->all();
                continue;
            }

            $types = [];
            foreach ($job['types'] as $table => $prefix) {
                foreach ($catalog[$table] as $column => $type) {
                    $types[$prefix . $column] ??= self::PDO_TYPES[$type] ?? null;
                }
            }

            $rows = [];
            foreach ($raw as $r) {
                foreach ($r as $column => $value) {
                    $as = $types[$column] ?? null;
                    if ($as === null) {
                        $rows = null;   // a column we can't type exactly: run this query alone
                        break 2;
                    }
                    if ($value !== null) {
                        $r[$column] = match ($as) {
                            'int'       => (int) $value,
                            'bool'      => $value === 'true',
                            'timestamp' => substr_replace($value, ' ', 10, 1),   // JSON writes "T", PDO a space
                            default     => $value,
                        };
                    }
                }
                $rows[] = (object) $r;
            }
            $job['rows'] = $rows === null
                ? $job['base']->get()->all()
                : $job['base']->applyAfterQueryCallbacks(collect($rows))->all();
        }
        unset($job);
    }
}
