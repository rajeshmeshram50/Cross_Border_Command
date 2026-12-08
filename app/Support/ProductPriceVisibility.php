<?php

namespace App\Support;

use App\Models\Employee;
use App\Models\Masters\Departments;

/**
 * Whether a user may see a product's selling price (base_price).
 *
 * The same rule ProductController applies to /products (departmentHiddenGroups):
 * an employee of the Purchase department does not see selling prices; everyone
 * else does. Kept here so supplier screens that show product data apply it too.
 */
final class ProductPriceVisibility
{
    public static function hidesSellingPrice($user): bool
    {
        if (!$user || ($user->user_type ?? null) !== 'employee') {
            return false;
        }

        $deptId = Employee::where('user_id', $user->id)->value('department_id');
        if (!$deptId) {
            return false;
        }

        return strtolower(trim((string) Departments::whereKey($deptId)->value('name'))) === 'purchase';
    }
}
