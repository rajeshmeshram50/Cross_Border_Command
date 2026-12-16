<?php
/**
 * Mission 500: one API call's queries, then EXPLAIN (ANALYZE, BUFFERS) of its slowest query as a
 * timed plan tree. Dev / staging only (EXPLAIN ANALYZE executes the statement; GET APIs only).
 *
 * Usage: php scripts/perf/mission500/explain_api.php <user_id> <seedN> "<url>" [nth slowest=0]
 *   SHOW_SQL=1 prints the SQL and bindings; MIN_MS=3 hides plan nodes faster than that.
 */
$dir    = dirname(__DIR__, 3);
$userId = (int) ($argv[1] ?? 0);
$runs   = 1;
$filter = '';
$seedN  = (int) ($argv[2] ?? 0);

require $dir . '/vendor/autoload.php';
$app = require $dir . '/bootstrap/app.php';
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (app()->environment('production')) { fwrite(STDERR, "Refusing to run in production.\n"); exit(1); }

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


$url = $argv[3];
$sep = str_contains($url, '?') ? '&' : '?';
$cap = []; $on = false;
DB::listen(function ($q) use (&$cap, &$on) { if ($on) $cap[] = [$q->sql, $q->bindings, $q->time]; });
try {
    for ($i = 0; $i < 2; $i++) {
        $cap = []; $on = true;
        $req = Illuminate\Http\Request::create($url . $sep . 'branch_id=' . $branch, 'GET', [], [], [], ['HTTP_AUTHORIZATION' => 'Bearer ' . $token, 'HTTP_ACCEPT' => 'application/json', 'REMOTE_ADDR' => '127.0.0.1']);
        $t = hrtime(true); $res = $kernel->handle($req); $ms = (hrtime(true) - $t) / 1e6; $kernel->terminate($req, $res); $on = false;
        app('auth')->forgetGuards(); app()->forgetInstance('request');
    }
    printf("HTTP %d  %.0f ms  %d queries\n", $res->getStatusCode(), $ms, count($cap));
    foreach ($cap as [$sql, $b, $t]) printf("  %6.1f ms  %s\n", $t, substr(preg_replace('/\s+/', ' ', $sql), 0, 110));
    usort($cap, fn ($a, $b) => $b[2] <=> $a[2]);
    [$sql, $b] = $cap[(int) ($argv[4] ?? 0)];
    if (getenv('SHOW_SQL')) echo "\nSQL: ", $sql, "\nBIND: ", json_encode($b), "\n";
    $plan = DB::select('explain (analyze, buffers, format json) ' . $sql, $b);
    $j = json_decode($plan[0]->{'QUERY PLAN'}, true)[0];
    printf("\nplanning %.1f ms, execution %.1f ms, JIT %s\n", $j['Planning Time'], $j['Execution Time'], json_encode($j['JIT']['Timing'] ?? 'off'));
    $min = (float) (getenv('MIN_MS') ?: 3);
    $walk = function ($n, $d = 0) use (&$walk, $min) {
        $tot = ($n['Actual Total Time'] ?? 0) * ($n['Actual Loops'] ?? 1);
        if ($tot >= $min) printf("%s%-20s %7.1f ms loops=%-6d rows=%-7d est=%-7d %s %s\n", str_repeat('  ', $d), $n['Node Type'], $tot, $n['Actual Loops'] ?? 1, $n['Actual Rows'] ?? 0, $n['Plan Rows'] ?? 0,
            $n['Subplan Name'] ?? (($n['Parent Relationship'] ?? '') === 'InitPlan' ? 'InitPlan' : ''), trim(($n['Relation Name'] ?? '') . ' ' . ($n['Index Name'] ?? '') . ' ' . substr($n['Filter'] ?? $n['Index Cond'] ?? $n['Hash Cond'] ?? $n['Join Filter'] ?? '', 0, 100)));
        foreach ($n['Plans'] ?? [] as $c) $walk($c, $d + 1);
    };
    $walk($j['Plan']);
} finally {
    if ($seeded) { while (DB::transactionLevel() > 0) DB::rollBack(); }
    DB::table('personal_access_tokens')->where('id', $tokenId)->delete();
}
