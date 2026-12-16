<?php
/**
 * Mission 500 API benchmark (Product, Customer, Consignee, Service, Supplier).
 *
 * Calls each GET API in-process through the full HTTP kernel (every middleware: auth, tenant,
 * throttle, profiling) and records per endpoint: cold time, warm p50 / p95 / p99 / max / avg,
 * DB time, query count (cold / warm), duplicate queries, payload KB and gzip KB.
 * In-process = no PHP boot per request: add the boot cost measured over HTTP (boot_compare.sh).
 *
 * Usage (dev / staging only):
 *   php scripts/perf/mission500/bench_api.php <user_id> [runs=3] [regex filter] [seedN=0]
 *   seedN > 0 copies N rows per master (and their primary addresses) inside a transaction that is
 *   rolled back at the end, so nothing persists. A temporary API token is created and deleted.
 *   PERF_VERBOSE=1 prints every call; PERF_JIT_OFF=1 runs with jit = off.
 * Writes storage/logs/mission500/perf_<date_time>.json (per-endpoint numbers and the warm SQL).
 */
$dir    = dirname(__DIR__, 3);
$userId = (int) ($argv[1] ?? 0);
$runs   = (int) ($argv[2] ?? 3);
$filter = $argv[3] ?? '';
$seedN  = (int) ($argv[4] ?? 0);

require $dir . '/vendor/autoload.php';
$app = require $dir . '/bootstrap/app.php';
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (app()->environment('production')) { fwrite(STDERR, "Refusing to run in production.\n"); exit(1); }
if (!$userId) { fwrite(STDERR, "usage: php bench_api.php <user_id> [runs] [filter] [seedN]\n"); exit(1); }

use Illuminate\Support\Facades\DB;

$user  = App\Models\User::findOrFail($userId);
$token = $user->createToken('perf-baseline')->plainTextToken;
$tokenId = (int) explode('|', $token)[0];
$branch  = $user->branch_id;

$first = fn (string $table) => DB::table($table)->where('client_id', $user->client_id)
    ->where('branch_id', $branch)->whereNull('deleted_at')->orderBy('id')->value('id');
$ids = [
    'customer'  => $first('customers'),
    'consignee' => $first('consignees'),
    'vendor'    => $first('vendors'),
    'service'   => $first('p2p_services'),
    'product'   => $first('products'),
];

$seeded = false;
if ($seedN > 0) {
    DB::beginTransaction();
    DB::statement("set local statement_timeout = '60s'");
    $seeded = true;
    $copy = function (string $t, string $codeCol, ?string $addrT, ?string $fk, int $tplId, string $tag) use ($seedN) {
        $cols = array_values(array_diff(\Schema::getColumnListing($t), ['id']));
        $sel = array_map(fn ($c) => match ($c) {
            $codeCol       => "'PERF-$tag-' || g",
            'company_name' => "company_name || ' ' || g",
            'created_at', 'updated_at' => 'now()',
            default        => '"' . $c . '"',
        }, $cols);
        DB::statement('insert into "' . $t . '" ("' . implode('","', $cols) . '") select ' . implode(',', $sel)
            . " from \"$t\", generate_series(1, $seedN) g where id = $tplId");
        if (!$addrT) return;
        $acols = array_values(array_diff(\Schema::getColumnListing($addrT), ['id']));
        $asel = array_map(fn ($c) => $c === $fk ? 'n.id' : 'a."' . $c . '"', $acols);
        $tplAddr = DB::table($addrT)->where($fk, $tplId)->where('is_primary', true)->value('id');
        if ($tplAddr) {
            DB::statement('insert into "' . $addrT . '" ("' . implode('","', $acols) . '") select ' . implode(',', $asel)
                . " from \"$t\" n, \"$addrT\" a where a.id = $tplAddr and n.\"$codeCol\" like 'PERF-$tag-%'");
        }
    };
    $copy('customers', 'customer_code', 'customer_addresses', 'customer_id', $ids['customer'], 'C');
    $copy('consignees', 'consignee_code', 'consignee_addresses', 'consignee_id', $ids['consignee'], 'N');
    $copy('vendors', 'vendor_code', 'vendor_addresses', 'vendor_id', $ids['vendor'], 'V');
    $copy('products', 'product_code', null, null, $ids['product'], 'P');
    $copy('p2p_services', 'code', null, null, $ids['service'], 'S');
    // Fresh rows inside one transaction leave planner statistics stale (it would think the
    // tables still hold ~20 rows): refresh them so plans match a real database of this size.
    foreach (['customers','customer_addresses','consignees','consignee_addresses','vendors','vendor_addresses','products','p2p_services'] as $t) DB::statement("analyze \"$t\"");
    fwrite(STDERR, "seeded $seedN rows per party + analyze (will roll back)\n");
}

