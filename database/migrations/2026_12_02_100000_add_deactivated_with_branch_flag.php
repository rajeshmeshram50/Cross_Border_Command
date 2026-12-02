<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Marks the users / employees a branch deactivation soft-deleted.
 *
 * Reactivating a branch used to restore EVERY trashed row for it, which also
 * revived logins that had been deleted deliberately before the branch ever went
 * inactive (QA: deleted records come back). The flag separates the two.
 *
 * Backfill sets it on the rows currently trashed under an inactive branch, so
 * branches already sitting inactive reactivate exactly as they do today; only
 * deletions made from now on are treated as deliberate.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['users', 'employees'] as $table) {
            if (Schema::hasTable($table) && ! Schema::hasColumn($table, 'deactivated_with_branch')) {
                Schema::table($table, function (Blueprint $t) {
                    $t->boolean('deactivated_with_branch')->default(0)->index();
                });
            }
        }

        if (! Schema::hasTable('branches')) {
            return;
        }

        $inactive = DB::table('branches')
            ->whereRaw('LOWER(status) <> ?', ['active'])
            ->pluck('id');

        if ($inactive->isEmpty()) {
            return;
        }

        foreach (['users', 'employees'] as $table) {
            if (! Schema::hasColumn($table, 'deactivated_with_branch')) {
                continue;
            }
            DB::table($table)
                ->whereIn('branch_id', $inactive)
                ->whereNotNull('deleted_at')
                ->update(['deactivated_with_branch' => 1]);
        }
    }

    public function down(): void
    {
        foreach (['users', 'employees'] as $table) {
            if (Schema::hasTable($table) && Schema::hasColumn($table, 'deactivated_with_branch')) {
                Schema::table($table, function (Blueprint $t) {
                    $t->dropColumn('deactivated_with_branch');
                });
            }
        }
    }
};
