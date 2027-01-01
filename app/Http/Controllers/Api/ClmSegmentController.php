<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmSegment;
use App\Support\MasterBundleCache;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;

class ClmSegmentController extends Controller
{
    use \App\Http\Controllers\Concerns\ClmImportSheet;

    /** Sheet headers and API keys, lowercase. Both forms are accepted. */
    private const IMPORT_HEADERS = [
      'status' => 'status',
      'name' => 'name', 'segment name' => 'name',
      'regulatory_status' => 'regulatory_status', 'regulatory status' => 'regulatory_status',
      'buyer_consignee' => 'buyer_consignee', 'customer ≠ consignee' => 'buyer_consignee', 'customer != consignee' => 'buyer_consignee',
  ];

    use \App\Http\Controllers\Concerns\FiltersClmMasterList;

    private const USAGE_TABLES = [
        'clm_segment_rules', 'customers', 'consignees', 'clm_tnc_library',
        'vendors', 'products', 'master_vendor_directory', 'clm_agreement_library',
    ];

    private array $columnCache = [];

    private function schemaHas(string $table, ?string $column = null): bool
    {
        static $map = null;

        if ($map === null) {
            $map = [];
            try {
                /* The catalog lookup costs ~30ms a request; this shape only changes on migrate.
                   Run cache:clear after a migration that touches the usage tables. */
                $map = Cache::remember('clm:segments:usage-columns', now()->addHours(6), function () {
                    $out = [];
                    $rows = DB::table('information_schema.columns')
                        ->whereRaw('table_schema = current_schema()')
                        ->whereIn('table_name', self::USAGE_TABLES)
                        ->get(['table_name', 'column_name']);
                    foreach ($rows as $r) {
                        $out[$r->table_name][$r->column_name] = 1;
                    }
                    return $out;
                });
            } catch (\Throwable $e) {
                $map = [];
            }
        }

        $cols = $map[$table]
            ?? ($this->columnCache[$table] ??= array_flip(Schema::getColumnListing($table)));

        return $column === null ? $cols !== [] : isset($cols[$column]);
    }

