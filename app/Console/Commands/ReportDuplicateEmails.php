<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Emails are unique per branch (App\Support\EmailGuard), so an address held by
 * records of different branches is fine. This reports addresses held more than
 * once inside the same (client, branch) — the ones that break the rule.
 */
class ReportDuplicateEmails extends Command
{
    protected $signature = 'email:duplicates
                            {--table= : Only this table}
                            {--create-index : When no duplicates remain, build the users per-branch unique index}';

    protected $description = 'Report email addresses held by more than one live record in the same branch';

    public function handle(): int
    {
        $only  = $this->option('table');
        $pairs = $this->participatingColumns();

        $grandTotal = 0;

        foreach ($pairs as [$table, $column, $softDeletes, $clientCol, $branchCol]) {
            if ($only && $table !== $only) continue;
            if (!Schema::hasTable($table) || !Schema::hasColumn($table, $column)) continue;

            // clients.email is keyed on the client's own id: each organisation's
            // address must still differ from every other organisation's, so compare globally.
            $clientExpr = ($clientCol && $clientCol !== 'id' && Schema::hasColumn($table, $clientCol)) ? "COALESCE($clientCol, 0)" : '0';
            $branchExpr = ($branchCol && Schema::hasColumn($table, $branchCol)) ? "COALESCE($branchCol, 0)" : '0';
            $hasSoft    = $softDeletes && Schema::hasColumn($table, 'deleted_at');

            $q = DB::table($table)
                ->selectRaw("lower(trim($column)) as email, $clientExpr as client_id, $branchExpr as branch_id, count(*) as holders")
                ->whereNotNull($column)
                ->where($column, '<>', '')
                // Group only by real columns — Postgres reads a bare "0" in GROUP BY as a column position.
                ->groupBy(array_map(fn ($x) => DB::raw($x), array_values(array_filter(
                    ["lower(trim($column))", $clientExpr, $branchExpr],
                    fn ($x) => $x !== '0',
                ))))
                ->havingRaw('count(*) > 1')
                ->orderByRaw('count(*) desc, 1');

            if ($hasSoft) $q->whereNull('deleted_at');

            $rows = $q->get();
            if ($rows->isEmpty()) continue;

            $grandTotal += $rows->count();
            $this->newLine();
            $this->line("<fg=yellow>$table.$column</> — {$rows->count()} duplicated address(es) inside one branch");

            $detail = [];
            foreach ($rows as $r) {
                $holders = DB::table($table)
                    ->whereRaw("lower(trim($column)) = ?", [$r->email])
                    ->whereRaw("$clientExpr = ?", [$r->client_id])
                    ->whereRaw("$branchExpr = ?", [$r->branch_id])
                    ->when($hasSoft, fn ($w) => $w->whereNull('deleted_at'))
                    ->orderBy('id')
                    ->pluck('id')
                    ->implode(', ');

                $detail[] = [$r->email, $r->client_id ?: '-', $r->branch_id ?: '-', $r->holders, $holders];
            }
            $this->table(['Address', 'Client', 'Branch', 'Held by', 'Row ids'], $detail);
        }

        $this->newLine();
        if ($grandTotal === 0) {
            $this->info('No duplicates inside any branch.');
            if ($this->option('create-index')) {
                DB::statement("
                    CREATE UNIQUE INDEX IF NOT EXISTS users_email_branch_unique
                    ON users (COALESCE(client_id, 0), COALESCE(branch_id, 0), lower(trim(email)))
                    WHERE deleted_at IS NULL AND email_active = true AND email IS NOT NULL AND email <> ''
                ");
                $this->info('users_email_branch_unique is in place.');
            } else {
                $this->line('Run with --create-index to add the users per-branch unique index.');
            }
            return self::SUCCESS;
        }

        $this->warn("$grandTotal duplicated address(es) in total.");
        $this->line('Nothing was changed. Decide which record keeps each address, then:');
        $this->line('    php artisan email:duplicates --create-index');
        if ($this->option('create-index')) {
            $this->error('Index NOT created — the duplicates above would make it invalid.');
        }
        return self::SUCCESS;
    }

    private function participatingColumns(): array
    {
        $seen = [];
        foreach ((array) config('email_uniqueness.scopes', []) as $scope) {
            foreach (($scope['sources'] ?? []) as $src) {
                $key = $src['table'] . '.' . $src['column'];
                $seen[$key] = [
                    $src['table'],
                    $src['column'],
                    (bool) ($src['soft_deletes'] ?? false),
                    array_key_exists('tenant_column', $src) ? $src['tenant_column'] : 'client_id',
                    array_key_exists('branch_column', $src) ? $src['branch_column'] : 'branch_id',
                ];
            }
        }
        return array_values($seen);
    }
}
