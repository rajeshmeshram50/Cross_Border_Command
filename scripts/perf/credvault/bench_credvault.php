<?php
/**
 * Mission 500 — CredVault API benchmark.
 *
 * Calls every CredVault GET API a screen uses, in-process through the full HTTP kernel (all
 * middleware: Sanctum auth, throttle:credvault, tenant / branch context, compression), and
 * records per endpoint: cold, warm min / p50 / p95 / p99 / max / avg, DB time, query count
 * (cold / warm, including auth and throttle queries), duplicate queries, payload KB and gzip KB.
 * In-process = no PHP boot per request; add the boot cost measured over HTTP separately.
 *
 * Security: no response body, header or SQL binding is printed or written. The JSON output
 * holds only timings, counts and the SQL text without bindings. A temporary API token is
 * created for the user and deleted at the end.
 *
 * Usage (local / dev / staging only; refuses production):
 *   php scripts/perf/credvault/bench_credvault.php <user_id> [runs=11] [regex filter]
 *   PERF_VERBOSE=1 prints every call.
 * Writes storage/logs/credvault-perf/perf_<user>_<date_time>.json
 */
$dir    = dirname(__DIR__, 3);
$userId = (int) ($argv[1] ?? 0);
$runs   = max(2, (int) ($argv[2] ?? 11));
$filter = $argv[3] ?? '';
require $dir . '/vendor/autoload.php';
$app = require $dir . '/bootstrap/app.php';
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (app()->environment('production')) { fwrite(STDERR, "Refusing to run in production.\n"); exit(1); }
if (!$userId) { fwrite(STDERR, "usage: php bench_credvault.php <user_id> [runs] [filter]\n"); exit(1); }

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;

$user  = App\Models\User::findOrFail($userId);
$token = $user->createToken('perf-credvault')->plainTextToken;
$tokenId = (int) explode('|', $token)[0];
$branch  = $user->branch_id;
$tz = 'Asia/Kolkata';

// One visible normal and one critical credential of this user (ids only).
$cred = fn (string $vault) => DB::table('credvault_credentials')->where('owner_id', $userId)
    ->where('vault', $vault)->whereNull('deleted_at')->orderByDesc('id')->value('id');
$normalId   = $cred('normal');
$criticalId = $cred('critical');
$deptId     = DB::table('credvault_credentials')->where('owner_id', $userId)->whereNotNull('department_id')->value('department_id');

