<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * CredVault access-request codes become a per-branch series (each branch gets
 * its own REQ-0001 onward), matching the per-branch credential codes. Adds
 * branch_id, backfills it from the requester's branch, and moves code
 * uniqueness from (client_id, code) to (client_id, branch_id, code).
 * COALESCE(branch_id, 0) keeps null-branch rows grouped so they can't collide.
 *
 * Safe on existing data: old (client_id, code) uniqueness implies the new one,
 * so the index builds without conflict and no existing code is renumbered.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('credvault_access_requests', 'branch_id')) {
            Schema::table('credvault_access_requests', function (Blueprint $t) {
                $t->unsignedBigInteger('branch_id')->nullable()->after('client_id')->index();
            });
        }

        // Backfill from the requester's branch (correlated subquery works on pgsql + mysql).
        DB::statement(
            'UPDATE credvault_access_requests SET branch_id = ('
            . 'SELECT u.branch_id FROM users u WHERE u.id = credvault_access_requests.requester_id'
            . ') WHERE branch_id IS NULL'
        );

        DB::statement('ALTER TABLE credvault_access_requests DROP CONSTRAINT IF EXISTS credvault_access_requests_client_id_code_unique');
        DB::statement('DROP INDEX IF EXISTS credvault_access_requests_client_branch_code_unique');
        DB::statement('CREATE UNIQUE INDEX credvault_access_requests_client_branch_code_unique ON credvault_access_requests (client_id, COALESCE(branch_id, 0), code)');
    }

    public function down(): void
    {
        // Note: rolls back only while no two branches share a code yet.
        DB::statement('DROP INDEX IF EXISTS credvault_access_requests_client_branch_code_unique');
        DB::statement('ALTER TABLE credvault_access_requests ADD CONSTRAINT credvault_access_requests_client_id_code_unique UNIQUE (client_id, code)');

        if (Schema::hasColumn('credvault_access_requests', 'branch_id')) {
            Schema::table('credvault_access_requests', function (Blueprint $t) {
                $t->dropColumn('branch_id');
            });
        }
    }
};
