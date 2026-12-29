<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmAuthority;
use App\Models\ClmDdDocument;
use App\Models\ClmKycDocument;
use App\Models\ClmQcDocument;
use App\Models\ClmSegment;
use App\Models\ClmSegmentRule;
use App\Models\ClmTradeLicense;
use App\Support\MasterBundleCache;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use App\Support\SegmentGuard;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class ClmSegmentRuleController extends Controller
{
    /* The DCP sits under the Segment master, so it is gated on the same module. */
    private const MODULE = 'clm.segment';

    private function denied($user, string $action)
    {
        if ($msg = ClmMasterAccess::accessDenial($user, self::MODULE, $action)) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return null;
    }

    /* A route id arrives as a string; a non-numeric one reached the bigint column
       and surfaced as a 500 rather than a 404. */
    private function intId($id): int
    {
        if (!is_numeric($id) || (string) (int) $id !== (string) $id || (int) $id < 1) abort(404);
        return (int) $id;
    }

    public function index(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'counts' => ['all' => 0, 'highly' => 0, 'less' => 0]]);
        }
        $request->validate([
            'status' => 'nullable|in:active,inactive', 'page' => 'nullable|integer|min:1',
            'sort' => 'nullable|in:newest,oldest,code_asc,code_desc',
            'created_from' => 'nullable|date_format:Y-m-d', 'created_to' => 'nullable|date_format:Y-m-d',
        ]);
        $query = ClmSegmentRule::query();
        $sort = (string) $request->input('sort', 'newest');
        if (str_starts_with($sort, 'code')) {
            $query->orderBy('rule_code', str_ends_with($sort, 'desc') ? 'desc' : 'asc');
        }
        $query->orderBy('id', $sort === 'oldest' ? 'asc' : 'desc');   // id breaks ties so pages are stable
        if ($from = $request->input('created_from')) $query->whereDate('created_at', '>=', $from);
        if ($to = $request->input('created_to')) $query->whereDate('created_at', '<=', $to);
        MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);

        if (in_array($status = (string) $request->input('status', ''), ['active', 'inactive'], true)) {
            $query->whereRaw("LOWER(TRIM(COALESCE(status, 'active'))) = ?", [$status]);
        }
        // Exact match for the popup's "is there already a rule for this segment" check; a list of codes
        // (the multi-select filter) matches any of them.
        if ($request->filled('segment_code')) {
            $codes = array_values(array_filter(array_map(
                fn ($c) => is_scalar($c) ? trim((string) $c) : '',
                (array) $request->input('segment_code'),
            ), fn ($c) => $c !== ''));
            if ($codes) {
                count($codes) === 1 ? $query->where('segment_code', $codes[0]) : $query->whereIn('segment_code', $codes);
            }
        }
        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            /* doc_selections is searched as text so a document code still finds its rule
               even though the list no longer carries the selections. */
            /* The column holds highly / less; the list shows High / Low Regulatory: match the labels too (as the Segment list does). */
            $regHits = array_keys(array_filter(
                \App\Models\ClmSegment::REG_LABELS,
                fn ($label) => stripos($label, $search) !== false,
            ));
            $query->where(function ($w) use ($like, $search, $regHits) {
                $w->where('segment_code', 'ilike', $like)->orWhere('rule_code', 'ilike', $like)
                    ->orWhere('document_type', 'ilike', $like)
                    ->when($regHits, fn ($x) => $x->orWhereIn('regulatory_status', $regHits))
                    ->orWhereRaw('CAST(doc_selections AS TEXT) ilike ?', [$like])
                    ->orWhereRaw('CAST(auths_json AS TEXT) ilike ?', [$like])
                    ->orWhereRaw('segment_id IN (SELECT id FROM clm_segments WHERE name ilike ?)', [$like]);
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        // Tab counts ignore the document_type and regulatory_status filters; the list itself does not.
        $typeBase = clone $query;
        if (in_array($docType = (string) $request->input('document_type', ''), ClmSegmentRule::DOC_TYPE_VALUES, true)) {
            $query->where('document_type', $docType);
        }
        $typeKey = MasterBundleCache::scopeKey('clm:segment-rules:type-counts', $user, $request->integer('branch_id') ?: null)
            . ':' . md5($typeBase->toSql() . '|' . json_encode($typeBase->getBindings()));
        $typeCounts = MasterBundleCache::remember($typeKey, now()->addMinutes(5), function () use ($typeBase) {
            $out = [];
            foreach (ClmSegmentRule::DOC_TYPE_VALUES as $dt) $out[$dt] = ['all' => 0, 'highly' => 0, 'less' => 0];
            $grouped = (clone $typeBase)->reorder()->toBase()
                ->selectRaw('document_type, regulatory_status, COUNT(*) AS n')
                ->groupBy('document_type', 'regulatory_status')->get();
            foreach ($grouped as $g) {
                if (!isset($out[$g->document_type])) continue;
                $out[$g->document_type]['all'] += (int) $g->n;
                if (in_array($g->regulatory_status, ClmSegmentRule::REG_VALUES, true)) {
                    $out[$g->document_type][$g->regulatory_status] += (int) $g->n;
                }
            }
            return $out;
        });

        $cq = (clone $query)->reorder()->toBase()->selectRaw(
            'COUNT(*) AS total_all,
             COUNT(*) FILTER (WHERE regulatory_status = ?) AS total_highly,
             COUNT(*) FILTER (WHERE regulatory_status = ?) AS total_less',
            [ClmSegmentRule::REG_HIGHLY, ClmSegmentRule::REG_LESS]
        );
        /* Same treatment the Segment list has: keyed by the count SQL, so a changed
           filter misses by itself, and every rule write bumps the version. */
        $countKey = MasterBundleCache::scopeKey('clm:segment-rules:counts', $user, $request->integer('branch_id') ?: null)
            . ':' . md5($cq->toSql() . '|' . json_encode($cq->getBindings()));
        $counts = MasterBundleCache::remember($countKey, now()->addMinutes(5), function () use ($cq) {
            $c = $cq->first();
            return ['all' => (int) $c->total_all, 'highly' => (int) $c->total_highly, 'less' => (int) $c->total_less];
        });

        if (in_array($reg = (string) $request->input('regulatory_status', ''), ClmSegmentRule::REG_VALUES, true)) {
            $query->where('regulatory_status', $reg);
        }

        // Customer ≠ Consignee: the tile counts ignore their own filter; the list applies it.
        $ccBase = clone $query;
        if (in_array($cc = (string) $request->input('buyer_consignee', ''), ['allowed', 'not_allowed'], true)) {
            $query->whereRaw('segment_id IN (SELECT id FROM clm_segments WHERE buyer_consignee = ?)', [$cc]);
        }
        $ccKey = MasterBundleCache::scopeKey('clm:segment-rules:cc-counts', $user, $request->integer('branch_id') ?: null)
            . ':' . md5($ccBase->toSql() . '|' . json_encode($ccBase->getBindings()));
        $ccCounts = MasterBundleCache::remember($ccKey, now()->addMinutes(5), function () use ($ccBase) {
            $out = ['allowed' => 0, 'not_allowed' => 0];
            $ccExpr = '(SELECT s.buyer_consignee FROM clm_segments s WHERE s.id = clm_segment_rules.segment_id)';
            $grouped = (clone $ccBase)->reorder()->toBase()
                ->selectRaw("{$ccExpr} AS cc, COUNT(*) AS n")
                ->groupByRaw($ccExpr)->get();
            foreach ($grouped as $g) {
                if (isset($out[$g->cc])) $out[$g->cc] += (int) $g->n;
            }
            return $out;
        });

        if ($request->filled('per_page')) $request->validate(['per_page' => 'integer|min:1|max:200']);
        $perPage = $request->filled('per_page') ? min(200, (int) $request->input('per_page')) : null;
        // The pre-filter counts cannot see the Customer ≠ Consignee filter, so count the filtered query itself.
        $ccFiltered = in_array($cc, ['allowed', 'not_allowed'], true);
        $total   = $perPage
            ? ($ccFiltered
                ? (int) (clone $query)->reorder()->toBase()->count()
                : ($reg !== '' && in_array($reg, ClmSegmentRule::REG_VALUES, true)
                    ? $counts[$reg === ClmSegmentRule::REG_HIGHLY ? 'highly' : 'less'] : $counts['all']))
            : null;
        // Segment name and Customer ≠ Consignee come from the segment row, so no per-row lookup is needed.
        $query->select('clm_segment_rules.*')->addSelect([
            'segment_name' => \Illuminate\Support\Facades\DB::table('clm_segments')->select('name')
                ->whereColumn('clm_segments.id', 'clm_segment_rules.segment_id')->limit(1),
            'segment_buyer_consignee' => \Illuminate\Support\Facades\DB::table('clm_segments')->select('buyer_consignee')
                ->whereColumn('clm_segments.id', 'clm_segment_rules.segment_id')->limit(1),
        ]);
        $rows = $perPage ? $query->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $query->get();

        /* The list prints how many documents are picked per category, not which ones.
           doc_selections is ~half of each row, so it is dropped once the caller is paged. */
        $lite = $perPage !== null || $request->boolean('lite');
        $rows->each(function ($r) use ($lite) {
            $sel = is_array($r->doc_selections) ? $r->doc_selections : [];
            $r->setAttribute('doc_counts', array_map(
                fn ($docs) => is_array($docs) ? count(array_filter($docs)) : 0,
                $sel,
            ));
            // Mandatory ('M') picks per category; doc_counts above still counts every pick.
            $r->setAttribute('mandatory_counts', array_map(
                fn ($docs) => is_array($docs) ? count(array_filter($docs, fn ($v) => $v === 'M')) : 0,
                $sel,
            ));
            if ($lite) $r->makeHidden('doc_selections');
        });

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
            'counts' => $counts,
            'type_counts' => $typeCounts,
            'cc_counts' => $ccCounts,
        ]);
    }

    public function bootstrap(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $cid = $user->client_id;

        $branchId = $request->integer('branch_id') ?: null;
        $load = function (string $modelClass) use ($cid, $user, $branchId) {
            if (!$cid) return collect();
            $q = $modelClass::query()->orderBy('id');
            MasterVisibility::applyReadScope($q, $user, $branchId);
            return $q->get();
        };

        $segments    = $load(ClmSegment::class);
        // The DCP page and its KYC / DD / TL / QC pickers read only id, code and name: the full rows
        // (description, audit columns) made this response ~3.7 MB for 10k authorities.
        $authorities = $cid ? ClmAuthority::query()->orderBy('id')
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $user, $branchId))
            ->toBase()->get(['id', 'code', 'name', 'status']) : collect();
        $kyc         = $load(ClmKycDocument::class);
        $dd          = $load(ClmDdDocument::class);
        $tl          = $load(ClmTradeLicense::class);
        $qc          = $load(ClmQcDocument::class);

        $authMap = ClmAuthority::idNameMap($cid);
        $kyc->each(function ($r) use ($authMap) {
            $r->authority_list = ClmAuthority::displayNamesList($r->authority, $authMap);
            $r->authority      = ClmAuthority::displayNames($r->authority, $authMap);
        });
        $dd->each(function ($r) use ($authMap) {
            $r->authority_list = ClmAuthority::displayNamesList($r->authority, $authMap);
            $r->authority      = ClmAuthority::displayNames($r->authority, $authMap);
        });
        $tl->each(function ($r) use ($authMap) {
            $r->authority_list = ClmAuthority::displayNamesList($r->authority, $authMap);
            $r->authority      = ClmAuthority::displayNames($r->authority, $authMap);
        });
        $qc->each(function ($r) use ($authMap) {
            $r->authority_list = ClmAuthority::displayNamesList($r->issued_by, $authMap);
            $r->issued_by      = ClmAuthority::displayNames($r->issued_by, $authMap);
        });

        return response()->json([
            'status' => true,
            'data'   => [
                'segments'    => $segments,
                'authorities' => $authorities,
                'kyc'         => $kyc,
                'dd'          => $dd,
                'tl'          => $tl,
                'qc'          => $qc,
            ],
        ]);
    }

    /* A rule follows its segment's branch, not the branch of whoever saves it. Segment codes repeat
       across branches, so the user's own branch is preferred over a client-level copy. */
    private function resolveSegment($user, string $segmentCode, ?int $branch = null): ?ClmSegment
    {
        $q = ClmSegment::where('code', $segmentCode);
        MasterVisibility::applyReadScope($q, $user, $branch ?? ($user->branch_id ?: null));
        return $q->orderByRaw('CASE WHEN branch_id IS NULL THEN 1 ELSE 0 END')->first(['id', 'branch_id']);
    }

    private function segmentStatusMismatch($user, array $data, ?int $branch = null): ?\Illuminate\Http\JsonResponse
    {
        $q = ClmSegment::where('code', $data['segment_code']);
        MasterVisibility::applyReadScope($q, $user, $branch ?? ($user->branch_id ?: null));
        $segment = $q->first(['name', 'regulatory_status']);
        if (!$segment) {
            $msg = "Segment {$data['segment_code']} was not found in your branch. Pick a segment from the list.";
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['segment_code' => [$msg]]], 422);
        }
        if ($segment->regulatory_status !== $data['regulatory_status']) {
            $label = $segment->regulatory_status === ClmSegment::REG_HIGHLY ? 'Highly Regulated' : 'Less Regulated';
            $msg = "{$segment->name} ({$data['segment_code']}) is {$label} — the rule's regulatory status must match the segment.";
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['regulatory_status' => [$msg]]], 422);
        }
        return null;
    }

    /** Authority ids the four document masters point at, so the name map loads only those rows. */
    private function referencedAuthorityIds(int $cid): array
    {
        // The four catalogues' authority values in one UNION (was one round trip each); each part
        // keeps its model's own scopes, as the separate queries did.
        $union = null;
        foreach ([[ClmKycDocument::class, 'authority'], [ClmDdDocument::class, 'authority'],
                  [ClmTradeLicense::class, 'authority'], [ClmQcDocument::class, 'issued_by']] as [$cls, $col]) {
            $part = $cls::query()->where('client_id', $cid)->whereNotNull($col)->select("{$col} as v")->toBase();
            $union = $union ? $union->union($part) : $part;
        }
        $values = $union->pluck('v')->all();
        return array_values(array_filter(ClmAuthority::idsReferencedIn($values), fn ($t) => ctype_digit((string) $t)));
    }

    /** One rule with its doc_selections, for the edit form. */
    public function show(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $lookup = ClmSegmentRule::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        return response()->json(['status' => true, 'data' => $lookup->firstOrFail()]);
    }

    public function store(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $this->validatePayload($request);

        $existingQuery = ClmSegmentRule::query()
            ->where('segment_code', $data['segment_code'])
            ->where('document_type', $data['document_type']);
        MasterVisibility::applyReadScope($existingQuery, $user, $saveBranch);
        $existing = $existingQuery->first();
        if ($existing) {
            $typeLabel = ucfirst($data['document_type']);
            return response()->json([
                'status'   => false,
                'message'  => "A {$typeLabel} rule already exists for segment {$data['segment_code']} ({$existing->rule_code}). Edit the existing rule instead.",
                'existing' => $existing,
            ], 409);
        }

        if ($bad = $this->segmentStatusMismatch($user, $data, $saveBranch)) return $bad;

        $row = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();

            /* Look again inside the lock: parallel creates all passed the check above and
               each inserted, leaving several rules for one segment and document type. */
            $again = ClmSegmentRule::query()
                ->where('segment_code', $data['segment_code'])
                ->where('document_type', $data['document_type']);
            MasterVisibility::applyReadScope($again, $user, $saveBranch);
            if ($dup = $again->first()) {
                throw new HttpResponseException(response()->json([
                    'status'   => false,
                    'message'  => ucfirst($data['document_type']) . " rule already exists for segment {$data['segment_code']} ({$dup->rule_code}). Edit the existing rule instead.",
                    'existing' => $dup,
                ], 409));
            }
            $code = $this->nextRuleCode($user->client_id);

            $segment = $this->resolveSegment($user, $data['segment_code'], $saveBranch);

            [$mand, $opt] = $this->countSelections($data['doc_selections']);

            return ClmSegmentRule::create([
                'client_id'         => $user->client_id,
                'branch_id'         => $segment?->branch_id,
                'segment_id'        => $segment?->id,
                'segment_code'      => $data['segment_code'],
                'rule_code'         => $code,
                'regulatory_status' => $data['regulatory_status'],
                'document_type'     => $data['document_type'],
                'auths_json'        => $this->authoritiesFromSelections($user->client_id, $saveBranch, $data['doc_selections']),
                'doc_selections'    => $data['doc_selections'],
                'mandatory_count'   => $mand,
                'optional_count'    => $opt,
                'created_by'        => $user->id,
                'updated_by'        => $user->id,
            ]);
        });

        MasterBundleCache::bump();

        return response()->json(['status' => true, 'data' => $row], 201);
    }

    public function update(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $lookup = ClmSegmentRule::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        // Disable / enable only: a status change is direct, with no payload or clash checks.
        /* Any other key in the body - branch_id from the interceptor, for instance - used to
           push this through the full-payload path and fail with "segment code required". */
        if ($request->has('status')
            && !$request->hasAny(['segment_code', 'regulatory_status', 'document_type', 'auths', 'doc_selections'])) {
            $request->validate(['status' => 'required|in:active,inactive']);
            $row->update(['status' => $request->input('status'), 'updated_by' => $user->id]);
            MasterBundleCache::bump();   // counts are cached; a disabled rule must drop out of them now
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        $data = $this->validatePayload($request);
        if ($bad = $this->segmentStatusMismatch($user, $data)) return $bad;
        [$mand, $opt] = $this->countSelections($data['doc_selections']);
        $authCodes = $this->authoritiesFromSelections($user->client_id, $user->branch_id ?: null, $data['doc_selections']);

        // Clash check and write share the client lock, so two parallel edits cannot both pass.
        $clashResponse = DB::transaction(function () use ($user, $row, $data, $mand, $opt, $authCodes) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            $clashQuery = ClmSegmentRule::query()
                ->whereKeyNot($row->id)
                ->where('segment_code', $data['segment_code'])
                ->where('document_type', $data['document_type']);
            MasterVisibility::applyReadScope($clashQuery, $user, $user->branch_id ?: null);
            if ($clash = $clashQuery->first()) {
                $typeLabel = ucfirst($data['document_type']);
                return response()->json([
                    'status'   => false,
                    'message'  => "A {$typeLabel} rule already exists for segment {$data['segment_code']} ({$clash->rule_code}).",
                    'existing' => $clash,
                ], 409);
            }
            $segment = $this->resolveSegment($user, $data['segment_code']);
            $row->update([
                'segment_code'      => $data['segment_code'],
                'segment_id'        => $segment?->id,
                'branch_id'         => $segment?->branch_id,
                'regulatory_status' => $data['regulatory_status'],
                'document_type'     => $data['document_type'],
                'auths_json'        => $authCodes,
                'doc_selections'    => $data['doc_selections'],
                'mandatory_count'   => $mand,
                'optional_count'    => $opt,
                'updated_by'        => $user->id,
            ]);
            return null;
        });
        if ($clashResponse) return $clashResponse;

        MasterBundleCache::bump();

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $lookup = ClmSegmentRule::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $row->delete();

        MasterBundleCache::bump();

        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    public function forSegment(Request $request, $segmentId)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $cid  = $user->client_id;
        if (!$cid) {
            return response()->json(['status' => false, 'message' => 'No tenant context'], 403);
        }

        return response()->json([
            'status' => true,
            'data'   => $this->segmentDocs($user, (int) $cid, $segmentId, $request->query('document_type'), ClmAuthority::idNameMap($cid, $this->referencedAuthorityIds((int) $cid))),
        ]);
    }

    /**
     * GET /clm/segment-rules/for-segments?segment_ids=2,20,47&document_type=domestic
     *
     * forSegment() for several segments in one call: data is keyed by segment id,
     * each value exactly what /for-segment/{id} returns for that segment (the
     * authority names are read once for all of them). Ids that are not numbers
     * are ignored; at most 50 per call.
     */
    public function forSegments(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $cid  = $user->client_id;
        if (!$cid) {
            return response()->json(['status' => false, 'message' => 'No tenant context'], 403);
        }

        // segment_ids=1,2 (the app) or segment_ids[]=1&segment_ids[]=2: an array was a PHP warning (500).
        $raw = $request->query('segment_ids', '');
        $ids = collect(is_array($raw) ? $raw : explode(',', (string) $raw))
            ->filter(fn ($x) => is_scalar($x))
            ->map(fn ($x) => trim($x))->filter(fn ($x) => ctype_digit($x))
            ->map(fn ($x) => (int) $x)->unique()->values();
        if ($ids->count() > 50) {
            return response()->json(['status' => false, 'message' => 'Ask for at most 50 segments at a time.',
                'errors' => ['segment_ids' => ['At most 50 segment ids.']]], 422);
        }

        $authMap = ClmAuthority::idNameMap($cid, $this->referencedAuthorityIds((int) $cid));
        $reqType = $request->query('document_type');
        $data = $this->docsForSegments($ids->all(), $user, (int) $cid, $reqType, $authMap);

        return response()->json(['status' => true, 'data' => (object) $data]);
    }

    /** One segment's rule and its KYC / DD / TL / QC document rows (the body of /for-segment/{id}). */
    /** Documents for many segments in a fixed number of queries (segments, rules, one per category). */
    private function docsForSegments(array $ids, $user, int $cid, $reqType, $authMap): array
    {
        $segs = ClmSegment::query()->whereIn('id', $ids);
        MasterVisibility::applyReadScope($segs, $user, $user->branch_id ?: null);
        $segs = $segs->get()->keyBy('id');

        $ruleQ = ClmSegmentRule::query()->whereIn('segment_code', $segs->pluck('code')->unique()->values()->all() ?: ['']);
        MasterVisibility::applyReadScope($ruleQ, $user, $user->branch_id ?: null);
        if (in_array($reqType, ClmSegmentRule::DOC_TYPE_VALUES, true)) {
            $ruleQ->where('document_type', $reqType);
        }
        $rulesByCode = $ruleQ->orderByRaw('CASE WHEN branch_id = ? THEN 0 WHEN branch_id IS NULL THEN 1 ELSE 2 END', [$user->branch_id ?: 0])->orderByDesc('id')->get()->groupBy('segment_code');   // same order as segmentDocs(): own branch, client-level, then newest

        // One query per category covers every segment; each segment then takes its own codes.
        $cats = ['kyc' => ClmKycDocument::class, 'dd' => ClmDdDocument::class,
                 'tl' => ClmTradeLicense::class, 'qc' => ClmQcDocument::class];
        $codesByCat = array_fill_keys(array_keys($cats), []);
        foreach ($rulesByCode as $list) {
            $sel = $list->first()?->doc_selections ?? [];
            foreach ($cats as $cat => $_) {
                foreach (array_keys(is_array($sel[$cat] ?? null) ? $sel[$cat] : []) as $code) $codesByCat[$cat][$code] = true;
            }
        }
        $catRows = [];
        foreach ($cats as $cat => $cls) {
            $codes = array_keys($codesByCat[$cat]);
            $catRows[$cat] = $codes
                ? \App\Support\SegmentGuard::branchCatalogue($cls::query(), $cid, $codes, null)->get()
                : collect();
        }

        $out = [];
        foreach ($ids as $id) {
            $seg = $segs->get($id);
            $rule = $seg ? ($rulesByCode->get($seg->code) ?? collect())->first() : null;
            $docBranch = $rule?->branch_id ?? $seg?->branch_id;
            $docs = [];
            foreach ($cats as $cat => $_) {
                $entries = is_array($rule?->doc_selections[$cat] ?? null) ? $rule->doc_selections[$cat] : [];
                $rows = ($catRows[$cat] ?? collect())->filter(fn ($r) => array_key_exists($r->code, $entries))
                    ->filter(fn ($r) => !$docBranch || $r->branch_id === null || (int) $r->branch_id === (int) $docBranch)
                    ->sortBy(fn ($r) => [$docBranch && $r->branch_id === null ? 1 : 0, $r->id])
                    ->unique('code');
                $docs[$cat] = $rows->map(function ($r) use ($entries, $authMap) {
                    $base = $r->only(['id', 'code', 'name', 'status']);
                    foreach (['authority', 'expiry', 'validity', 'title', 'doc_type', 'purpose', 'party'] as $opt) {
                        if (array_key_exists($opt, $r->getAttributes())) $base[$opt] = $r->getAttribute($opt);
                    }
                    if (isset($base['authority'])) {
                        $base['authority_list'] = ClmAuthority::displayNamesList($base['authority'], $authMap);
                        $base['authority']      = ClmAuthority::displayNames($base['authority'], $authMap);
                    }
                    $base['requirement'] = $entries[$r->code] ?? 'O';
                    return $base;
                })->values();
            }
            $out[(string) $id] = ['rule' => $rule, 'kyc' => $docs['kyc'], 'dd' => $docs['dd'], 'tl' => $docs['tl'], 'qc' => $docs['qc']];
        }
        return $out;
    }

    private function segmentDocs($user, int $cid, $segmentId, $reqType, $authMap): array
    {
        $segQuery = ClmSegment::whereKey($this->intId($segmentId));
        MasterVisibility::applyReadScope($segQuery, $user, $user->branch_id ?: null);
        $segment = $segQuery->first();

        $ruleQuery = ClmSegmentRule::query();
        MasterVisibility::applyReadScope($ruleQuery, $user, $user->branch_id ?: null);
        $segment
            ? $ruleQuery->where('segment_code', $segment->code)
            : $ruleQuery->whereRaw('1 = 0');

        if (in_array($reqType, ClmSegmentRule::DOC_TYPE_VALUES, true)) {
            $ruleQuery->where('document_type', $reqType);
        }
        $rule = $ruleQuery->orderByRaw('CASE WHEN branch_id = ? THEN 0 WHEN branch_id IS NULL THEN 1 ELSE 2 END', [$user->branch_id ?: 0])->orderByDesc('id')->first();

        $docBranch = $rule?->branch_id ?? $segment?->branch_id;
        $resolveCat = function (string $cat, string $modelClass) use ($rule, $cid, $authMap, $docBranch) {
            $sel = $rule?->doc_selections ?? [];
            $entries = $sel[$cat] ?? [];
            if (empty($entries) || !is_array($entries)) return [];
            $codes = array_keys($entries);
            $rows = \App\Support\SegmentGuard::branchCatalogue($modelClass::query(), $cid, $codes, $docBranch)
                ->get()->unique('code');
            return $rows->map(function ($r) use ($entries, $authMap) {
                $base = $r->only(['id', 'code', 'name', 'status']);
                foreach (['authority', 'expiry', 'validity', 'title', 'doc_type', 'purpose', 'party'] as $opt) {
                    if (array_key_exists($opt, $r->getAttributes())) {
                        $base[$opt] = $r->getAttribute($opt);
                    }
                }
                if (isset($base['authority'])) {
                    $base['authority_list'] = ClmAuthority::displayNamesList($base['authority'], $authMap);
                    $base['authority']      = ClmAuthority::displayNames($base['authority'], $authMap);
                }
                $base['requirement'] = $entries[$r->code] ?? 'O';
                return $base;
            })->values();
        };

        return [
            'rule' => $rule,
            'kyc'  => $resolveCat('kyc', ClmKycDocument::class),
            'dd'   => $resolveCat('dd',  ClmDdDocument::class),
            'tl'   => $resolveCat('tl',  ClmTradeLicense::class),
            'qc'   => $resolveCat('qc',  ClmQcDocument::class),
        ];
    }

    private function validatePayload(Request $request): array
    {
        $data = $request->validate([
            'segment_code'      => 'required|string|max:16',
            'regulatory_status' => ['required', Rule::in(ClmSegmentRule::REG_VALUES)],
            'document_type'     => ['required', Rule::in(ClmSegmentRule::DOC_TYPE_VALUES)],
            'auths'             => 'nullable|array',
            'auths.*'           => 'string',
            'doc_selections'              => 'required|array',
            'doc_selections.kyc'          => 'nullable|array',
            'doc_selections.dd'           => 'nullable|array',
            'doc_selections.tl'           => 'nullable|array',
            'doc_selections.qc'           => 'nullable|array',
        ]);
        unset($data['doc_selections']['td']);
        return $data;
    }

    /** Authority codes the selected documents issue, so auths_json never comes from the client. */
    private function authoritiesFromSelections(int $cid, ?int $branchId, array $sel): array
    {
        $sources = ['kyc' => [ClmKycDocument::class, 'authority'], 'dd' => [ClmDdDocument::class, 'authority'],
                    'tl' => [ClmTradeLicense::class, 'authority'], 'qc' => [ClmQcDocument::class, 'issued_by']];
        $ids = [];
        foreach ($sources as $cat => [$cls, $col]) {
            $codes = array_keys($sel[$cat] ?? []);
            if (!$codes) continue;
            $values = SegmentGuard::branchCatalogue($cls::query(), $cid, $codes, $branchId)->pluck($col);
            $ids = array_merge($ids, ClmAuthority::idsReferencedIn($values));
        }
        $ids = array_values(array_unique(array_filter($ids, fn ($t) => ctype_digit((string) $t))));
        if (!$ids) return [];
        return ClmAuthority::query()->where('client_id', $cid)->whereIn('id', $ids)
            ->orderBy('code')->pluck('code')->filter()->values()->all();
    }

    private function countSelections(array $sel): array
    {
        $mand = 0; $opt = 0;
        foreach (['kyc', 'dd', 'tl', 'qc'] as $cat) {
            foreach ($sel[$cat] ?? [] as $v) {
                if ($v === 'M') $mand++;
                elseif ($v === 'O') $opt++;
            }
        }
        return [$mand, $opt];
    }

    private function nextRuleCode(int $clientId): string
    {
        /* The highest number comes from the database; pulling every rule_code into PHP
           to find it grew with the table. The taken set only needs codes above it. */
        $maxN = (int) ClmSegmentRule::withoutGlobalScope('tenant')
            ->where('client_id', $clientId)
            ->whereRaw("rule_code ~ '^SR-[0-9]+$'")
            ->max(DB::raw("substring(rule_code from 4)::bigint"));
        $taken = array_flip(ClmSegmentRule::withoutGlobalScope('tenant')
            ->where('client_id', $clientId)
            ->where('rule_code', 'like', 'SR-%')
            ->whereRaw("length(rule_code) >= ?", [strlen('SR-' . ($maxN + 1))])
            ->pluck('rule_code')->all());
        $n = $maxN;
        do {
            $n++;
            $code = sprintf('SR-%03d', $n);
        } while (isset($taken[$code]));
        return $code;
    }
}