    /** The list's scope, filters and search. The list and the export both use it. */
    private function listQuery(Request $request, $user): \Illuminate\Database\Eloquent\Builder
    {
        $q = ClmSegment::query()->with('creator:id,name')->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($q, $user, $request->integer('branch_id') ?: null);
        $this->filterClmStatus($q, $request);
        $this->filterClmCreatedBy($q, $request);
        $this->filterClmSortAndDates($q, $request);

        // Tabs on the Segment page: all (default), high, low.
        $tab = (string) $request->input('tab', 'all');
        if (in_array($tab, ['high', 'highly'], true)) {
            $q->where('regulatory_status', ClmSegment::REG_HIGHLY);
        } elseif (in_array($tab, ['low', 'less'], true)) {
            $q->where('regulatory_status', ClmSegment::REG_LESS);
        }

        $bc = $request->input('buyer_consignee');
        if ($bc === 'allowed') {
            $q->where('buyer_consignee', ClmSegment::BC_ALLOWED);
        } elseif ($bc === 'not_allowed') {
            $q->where(fn ($w) => $w->whereNull('buyer_consignee')->orWhere('buyer_consignee', '<>', ClmSegment::BC_ALLOWED));
        }
        if ($search = trim((string) ($request->input('q') ?? $request->input('search', ''))) ) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            /* The column holds highly / less; the screen shows High / Low Regulatory.
               Match the labels too, or "low regulatory" finds nothing. */
            $regHits = array_keys(array_filter(
                ClmSegment::REG_LABELS,
                fn ($label) => stripos($label, $search) !== false,
            ));
            $q->where(function ($w) use ($like, $regHits, $search) {
                $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)
                    ->orWhere('regulatory_status', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
                if ($regHits) $w->orWhereIn('regulatory_status', $regHits);
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        return $q;
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $this->clmValidateList($request);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.segment', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $q = $this->listQuery($request, $user);
        // Opt-in: leave out segments that already have a rule of this type (DCP popup only).
        if (in_array($ruled = (string) $request->input('exclude_ruled_for', ''), ['domestic', 'international'], true)) {
            $q->whereNotExists(function ($s) use ($ruled) {
                $s->selectRaw('1')->from('clm_segment_rules as r')
                    ->whereColumn('r.client_id', 'clm_segments.client_id')
                    ->where('r.document_type', $ruled)
                    ->where(fn ($w) => $w->whereColumn('r.segment_id', 'clm_segments.id')
                        ->orWhereColumn('r.segment_code', 'clm_segments.code'));
            });
        }
        // Pickers (lite=1, no per_page, or view=options) need every row, not the 10-row page.
        if ($request->input('view') === 'options' || ($request->boolean('lite') && !$request->filled('per_page'))) {
            $rows = $q->toBase()->get(['id', 'code', 'name', 'regulatory_status', 'status', 'buyer_consignee']);
            // Document types with a rule for each segment (active rules only), in one query for the page.
            $types = $rows->isEmpty() ? collect() : DB::table('clm_segment_rules')
                ->where('client_id', (int) $user->client_id)
                ->whereIn('segment_id', $rows->pluck('id'))
                ->where('status', 'active')
                ->select('segment_id', 'document_type')->distinct()->get()
                ->groupBy('segment_id')->map(fn ($g) => $g->pluck('document_type')->sort()->values()->all());
            $rows = $rows->map(fn ($r) => tap($r, fn ($x) => $x->rule_types = $types[$x->id] ?? []));
            return response()->json([
                'status' => true,
                'data'   => $rows->values(),
            ]);
        }
        $cq = (clone $q)->reorder()->toBase()->selectRaw(
            'COUNT(*) AS total_all,
             COUNT(*) FILTER (WHERE regulatory_status = ?) AS total_highly,
             COUNT(*) FILTER (WHERE regulatory_status = ?) AS total_less',
            [ClmSegment::REG_HIGHLY, ClmSegment::REG_LESS]
        );
        /* The tab chips aggregate the whole scope, which costs far more than the page itself.
           Keyed by the count SQL, so any filter change misses; any master write bumps the version. */
        $countKey = MasterBundleCache::scopeKey('clm:segments:counts', $user, $request->integer('branch_id') ?: null)
            . ':' . md5($cq->toSql() . '|' . json_encode($cq->getBindings()));
        $counts = MasterBundleCache::remember($countKey, now()->addMinutes(5), function () use ($cq) {
            $c = $cq->first();
            return ['all' => (int) $c->total_all, 'highly' => (int) $c->total_highly, 'less' => (int) $c->total_less];
        });

        if (in_array($reg = $request->input('regulatory_status'), ClmSegment::REG_VALUES, true)) {
            $q->where('regulatory_status', $reg);
        }

        $perPage = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : 10;
        $total   = $perPage ? ($reg !== null && in_array($reg, ClmSegment::REG_VALUES, true) ? $counts[$reg === ClmSegment::REG_HIGHLY ? 'highly' : 'less'] : $counts['all']) : null;
        $rows    = $perPage ? $q->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $q->get();

        if (!$request->boolean('lite')) {
            $usage = $this->usageLabels($rows);
            $rows->each(function ($r) use ($usage) {
                $labels = $usage[$r->id] ?? [];
                $r->in_use  = !empty($labels);
                $r->used_in = array_values($labels);
            });
        }

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
            'counts' => $counts,
            'next_code' => $request->query('next_code') === '0' ? null : $this->segmentCodes((int) $user->client_id)[0],
        ]);
    }

