<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Login emails are unique per BRANCH (App\Support\EmailGuard), so the same
 * address may hold one account in each branch. The older indexes — one account
 * per organisation (users_email_client_unique) or per system
 * (users_email_global_unique) — would refuse that, so they are replaced by a
 * (client, branch, email) index.
 *
 * The index is a backstop only: the rule that an organisation-level account
 * (branch_id NULL) also clashes with that organisation's branch accounts is
 * enforced by EmailGuard, since a plain unique index cannot express it.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('DROP INDEX IF EXISTS users_email_client_unique');
        DB::statement('DROP INDEX IF EXISTS users_email_global_unique');
        DB::statement('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_unique');
        DB::statement('DROP INDEX IF EXISTS users_email_unique');

        $duplicates = DB::select("
            SELECT lower(trim(email)) AS email, COALESCE(client_id, 0) AS client_id,
                   COALESCE(branch_id, 0) AS branch_id, count(*) AS holders
            FROM users
            WHERE deleted_at IS NULL AND email_active = true AND email IS NOT NULL AND email <> ''
            GROUP BY 1, 2, 3
            HAVING count(*) > 1
            ORDER BY count(*) DESC, 1
        ");

        if ($duplicates !== []) {
            $n = count($duplicates);
            echo PHP_EOL;
            echo "  Skipped: users_email_branch_unique was NOT created.\n";
            echo "  {$n} address" . ($n === 1 ? ' is' : 'es are') . " held by more than one live user in the same branch:\n";
            foreach (array_slice($duplicates, 0, 10) as $d) {
                echo "    - {$d->email}  (client {$d->client_id}, branch {$d->branch_id}: {$d->holders} accounts)\n";
            }
            if ($n > 10) {
                echo "    ... and " . ($n - 10) . " more\n";
            }
            echo "\n  New duplicates are refused by the application. Once these are cleaned up:\n";
            echo "      php artisan email:duplicates --create-index\n\n";
            return;
        }

        DB::statement("
            CREATE UNIQUE INDEX IF NOT EXISTS users_email_branch_unique
            ON users (COALESCE(client_id, 0), COALESCE(branch_id, 0), lower(trim(email)))
            WHERE deleted_at IS NULL AND email_active = true AND email IS NOT NULL AND email <> ''
        ");
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS users_email_branch_unique');
        // Back to one account per organisation. Fails if branch-level duplicates were created meanwhile.
        DB::statement("
            CREATE UNIQUE INDEX IF NOT EXISTS users_email_client_unique
            ON users (COALESCE(client_id, 0), email)
            WHERE deleted_at IS NULL AND email_active = true
        ");
    }
};
