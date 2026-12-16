<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Support\Arr;

/**
 * Loads several user-valued belongsTo relations for a set of rows in ONE query,
 * instead of one query per relation.
 *
 * Each relation gets the same columns, the same soft-delete scope and the same null
 * as an eager load would give, so the rows serialize exactly as before.
 */
class UserRelations
{
    /** Relation name => [foreign key on the row, columns to load]. */
    public const CLAIM_USERS = [
        'creator'      => ['created_by', ['id', 'name', 'user_type']],
        'hrUser'       => ['hr_user_id', ['id', 'name', 'user_type']],
        'managerActor' => ['manager_acted_by', ['id', 'name']],
    ];

    public static function preload(iterable $rows, array $relations): void
    {
        self::preloadGroups([[$rows, $relations]]);
    }

    /**
     * Every user name a claim or advance list shows: the claims' users, the payments'
     * payers and the employees' reporting managers. One query for all of them.
     */
    public static function claimGroups(iterable $rows): array
    {
        $rows = is_array($rows) ? $rows : iterator_to_array($rows, false);
        $payments = [];
        $employees = [];
        foreach ($rows as $row) {
            foreach ($row->payments ?? [] as $payment) {
                $payments[] = $payment;
            }
            if ($row->employee) {
                $employees[] = $row->employee;
            }
        }

        return [
            [$rows, self::CLAIM_USERS],
            [$payments, ['payer' => ['paid_by', ['id', 'name']]]],
            [$employees, ['reportingManagerUser' => ['reporting_manager_user_id', ['id', 'name']]]],
        ];
    }

    /**
     * Several groups of rows, each with its own user relations, resolved by ONE query.
     *
     * @param  array<int, array{0: iterable, 1: array}>  $groups  [rows, relations] pairs
     */
    public static function preloadGroups(array $groups): void
    {
        $prepared = [];
        $ids = [];
        $columns = ['id'];
        foreach ($groups as [$rows, $relations]) {
            $rows = array_values(array_filter(is_array($rows) ? $rows : iterator_to_array($rows, false)));
            if (!$rows || !$relations) {
                continue;
            }
            $prepared[] = [$rows, $relations];
            foreach ($relations as [$fk, $cols]) {
                $columns = array_merge($columns, $cols);
                foreach ($rows as $row) {
                    $v = $row->getAttribute($fk);
                    if ($v !== null) {
                        $ids[(int) $v] = true;
                    }
                }
            }
        }
        if (!$prepared) {
            return;
        }

        $byId = $ids
            ? User::query()->whereIn('id', array_keys($ids))->get(array_values(array_unique($columns)))->keyBy('id')
            : collect();

        foreach ($prepared as [$rows, $relations]) {
            foreach ($rows as $row) {
                foreach ($relations as $name => [$fk, $cols]) {
                    $v = $row->getAttribute($fk);
                    $u = $v !== null ? $byId->get((int) $v) : null;
                    $row->setRelation($name, $u ? self::only($u, $cols) : null);
                }
            }
        }
    }

    private static function only(User $user, array $columns): User
    {
        $model = (new User)->newFromBuilder(Arr::only($user->getAttributes(), $columns));

        return $model;
    }
}
