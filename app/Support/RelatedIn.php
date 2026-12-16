<?php

namespace App\Support;

use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOneOrMany;
use Illuminate\Database\Eloquent\Relations\Relation;
use InvalidArgumentException;

/**
 * orWhereHas() for list searches, written as `key IN (select ...)` instead of a correlated EXISTS.
 *
 * Same rows: the sub-select is the relation's query (its own conditions and global scopes, e.g.
 * soft deletes, tenant scope) with the callback grouped inside it, as whereHas() does. The
 * difference is cost: inside an OR, Postgres runs a correlated EXISTS once per row of the list
 * (20,000 rows: 20,000 probes per relation); an uncorrelated IN runs once and is hashed.
 *
 * Supports belongs-to and has-one / has-many relations, nested with dots ("activeSuppliers.vendor").
 */
final class RelatedIn
{
    public static function orWhereHas(Builder $q, string $path, Closure $callback): Builder
    {
        [$column, $sub] = self::parts($q->getModel(), $path, $callback);
        return $q->orWhereIn($column, $sub);
    }

    public static function whereHas(Builder $q, string $path, Closure $callback): Builder
    {
        [$column, $sub] = self::parts($q->getModel(), $path, $callback);
        return $q->whereIn($column, $sub);
    }

    /** @return array{0: string, 1: \Illuminate\Database\Query\Builder} the parent column and the sub-select of its values */
    private static function parts(Model $model, string $path, Closure $callback): array
    {
        [$name, $rest] = array_pad(explode('.', $path, 2), 2, null);
        $rel = Relation::noConstraints(fn () => $model->{$name}());
        $sub = $rel->getQuery();
        if ($rest !== null) {
            [$column, $inner] = self::parts($rel->getRelated(), $rest, $callback);
            $sub->whereIn($column, $inner);
        } else {
            $sub->where(fn ($w) => $callback($w));
        }

        if ($rel instanceof BelongsTo) {
            return [$model->qualifyColumn($rel->getForeignKeyName()), $sub->select($rel->getQualifiedOwnerKeyName())->toBase()];
        }
        if ($rel instanceof HasOneOrMany) {
            return [$rel->getQualifiedParentKeyName(), $sub->whereNotNull($rel->getQualifiedForeignKeyName())->select($rel->getQualifiedForeignKeyName())->toBase()];
        }
        throw new InvalidArgumentException("RelatedIn: unsupported relation type for {$name}");
    }
}