    private function usageLabels($rows): array
    {
        if ($rows->isEmpty()) return [];
        $cid = (int) ($rows->first()->client_id ?? 0);
        $ids    = $rows->pluck('id')->all();
        $names  = $rows->pluck('name')->all();
        $segsByName = [];
        foreach ($rows as $r) {
            $segsByName[$r->name][] = $r;
        }

        $map = [];
        $addById = function ($segId, $label) use (&$map, $ids) {
            $segId = (int) $segId;
            if (!in_array($segId, $ids, true)) return;
            if (!isset($map[$segId])) $map[$segId] = [];
            if (!in_array($label, $map[$segId], true)) $map[$segId][] = $label;
        };

        $addByName = function ($name, $refClientId, $refBranchId, $label, $scoped = true, ?string $tier = null) use (&$map, $segsByName) {
            foreach ($segsByName[$name] ?? [] as $seg) {
                if ($scoped && !self::referenceMayPointAt($seg, $refClientId, $refBranchId)) continue;
                if ($tier !== null && $tier !== '' && $seg->regulatory_status !== $tier) continue;
                $segId = (int) $seg->id;
                if (!isset($map[$segId])) $map[$segId] = [];
                if (!in_array($label, $map[$segId], true)) $map[$segId][] = $label;
            }
        };

        $g = DB::getQueryGrammar();
        $sel = fn (string $src, string $v, ?string $c = null, ?string $br = null, ?string $t = null) => [
            DB::raw("'" . $src . "' as src"),
            DB::raw('CAST(' . $g->wrap($v) . ' AS TEXT) as v'),
            DB::raw(($c === null ? 'NULL' : 'CAST(' . $g->wrap($c) . ' AS TEXT)') . ' as c'),
            DB::raw(($br === null ? 'NULL' : 'CAST(' . $g->wrap($br) . ' AS TEXT)') . ' as b'),
            DB::raw(($t === null ? 'NULL' : 'CAST(' . $g->wrap($t) . ' AS TEXT)') . ' as t'),
        ];
        $parts = [];
        $meta = [];

        if ($this->schemaHas('clm_segment_rules')) {
            $parts[] = DB::table('clm_segment_rules')->where('client_id', $cid)->whereIn('segment_id', $ids)->distinct()->select($sel('rules', 'segment_id'));
        }
        foreach ([
            ['customers', 'Customers', true],
            ['consignees', 'Consignees', true],
            ['clm_tnc_library', 'T&C Library', false],
        ] as [$table, $label, $softDeletes]) {
            if (!$this->schemaHas($table) || !$this->schemaHas($table, 'segment_ids')) continue;
            $q = DB::table($table)->whereNotNull('segment_ids');
            if ($softDeletes) $q->whereNull('deleted_at');
            /* Another tenant's row can never label this page's segments, so leave it in the DB
               instead of decoding its segment_ids in PHP. */
            if ($this->schemaHas($table, 'client_id')) {
                $q->where(fn ($w) => $w->whereNull('client_id')->orWhere('client_id', $cid));
            }
            $parts[] = $q->select($sel($table, 'segment_ids'));
            $meta[$table] = $label;
        }
        foreach ([['vendors', 'Vendors'], ['products', 'Products']] as [$table, $label]) {
            if ($this->schemaHas($table) && $this->schemaHas($table, 'segment_id')) {
                $parts[] = DB::table($table)->when($this->schemaHas($table, 'client_id'), fn ($q) => $q->where('client_id', $cid))->whereIn('segment_id', $ids)->distinct()->select($sel($table, 'segment_id'));
                $meta[$table] = $label;
            }
        }
        $strIds = array_map('strval', $ids);
        /* Every segment on the page is this client's: a reference from another client can never point at
           one (referenceMayPointAt), so those rows stay in the DB. The agreement library holds every
           tenant's rows (100k+ in a load test), and without this the name match scanned all of them. */
        $ownOnly = $cid > 0 && $rows->every(fn ($r) => $r->client_id !== null && (int) $r->client_id === $cid);
        $vdScoped = false;
        if ($this->schemaHas('master_vendor_directory') && $this->schemaHas('master_vendor_directory', 'segment_id')) {
            [$refCols, $vdScoped] = $this->referenceStampColumns('master_vendor_directory');
            $parts[] = DB::table('master_vendor_directory')
                ->when($ownOnly && $vdScoped, fn ($q) => $q->where('client_id', $cid))
                ->where(function ($q) use ($strIds, $names) {
                    $q->whereIn('segment_id', $strIds)->orWhereIn('segment_id', $names);
                })
                ->distinct()
                ->select($sel('master_vendor_directory', 'segment_id',
                    in_array('client_id', $refCols, true) ? 'client_id' : null,
                    in_array('branch_id', $refCols, true) ? 'branch_id' : null));
        }
        $agScoped = false;
        if ($this->schemaHas('clm_agreement_library') && $this->schemaHas('clm_agreement_library', 'segment')) {
            [$refCols, $agScoped] = $this->referenceStampColumns('clm_agreement_library');
            $parts[] = DB::table('clm_agreement_library')->whereIn('segment', $names)
                ->when($ownOnly && $agScoped, fn ($q) => $q->where('client_id', $cid))
                ->distinct()
                ->select($sel('clm_agreement_library', 'segment',
                    in_array('client_id', $refCols, true) ? 'client_id' : null,
                    in_array('branch_id', $refCols, true) ? 'branch_id' : null,
                    $this->schemaHas('clm_agreement_library', 'regulatory') ? 'regulatory' : null));
        }

        $bySrc = [];
        if ($parts) {
            $union = array_shift($parts);
            foreach ($parts as $part) $union->unionAll($part);
            foreach ($union->get() as $r) $bySrc[$r->src][] = $r;
        }

        foreach ($bySrc['rules'] ?? [] as $r) {
            $addById($r->v, 'Segment Rules');
        }
        foreach (['customers', 'consignees', 'clm_tnc_library'] as $table) {
            if (!isset($meta[$table])) continue;
            $seen = [];
            foreach ($bySrc[$table] ?? [] as $r) {
                $arr = json_decode((string) $r->v, true);
                if (!is_array($arr)) continue;
                foreach ($arr as $v) {
                    if (!is_int($v)) continue;
                    if (in_array($v, $ids, true)) $seen[$v] = true;
                }
            }
            foreach (array_keys($seen) as $sid) $addById($sid, $meta[$table]);
        }
        foreach (['vendors', 'products'] as $table) {
            if (!isset($meta[$table])) continue;
            foreach ($bySrc[$table] ?? [] as $r) $addById($r->v, $meta[$table]);
        }
        foreach ($bySrc['master_vendor_directory'] ?? [] as $r) {
            if (in_array((string) $r->v, $strIds, true)) $addById((int) $r->v, 'Vendor Directory');
            else $addByName($r->v, $r->c, $r->b, 'Vendor Directory', $vdScoped);
        }
        foreach ($bySrc['clm_agreement_library'] ?? [] as $r) {
            $addByName($r->v, $r->c, $r->b, 'Agreement Library', $agScoped, $r->t !== null ? strtolower(trim((string) $r->t)) : null);
        }

        return $map;
    }

