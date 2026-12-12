<?php

namespace App\Console\Commands;

use App\Models\CredVault\Credential;
use App\Models\CredVault\Policy;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

/**
 * Load-test data for every CredVault menu of one user (default the dev QA account):
 * My Vault, Team Vault, Critical Vault, Recycle Bin, Shares, Access Requests,
 * Import & Recovery and Audit Logs get --count rows each (default 1 lakh).
 * Vault Dashboard and Password Health read the same rows (weak / reused / expiring
 * passwords are mixed in on purpose).
 *
 * Bulk inserts of --chunk rows, so a remote DB costs one round trip per chunk, not per row.
 * Dry run by default; --apply writes. Safe to re-run: each menu is only topped up to --count.
 * --purge removes every row this command made (tagged "Load Test" / "[load-test]").
 */
class CredVaultSeedLoad extends Command
{
    protected $signature = 'credvault:seed-load
        {--email=sujitbhau@mailinator.com : User whose vault gets the data}
        {--count=100000 : Rows per menu}
        {--only=        : Comma list: personal,team,critical,bin,shares,requests,transfers,audit}
        {--chunk=1000   : Rows per insert}
        {--apply        : Write. Without this the command only prints the plan}
        {--purge        : Delete all load-test rows of this user instead}';

    protected $description = 'Seed CredVault load-test data (1 lakh rows per menu by default)';

    private const NAME = 'Load Test · ';
    private const TAG  = '[load-test]';
    private const MENUS = ['personal', 'team', 'critical', 'bin', 'shares', 'requests', 'transfers', 'audit'];

    private const SITES = ['GitHub', 'AWS Console', 'Azure Portal', 'Zoho Mail', 'Google Workspace', 'Jira', 'Slack', 'Tally',
        'GST Portal', 'Income Tax', 'HDFC NetBanking', 'ICICI Corporate', 'Razorpay', 'Shopify', 'Salesforce', 'Freshdesk',
        'DigitalOcean', 'Cloudflare', 'GoDaddy', 'Hostinger', 'LinkedIn', 'Figma', 'Notion', 'Postman', 'Docker Hub'];

    /** Mix of weak, reused and strong passwords so Password Health has something to show. */
    private const PASSWORDS = ['password123', 'Welcome@1', 'admin', 'Qwerty@123', 'Inorb@2026', 'Summer2026',
        'S3cure!Vault#92', 'T7v$kP2m!xQ9wL', 'Zr8#Lm4@Np6!Qs', 'Hy5%Bc3&Vd7*Fe', 'Kryp!0ne-Dev-24', 'M@rch#Close77'];

    private int $chunk;
    private array $pw = [];

