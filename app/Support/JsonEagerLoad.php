<?php

namespace App\Support;

use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\HasOneThrough;
use Illuminate\Database\Eloquent\Relations\MorphOne;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use LogicException;

/**
 * Eager loading in ONE round trip. Every query costs a network round trip on the
 * remote database, so instead of one query per relation (Laravel's with()), each
 * relation becomes a correlated sub-select on the parent query that returns its
 * rows as JSON; nested relations nest inside it. hydrate() turns that JSON back
 * into the same models Laravel would have built — same columns, same values as
 * PDO returns them (numeric as strings, timestamps without the JSON "T"), same
 * relation order — so toArray() / the API response is unchanged.
 *
 * The sub-selects are built from the relation itself (getRelationExistenceQuery,
 * as withCount() / whereHas() do), so the related model's global scopes (tenant,
 * soft deletes) and the relation's own where / orderBy clauses all apply.
 *
 * A relation tree is name => columns list, or name => ['cols' => [...],
 * 'scope' => fn (Builder $q) => ..., 'with' => [child tree]].
 *
 * Supported: BelongsTo, HasOne, HasMany, BelongsToMany (pivot rebuilt) on tables
 * without json / array / bytea columns and whose numeric columns have a scale
 * (numeric(p,s), so JSON always writes a decimal point) — check this before
 * using it on another table. Orders must be plain columns of the related table.
 */
final class JsonEagerLoad
{
    private const PREFIX = '__j_';

    /** Adds one JSON column per relation in $tree to $query. */
    public static function select(Builder $query, array $tree): Builder
    {
        if ($query->getQuery()->columns === null) {
            $query->select($query->getModel()->getTable().'.*');
        }

        foreach ($tree as $name => $node) {
            $node = self::node($node);
            $relation = Relation::noConstraints(fn () => $query->getModel()->{$name}());
            $related = $relation->getRelated();

            $cols = $node['cols'];
            if ($relation instanceof BelongsToMany) {
                $cols = array_map(fn ($c) => $c === '*' || str_contains($c, '.') ? ($c === '*' ? $related->getTable().'.*' : $c) : $related->qualifyColumn($c), $cols);
                $pivotCols = array_unique(array_merge(
                    [$relation->getForeignPivotKeyName(), $relation->getRelatedPivotKeyName()],
                    $relation->getPivotColumns(),
                ));
                foreach ($pivotCols as $c) {
                    $cols[] = $relation->getTable().'.'.$c.' as pivot_'.$c;
                }
            }

            $inner = $relation->getRelationExistenceQuery($related->newQuery(), $query, $cols);
            $inner->mergeConstraintsFrom($relation->getQuery());
            // The relation's own orderBy first, then the eager-load constraint's (as with()).
            $inner->getQuery()->orders = $relation->getQuery()->getQuery()->orders;
            if ($node['scope']) {
                ($node['scope'])($inner);
            }
            if ($node['with']) {
                self::select($inner, $node['with']);
            }

            [$sql, $bindings] = self::isOne($relation)
                ? self::oneSql($inner)
                : self::manySql($inner);

            $query->selectRaw('('.$sql.') as '.$query->getQuery()->getGrammar()->wrap(self::PREFIX.$name), $bindings);
        }

        return $query;
    }

    /** Moves the JSON columns added by select() into the models' relations. */
    public static function hydrate(Model|iterable|null $models, array $tree): void
    {
        foreach ($models instanceof Model ? [$models] : ($models ?? []) as $model) {
            $attrs = $model->getAttributes();
            $values = [];
            foreach (array_keys($tree) as $name) {
                $raw = $attrs[self::PREFIX.$name] ?? null;
                unset($attrs[self::PREFIX.$name]);
                $values[$name] = is_string($raw) ? self::decode($raw) : $raw;
            }
            $model->setRawAttributes($attrs, true);
            self::fill($model, $tree, $values);
        }
    }

    /**
     * Several independent queries in one round trip: name => Eloquent builder (with
     * its select / where / orderBy). Returns name => model collection.
     */
    public static function many(array $queries): array
    {
        $parts = [];
        $bindings = [];
        foreach ($queries as $name => $q) {
            [$sql, $b] = self::manySql($q);
            $parts[] = '('.$sql.') as '.$q->getQuery()->getGrammar()->wrap($name);
            array_push($bindings, ...$b);
        }
        $row = (array) DB::selectOne('select '.implode(', ', $parts), $bindings);

        $out = [];
        foreach ($queries as $name => $q) {
            $model = $q->getModel();
            $out[$name] = $model->newCollection(array_map(
                fn (array $r) => $model->newFromBuilder(self::pdoShape($r)),
                self::decode($row[$name]),
            ));
        }

        return $out;
    }

