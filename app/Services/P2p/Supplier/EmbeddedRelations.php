<?php

namespace App\Services\P2p\Supplier;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\Relation;

/**
 * Eager loading inside the parent query: each relation is read as one JSON column
 * of the parent row (a correlated sub-select) instead of one query per relation.
 * The sub-select is built from the relation itself, as whereHas() builds it, so the
 * related model's global scopes (tenant) and the relation's own wheres still apply;
 * a to-many relation keeps the relation's order (or the 'order' given in its spec).
 *
 * Spec: ['relation' => ['cols' => [...], 'order' => ['col desc', ...]?, 'where' => fn (Builder $q) => ...?, 'with' => [nested spec]?], ...]
 * ('where' narrows the relation's rows, as a with(['relation' => fn ($q) => ...]) constraint would.)
 * An entry ['eager' => true] is a relation the caller still eager loads with with() (one whose
 * order is not defined, so only its own query returns it the same): it only keeps its place.
 * Integer, text, boolean and date columns come back as PDO returns them; list any other
 * column (numeric, timestamp, json) as "col:text" so it is the same string PDO returns.
 */
final class EmbeddedRelations
{
    private const PREFIX = '__rel_';

    /** Add one JSON column per relation to the select of $q. */
    public static function select(Builder $q, array $spec): Builder
    {
        if (!$q->getQuery()->columns) {
            $q->select($q->getModel()->qualifyColumn('*'));
        }
        foreach ($spec as $name => $s) {
            if (!empty($s['eager'])) continue;
            $sub = self::subquery($q, $name, $s);
            $q->selectRaw('(' . $sub->toSql() . ') as "' . self::PREFIX . $name . '"', $sub->getBindings());
        }
        return $q;
    }

    /** Turn the JSON columns of loaded models back into relations (as with() would have set them). */
    public static function hydrate(iterable $models, array $spec): void
    {
        foreach ($models as $m) {
            self::fill($m, $spec, $m->getAttributes());
            foreach (array_keys($spec) as $name) {
                $m->offsetUnset(self::PREFIX . $name);
            }
            $m->syncOriginal();
            // Relations in the order of the spec (the order with() would have set them in).
            $rels = $m->getRelations();
            $m->setRelations(array_intersect_key(array_merge(array_flip(array_keys($spec)), $rels), $rels) + $rels);
        }
    }

    private static function fill(Model $parent, array $spec, array $row): void
    {
        foreach ($spec as $name => $s) {
            if (!empty($s['eager'])) continue;
            $raw = $row[self::PREFIX . $name] ?? null;
            $data = is_string($raw) ? json_decode($raw, true) : $raw;
            $relation = self::relation($parent, $name);
            $related = $relation->getRelated();
            $make = function (array $attrs) use ($related, $s) {
                $nested = [];
                foreach (array_keys($s['with'] ?? []) as $child) {
                    $nested[self::PREFIX . $child] = $attrs[self::PREFIX . $child] ?? null;
                    unset($attrs[self::PREFIX . $child]);
                }
                $model = $related->newFromBuilder($attrs);
                if ($nested) self::fill($model, $s['with'], $nested);
                return $model;
            };
            $parent->setRelation($name, self::isMany($relation)
                ? $related->newCollection(array_map($make, $data ?: []))
                : ($data === null ? null : $make($data)));
        }
    }

    /** The relation's correlated sub-select: one JSON object, or a JSON array for a to-many relation. */
    private static function subquery(Builder $parent, string $name, array $s): \Illuminate\Database\Query\Builder
    {
        $relation = self::relation($parent->getModel(), $name);
        $related = $relation->getRelated();
        $exists = $relation->getRelationExistenceQuery($related->newQueryWithoutRelationships(), $parent);
        $exists->mergeConstraintsFrom($relation->getQuery());
        if (isset($s['where'])) ($s['where'])($exists);

        $grammar = $parent->getQuery()->getGrammar();
        $pairs = []; $bindings = [];
        foreach ($s['cols'] as $c) {
            // "col:text" reads the column as text: exactly the string PDO returns (numeric, timestamp, json).
            [$c, $asText] = str_ends_with($c, ':text') ? [substr($c, 0, -5), true] : [$c, false];
            $pairs[] = "'{$c}', " . $grammar->wrap($related->qualifyColumn($c)) . ($asText ? '::text' : '');
        }
        foreach ($s['with'] ?? [] as $child => $cs) {
            $sub = self::subquery($exists, $child, $cs);
            $pairs[] = "'" . self::PREFIX . $child . "', (" . $sub->toSql() . ')';
            array_push($bindings, ...$sub->getBindings());
        }
        $object = 'json_build_object(' . implode(', ', $pairs) . ')';

        $base = $exists->toBase();
        $orders = $s['order'] ?? array_map(
            fn ($o) => isset($o['sql']) ? $o['sql'] : $grammar->wrap($o['column']) . ' ' . $o['direction'],
            $relation->getQuery()->getQuery()->orders ?? [],
        );
        $base->columns = null;
        $base->bindings['select'] = [];
        if (self::isMany($relation)) {
            $order = $orders ? ' order by ' . implode(', ', $orders) : '';
            $base->selectRaw("coalesce(json_agg({$object}{$order}), '[]'::json)", $bindings);
        } else {
            $base->selectRaw($object, $bindings);
            foreach ($orders as $o) $base->orderByRaw($o);
            $base->limit(1);
        }
        return $base;
    }

    private static function relation(Model $model, string $name): Relation
    {
        return Relation::noConstraints(fn () => $model->{$name}());
    }

    private static function isMany(Relation $relation): bool
    {
        return $relation instanceof HasMany || $relation instanceof BelongsToMany;
    }
}
