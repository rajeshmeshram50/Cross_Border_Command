<?php

namespace App\Support\Concerns;

use App\Support\EmailGuard;
use Illuminate\Validation\ValidationException;

trait EnforcesUniqueEmail
{
    public static function bootEnforcesUniqueEmail(): void
    {
        static::saving(function ($model) {
            $scope   = static::$emailScope   ?? null;
            $columns = static::$emailColumns ?? [];
            if (!$scope || !$columns) return;

            $isRestoring = $model->isDirty('deleted_at')
                && $model->deleted_at === null
                && $model->getOriginal('deleted_at') !== null;

            // Moving the record to another branch / organisation, changing a user's
            // type (client admin = organisation-level) or re-activating its address
            // puts the address into a new uniqueness bucket, so re-check it then too.
            $movedBucket = $model->exists
                && ($model->isDirty(['client_id', 'branch_id', 'user_type'])
                    || ($model->isDirty('email_active') && (bool) $model->email_active));

            foreach ($columns as $col) {
                if (!$isRestoring && !$movedBucket && !$model->isDirty($col)) continue;

                $value = $model->{$col};
                if (EmailGuard::normalise($value) === '') continue;

                $ignore = $model->exists ? [['table' => $model->getTable(), 'id' => $model->getKey()]] : [];
                if (method_exists($model, 'sameEmailOwnerRows')) {
                    $ignore = array_merge($ignore, $model->sameEmailOwnerRows());
                }

                // A deactivated login address (exited employee) is not held — skip it.
                if ($model->getTable() === 'users' && isset($model->email_active) && !$model->email_active) continue;

                $branchId = $model->getTable() === 'users'
                    ? EmailGuard::userBucketBranch($model->user_type ?? null, $model->branch_id ?? null)
                    : ($model->branch_id ?? null);

                $conflict = EmailGuard::conflict(
                    $scope,
                    $value,
                    $model->client_id ?? null,
                    $ignore,
                    $branchId,
                );

                if ($conflict) {
                    throw ValidationException::withMessages([
                        $col => [EmailGuard::message($conflict)],
                    ]);
                }
            }
        });
    }
}