    private function duplicateExists(int $clientId, ?int $branchId, string $name, ?int $exceptId = null): bool
    {
        return $this->clmNameScope(ClmSegment::class, $clientId, $branchId)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($name))])
            ->when($exceptId, fn ($w) => $w->where('id', '!=', $exceptId))
            ->exists();
    }

    private function duplicateMessage(string $name, string $regulatoryStatus): string
    {
        return "\"{$name}\" already exists. Each segment name can be used once.";
    }

    private function referenceStampColumns(string $table): array
    {
        $cols = [];
        $hasClient = $this->schemaHas($table, 'client_id');
        if ($hasClient) $cols[] = 'client_id';
        if ($this->schemaHas($table, 'branch_id')) $cols[] = 'branch_id';
        return [$cols, $hasClient];
    }

    private static function referenceMayPointAt($seg, $refClientId, $refBranchId): bool
    {
        $segClient = $seg->client_id === null ? null : (int) $seg->client_id;
        if ($segClient === null) return true;

        $refClient = $refClientId === null ? null : (int) $refClientId;
        if ($refClient !== $segClient) return false;

        $segBranch = $seg->branch_id === null ? null : (int) $seg->branch_id;
        if ($segBranch === null) return true;

        $refBranch = $refBranchId === null ? null : (int) $refBranchId;
        return $refBranch === null || $refBranch === $segBranch;
    }

    private function scopeToSegment($q, string $table, $seg): void
    {
        if (!$this->schemaHas($table, 'client_id') || $seg->client_id === null) return;
        $q->where('client_id', $seg->client_id);

        if (!$this->schemaHas($table, 'branch_id') || $seg->branch_id === null) return;
        $q->where(function ($w) use ($seg) {
            $w->where('branch_id', $seg->branch_id)->orWhereNull('branch_id');
        });
    }

    public function store(Request $request)
    {
        $user = $request->user();
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.segment', 'add')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);
        }

        $data = $request->validate([
            'name'              => 'required|string|max:255|regex:/^[^<>]*$/',
            'regulatory_status' => ['required', Rule::in(ClmSegment::REG_VALUES)],
            'buyer_consignee'   => ['required', Rule::in(ClmSegment::BC_VALUES)],
            'status'            => ['sometimes', Rule::in(ClmSegment::STATUSES)],
        ]);

        $name = trim($data['name']);
        $row = $this->clmCreateLocked((int) $user->client_id,
            function () use ($user, $name, $data, $saveBranch) {
                if ($this->duplicateExists((int) $user->client_id, $saveBranch, $name)) {
                    $msg = $this->duplicateMessage($name, $data['regulatory_status']);
                    return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
                }
                return null;
            },
            function () use ($user, $data, $saveBranch) {
                return ClmSegment::create([
                    'client_id'         => $user->client_id,
                    'branch_id'         => $saveBranch,
                    'code'              => $this->nextCode($user->client_id, $saveBranch),
                    'name'              => trim($data['name']),
                    'regulatory_status' => $data['regulatory_status'],
                    'buyer_consignee'   => $data['buyer_consignee'],
                    'status'            => $data['status'] ?? ClmSegment::STATUS_ACTIVE,
                    'created_by'        => $user->id,
                    'updated_by'        => $user->id,
                ]);
            });
        if ($row instanceof \Illuminate\Http\JsonResponse) return $row;
        MasterBundleCache::bump();

        return response()->json(['status' => true, 'data' => $row], 201);
    }

    /** Bulk import: rows = [{row, name, regulatory_status, buyer_consignee}]. */
    public function import(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.segment', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        if ($early = $this->prepareImportRows($request, self::IMPORT_HEADERS)) return $early;

        $request->validate($this->importRowsRule(), $this->importRowsMessages());
        @set_time_limit(300);

        // Only the names in this file are checked, not every row of the master.
        $fileNames = collect(array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)))
            ->map(fn ($r) => mb_strtolower(trim((string) (is_array($r) ? ($r['name'] ?? '') : ''))))->unique()->filter()->values()->all();
        $existing = $this->clmNameScope(ClmSegment::class, (int) $user->client_id, $user->branch_id ?: null)->whereIn(DB::raw('LOWER(TRIM(name))'), $fileNames);
        $seen = [];
        $key  = fn ($name) => mb_strtolower(trim((string) $name));
        foreach ($existing->get(['name']) as $e) $seen[$key($e->name)] = true;

        $regMap = ['high' => ClmSegment::REG_HIGHLY, 'highly' => ClmSegment::REG_HIGHLY, 'high regulatory' => ClmSegment::REG_HIGHLY,
                   'low' => ClmSegment::REG_LESS, 'less' => ClmSegment::REG_LESS, 'low regulatory' => ClmSegment::REG_LESS];
        $bcMap  = ['allowed' => ClmSegment::BC_ALLOWED, 'yes' => ClmSegment::BC_ALLOWED,
                   'not allowed' => ClmSegment::BC_NOT_ALLOWED, 'not_allowed' => ClmSegment::BC_NOT_ALLOWED, 'no' => ClmSegment::BC_NOT_ALLOWED];

        $imported = [];
        $failed   = [];
        $valid    = [];

        foreach (array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)) as $i => $r) {
            $get    = fn ($k) => is_array($r) ? trim((string) ($r[$k] ?? '')) : '';
            $rowNo  = (int) (is_array($r) && isset($r['row']) ? $r['row'] : $i + 2);
            $name   = $get('name');
            $reg    = $regMap[mb_strtolower($get('regulatory_status'))] ?? null;
            $bc     = $bcMap[mb_strtolower($get('buyer_consignee'))] ?? null;

            $st = $this->importStatus(is_array($r) ? ($r['status'] ?? '') : '');

            $reason = null;
            if ($name === '')                            $reason = 'Segment name is required';
            elseif (mb_strlen($name) > 255)              $reason = 'Segment name exceeds 255 characters';
            elseif ($reg === null)                       $reason = 'Regulatory status must be High or Low';
            elseif ($bc === null)                        $reason = 'Customer ≠ Consignee must be Allowed or Not Allowed';
            elseif (isset($seen[$key($name)]))     $reason = 'A segment with this name already exists';

            if ($reason === null && $st === null) $reason = 'Status must be Active or Inactive';

            if ($reason) {
                $failed[] = ['row' => $rowNo, 'name' => $name, 'reason' => $reason];
                continue;
            }

            $seen[$key($name)] = true;
            $valid[] = ['status' => $st, 'row' => $rowNo, 'name' => $name, 'regulatory_status' => $reg, 'buyer_consignee' => $bc];
        }

        if ($request->boolean('dry_run')) {

            return response()->json(['status' => true, 'dry_run' => true, 'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)], 'failed' => $failed, 'preview' => array_slice($valid, 0, 20)]);

        }

                if ($request->attributes->get('clm_file_import') && $failed && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => count($failed) . ' of ' . count($request->input('rows', [])) . ' rows have errors. Nothing was saved. Fix the rows and upload again, or send skip_invalid=1 to save only the valid rows.',
                'errors'  => ['rows' => ['Nothing was saved.']],
                'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)],
                'failed'  => $failed,
            ], 422);
        }


        if ($valid) {
            try {
                DB::transaction(function () use ($user, $valid, &$imported) {
                    DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
                    $codes = $this->segmentCodes((int) $user->client_id, count($valid));

                    $now = now();
                    foreach (array_chunk($valid, 500) as $chunk) {
                        $insert = [];
                        foreach ($chunk as $v) {
                            $code = array_shift($codes);
                            $insert[] = [
                                'client_id'         => $user->client_id,
                                'branch_id'         => $user->branch_id,
                                'code'              => $code,
                                'name'              => $v['name'],
                                'regulatory_status' => $v['regulatory_status'],
                                'buyer_consignee'   => $v['buyer_consignee'],
                                'status'            => $v['status'],
                                'created_by'        => $user->id,
                                'updated_by'        => $user->id,
                                'created_at'        => $now,
                                'updated_at'        => $now,
                            ];
                            $imported[] = ['row' => $v['row'], 'code' => $code, 'name' => $v['name']];
                        }
                        ClmSegment::insert($insert);
                    }
                });
                MasterBundleCache::bump();
            } catch (\Throwable $e) {
                report($e);
                $imported = [];
                foreach ($valid as $v) {
                    $failed[] = $v + ['reason' => 'Could not save — import rolled back'];
                }
            }
        }

        return response()->json(['status' => true, 'imported' => $imported, 'failed' => $failed]);
    }

    /** One reply with every filter in the popup and its count, over the list's scope. */
    public function filterOptions(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.segment', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $base = ClmSegment::query();
        MasterVisibility::applyReadScope($base, $user, $request->integer('branch_id') ?: null);
        $resp = ['status' => true] + $this->clmCached('opt:seg:' . $user->id . ':' . (int) $request->integer('branch_id'), (int) $user->client_id, fn () => $this->clmFilterOptions($base, ['regulatory_status' => ['highly' => 'High Regulatory', 'less' => 'Low Regulatory'], 'buyer_consignee' => ['allowed' => 'Customer ≠ Consignee allowed', 'not_allowed' => 'Not allowed']], null, (int) $user->client_id));
        $resp['quick_filters'] = [
            ['key' => 'regulatory_status', 'value' => 'highly', 'label' => 'High Regulatory', 'description' => 'High regulatory segments'],
            ['key' => 'regulatory_status', 'value' => 'less', 'label' => 'Low Regulatory', 'description' => 'Low regulatory segments'],
            ['key' => 'buyer_consignee', 'value' => 'allowed', 'label' => 'Consignee Can Differ', 'description' => 'Customer ≠ Consignee allowed'],
            ['key' => 'status', 'value' => 'inactive', 'label' => 'Inactive Segments', 'description' => 'Switched-off segments'],
        ];
        return response()->json($resp);
    }

    /** Excel sample sheet for this master's import (headers and one example row). */
    public function importTemplate(Request $request)
    {
        if (!$request->user()) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($request->user(), 'clm.segment', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return $this->clmTemplateWithExisting(\App\Support\ClmImportTemplate::spec('segments'), $request->user(), \App\Models\ClmSegment::class, ['Segment Code', 'Segment Name', 'Regulatory Status', 'Customer ≠ Consignee', 'Status'], function ($r) {
            return [$r->code, $r->name, $r->regulatory_status === 'highly' ? 'High Regulatory' : 'Low Regulatory', $r->buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed', ucfirst((string) $r->status)];
        });
    }

    /** Export the list (same filters and branch scope), as .xlsx or .csv. */
    public function export(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.segment', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $request->query->remove('per_page');
        $request->query->remove('page');
        $rows = $this->clmExportFromQuery($this->listQuery($request, $user), ['code', 'name', 'regulatory_status', 'buyer_consignee', 'status']);
        $reg = ['highly' => 'High Regulatory', 'less' => 'Low Regulatory'];
        $bc  = ['allowed' => 'Allowed', 'not_allowed' => 'Not Allowed'];
        $out = array_map(fn ($r) => [
            $r['code'], $r['name'], $reg[$r['regulatory_status']] ?? $r['regulatory_status'],
            $bc[$r['buyer_consignee']] ?? $r['buyer_consignee'], ucfirst((string) $r['status']),
        ], $rows);
        return $this->clmExportFile((string) $request->input('format', 'xlsx'), 'CLM_Segments', ['Segment Code', 'Segment Name', 'Regulatory Status', 'Customer ≠ Consignee', 'Status'], $out);
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmSegment::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'edit', 'clm.segment')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $data = $request->validate([
            'name'              => 'sometimes|required|string|max:255|regex:/^[^<>]*$/',
            'regulatory_status' => ['sometimes', 'required', Rule::in(ClmSegment::REG_VALUES)],
            'buyer_consignee'   => ['sometimes', 'required', Rule::in(ClmSegment::BC_VALUES)],
            'status'            => ['sometimes', Rule::in(ClmSegment::STATUSES)],
        ]);

        if (isset($data['name'])) $data['name'] = trim($data['name']);

        $usedIn = $this->usageLabels(collect([$row]))[$row->id] ?? [];

        if (isset($data['name']) && $data['name'] !== (string) $row->name && !empty($usedIn)) {
            $msg = 'This segment is in use by ' . implode(', ', $usedIn) . " — its name can't be changed.";
            return response()->json([
                'status'  => false,
                'message' => $msg,
                'errors'  => ['name' => [$msg]],
            ], 409);
        }

        if (
            isset($data['regulatory_status'])
            && $data['regulatory_status'] !== $row->regulatory_status
            && !empty($usedIn)
        ) {
            $msg = 'This segment is in use by ' . implode(', ', $usedIn) . " — its regulatory status can't be changed.";
            return response()->json([
                'status'  => false,
                'message' => $msg,
                'errors'  => ['regulatory_status' => [$msg]],
            ], 409);
        }

            if (
            isset($data['buyer_consignee'])
            && $data['buyer_consignee'] !== $row->buyer_consignee
            && !empty($usedIn)
        ) {
            $msg = 'This segment is in use by ' . implode(', ', $usedIn) . " — its customer ≠ consignee setting can't be changed.";
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['buyer_consignee' => [$msg]]], 409);
        }

        if (isset($data['name']) || isset($data['regulatory_status'])) {
        $finalName = $data['name'] ?? (string) $row->name;
            $finalReg  = $data['regulatory_status'] ?? (string) $row->regulatory_status;
            if ($this->duplicateExists((int) $row->client_id, $row->branch_id ?: null, $finalName, (int) $row->id)) {
                $msg = $this->duplicateMessage($finalName, $finalReg);
                return response()->json([
                    'status'  => false,
                    'message' => $msg,
                    'errors'  => ['name' => [$msg]],
                ], 422);
            }
        }

        $oldName = (string) $row->name;

        $data['updated_by'] = $user->id;
        DB::transaction(function () use ($row, $data, $oldName) {
            $row->update($data);
            if (isset($data['name']) && $oldName !== '' && strcasecmp($oldName, (string) $row->name) !== 0) {
                $this->cascadeSegmentRename((int) $row->id, $row->client_id, $oldName, (string) $row->name);
            }
        });

        MasterBundleCache::bump();

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    private function cascadeSegmentRename(int $segmentId, $clientId, string $old, string $new): void
    {
        // Agreement / Trade Document libraries match by segment id, so a rename
        // no longer detaches them. Only the display text is brought up to date:
        // the old name becomes the new one on rows linked to this segment id,
        // and stays as well if another linked segment still carries it. The ids
        // are not touched (DB::table, so the model save hook does not run).
        foreach (['clm_agreement_library', 'clm_trade_doc_library'] as $lib) {
            if (!$this->schemaHas($lib, 'segment_ids')) continue;
            $rows = DB::table($lib)->where('client_id', $clientId)
                ->whereRaw('segment_ids::jsonb @> ?::jsonb', [json_encode([$segmentId])])
                ->get(['id', 'segment', 'segment_ids']);
            foreach ($rows as $r) {
                $ids = array_values(array_filter(array_map('intval', (array) json_decode((string) $r->segment_ids, true))));
                $otherOld = DB::table('clm_segments')
                    ->whereIn('id', array_diff($ids, [$segmentId]) ?: [0])
                    ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($old))])
                    ->exists();
                $parts = [];
                foreach (array_map('trim', explode(',', (string) $r->segment)) as $p) {
                    if ($p === '') continue;
                    if (strcasecmp($p, trim($old)) === 0) {
                        $parts[] = $new;
                        if ($otherOld) $parts[] = $p;
                    } else {
                        $parts[] = $p;
                    }
                }
                $text = implode(', ', array_values(array_unique($parts)));
                if ($text !== (string) $r->segment) {
                    DB::table($lib)->where('id', $r->id)->update(['segment' => $text]);
                }
            }
        }

        if ($this->schemaHas('clm_tnc_library', 'segment_ids')) {
            foreach (DB::table('clm_tnc_library')->whereJsonContains('segment_ids', $segmentId)->get(['id', 'segment_ids']) as $r) {
                $names = \App\Support\SegmentGuard::namesFor(json_decode((string) $r->segment_ids, true) ?: []);
                if ($names !== '') DB::table('clm_tnc_library')->where('id', $r->id)->update(['segment' => $names]);
            }
        }
        foreach (['customers', 'consignees'] as $table) {
            if (!$this->schemaHas($table, 'segment')) continue;
            if ($this->schemaHas($table, 'segment_ids')) {
                foreach (DB::table($table)->whereNull('deleted_at')->whereJsonContains('segment_ids', $segmentId)->get(['id', 'segment_ids']) as $r) {
                    $names = \App\Support\SegmentGuard::namesFor(json_decode((string) $r->segment_ids, true) ?: []);
                    DB::table($table)->where('id', $r->id)->update(['segment' => $names !== '' ? $names : null]);
                }
                continue;
            }
            $q = DB::table($table)
                ->where('client_id', $clientId)
                ->whereNull('deleted_at')
                ->whereNotNull('segment')
                ->where('segment', 'ilike', '%' . $old . '%');

            foreach ($q->get(['id', 'segment']) as $r) {
                $parts = array_map('trim', explode(',', (string) $r->segment));
                $changed = false;
                foreach ($parts as $i => $p) {
                    if ($p !== '' && strcasecmp($p, $old) === 0) {
                        $parts[$i] = $new;
                        $changed = true;
                    }
                }
                if ($changed) {
                    DB::table($table)->where('id', $r->id)
                        ->update(['segment' => implode(', ', array_filter($parts, fn($p) => $p !== ''))]);
                }
            }
        }
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmSegment::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'delete', 'clm.segment')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $usedIn = [];
        if (
            $this->schemaHas('clm_segment_rules')
            && DB::table('clm_segment_rules')->where('segment_id', $row->id)->exists()
        ) {
            $usedIn[] = 'Segment Rules';
        }
        if (
            $this->schemaHas('vendors')
            && $this->schemaHas('vendors', 'segment_id')
            && DB::table('vendors')->where('segment_id', $row->id)->exists()
        ) {
            $usedIn[] = 'Vendors';
        }
        if (
            $this->schemaHas('products')
            && $this->schemaHas('products', 'segment_id')
            && DB::table('products')->where('segment_id', $row->id)->exists()
        ) {
            $usedIn[] = 'Products';
        }
        foreach ([['customers', 'Customers'], ['consignees', 'Consignees']] as [$table, $label]) {
            if (
                $this->schemaHas($table, 'segment_ids')
                && DB::table($table)->whereNull('deleted_at')->whereJsonContains('segment_ids', (int) $row->id)->exists()
            ) {
                $usedIn[] = $label;
            }
        }
        if (
            $this->schemaHas('master_vendor_directory')
            && $this->schemaHas('master_vendor_directory', 'segment_id')
            && DB::table('master_vendor_directory')
            ->where(function ($q) use ($row) {
                $q->where('segment_id', (string) $row->id)
                    ->orWhere(function ($w) use ($row) {
                        $w->where('segment_id', $row->name);
                        $this->scopeToSegment($w, 'master_vendor_directory', $row);
                    });
            })
            ->exists()
        ) {
            $usedIn[] = 'Vendor Directory';
        }
        if ($this->schemaHas('clm_tnc_library', 'segment_ids')
            && DB::table('clm_tnc_library')->whereJsonContains('segment_ids', (int) $row->id)->exists()) {
            $usedIn[] = 'T&C Library';
        }

        $nameStringTables = [
            ['table' => 'clm_agreement_library',  'col' => 'segment', 'label' => 'Agreement Library'],
        ];
        $sharesNameWithSibling = ClmSegment::query()
            ->where('client_id', $row->client_id)
            ->whereKeyNot($row->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower(trim((string) $row->name))])
            ->exists();

        if (!$sharesNameWithSibling) {
            foreach ($nameStringTables as $t) {
                if (!$this->schemaHas($t['table']) || !$this->schemaHas($t['table'], $t['col'])) continue;
                $q = DB::table($t['table'])->where($t['col'], $row->name);
                $this->scopeToSegment($q, $t['table'], $row);
                if ($q->exists()) $usedIn[] = $t['label'];
            }
        }

        if (!empty($usedIn)) {
            return response()->json([
                'status'  => false,
                'message' => 'This segment is in use by ' . implode(', ', $usedIn) . '. Remove or reassign those records before deleting.',
                'used_in' => $usedIn,
            ], 409);
        }

        $row->delete();

        MasterBundleCache::bump();

        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private function nextCode(int $clientId, ?int $branchId): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        return $this->segmentCodes($clientId)[0];
    }

    /**
     * The next $count free SG codes, numbered across the whole client: a client admin lists every
     * branch's segments, so a number reused by a branch would show twice in their list.
     */
    private function segmentCodes(int $clientId, int $count = 1): array
    {
        $maxN  = 0;
        $taken = [];
        foreach (ClmSegment::where('client_id', $clientId)->pluck('code') as $c) {
            if (preg_match('/^SG?-(\d+)$/', (string) $c, $m) && (int) $m[1] > $maxN) $maxN = (int) $m[1];
            $taken[(string) $c] = true;
        }
        $out = [];
        $n = $maxN;
        while (count($out) < max(1, $count)) {
            do {
                $n++;
                $code = sprintf('SG-%03d', $n);
            } while (isset($taken[$code]));
            $taken[$code] = true;
            $out[] = $code;
        }
        return $out;
    }
}