$eps = [
    // Shared by every screen (cached by the SPA for the session)
    ['Shell',     'meta',      '/api/credvault/meta'],
    // Vault Dashboard
    ['Dashboard', 'open',      "/api/credvault/dashboard?range=14&tz=$tz"],
    // My Vault
    ['MyVault',   'list',      "/api/credvault/normal-vault/credentials?tab=all&page=1&per_page=10&with_counts=1&tz=$tz"],
    ['MyVault',   'page2',     "/api/credvault/normal-vault/credentials?tab=all&page=2&per_page=10&tz=$tz"],
    ['MyVault',   'deep',      "/api/credvault/normal-vault/credentials?tab=all&page=500&per_page=10&tz=$tz"],
    ['MyVault',   'search',    "/api/credvault/normal-vault/credentials?tab=all&q=github&page=1&per_page=10&tz=$tz"],
    ['MyVault',   'nomatch',   "/api/credvault/normal-vault/credentials?tab=all&q=zzqx&page=1&per_page=10&tz=$tz"],
    ['MyVault',   'shared',    '/api/credvault/shares?page=1&per_page=10'],
    ['MyVault',   'next-code', '/api/credvault/normal-vault/credentials/next-code'],
    ['MyVault',   'recips',    '/api/credvault/share-recipients'],
    ['MyVault',   'genopts',   '/api/credvault/generate-password/options'],
    // Credential view drawer / edit form
    ['Detail',    'normal',    $normalId ? "/api/credvault/credentials/$normalId" : null],
    ['Detail',    'activity',  $normalId ? "/api/credvault/credentials/$normalId/activity?page=1" : null],
    ['Detail',    'critical',  $criticalId ? "/api/credvault/credentials/$criticalId" : null],
    // Team Vault
    ['TeamVault', 'depts',     '/api/credvault/team/departments'],
    ['TeamVault', 'org',       '/api/credvault/team/organisation'],
    ['TeamVault', 'dept',      $deptId ? "/api/credvault/team/departments/$deptId" : null],
    ['TeamVault', 'list',      "/api/credvault/normal-vault/credentials?tab=team&page=1&per_page=10&tz=$tz"],
    // Critical Vault
    ['Critical',  'list',      "/api/credvault/critical-vault/credentials?tab=all&page=1&per_page=10&tz=$tz"],
    ['Critical',  'approvers', '/api/credvault/critical-vault/approvers'],
    // Access Requests
    ['Requests',  'list',      '/api/credvault/critical-vault/access-requests?page=1&per_page=10'],
    ['Requests',  'search',    '/api/credvault/critical-vault/access-requests?q=zzqx&page=1&per_page=10'],
    // Password Health
    ['Health',    'list',      '/api/credvault/health?tab=all&page=1&per_page=10'],
    ['Health',    'weak',      '/api/credvault/health?tab=weak&page=1&per_page=10'],
    ['Health',    'summary',   '/api/credvault/health/summary'],
    ['Health',    'attention', '/api/credvault/health/attention'],
    // Audit Logs
    ['Audit',     'list',      "/api/credvault/audit-logs?page=1&per_page=10&tz=$tz"],
    ['Audit',     'search',    "/api/credvault/audit-logs?q=zzqx&page=1&per_page=10&tz=$tz"],
    // Import & Recovery
    ['Import',    'imports',   '/api/credvault/imports?page=1&per_page=10'],
    ['Import',    'backups',   '/api/credvault/backups?page=1&per_page=10'],
    ['Import',    'exports',   '/api/credvault/exports?page=1'],
    ['Import',    'types',     '/api/credvault/imports/types'],
    ['Import',    'exp-prev',  '/api/credvault/exports/preview?tab=mine'],
    // Recycle Bin
    ['Bin',       'list',      "/api/credvault/recycle-bin?tab=all&vault=normal&page=1&per_page=10&tz=$tz"],
    ['Bin',       'critical',  "/api/credvault/recycle-bin?tab=all&vault=critical&page=1&per_page=10&tz=$tz"],
    ['Bin',       'retention', '/api/credvault/recycle-bin/retention'],
    // Policies (admin settings)
    ['Policies',  'get',       '/api/credvault/policies'],
    ['Policies',  'history',   '/api/credvault/policies/history'],
];