    public function handle(): int
    {
        $apply = (bool) $this->option('apply');
        $count = max(1, (int) $this->option('count'));
        $this->chunk = max(50, min(2000, (int) $this->option('chunk')));
        $only  = array_filter(array_map('trim', explode(',', (string) $this->option('only'))));
        $menus = $only ? array_values(array_intersect(self::MENUS, $only)) : self::MENUS;

        $u = DB::table('users')->whereRaw('lower(email) = ?', [strtolower((string) $this->option('email'))])->whereNull('deleted_at')->first();
        if (!$u) { $this->error('User ' . $this->option('email') . ' not found'); return 1; }
        $client = (int) $u->client_id;
        $branch = $u->branch_id ? (int) $u->branch_id : null;
        $dept   = $u->department_id ?: DB::table('employees')->where('user_id', $u->id)->whereNull('deleted_at')->value('department_id');
        if (!$dept) {
            $d = new \App\Models\Masters\Departments;
            $dept = DB::table($d->getTable())->where(fn ($w) => $w->whereNull('client_id')->orWhere('client_id', $client))
                ->orderBy($d->getKeyName())->value($d->getKeyName());
        }
        $other = DB::table('users')->where('client_id', $client)->where('id', '!=', $u->id)->where('status', 'active')
            ->whereNull('deleted_at')->orderBy('id')->value('id');

        $this->info(($apply ? 'APPLY' : 'DRY RUN') . " · user #{$u->id} {$u->email} ({$u->user_type}) · client {$client} · branch " . ($branch ?? '-')
            . " · dept " . ($dept ?? '-') . " · other user " . ($other ?? '-'));

        if ($this->option('purge')) return $this->purge($u, $client, $apply);

        $have = $this->existing($u, $client);
        $plan = [];
        foreach ($menus as $m) $plan[] = [$m, $have[$m], max(0, $count - $have[$m])];
        $this->table(['Menu', 'Load-test rows now', 'Will add'], $plan);
        if (!$apply) { $this->comment('Dry run. Add --apply to write.'); return 0; }

        foreach (self::PASSWORDS as $p) $this->pw[] = [$p, Credential::hashSecret($p), Credential::strengthOf($p)];
        $rotation = (int) (Policy::for($client)['rotation_default'] ?? 90);

        foreach ($plan as [$m, , $add]) {
            if (!$add) continue;
            $t = microtime(true);
            match ($m) {
                'personal'  => $this->credentials($u, $client, $branch, null, 'personal', 'normal', $add, $rotation, false),
                'team'      => $dept ? $this->credentials($u, $client, $branch, (int) $dept, 'team', 'normal', $add, $rotation, false)
                                     : $this->warn('team: no department found, skipped'),
                'critical'  => $this->credentials($u, $client, $branch, null, 'personal', 'critical', $add, $rotation, false),
                'bin'       => $this->credentials($u, $client, $branch, null, 'personal', 'normal', $add, $rotation, true),
                'shares'    => $other ? $this->shares($u, $client, (int) $other, $add) : $this->warn('shares: no other active user in the company, skipped'),
                'requests'  => $this->requests($u, $client, $branch, $other ? (int) $other : (int) $u->id, $add),
                'transfers' => $this->transfers($u, $client, $add),
                'audit'     => $this->audit($u, $client, $branch, $add),
            };
            $this->info(sprintf('%-10s done in %.1fs', $m, microtime(true) - $t));
        }
        $this->table(['Menu', 'Load-test rows now'], collect($this->existing($u, $client))->only($menus)->map(fn ($n, $k) => [$k, $n])->values()->all());

        return 0;
    }

    private function existing(object $u, int $client): array
    {
        $cred = fn () => DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)->where('name', 'like', self::NAME . '%');