if (getenv('PERF_JIT_OFF')) DB::statement('set jit = off');
$eps = [
    // Customer
    ['Customer', 'list',   '/api/customers?page=1&per_page=10'],
    ['Customer', 'all',    '/api/customers?tab=all'],   // legacy unbounded call (Sales lead / matrix screens); skipped when seeding
    ['Consignee', 'lc-ids',   '/api/customers?tab=all&origin=domestic&ids=' . $ids['customer'] . '&page=1&per_page=200'],
    ['Consignee', 'lc-count', '/api/customers?tab=all&origin=domestic&sort=name_asc&page=1&per_page=1'],
    ['Product', 'vopt-empty', '/api/products/vendor-options?origin=domestic&per_page=50'],
    ['Product', 'vopt-q',     '/api/products/vendor-options?origin=domestic&q=a&per_page=50'],
    ['Product', 'vopt-ids',   '/api/products/vendor-options?ids=' . $ids['vendor']],
    ['Product', 'bundle-slim','/api/products/master-bundle'],
    ['Customer', 'pick-empty', '/api/customers?tab=all&origin=domestic&sort=name_asc&page=1&per_page=50'],
    ['Customer', 'pick-q',     '/api/customers?tab=all&origin=domestic&q=agro&sort=name_asc&page=1&per_page=50'],
    ['Customer', 'pick-nomatch', '/api/customers?tab=all&origin=domestic&q=zzqx&sort=name_asc&page=1&per_page=50'],
    ['Customer', 'list-q',     '/api/customers?page=1&per_page=10&q=zzqx'],
    ['Consignee', 'list-q',    '/api/consignees?page=1&per_page=10&q=zzqx'],
    ['Supplier', 'list-q',     '/api/vendors?page=1&per_page=10&q=zzqx'],
    ['Product', 'list-q',      '/api/products?page=1&per_page=10&q=zzqx'],
    ['Service', 'list-q',      '/api/p2p/services?page=1&per_page=10&q=zzqx'],
    ['Customer', 'pick-ids',   '/api/customers?tab=all&ids=' . $ids['customer'] . '&page=1&per_page=200'],
    ['Customer', 'bundle', '/api/customers/master-bundle?packed=1'],
    ['Customer', 'filter', '/api/customers/filter-options'],
    ['Customer', 'detail', "/api/customers/{$ids['customer']}"],
    ['Customer', 'child',  "/api/customers/{$ids['customer']}/bank-accounts"],
    ['Customer', 'child',  "/api/customers/{$ids['customer']}/documents"],
    ['Customer', 'child',  "/api/customers/{$ids['customer']}/gst-scrutiny"],
    // Consignee
    ['Consignee', 'list',   '/api/consignees?page=1&per_page=10'],
    ['Consignee', 'filter', '/api/consignees/filter-options'],
    ['Consignee', 'detail', "/api/consignees/{$ids['consignee']}"],
    ['Consignee', 'child',  "/api/consignees/{$ids['consignee']}/bank-accounts"],
    ['Consignee', 'child',  "/api/consignees/{$ids['consignee']}/documents"],
    ['Consignee', 'child',  "/api/consignees/{$ids['consignee']}/gst-scrutiny"],
    // Supplier
    ['Supplier', 'list',   '/api/vendors?page=1&per_page=10'],
    ['Supplier', 'bundle', '/api/vendors/master-bundle'],
    ['Supplier', 'filter', '/api/vendors/filter-options'],
    ['Supplier', 'detail', "/api/vendors/{$ids['vendor']}"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/bank-accounts"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/gst-scrutiny"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/product-mappings"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/service-mappings"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/mapped-items"],
    ['Supplier', 'child',  "/api/vendors/{$ids['vendor']}/purchase-orders"],
    // Service
    ['Service', 'list',   '/api/p2p/services?page=1&per_page=10'],
    ['Service', 'bundle', '/api/p2p/services/master-bundle'],
    ['Service', 'filter', '/api/p2p/services/filter-options'],
    ['Service', 'stats',  '/api/p2p/services/stats'],
    ['Service', 'detail', "/api/p2p/services/{$ids['service']}"],
    ['Service', 'child',  "/api/p2p/services/{$ids['service']}/suppliers"],
    // Product
    ['Product', 'list',   '/api/products?page=1&per_page=10'],
    ['Product', 'bundle', '/api/products/master-bundle'],
    ['Product', 'filter', '/api/products/filter-options'],
    ['Product', 'stats',  '/api/products/stats'],
    ['Product', 'detail', "/api/products/{$ids['product']}"],
    ['Product', 'child',  "/api/products/{$ids['product']}/vendor-maps"],
    ['Product', 'child',  "/api/products/{$ids['product']}/usage"],
];

$out = [];
$queries = [];
$collect = false;
DB::listen(function ($q) use (&$queries, &$collect) {
    if ($collect && !str_contains($q->sql, "telescope_")) $queries[] = ['sql' => $q->sql, 'ms' => $q->time];
});
try {
    foreach ($eps as [$mod, $kind, $url]) {
        if ($filter !== '' && !preg_match('#' . $filter . '#i', "$mod $kind $url")) continue;
        if ($seedN > 0 && $kind === 'all') continue;
        $samples = [];
        for ($r = 0; $r < $runs; $r++) {
            $queries = [];
            $collect = true;
            $sep = str_contains($url, '?') ? '&' : '?';
            $req = Illuminate\Http\Request::create($url . $sep . 'branch_id=' . $branch, 'GET', [], [], [], [
                'HTTP_AUTHORIZATION' => 'Bearer ' . $token,
                'HTTP_ACCEPT'        => 'application/json',
                'REMOTE_ADDR'        => '127.0.0.1',
            ]);
            $t0 = hrtime(true);
            $res = $kernel->handle($req);
            $ms = (hrtime(true) - $t0) / 1e6;
            if (getenv('PERF_VERBOSE')) fwrite(STDERR, sprintf("  %-60s %8.0f ms\n", $url, $ms));
            $kernel->terminate($req, $res);
            $collect = false;
            $body = $res->getContent();
            $norm = array_map(fn ($q) => preg_replace('/\s+/', ' ', $q['sql']), $queries);
            $dups = array_sum(array_map(fn ($c) => $c - 1, array_filter(array_count_values($norm), fn ($c) => $c > 1)));
            $samples[] = [
                'status' => $res->getStatusCode(), 'ms' => $ms, 'q' => count($queries),
                'qms' => array_sum(array_column($queries, 'ms')), 'kb' => strlen($body) / 1024, 'dup' => $dups,
                'sql' => $norm, 'gz' => strlen(gzencode($body, 6)) / 1024,
            ];
            app('auth')->forgetGuards();
            app()->forgetInstance('request');
        }
        $warm = $samples[count($samples) - 1];
        $w = array_column(array_slice($samples, 1), 'ms'); sort($w);
        $pct = fn ($p) => $w ? round($w[min(count($w) - 1, (int) ceil($p * count($w)) - 1)], 1) : null;
        $wq = array_column(array_slice($samples, 1), 'qms'); sort($wq);
        $out[] = [
            'p50' => $pct(.5), 'p95' => $pct(.95), 'p99' => $pct(.99), 'min' => $w ? round($w[0], 1) : null,
            'max' => $w ? round(end($w), 1) : null, 'avg' => $w ? round(array_sum($w) / count($w), 1) : null,
            'db_p50' => $wq ? round($wq[(int) floor((count($wq) - 1) / 2)], 1) : null, 'gz' => round($warm['gz'], 1),
            'module' => $mod, 'kind' => $kind, 'url' => $url, 'status' => $warm['status'],
            'cold_ms' => round($samples[0]['ms'], 1), 'warm_ms' => round($warm['ms'], 1),
            'cold_q' => $samples[0]['q'], 'warm_q' => $warm['q'], 'warm_qms' => round($warm['qms'], 1),
            'dup' => $warm['dup'], 'kb' => round($warm['kb'], 1), 'sql' => $warm['sql'],
        ];
    }
} finally {
    if ($seeded) { while (DB::transactionLevel() > 0) DB::rollBack(); fwrite(STDERR, "rolled back\n"); }
    DB::table('personal_access_tokens')->where('id', $tokenId)->delete();
}

$fmt = "%-9s %-6s %-44s %4s %7s %6s %6s %6s %6s %6s %5s %5s %3s %6s %5s\n";
printf($fmt, 'Module', 'Kind', 'URL', 'HTTP', 'cold', 'p50', 'p95', 'max', 'avg', 'dbP50', 'cQ', 'wQ', 'dup', 'KB', 'gzKB');
foreach ($out as $o) {
    printf($fmt, $o['module'], $o['kind'], substr($o['url'], 0, 44), $o['status'], $o['cold_ms'], $o['p50'], $o['p95'], $o['max'], $o['avg'], $o['db_p50'], $o['cold_q'], $o['warm_q'], $o['dup'], $o['kb'], $o['gz']);
}
printf("peak PHP memory %.1f MB, runs per endpoint %d, seed %d\n", memory_get_peak_usage(true) / 1048576, $runs, $seedN);
@mkdir(storage_path('logs/mission500'), 0775, true);
file_put_contents($f = storage_path('logs/mission500/perf_' . date('Ymd_His') . '.json'), json_encode($out, JSON_PRETTY_PRINT));
fwrite(STDERR, "written $f\n");