$out = [];
$queries = [];
$collect = false;
DB::listen(function ($q) use (&$queries, &$collect) {
    if ($collect && !str_contains($q->sql, 'telescope_')) $queries[] = ['sql' => $q->sql, 'ms' => $q->time];
});
$throttleKey = md5('credvault' . 'cv:' . $userId);
try {
    foreach ($eps as [$mod, $kind, $url]) {
        if ($url === null) continue;
        if ($filter !== '' && !preg_match('#' . $filter . '#i', "$mod $kind $url")) continue;
        $samples = [];
        for ($r = 0; $r < $runs; $r++) {
            RateLimiter::clear($throttleKey);
            $queries = [];
            $collect = true;
            $sep = str_contains($url, '?') ? '&' : '?';
            $req = Illuminate\Http\Request::create($url . $sep . 'branch_id=' . $branch, 'GET', [], [], [], [
                'HTTP_AUTHORIZATION'   => 'Bearer ' . $token,
                'HTTP_ACCEPT'          => 'application/json',
                'HTTP_ACCEPT_ENCODING' => 'gzip',
                'REMOTE_ADDR'          => '127.0.0.1',
            ]);
            $m0 = memory_get_usage();
            $t0 = hrtime(true);
            $res = $kernel->handle($req);
            $ms = (hrtime(true) - $t0) / 1e6;
            $mem = (memory_get_peak_usage() - $m0) / 1048576;
            if (getenv('PERF_VERBOSE')) fwrite(STDERR, sprintf("  %-70s %8.0f ms %4d\n", substr($url, 0, 70), $ms, $res->getStatusCode()));
            $kernel->terminate($req, $res);
            $collect = false;
            $body = $res->getContent();
            if ($res->headers->get('Content-Encoding') === 'gzip') { $gz = strlen($body); $body = gzdecode($body) ?: $body; }
            else $gz = strlen(gzencode($body, 6));
            $norm = array_map(fn ($q) => preg_replace('/\s+/', ' ', $q['sql']), $queries);
            $dups = array_sum(array_map(fn ($c) => $c - 1, array_filter(array_count_values($norm), fn ($c) => $c > 1)));
            $samples[] = [
                'status' => $res->getStatusCode(), 'ms' => $ms, 'q' => count($queries),
                'qms' => array_sum(array_column($queries, 'ms')), 'kb' => strlen($body) / 1024, 'gz' => $gz / 1024,
                'dup' => $dups, 'sql' => $norm, 'mem' => $mem,
            ];
            unset($body);
            app('auth')->forgetGuards();
            app()->forgetInstance('request');
        }
        $warm = $samples[count($samples) - 1];
        $w = array_column(array_slice($samples, 1), 'ms'); sort($w);
        $pct = fn ($p) => $w ? round($w[min(count($w) - 1, (int) ceil($p * count($w)) - 1)], 1) : null;
        $wq = array_column(array_slice($samples, 1), 'qms'); sort($wq);
        $out[] = [
            'module' => $mod, 'kind' => $kind, 'url' => $url, 'status' => $warm['status'],
            'cold_ms' => round($samples[0]['ms'], 1), 'min' => round($w[0], 1), 'p50' => $pct(.5), 'p95' => $pct(.95),
            'p99' => $pct(.99), 'max' => round(end($w), 1), 'avg' => round(array_sum($w) / count($w), 1),
            'db_p50' => round($wq[(int) floor((count($wq) - 1) / 2)], 1),
            'cold_q' => $samples[0]['q'], 'warm_q' => $warm['q'], 'dup' => $warm['dup'],
            'kb' => round($warm['kb'], 1), 'gz' => round($warm['gz'], 1),
            'mem_mb' => round(max(array_column($samples, 'mem')), 1), 'sql' => $warm['sql'],
        ];
    }
} finally {
    DB::table('personal_access_tokens')->where('id', $tokenId)->delete();
    RateLimiter::clear($throttleKey);
}

$fmt = "%-9s %-9s %4s %7s %6s %6s %6s %6s %6s %6s %3s %3s %3s %6s %5s %5s\n";
printf($fmt, 'Screen', 'Call', 'HTTP', 'cold', 'min', 'p50', 'p95', 'p99', 'max', 'dbP50', 'cQ', 'wQ', 'dup', 'KB', 'gzKB', 'memMB');
foreach ($out as $o) {
    printf($fmt, $o['module'], $o['kind'], $o['status'], $o['cold_ms'], $o['min'], $o['p50'], $o['p95'], $o['p99'], $o['max'], $o['db_p50'], $o['cold_q'], $o['warm_q'], $o['dup'], $o['kb'], $o['gz'], $o['mem_mb']);
}
printf("user %d, runs per endpoint %d (first = cold, rest = warm), peak PHP memory %.1f MB\n", $userId, $runs, memory_get_peak_usage(true) / 1048576);
@mkdir(storage_path('logs/credvault-perf'), 0775, true);
file_put_contents($f = storage_path('logs/credvault-perf/perf_' . $userId . '_' . date('Ymd_His') . '.json'), json_encode($out, JSON_PRETTY_PRINT));
fwrite(STDERR, "written $f\n");
