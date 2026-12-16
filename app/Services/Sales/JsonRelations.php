<?php

namespace App\Services\Sales;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\Relation;

/**
 * Loads relations inside the parent query instead of one eager-load query each: every relation
 * becomes a correlated `jsonb_agg` sub-select column of the parent row, and is turned back into
 * models (same attributes and types as PDO returns) after the parent rows are read.
 *
 *   JsonRelations::select($q, ['addresses', 'customers' => ['primaryAddress']]);
 *   $rows = $q->get();
 *   JsonRelations::hydrate($rows, ['addresses', 'customers' => ['primaryAddress']]);
 *
 * The sub-selects are built the way withCount() builds its own (the relation's existence query
 * plus the relation's own constraints and global scopes, e.g. soft deletes); the relation's
 * orderBy is kept inside the aggregate. A constraint closure may be given per relation:
 * ['documents' => fn ($q) => ...] (no nested relations then).
 */
final class JsonRelations
{
    private const PREFIX = '__rel_';

    /** Add one json column per relation to the parent query. */
    public static function select(Builder $parent, array $relations): void
    {
        if ($parent->getQuery()->columns === null) {
            $parent->select($parent->getQuery()->from . '.*');
        }
        foreach (self::normalize($relations) as $name => [$nested, $constraint]) {
            $parent->selectSub(self::sub($parent, $name, $nested, $constraint), self::PREFIX . $name);
        }
    }

    /** Turn the json columns of the given (already read) parent rows into loaded relations. */
    public static function hydrate($parents, array $relations): void
    {
        $parents = $parents instanceof Model ? [$parents] : $parents;
        foreach ($parents as $parent) {
            self::hydrateOne($parent, self::normalize($relations));
        }
    }

    /** @return array<string, array{0: array, 1: ?\Closure}> */
    private static function normalize(array $relations): array
    {
        $out = [];
        foreach ($relations as $k => $v) {
            if (is_int($k)) $out[$v] = [[], null];
            elseif ($v instanceof \Closure) $out[$k] = [[], $v];
            else $out[$k] = [(array) $v, null];
        }
        return $out;
    }

    private static function sub(Builder $parent, string $name, array $nested, ?\Closure $constraint)
    {
        $relation = Relation::noConstraints(fn () => $parent->getModel()->{$name}());
        $related = $relation->getRelated();
        $grammar = $parent->getQuery()->getGrammar();

        // The whole related row, plus its nested relations as extra keys.
        $row = 'to_jsonb(' . $grammar->wrapTable($related->getTable()) . ')';
        $bindings = [];
        foreach (self::normalize($nested) as $child => [$grand, $childConstraint]) {
            $sub = self::sub($related->newQuery(), $child, $grand, $childConstraint);
            $row .= " || jsonb_build_object('" . self::PREFIX . $child . "', (" . $sub->toSql() . '))';
            array_push($bindings, ...$sub->getBindings());
        }

        $orders = [];
        foreach ((array) $relation->getQuery()->getQuery()->orders as $o) {
            $orders[] = isset($o['column'])
                ? $grammar->wrap($o['column']) . ' ' . $o['direction']
                : $o['sql'];
        }
        $agg = "coalesce(jsonb_agg($row" . ($orders ? ' order by ' . implode(', ', $orders) : '') . "), '[]'::jsonb)";

        $query = $relation->getRelationExistenceQuery($related->newQuery(), $parent, ['*']);
        $query->getQuery()->columns = null;
        $query->setBindings([], 'select')->selectRaw($agg, $bindings);
        if ($constraint) $constraint($query);

        $query = $query->mergeConstraintsFrom($relation->getQuery())->toBase();
        $query->orders = null;
        $query->setBindings([], 'order');

        return $query;
    }

    private static function hydrateOne(Model $parent, array $relations): void
    {
        $attributes = $parent->getAttributes();
        foreach ($relations as $name => [$nested]) {
            $key = self::PREFIX . $name;
            if (!array_key_exists($key, $attributes)) continue;
            $rows = is_array($attributes[$key]) ? $attributes[$key] : (json_decode((string) $attributes[$key], true) ?: []);
            unset($attributes[$key]);

            $relation = Relation::noConstraints(fn () => $parent->{$name}());
            $related = $relation->getRelated();
            $models = [];
            foreach ($rows as $row) {
                $model = $related->newFromBuilder(self::pdoTypes($related, $row));
                if ($nested) self::hydrateOne($model, self::normalize($nested));
                $models[] = $model;
            }

            $single = $relation instanceof HasOne || $relation instanceof BelongsTo;
            $parent->setRelation($name, $single ? ($models[0] ?? null) : $related->newCollection($models));
        }
        $parent->setRawAttributes($attributes, true);
    }

    /**
     * jsonb writes timestamps as `2026-01-31T10:00:00` and keeps json columns as nested values;
     * PDO returns `2026-01-31 10:00:00` and the json text. Integers, booleans, dates and text
     * come back the same either way (only use this for tables whose timestamp columns are the
     * model's dates / datetime casts and that have no numeric columns, which PDO returns as text).
     */
    private static function pdoTypes(Model $model, array $row): array
    {
        $dates = array_flip($model->getDates());
        foreach ($model->getCasts() as $k => $cast) {
            if (preg_match('/^(immutable_)?(datetime|timestamp)/', (string) $cast)) $dates[$k] = true;
        }
        foreach ($row as $k => $v) {
            if (is_array($v)) {
                $row[$k] = json_encode($v);
            } elseif (isset($dates[$k]) && is_string($v)) {
                $row[$k] = preg_replace('/^(\d{4}-\d{2}-\d{2})T/', '$1 ', $v);
            }
        }
        return $row;
    }
}