        return [
            'personal'  => $cred()->whereNull('deleted_at')->where('vault', 'normal')->where('scope', 'personal')->count(),
            'team'      => $cred()->whereNull('deleted_at')->where('vault', 'normal')->where('scope', 'team')->count(),
            'critical'  => $cred()->whereNull('deleted_at')->where('vault', 'critical')->count(),
            'bin'       => $cred()->whereNotNull('deleted_at')->count(),
            'shares'    => DB::table('credvault_shares')->where('client_id', $client)->where('shared_by', $u->id)->where('reason', 'like', self::TAG . '%')->count(),
            'requests'  => DB::table('credvault_access_requests')->where('client_id', $client)->where('reason', 'like', self::TAG . '%')->count(),
            'transfers' => DB::table('credvault_transfers')->where('client_id', $client)->where('user_id', $u->id)->where('file_name', 'like', 'load-test-%')->count(),
            'audit'     => DB::table('credvault_audit_logs')->where('client_id', $client)->where('user_id', $u->id)->where('detail', 'like', self::TAG . '%')->count(),
        ];
    }

    /** Highest number used after "PREFIX-" in a code column (numeric max, not string max). */
    private function lastNumber(string $table, string $col, string $prefix, int $client, bool $byBranch = false, ?int $branch = null): int
    {
        $q = DB::table($table)->where('client_id', $client)->where($col, '~', '^' . $prefix . '-[0-9]+$');
        if ($byBranch) $branch === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branch);

        return (int) $q->selectRaw("max(substring({$col} from " . (strlen($prefix) + 2) . ')::bigint) as n')->value('n');
    }

    private function credentials(object $u, int $client, ?int $branch, ?int $dept, string $scope, string $vault, int $add, int $rotation, bool $binned): void
    {
        $prefix = Credential::VAULT_PREFIX[$vault];
        $next   = max(
            $this->lastNumber('credvault_credentials', 'code', $prefix, $client, true, $branch),
            $this->lastNumber('credvault_audit_logs', 'credential_code', $prefix, $client, true, $branch),
        ) + 1;
        $label  = $binned ? 'Bin' : ($vault === 'critical' ? 'Critical' : ucfirst($scope));
        $bar    = $this->output->createProgressBar($add);

        for ($done = 0; $done < $add; $done += $this->chunk) {
            $rows = [];
            $now  = now();
            for ($i = 0, $n = min($this->chunk, $add - $done); $i < $n; $i++, $next++) {
                $site  = self::SITES[$next % count(self::SITES)];
                $type  = $next % 3 ? 'login' : 'password';
                $def   = Credential::typeDef($type);
                [$pw, $hash, $strength] = $this->pw[$next % count($this->pw)];
                $url   = 'https://' . strtolower(str_replace(' ', '', $site)) . '.example.com';
                $user  = 'qa.user' . ($next % 500) . '@inorbvict.com';
                $changed = $now->copy()->subDays($next % 200);
                $rows[] = [
                    'client_id' => $client, 'branch_id' => $branch, 'code' => sprintf('%s-%04d', $prefix, $next), 'vault' => $vault,
                    'type' => $type, 'category_group' => $def['group'], 'name' => self::NAME . "{$label} {$site} " . sprintf('%06d', $next),
                    'scope' => $scope, 'owner_id' => $u->id, 'department_id' => $dept, 'url' => $url, 'username' => $user,
                    'secret' => Crypt::encryptString($pw), 'secret_hash' => $hash,
                    'fields' => Crypt::encryptString(json_encode(['url' => $url, 'username' => $user, 'password' => $pw])),
                    'notes' => Crypt::encryptString(self::TAG . ' generated by credvault:seed-load'),
                    'risk' => $vault === 'critical' ? 'critical' : ['low', 'medium', 'high'][$next % 3],
                    'strength' => $strength, 'has_password' => true, 'twofa' => $next % 4 ? 'no' : 'yes',
                    'rotation_days' => $rotation, 'password_changed_at' => $changed,
                    'lock_admin' => $vault === 'critical', 'lock_manager' => false, 'lock_otp' => false,
                    'created_by' => $u->id, 'updated_by' => $u->id,
                    'deleted_by' => $binned ? $u->id : null, 'deleted_at' => $binned ? $now->copy()->subHours($next % 96) : null,
                    'created_at' => $changed, 'updated_at' => $changed,
                ];
            }
            DB::table('credvault_credentials')->insert($rows);
            $bar->advance(count($rows));
        }
        $bar->finish();
        $this->newLine();
    }

    private function shares(object $u, int $client, int $to, int $add): void
    {
        // One live share per credential per recipient (unique index), so share load-test
        // personal credentials that are not shared with that user yet.
        $bar = $this->output->createProgressBar($add);
        $done = 0;
        DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)->whereNull('deleted_at')
            ->where('vault', 'normal')->where('name', 'like', self::NAME . '%')
            ->whereNotExists(fn ($q) => $q->from('credvault_shares as s')->whereColumn('s.credential_id', 'credvault_credentials.id')
                ->where('s.recipient_type', 'user')->where('s.recipient_user_id', $to)->whereNull('s.revoked_at'))
            ->select('id')->orderBy('id')
            ->chunkById($this->chunk, function ($ids) use (&$done, $add, $u, $client, $to, $bar) {
                $now  = now();
                $rows = [];
                foreach ($ids as $r) {
                    if ($done >= $add) break;
                    $rows[] = ['client_id' => $client, 'credential_id' => $r->id, 'shared_by' => $u->id, 'recipient_type' => 'user',
                        'recipient_user_id' => $to, 'permission' => ['use', 'view', 'copy', 'full'][$r->id % 4],
                        'reason' => self::TAG . ' load test share', 'expires_at' => $r->id % 5 ? null : $now->copy()->addDays(30),
                        'created_at' => $now, 'updated_at' => $now];
                    $done++;
                }
                if ($rows) DB::table('credvault_shares')->insert($rows);
                $bar->advance(count($rows));

                return $done < $add;
            });
        $bar->finish();
        $this->newLine();
        if ($done < $add) $this->warn("shares: only {$done} added — seed 'personal' first (needs one unshared credential per share)");
    }

    private function requests(object $u, int $client, ?int $branch, int $requester, int $add): void
    {
        $next = $this->lastNumber('credvault_access_requests', 'code', 'REQ', $client) + 1;
        $bar  = $this->output->createProgressBar($add);
        $done = 0;
        // Open requests (pending/approved) must be unique per credential + requester; closed ones need not be.
        DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)->whereNull('deleted_at')
            ->where('vault', 'critical')->where('name', 'like', self::NAME . '%')
            ->whereNotExists(fn ($q) => $q->from('credvault_access_requests as r')->whereColumn('r.credential_id', 'credvault_credentials.id')
                ->where('r.requester_id', $requester)->whereIn('r.status', ['pending', 'approved', 'unlocked']))
            ->select('id')->orderBy('id')
            ->chunkById($this->chunk, function ($ids) use (&$done, &$next, $add, $u, $client, $branch, $requester, $bar) {
                $now  = now();
                $rows = [];
                foreach ($ids as $r) {
                    if ($done >= $add) break;
                    $status  = ['pending', 'approved', 'rejected', 'cancelled', 'locked'][$next % 5];
                    $decided = in_array($status, ['approved', 'rejected', 'locked'], true);
                    $at      = $now->copy()->subMinutes($next % 20000);
                    $rows[] = [
                        'client_id' => $client, 'branch_id' => $branch, 'code' => sprintf('REQ-%04d', $next++), 'credential_id' => $r->id,
                        'requester_id' => $requester, 'reason' => self::TAG . ' need access for month-end work', 'duration_minutes' => [5, 15, 30, 60][$r->id % 4],
                        'admin_required' => true, 'admin_user_id' => $u->id,
                        'admin_status' => $decided ? ($status === 'rejected' ? 'rejected' : 'approved') : ($status === 'cancelled' ? null : 'pending'),
                        'admin_decided_by' => $decided ? $u->id : null, 'admin_decided_at' => $decided ? $at : null,
                        'manager_required' => false, 'otp_required' => false, 'otp_attempts' => 0, 'status' => $status,
                        'unlocked_at' => $status === 'locked' ? $at : null, 'expires_at' => $status === 'locked' ? $at->copy()->addMinutes(5) : null,
                        'locked_at' => $status === 'locked' ? $at->copy()->addMinutes(5) : null, 'locked_reason' => $status === 'locked' ? 'expired' : null,
                        'created_at' => $at, 'updated_at' => $at,
                    ];
                    $done++;
                }
                if ($rows) DB::table('credvault_access_requests')->insert($rows);
                $bar->advance(count($rows));

                return $done < $add;
            });
        $bar->finish();
        $this->newLine();
        if ($done < $add) $this->warn("requests: only {$done} added — seed 'critical' first (one request per critical credential)");
    }

    private function transfers(object $u, int $client, int $add): void
    {
        $next = $this->lastNumber('credvault_transfers', 'code', 'IM', $client) + 1;
        $bar  = $this->output->createProgressBar($add);
        for ($done = 0; $done < $add; $done += $this->chunk) {
            $rows = [];
            $now  = now();
            for ($i = 0, $n = min($this->chunk, $add - $done); $i < $n; $i++, $next++) {
                $items = 1 + $next % 200;
                $rows[] = [
                    'client_id' => $client, 'kind' => 'import', 'code' => sprintf('IM-%04d', $next), 'user_id' => $u->id,
                    'scope' => $next % 2 ? 'mine' : 'team', 'format' => ['csv', 'xlsx', 'json'][$next % 3],
                    'file_name' => 'load-test-' . $next . '.' . ['csv', 'xlsx', 'json'][$next % 3], 'source' => 'Load test',
                    'credential_type' => null, 'items' => $items, 'skipped' => $next % 7, 'weak' => $next % 11, 'duplicates' => $next % 5,
                    'failed' => 0, 'failed_rows' => null, 'status' => 'done', 'created_at' => $now->copy()->subMinutes($next % 50000),
                ];
            }
            DB::table('credvault_transfers')->insert($rows);
            $bar->advance(count($rows));
        }
        $bar->finish();
        $this->newLine();
    }

    private function audit(object $u, int $client, ?int $branch, int $add): void
    {
        $creds = DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)
            ->where('name', 'like', self::NAME . '%')->orderByDesc('id')->limit(5000)->get(['id', 'code', 'name', 'vault'])->all();
        $actions = ['view' => 'info', 'reveal' => 'warn', 'copy' => 'warn', 'launch' => 'info', 'create' => 'info', 'edit' => 'info',
            'share' => 'warn', 'revoke' => 'info', 'request' => 'warn', 'approve' => 'info', 'reject' => 'critical', 'lock' => 'info',
            'export' => 'critical', 'bin' => 'warn', 'restore' => 'info', 'generate' => 'info'];
        $keys = array_keys($actions);
        $bar  = $this->output->createProgressBar($add);
        for ($done = 0, $k = 0; $done < $add; $done += $this->chunk) {
            $rows = [];
            $now  = now();
            for ($i = 0, $n = min($this->chunk, $add - $done); $i < $n; $i++, $k++) {
                $a = $keys[$k % count($keys)];
                $c = $creds && $a !== 'generate' && $a !== 'export' ? $creds[$k % count($creds)] : null;
                $rows[] = [
                    'client_id' => $client, 'branch_id' => $branch, 'user_id' => $u->id, 'action' => $a,
                    'severity' => ($c && $c->vault === 'critical' && in_array($a, ['reveal', 'copy', 'share'], true)) ? 'critical' : $actions[$a],
                    'credential_id' => $c?->id, 'credential_code' => $c?->code, 'credential_name' => $c ? mb_substr($c->name, 0, 150) : null,
                    'module' => $c ? ($c->vault === 'critical' ? 'Critical Vault' : 'My Vault') : 'CredVault',
                    'detail' => self::TAG . ' ' . $a, 'meta' => null, 'ip' => '10.0.' . ($k % 250) . '.' . ($k % 200 + 1),
                    'user_agent' => 'credvault:seed-load', 'created_at' => $now->copy()->subSeconds($k * 37 % 7776000),
                ];
            }
            DB::table('credvault_audit_logs')->insert($rows);
            $bar->advance(count($rows));
        }
        $bar->finish();
        $this->newLine();
    }

    private function purge(object $u, int $client, bool $apply): int
    {
        $credIds = DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)->where('name', 'like', self::NAME . '%')->select('id');
        $q = [
            'shares'      => DB::table('credvault_shares')->where('client_id', $client)->where(fn ($w) => $w->where('reason', 'like', self::TAG . '%')->orWhereIn('credential_id', clone $credIds)),
            'requests'    => DB::table('credvault_access_requests')->where('client_id', $client)->where(fn ($w) => $w->where('reason', 'like', self::TAG . '%')->orWhereIn('credential_id', clone $credIds)),
            'audit'       => DB::table('credvault_audit_logs')->where('client_id', $client)->where('user_id', $u->id)->where('detail', 'like', self::TAG . '%'),
            'transfers'   => DB::table('credvault_transfers')->where('client_id', $client)->where('user_id', $u->id)->where('file_name', 'like', 'load-test-%'),
            'credentials' => DB::table('credvault_credentials')->where('client_id', $client)->where('owner_id', $u->id)->where('name', 'like', self::NAME . '%'),
        ];
        $rows = [];
        foreach ($q as $k => $b) $rows[] = [$k, (clone $b)->count()];
        $this->table(['Table', 'Load-test rows to delete'], $rows);
        if (!$apply) { $this->comment('Dry run. Add --apply --purge to delete.'); return 0; }
        foreach ($q as $k => $b) $this->info("{$k}: " . $b->delete() . ' deleted');

        return 0;
    }
}
