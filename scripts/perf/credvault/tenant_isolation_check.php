<?php
// Tenant isolation: inside a transaction that is rolled back, 300 of one user's credentials
// (with their shares, access requests and audit rows) move to another client and get the marker
// name TENANTLEAK-<id>. Client-1 users then call the changed endpoints (new code); no
// response may contain the marker or those ids' codes as credentials of client 1.
// Usage (dev / staging only): php scripts/perf/credvault/tenant_isolation_check.php [owner_user_id=267] [other_client_id=2] [user ids, comma separated]
// Prints only pass / fail lines: no response bodies, no secrets.
$dir = dirname(__DIR__, 3);
require $dir . '/vendor/autoload.php'; $app = require $dir . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (app()->environment('production')) { fwrite(STDERR, "Refusing to run in production.\n"); exit(1); }
$owner = (int) ($argv[1] ?? 267); $other = (int) ($argv[2] ?? 2);
$users = array_map('intval', explode(',', $argv[3] ?? '267,2,269,4'));
use Illuminate\Support\Facades\DB;
$cls = App\Http\Controllers\Api\CredVault\CredVaultController::class;
$ar  = App\Http\Controllers\Api\CredVault\CriticalVault\AccessRequestController::class;
DB::beginTransaction();
$fail = 0; $n = 0;
try {
    $ids = DB::table('credvault_credentials')->where('owner_id', $owner)->whereNull('deleted_at')->orderByDesc('id')->limit(300)->pluck('id')->all();
    $list = implode(',', $ids);
    DB::update("update credvault_credentials set client_id = {$other}, name = 'TENANTLEAK-' || id, updated_at = now() where id in ($list)");
    DB::update("update credvault_shares set client_id = {$other}, updated_at = now() where credential_id in ($list)");
    DB::update("update credvault_access_requests set client_id = {$other}, reason = 'TENANTLEAK' where credential_id in ($list)");
    DB::update("update credvault_audit_logs set client_id = {$other}, credential_name = 'TENANTLEAK' where credential_id in ($list)");
    $cases = [
        [$cls, 'dashboard', [[]]], [$cls, 'index', [[], ['q' => 'tenantleak'], ['tab' => 'shared']]],
        [$cls, 'health', [[], ['q' => 'tenantleak'], ['tab' => 'reused']]], [$cls, 'healthAttention', [[], ['q' => 'tenantleak'], ['tab' => 'shared']]],
        [$cls, 'healthSummaryView', [[]]], [$cls, 'policies', [[]]], [$cls, 'exportPreview', [['tab' => 'mine'], ['tab' => 'team']]],
        [$cls, 'auditLogs', [[], ['q' => 'tenantleak'], ['range' => 'all']]], [$ar, 'accessRequests', [[], ['q' => 'tenantleak'], ['tab' => 'to_me']]],
        [$cls, 'recycleBin', [[]]],
    ];
    foreach ($users as $uid) {
        $u = App\Models\User::find($uid);
        foreach ($cases as [$c, $m, $qs]) {
            if (!method_exists($c, $m)) { echo "skip $m (no method)\n"; continue; }
            foreach ($qs as $q) {
                $req = Illuminate\Http\Request::create('/x', 'GET', $q + ['branch_id' => $u->branch_id]);
                $req->setUserResolver(fn () => $u); app()->instance('request', $req); Auth::setUser($u);
                DB::statement('savepoint t');
                try { $body = app()->make($c)->$m($req)->getContent(); }
                catch (Throwable $e) { $body = 'EXC ' . get_class($e) . ' ' . $e->getMessage(); }
                DB::statement('rollback to savepoint t');
                $n++;
                $leak = stripos($body, 'TENANTLEAK') !== false;
                if ($leak || str_starts_with($body, 'EXC')) { $fail++; echo "FAIL user $uid $m " . json_encode($q) . ($leak ? ' LEAK' : ' ' . substr($body, 0, 120)) . "\n"; }
            }
        }
        // Counts: the moved credentials no longer count for user 267.
        if ($uid === $owner) {
            $req = Illuminate\Http\Request::create('/x', 'GET', ['branch_id' => $u->branch_id]); $req->setUserResolver(fn () => $u); app()->instance('request', $req);
            DB::statement('savepoint t'); $d = json_decode(app()->make($cls)->dashboard($req)->getContent(), true); DB::statement('rollback to savepoint t');
            $mine = DB::table('credvault_credentials')->where('client_id', $u->client_id)->where('owner_id', $owner)->whereNull('deleted_at')->count();
            $total = $d['data']['kpis']['total']['mine'] ?? $d['kpis']['total']['mine'] ?? null;
            echo "owner $uid: credentials left in their client $mine, dashboard 'mine' $total " . ($total === $mine ? 'OK' : 'MISMATCH') . "\n";
            if ($total !== $mine) $fail++;
        }
    }
} finally { DB::rollBack(); }
echo "tenant isolation: $n calls, $fail failures\n";