    /** Several independent queries in one round trip: name => query builder. Returns name => list of row arrays. */
    public static function rows(array $queries): array
    {
        $parts = [];
        $bindings = [];
        foreach ($queries as $name => $q) {
            [$sql, $b] = self::manySql($q);
            $parts[] = '('.$sql.') as '.$q->getGrammar()->wrap($name);
            array_push($bindings, ...$b);
        }
        $row = (array) DB::selectOne('select '.implode(', ', $parts), $bindings);

        return array_map(fn ($json) => array_map(fn (array $r) => self::pdoShape($r), self::decode($json)), $row);
    }

    private static function node(array $node): array
    {
        if (array_is_list($node)) {
            $node = ['cols' => $node];
        }

        return ($node + ['cols' => ['*'], 'scope' => null, 'with' => []]);
    }

    private static function isOne(Relation $relation): bool
    {
        return $relation instanceof BelongsTo || $relation instanceof HasOne
            || $relation instanceof MorphOne || $relation instanceof HasOneThrough;
    }

    /** One row (or null) as a JSON object. */
    private static function oneSql(Builder $inner): array
    {
        $base = $inner->toBase()->limit(1);

        return ['select row_to_json(x) from ('.$base->toSql().') x', $base->getBindings()];
    }

    /** All rows as a JSON array ('[]' when none), in the query's order. */
    private static function manySql(Builder|\Illuminate\Database\Query\Builder $inner): array
    {
        $base = $inner instanceof Builder ? $inner->toBase() : clone $inner;
        $grammar = $base->getGrammar();

        // json_agg(... ORDER BY) is the only order Postgres guarantees for an aggregate.
        $order = [];
        foreach ($base->orders ?? [] as $o) {
            if (! isset($o['column']) || ! is_string($o['column'])) {
                throw new LogicException('JsonEagerLoad supports plain column orders only.');
            }
            $order[] = 'x.'.$grammar->wrap(Str::afterLast($o['column'], '.')).' '.$o['direction'];
        }
        $base->orders = null;
        $base->bindings['order'] = [];

        $agg = $order ? 'json_agg(x order by '.implode(', ', $order).')' : 'json_agg(x)';

        return ["select coalesce($agg, '[]'::json) from (".$base->toSql().') x', $base->getBindings()];
    }

    private static function fill(Model $model, array $tree, array $values): void
    {
        foreach ($tree as $name => $node) {
            $node = self::node($node);
            $relation = Relation::noConstraints(fn () => $model->{$name}());
            $make = fn (array $row) => self::make($relation, $node, $row);
            $value = $values[$name] ?? null;

            $model->setRelation($name, self::isOne($relation)
                ? ($value === null ? null : $make($value))
                : $relation->getRelated()->newCollection(array_map($make, $value ?? [])));
        }
    }

    private static function make(Relation $relation, array $node, array $row): Model
    {
        $children = [];
        foreach (array_keys($node['with']) as $child) {
            $children[$child] = $row[self::PREFIX.$child] ?? null;
            unset($row[self::PREFIX.$child]);
        }
        $pivot = [];
        if ($relation instanceof BelongsToMany) {
            foreach ($row as $k => $v) {
                if (str_starts_with($k, 'pivot_')) {
                    $pivot[substr($k, 6)] = $v;
                    unset($row[$k]);
                }
            }
        }

        $model = $relation->getRelated()->newFromBuilder(self::pdoShape($row));
        if ($relation instanceof BelongsToMany) {
            $model->setRelation($relation->getPivotAccessor(), $relation->newExistingPivot(self::pdoShape($pivot)));
        }
        if ($node['with']) {
            self::fill($model, $node['with'], $children);
        }

        return $model;
    }

    /**
     * JSON text from Postgres to PHP arrays, keeping numeric values as the strings
     * PDO returns: a non-integer number token ("18.00") is quoted before decoding,
     * so it is not turned into a float. Number-like text inside strings is skipped.
     */
    public static function decode(?string $json): mixed
    {
        if ($json === null) {
            return null;
        }
        $json = preg_replace(
            '/"(?:[^"\\\\]++|\\\\.)*+"(*SKIP)(*FAIL)|-?\d+\.\d+(?:[eE][+-]?\d+)?|-?\d+[eE][+-]?\d+/',
            '"$0"',
            $json,
        );

        return json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    }

    /** Timestamps back to "Y-m-d H:i:s[.u]" (JSON writes a "T"), json columns back to text. */
    private static function pdoShape(array $row): array
    {
        foreach ($row as $k => $v) {
            if (is_array($v)) {
                $row[$k] = json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            } elseif (is_string($v) && strlen($v) >= 19 && $v[10] === 'T'
                && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?([+-]\d\d(:\d\d)?)?$/', $v)) {
                $row[$k] = substr_replace($v, ' ', 10, 1);
            }
        }

        return $row;
    }
}
