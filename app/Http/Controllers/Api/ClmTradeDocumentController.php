<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Concerns\FiltersClmMasterList;
use App\Http\Controllers\Concerns\HandlesDocxHtmlRoundtrip;
use App\Models\Client;
use App\Models\ClmSignatureRequest;
use App\Models\ClmTradeDocLibrary;
use App\Models\ClmTradeDocName;
use App\Support\ClmMasterAccess;
use App\Support\ClmPartyLabels;
use App\Models\ClmSegment;
use App\Support\LibrarySegments;
use App\Support\MasterVisibility;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Cache;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use PhpOffice\PhpWord\IOFactory;
use PhpOffice\PhpWord\PhpWord;

class ClmTradeDocumentController extends Controller
{
    use HandlesDocxHtmlRoundtrip;
    use FiltersClmMasterList;

    private const MODULE = 'clm.trade_documents';

    /** The only doc_type values the master recognises; it used to take any 64 characters. */
    private const DOC_TYPES = ['Certificate', 'Declaration', 'Undertaking', 'Letter', 'Bond', 'Authorization'];

    /** An unpaged list past this many rows is refused, so a large tenant cannot exhaust memory. */
    private const UNPAGED_MAX = 5000;

    /* Columns a list row needs. content / header_config / footer_config are never among
       them - they are ~8 KB a row and the list renders none of it; /{id} serves them. */
    private const LIST_COLUMNS = [
        'id', 'client_id', 'branch_id', 'code', 'name', 'title',
        'doc_type', 'document_scope', 'purpose', 'party', 'regulatory', 'segment',
        'file_path', 'docx_path', 'docx_original_name',
        'status', 'created_by', 'updated_by', 'created_at', 'updated_at',
    ];

    /** 403 body when the user lacks the permission, or null when allowed. */
    private function denied($user, string $action)
    {
        if ($msg = ClmMasterAccess::accessDenial($user, self::MODULE, $action)) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return null;
    }

    /* A route id arrives as a string; a non-numeric or out-of-range one reached the
       bigint column and surfaced as a 500 rather than a 404. */
    private function intId($id): int
    {
        if (!is_numeric($id) || (string) (int) $id !== (string) $id
            || (int) $id < 1 || (int) $id > PHP_INT_MAX) abort(404);
        return (int) $id;
    }

    /* Single-row lookups for a write. No branch filter: the id already names the row, and
       a client admin who carries a branch_id was getting a 404 on rows outside it.
       Who may actually change it stays with hierarchicalDenial below. */
    private function findForWrite(string $modelClass, $user, $id)
    {
        $q = $modelClass::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($q, $user, null);
        return $q->firstOrFail();
    }

    /** Page size, or null for "everything". Rejects a non-numeric or zero per_page. */
    private function perPage(Request $request): ?int
    {
        if (!$request->filled('per_page')) return null;
        $request->validate(['per_page' => 'integer|min:1|max:200']);
        return (int) $request->input('per_page');
    }

    /* CLM_LIST_VIEW_STANDARD.md documents sort_by / sort_dir / date_from / date_to;
       the shared filter trait reads sort / created_from / created_to. Map one onto the
       other so both spellings work. */
    private function normaliseListAliases(Request $request): void
    {
        /* doc_type means cert|comp to the shared trait but Certificate|Declaration|… here,
           so a caller's document type moves to the key this list filters on. */
        if ($request->filled('doc_type') && in_array($request->input('doc_type'), self::DOC_TYPES, true)) {
            $request->merge(['document_type' => $request->input('doc_type')]);
            $request->request->remove('doc_type');
            $request->query->remove('doc_type');
        }
        $this->normaliseScopeAlias($request);
        if ($request->filled('date_from') && !$request->filled('created_from')) {
            $request->merge(['created_from' => $request->input('date_from')]);
        }
        if ($request->filled('date_to') && !$request->filled('created_to')) {
            $request->merge(['created_to' => $request->input('date_to')]);
        }
        if ($request->filled('sort_by') && !$request->filled('sort')) {
            $dir = strtolower((string) $request->input('sort_dir', 'desc')) === 'asc' ? 'asc' : 'desc';
            $map = [
                'name'       => 'name_' . $dir,
                'title'      => 'name_' . $dir,
                'code'       => 'code_' . $dir,
                'created_at' => $dir === 'asc' ? 'oldest' : 'newest',
                'id'         => $dir === 'asc' ? 'oldest' : 'newest',
            ];
            if ($s = $map[(string) $request->input('sort_by')] ?? null) $request->merge(['sort' => $s]);
        }
    }

    /* The form's Document Type field holds Domestic / International and sends it as doc_type,
       which is the legacy Certificate / Declaration column. Move it to the field that owns it,
       on reads and writes alike, so a save is not refused for a value the form never had. */
    private function normaliseScopeAlias(Request $request): void
    {
        if (!$request->filled('doc_type') || $request->filled('document_scope')) return;
        $v = strtolower(trim((string) $request->input('doc_type')));
        if (!in_array($v, ClmTradeDocLibrary::SCOPE_VALUES, true)) return;

        $request->merge(['document_scope' => $v]);
        $request->request->remove('doc_type');
        $request->query->remove('doc_type');
    }

    /** Refuses an unpaged read of a table too large to serialise, naming the way out. */
    private function unpagedTooLarge($countQuery)
    {
        $n = (clone $countQuery)->reorder()->toBase()->count();
        if ($n <= self::UNPAGED_MAX) return null;
        return response()->json([
            'status'  => false,
            'message' => 'This list has ' . number_format($n) . ' rows, more than the '
                . number_format(self::UNPAGED_MAX) . ' one response can carry. '
                . 'Ask for a page with per_page and page, or narrow it with a filter.',
            'total'   => $n,
        ], 422);
    }

    /** Names and titles are printed as-is on PDFs, so markup in them is rejected. */
    private function hasMarkup(?string $v): bool
    {
        $v = (string) $v;
        return $v !== strip_tags($v) || preg_match('/[<>]/', $v) === 1;
    }

    /**
     * segment_ids from the form (the long-term fix: no matching by name). When sent, every id
     * must be a segment of this client; the segment text is then rewritten from those segments
     * so the two never disagree. Empty or absent = match the segment text by name as before.
     */
    private function applySegmentIds($user, array &$data)
    {
        if (!array_key_exists('segment_ids', $data)) return null;
        if (empty($data['segment_ids'])) { unset($data['segment_ids']); return null; }
        $hit = \App\Support\LibrarySegments::fromIds((int) $user->client_id, (array) $data['segment_ids']);
        if (!$hit) {
            $msg = 'One of the selected segments is not in the Segment master. Pick the segment again.';
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['segment_ids' => [$msg]]], 422);
        }
        [$data['segment_ids'], $data['segment']] = $hit;
        return null;
    }

    public function namesIndex(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }
        $this->normaliseListAliases($request);
        $this->clmValidateList($request);

        $branchFilter = $request->integer('branch_id') ?: null;
        $nameQuery = ClmTradeDocName::query()->with('creator:id,name')->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($nameQuery, $user, $branchFilter);
        $this->applyClmListParams($nameQuery, $request, ['name', 'code']);

        $perPage = $this->perPage($request);
        $page    = max(1, (int) $request->input('page', 1));
        if (!$perPage && ($stop = $this->unpagedTooLarge($nameQuery))) return $stop;
        $total = $perPage ? (clone $nameQuery)->reorder()->toBase()->count() : null;

        $rows = $perPage ? $nameQuery->forPage($page, $perPage)->get() : $nameQuery->get();

        /* One GROUP BY over the whole library per call was ~850 ms; it only changes
           when a draft is saved, which is what the CLM version counter tracks. */
        $usage = $this->clmCached('tdn-usage:b' . ($branchFilter ?: 0), (int) $user->client_id,
            function () use ($user, $branchFilter) {
                $q = ClmTradeDocLibrary::query();
                MasterVisibility::applyReadScope($q, $user, $branchFilter);
                return $q->selectRaw('LOWER(TRIM(name)) as t, COUNT(*) as c')
                    ->groupBy(DB::raw('LOWER(TRIM(name))'))
                    ->pluck('c', 't')->all();
            });
        $rows->each(function ($row) use ($usage) {
            $row->in_use = (int) ($usage[mb_strtolower(trim((string) $row->name))] ?? 0);
            // The list shows "Created by" as a name; created_by alone left it as a dash.
            $row->setAttribute('created_by_name', $row->creator?->name);
        });

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
        ]);
    }

    public function namesStore(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);
        $data = $request->validate(['name' => 'required|string|max:255']);
        $name = trim($data['name']);
        if ($this->hasMarkup($name)) {
            return response()->json(['status' => false, 'message' => 'The name cannot contain HTML or < > characters.',
                'errors' => ['name' => ['The name cannot contain HTML or < > characters.']]], 422);
        }

        $result = DB::transaction(function () use ($user, $name, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();

            $dupe = ClmTradeDocName::query()
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)]);
            MasterVisibility::applyReadScope($dupe, $user, $saveBranch);
            if ($dupe->exists()) {
                return ['dupe' => true];
            }

            $code = $this->nextCode(ClmTradeDocName::class, $user->client_id, $saveBranch, 'TDN-');
            return ['row' => ClmTradeDocName::create([
                'client_id'  => $user->client_id,
                'branch_id'  => $saveBranch,
                'code'       => $code,
                'name'       => $name,
                'created_by' => $user->id,
                'updated_by' => $user->id,
            ])];
        });

        if (!empty($result['dupe'])) {
            return response()->json([
                'status'  => false,
                'message' => "A trade document type named \"{$name}\" already exists. Pick a different name.",
            ], 422);
        }
        return response()->json(['status' => true, 'data' => $result['row']], 201);
    }

    public function namesUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmTradeDocName::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        // Disable / enable only: a status change is direct, with no in-use check.
        if ($request->has('status') && count(array_diff(array_keys($request->all()), ['status'])) === 0) {
            $request->validate(['status' => 'required|in:active,inactive']);
            $row->update(['status' => $request->input('status'), 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        $usedBy = ClmTradeDocLibrary::where('client_id', $user->client_id)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim((string) $row->name))])
            ->count();
        if ($usedBy > 0) {
            $noun = $usedBy === 1 ? 'draft' : 'drafts';
            return response()->json([
                'status'  => false,
                'message' => "This trade document type is used by {$usedBy} {$noun} in the Trade Document Library, so it can't be edited. Remove or reassign " . ($usedBy === 1 ? 'it' : 'them') . " first.",
            ], 409);
        }

        $data = $request->validate(['name' => 'required|string|max:255']);
        $name = trim($data['name']);
        if ($this->hasMarkup($name)) {
            return response()->json(['status' => false, 'message' => 'The name cannot contain HTML or < > characters.',
                'errors' => ['name' => ['The name cannot contain HTML or < > characters.']]], 422);
        }

        $dupe = ClmTradeDocName::query()
            ->whereKeyNot($row->id)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)]);
        MasterVisibility::applyReadScope($dupe, $user, $user->branch_id ?: null);
        if ($dupe->exists()) {
            return response()->json([
                'status'  => false,
                'message' => "Another trade document type named \"{$name}\" already exists. Pick a different name.",
            ], 422);
        }

        $row->update(['name' => $name, 'updated_by' => $user->id]);
        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function namesDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $row = $this->findForWrite(ClmTradeDocName::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $usedBy = ClmTradeDocLibrary::where('client_id', $user->client_id)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim((string) $row->name))])
            ->count();
        if ($usedBy > 0) {
            $noun = $usedBy === 1 ? 'draft' : 'drafts';
            return response()->json([
                'status'  => false,
                'message' => "This trade document is used by {$usedBy} {$noun} in the Trade Document Library. Remove or reassign " . ($usedBy === 1 ? 'it' : 'them') . " before deleting.",
            ], 409);
        }

        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    public function libraryIndex(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }
        $this->normaliseListAliases($request);
        $this->clmValidateList($request);
        $request->validate([
            'regulatory'   => ['nullable', Rule::in(ClmTradeDocLibrary::REG_VALUES)],
            'document_type' => ['nullable', Rule::in(self::DOC_TYPES)],
            'document_scope' => ['nullable', Rule::in(ClmTradeDocLibrary::SCOPE_VALUES)],
        ]);

        $branchFilter = $request->integer('branch_id') ?: null;
        /* Never select content / header_config / footer_config: at ~8 KB a row they turned
           a 100-row page into 788 KB and the whole library into a 25 MB reply. /{id} has them. */
        $libQuery = ClmTradeDocLibrary::query()->select(self::LIST_COLUMNS)
            ->with('creator:id,name')->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($libQuery, $user, $branchFilter);

        if ($t = $request->input('document_type')) $libQuery->where('doc_type', $t);
        if ($r = $request->input('regulatory'))    $libQuery->where('regulatory', $r);
        if ($seg = trim((string) $request->input('segment', ''))) {
            $libQuery->where('segment', 'ilike', '%' . addcslashes($seg, '%_\\') . '%');
        }
        $this->applyClmListParams($libQuery, $request, ['name', 'code', 'title', 'doc_type', 'party', 'segment'],
            // "Customer" and "Trackable Services" are labels; the column holds Buyer and Supplier-Trackable.
            function ($w, $like) use ($request) {
                foreach (ClmPartyLabels::storedValuesMatching((string) ($request->input('q') ?? $request->input('search', ''))) as $v) {
                    $w->orWhere('party', 'ilike', '%' . addcslashes($v, '%_\\') . '%');
                }
            });

        /* Counted with every filter and the search on, but before the sub-tab filter, so each
           tab keeps its own number while the other tab is open. */
        $counts = (clone $libQuery)->reorder()->toBase()
            ->select('document_scope', DB::raw('COUNT(*) as c'))
            ->groupBy('document_scope')->pluck('c', 'document_scope');
        $scopeCounts = ['domestic' => (int) $counts->get('domestic', 0), 'international' => (int) $counts->get('international', 0)];

        if ($scope = $request->input('document_scope')) $libQuery->where('document_scope', $scope);

        $perPage = $this->perPage($request);
        $page    = max(1, (int) $request->input('page', 1));
        if (!$perPage && ($stop = $this->unpagedTooLarge($libQuery))) return $stop;
        $total = $perPage ? (clone $libQuery)->reorder()->toBase()->count() : null;

        $rows = $perPage ? $libQuery->forPage($page, $perPage)->get() : $libQuery->get();

        $signedIds = ClmSignatureRequest::signedDraftIds($user->client_id, ClmSignatureRequest::DOC_TRADE);
        $rows->each(function ($r) use ($signedIds) {
            $r->setAttribute('is_signed', in_array((int) $r->id, $signedIds, true));
            // The list shows "Drafted by" as a name; created_by alone left it as a dash.
            $r->setAttribute('created_by_name', $r->creator?->name);
        });

        return response()->json([
            'status'       => true,
            'data'         => $rows,
            'count'        => $rows->count(),
            'total'        => $total ?? $rows->count(),
            'scope_counts' => $scopeCounts,
        ]);
    }

    public function libraryShow(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $query = ClmTradeDocLibrary::query()->with('creator:id,name');
        MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);
        $row = $query->findOrFail($this->intId($id));

        $signedIds = ClmSignatureRequest::signedDraftIds($user->client_id, ClmSignatureRequest::DOC_TRADE);
        $row->setAttribute('is_signed', in_array((int) $row->id, $signedIds, true));
        $row->setAttribute('created_by_name', $row->creator?->name);
        // Picked in a lead (a signature request drafted, sent or signed): the edit wizard freezes Stage 1.
        $row->setAttribute('in_lead', ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_TRADE));

        return response()->json(['status' => true, 'data' => $row]);
    }

    public function libraryStore(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);
        $this->normaliseScopeAlias($request);

        $data = $request->validate([
            'name'      => 'required|string|max:255',
            'title'     => 'required|string|max:255',
            // Nullable: the form stopped collecting it when Document Type became the scope.
            'doc_type'  => ['nullable', Rule::in(self::DOC_TYPES)],
            'document_scope' => ['sometimes', 'required', Rule::in(ClmTradeDocLibrary::SCOPE_VALUES)],
            'purpose'   => 'required|string|max:500',
            'party'     => 'required|string|max:255',
            // The column is NOT NULL with a 'less' default; a literal null used to be a 500.
            'regulatory' => ['sometimes', Rule::in(ClmTradeDocLibrary::REG_VALUES)],
            'segment'    => 'required_without:segment_ids|nullable|string|max:255',   // the column is varchar(255), not 500
            'segment_ids'    => 'nullable|array|max:50',
            'segment_ids.*'  => 'integer',
            'file_path' => 'nullable|string|max:500',
            'content'   => 'nullable|string',
            'header_config' => 'nullable|array',
            'footer_config' => 'nullable|array',
        ]);

        if ($bad = $this->applySegmentIds($user, $data)) return $bad;
        if ($bad = $this->rejectLibraryPayload($user, $data, null, null, $saveBranch)) return $bad;
        if ($over = $this->contentOverLimit($data)) return $over;
        // No regulatory sent: take the segment's, so a highly regulated segment is not stored as 'less'.
        $data['regulatory'] = $data['regulatory']
            ?? $this->singleSegmentRegulatory($user, $data['segment'], $saveBranch, $data['segment_ids'] ?? null)
            ?? ClmTradeDocLibrary::REG_LESS;

        $result = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Re-checked under the lock: two parallel creates both cleared the check before.
            if ($this->duplicateTitle($user, $data['title'], $data['name'])) return ['dupe' => true];
            $code = $this->nextCode(ClmTradeDocLibrary::class, $user->client_id, $saveBranch, 'TDL-');
            return ['row' => ClmTradeDocLibrary::create($data + [
                'client_id'  => $user->client_id,
                'branch_id'  => $saveBranch,
                'code'       => $code,
                'regulatory' => $data['regulatory'] ?? ClmTradeDocLibrary::REG_LESS,
                // Spelled out so the created row answers with its scope, not a null the column defaults away.
                'document_scope' => $data['document_scope'] ?? 'domestic',
                'created_by' => $user->id,
                'updated_by' => $user->id,
            ])];
        });
        if (!empty($result['dupe'])) return $this->duplicateTitleResponse($data['title']);
        return response()->json(['status' => true, 'data' => $result['row']->makeHidden('content')], 201);
    }

    /* Shared store / update checks: markup, an unknown type and an unknown segment.
       $branchId is null on every call: the type and segment masters are client-wide, and
       scoping these checks to the caller's branch refused every draft on a branch that
       owns no master rows. Who may write the row is settled by hierarchicalDenial. */
    private function rejectLibraryPayload($user, array $data, ?int $branchId, $existing = null, ?int $docBranch = null)
    {
        foreach (['name', 'title'] as $f) {
            if (isset($data[$f]) && $this->hasMarkup($data[$f])) {
                return response()->json(['status' => false, 'message' => 'The ' . $f . ' cannot contain HTML or < > characters.',
                    'errors' => [$f => ['The ' . $f . ' cannot contain HTML or < > characters.']]], 422);
            }
        }
        if (isset($data['name'])) {
            /* Types are looked up across the client, not the caller's branch: an admin sitting on a
               branch that owns no type rows could not save any draft at all. */
            $q = ClmTradeDocName::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['name']))]);
            MasterVisibility::applyReadScope($q, $user, null);
            if (!$q->exists()) {
                $msg = 'There is no trade document type named "' . trim($data['name']) . '". Add it under Trade Document Type first.';
                return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
            }
        }
        $reg = $data['regulatory'] ?? $existing?->regulatory;
        /* "Not in the Segment master" only when a name matches nothing; a name shared by several
           segments is settled by the document's branch, then its regulatory status. */
        if (isset($data['segment']) && empty($data['segment_ids'])
            && $msg = LibrarySegments::problemMessage((int) $user->client_id, $data['segment'], $docBranch, $reg)) {
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['segment' => [$msg]]], 422);
        }
        // The regulatory must match the segment it is filed under (the stored values, when a field is not sent).
        $segText = $data['segment'] ?? $existing?->segment;
        // Stored ids stand only when neither the text nor the regulatory changes; otherwise the name is looked up again.
        $ids = $data['segment_ids'] ?? ((isset($data['segment']) || isset($data['regulatory'])) ? null : LibrarySegments::rowIds($existing ?? []));
        if ($segText && $reg && $hit = $this->regulatoryMismatch($user, (string) $segText, (string) $reg, $docBranch, $ids ?: null)) {
            $label = $hit['reg'] === ClmTradeDocLibrary::REG_HIGHLY ? 'Highly Regulated' : 'Less Regulated';
            $msg = "{$hit['name']} is {$label} — the regulatory status must match the segment.";
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['regulatory' => [$msg]]], 422);
        }
        return null;
    }

    /** The segment a library row resolves to, when it is exactly one; its regulatory, or null. */
    private function singleSegmentRegulatory($user, ?string $csv, ?int $docBranch, ?array $ids = null): ?string
    {
        $ids = $ids ?: $this->resolvedIds($user, $csv, $docBranch, null);
        if (count($ids) !== 1) return null;
        return ClmSegment::withoutGlobalScopes()->whereKey($ids[0])->value('regulatory_status');
    }

    /** The first segment in the text whose regulatory differs from $reg, or null. */
    private function regulatoryMismatch($user, string $csv, string $reg, ?int $docBranch, ?array $ids = null): ?array
    {
        $ids = $ids ?: $this->resolvedIds($user, $csv, $docBranch, $reg);
        if (!$ids) return null;
        $seg = ClmSegment::withoutGlobalScopes()->whereIn('id', $ids)->where('regulatory_status', '<>', $reg)
            ->first(['name', 'regulatory_status']);
        return $seg ? ['name' => $seg->name, 'reg' => $seg->regulatory_status] : null;
    }

    /** Segment ids for the text across the client, shared names settled as in LibrarySegments::resolve; [] if any is unclear. */
    private function resolvedIds($user, ?string $csv, ?int $docBranch, ?string $reg): array
    {
        $ids = [];
        foreach (LibrarySegments::resolve((int) $user->client_id, $csv, null, $docBranch, $reg) as $r) {
            if ($r['id'] === null) return [];
            $ids[] = $r['id'];
        }
        return array_values(array_unique($ids));
    }

    /** Two drafts of the same type may not share a title inside one scope. */
    private function duplicateTitle($user, string $title, string $name, $exceptId = null): bool
    {
        $q = ClmTradeDocLibrary::query()
            ->whereRaw('LOWER(TRIM(title)) = ?', [mb_strtolower(trim($title))])
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($name))]);
        if ($exceptId) $q->whereKeyNot($exceptId);
        MasterVisibility::applyReadScope($q, $user, $user->branch_id ?: null);
        return $q->exists();
    }

    private function duplicateTitleResponse(string $title)
    {
        $msg = "A trade document titled \"{$title}\" already exists for this type. Pick a different title.";
        return response()->json(['status' => false, 'message' => $msg, 'errors' => ['title' => [$msg]]], 422);
    }

    public function libraryUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmTradeDocLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $this->normaliseScopeAlias($request);

        // Disable / enable only: a status change is direct, even for a signed draft.
        if ($request->has('status') && count(array_diff(array_keys($request->all()), ['status'])) === 0) {
            $request->validate(['status' => 'required|in:active,inactive']);
            $row->update(['status' => $request->input('status'), 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        // Used in a lead: Stage 1 (details and parties) is frozen; only the content, header and footer change.
        $inLead = ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_TRADE);

        $data = $request->validate([
            'name'      => 'sometimes|required|string|max:255',
            'title'     => 'sometimes|required|string|max:255',
            'doc_type'  => ['sometimes', 'required', Rule::in(self::DOC_TYPES)],
            'document_scope' => ['sometimes', 'required', Rule::in(ClmTradeDocLibrary::SCOPE_VALUES)],
            'purpose'   => 'sometimes|required|string|max:500',
            'party'     => 'sometimes|required|string|max:255',
            // Not nullable: the column is NOT NULL, so a literal null was a 500.
            'regulatory' => ['sometimes', 'required', Rule::in(ClmTradeDocLibrary::REG_VALUES)],
            'segment'    => 'sometimes|required|string|max:255',
            'segment_ids'    => 'nullable|array|max:50',
            'segment_ids.*'  => 'integer',
            'file_path' => 'nullable|string|max:500',
            'content'   => 'nullable|string',
            'header_config' => 'nullable|array',
            'footer_config' => 'nullable|array',
        ]);
        if ($inLead) {
            $data = Arr::except($data, ['name', 'title', 'doc_type', 'document_scope', 'purpose', 'party', 'regulatory', 'segment', 'segment_ids']);
        }

        if ($bad = $this->applySegmentIds($user, $data)) return $bad;
        if ($bad = $this->rejectLibraryPayload($user, $data, null, $row, $row->branch_id ? (int) $row->branch_id : null)) return $bad;
        if (isset($data['title']) || isset($data['name'])) {
            $title = $data['title'] ?? (string) $row->title;
            $name  = $data['name']  ?? (string) $row->name;
            if ($this->duplicateTitle($user, $title, $name, $row->id)) return $this->duplicateTitleResponse($title);
        }
        if ($over = $this->contentOverLimit($data, $this->htmlTextLength($row->content))) return $over;

        $isBlank = fn ($html) => trim(html_entity_decode(strip_tags((string) $html)), " \t\n\r\0\x0B\xC2\xA0") === '';
        if (array_key_exists('content', $data) && $isBlank($data['content']) && !$isBlank($row->content)
            && !$request->boolean('clear_content')) {
            return response()->json([
                'status'  => false,
                'message' => 'This save would erase the whole document content, so it was not saved. Reopen the document and try again.',
                'errors'  => ['content' => ['The document content cannot be emptied.']],
            ], 422);
        }

        $data['updated_by'] = $user->id;
        if (array_key_exists('content', $data) && $data['content'] !== null && $data['content'] !== $row->content) {
            if ($row->docx_path) {
                try { Storage::disk('public')->delete($row->docx_path); } catch (\Throwable $e) { }
            }
            $data['docx_path'] = null;
            $data['docx_original_name'] = null;
        }
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()->makeHidden('content')]);
    }

    public function libraryDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $row = $this->findForWrite(ClmTradeDocLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        if (ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_TRADE)) {
            return response()->json([
                'status'  => false,
                'message' => 'This trade document is in use (used in a lead / sent for signature) and cannot be deleted.',
            ], 422);
        }

        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    /* Highest suffix in one aggregate. This used to pluck every code in the scope while
       holding the client lock, so each create read the whole table. */
    private function nextCode(string $modelClass, int $clientId, ?int $branchId, string $prefix): string
    {
        $base = fn () => tap($modelClass::where('client_id', $clientId), function ($q) use ($branchId) {
            $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        });

        $len  = strlen($prefix) + 1;
        $maxN = (int) $base()
            ->where('code', 'like', $prefix . '%')
            ->whereRaw("SUBSTRING(code FROM {$len}) ~ '^[0-9]+\$'")
            ->max(DB::raw("CAST(SUBSTRING(code FROM {$len}) AS BIGINT)"));

        // A gap left by a deleted row can still collide, so step past anything taken.
        $n = $maxN;
        do {
            $n++;
            $code = sprintf('%s%03d', $prefix, $n);
        } while ($base()->where('code', $code)->exists());
        return $code;
    }

    private const DOCX_MAX_KB = 20 * 1024;

    private const RENDER_MAX_CHARS = 1000000;

    private function contentOverLimit(array $data, int $storedLen = 0): ?\Illuminate\Http\JsonResponse
    {
        if (!array_key_exists('content', $data) || $data['content'] === null) return null;

        $len = $this->htmlTextLength($data['content']);
        if ($len <= $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) return null;
        if ($len <= $storedLen) return null;

        return response()->json([
            'status'  => false,
            'message' => 'This document is ' . number_format($len) . ' characters. The limit is '
                . number_format(self::RENDER_MAX_CHARS) . ' characters — past it the PDF '
                . 'and Word exports stop working. Shorten it, or split it into smaller documents.',
            'errors'  => ['content' => ['Over the ' . number_format(self::RENDER_MAX_CHARS) . '-character limit.']],
        ], 422);
    }

    public function downloadDocx(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        $lookup = ClmTradeDocLibrary::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $user->branch_id ?: null);
        $row = $lookup->firstOrFail();

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        $sizeRequested = $request->filled('size') || $request->filled('orient');
        if (!$sizeRequested && $row->docx_path && Storage::disk('public')->exists($row->docx_path)) {
            $name = $row->docx_original_name ?: ($row->code ?: 'trade-document') . '.docx';
            try {
                return Storage::disk('public')->download($row->docx_path, $name);
            } catch (\Throwable $e) {
            }
        }

        if (($len = $this->htmlTextLength($row->content)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This trade document is too large to generate as a Word file — '
                    . number_format(round($len / 1024 / 1024, 2), 2) . ' MB (' . number_format($len) . ' characters). '
                    . 'The limit is ' . number_format(self::RENDER_MAX_CHARS) . ' characters of text. Please shorten or split it.',
            ], 422);
        }

        $phpWord = new PhpWord();
        $phpWord->setDefaultFontName('Arial');
        $phpWord->setDefaultFontSize(11);
        $section = $phpWord->addSection($this->docxPageStyle($request));

        $headerCfg = is_array($row->header_config) ? $row->header_config : [];
        $footerCfg = is_array($row->footer_config) ? $row->footer_config : [];
        $client    = Client::find($row->client_id);
        $urlPath = null;
        $rawLogoUrl = (string) ($headerCfg['logo_url'] ?? '');
        if ($rawLogoUrl !== '') {
            if (preg_match('#/storage/(.+)$#', $rawLogoUrl, $lm)) {
                $urlPath = $lm[1];
            } elseif (preg_match('#^https?://[^/]+/[^/]+/(.+)$#', $rawLogoUrl, $lm)) {
                $urlPath = $lm[1];
            }
        }
        $logoAbs   = null;
        foreach (array_filter([$headerCfg['logo_path'] ?? null, $urlPath, $client?->logo]) as $path) {
            $logoAbs = self::docxLogoFile($path);
            if ($logoAbs) break;
        }
        $this->applyDocxHeaderFooter($section, $headerCfg, $footerCfg, $logoAbs);

        $html = trim((string) $row->content);
        if ($html === '') $html = '<p></p>';

        $html = $this->normaliseEditorHtml($html);

        $html = $this->ensureTableColWidths($html);
        $html = $this->toWellFormedHtml($html);

        $this->addHtmlResilient($section, $html);

        $filename = ($row->code ?: 'trade-document') . '.docx';
        $tmp      = tempnam(sys_get_temp_dir(), 'tdocx_');
        IOFactory::createWriter($phpWord, 'Word2007')->save($tmp);

        $this->sanitizeDocxXml($tmp, $this->docxUsableWidthTwips($request));

        return response()->download($tmp, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ])->deleteFileAfterSend(true);
    }

    public function downloadPdf(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        $lookup = ClmTradeDocLibrary::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $user->branch_id ?: null);
        $row = $lookup->firstOrFail();

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        if (($len = $this->htmlTextLength($row->content)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This trade document is too large to generate as a PDF — '
                    . number_format(round($len / 1024 / 1024, 2), 2) . ' MB (' . number_format($len) . ' characters). '
                    . 'The limit is ' . number_format(self::RENDER_MAX_CHARS) . ' characters of text. Please shorten or split it.',
            ], 422);
        }

        $client       = Client::find($row->client_id);
        $headerConfig = is_array($row->header_config) ? $row->header_config : [];
        $footerConfig = is_array($row->footer_config) ? $row->footer_config : [];

        $logoUrlPath = null;
        $lu = $headerConfig['logo_url'] ?? null;
        if ($lu && str_contains($lu, '/storage/')) {
            $logoUrlPath = ltrim(substr($lu, strpos($lu, '/storage/') + strlen('/storage/')), '/');
        }
        $headerLogoBase64 = $this->resolveLogoBase64(
            $headerConfig['logo_path'] ?? null,
            $logoUrlPath,
            $client?->logo,
        );

        $html = trim((string) $row->content);
        if ($html === '') $html = '<p></p>';

        $pdf = Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $row,
            'modelName'        => 'Trade Document',
            'processedHtml'    => $html,
            'generatedDate'    => now()->format('d/m/Y'),
            'requestId'        => (string) ($row->code ?? ''),
            'signers'          => [],
            'client'           => $client,
            'headerConfig'     => $headerConfig,
            'footerConfig'     => $footerConfig,
            'headerLogoBase64' => $headerLogoBase64,
        ])->setPaper(
            strtolower((string) $request->query('size', 'a4')) === 'a3' ? 'a3' : 'a4',
            strtolower((string) $request->query('orient', 'portrait')) === 'landscape' ? 'landscape' : 'portrait'
        )->setOption('isPhpEnabled', true);

        return $pdf->download(($row->code ?: 'trade-document') . '.pdf');
    }

    public function previewLive(Request $request)
    {
        @ini_set('memory_limit', '1024M');
        @set_time_limit(120);

        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'id'            => 'nullable|integer',
            'content'       => 'nullable|string',
            'page_config'   => 'nullable|array',
            'header_config' => 'nullable|array',
            'footer_config' => 'nullable|array',
        ]);

        $row = null;
        if (!empty($data['id'])) {
            $row = ClmTradeDocLibrary::where('client_id', $user->client_id)->find($data['id']);
        }

        $html = trim((string) ($data['content'] ?? ($row->content ?? '')));
        if ($html === '') {
            $html = '<p><em>Nothing to preview yet — start typing in the editor.</em></p>';
        }

        if (($len = $this->htmlTextLength($html)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This draft is too large to preview — '
                    . number_format($len) . ' characters against a limit of '
                    . number_format(self::RENDER_MAX_CHARS) . '.',
            ], 422);
        }

        $processedHtml = preg_replace_callback(
            '/(<[^>]*>)|\{\{\s*([^{}]+?)\s*\}\}/',
            fn ($m) => $m[1] !== '' ? $m[1] : '<span style="color:#0e7490;background:#ecfeff;border:1px solid #a5e6f1;border-radius:5px;padding:0 4px;font-size:9pt">{{' . $m[2] . '}}</span>',
            $html
        );

        $client       = Client::find($user->client_id);
        $headerConfig = $data['header_config'] ?? (is_array($row->header_config ?? null) ? $row->header_config : []);
        $footerConfig = $data['footer_config'] ?? (is_array($row->footer_config ?? null) ? $row->footer_config : []);
        $pageConfig   = $data['page_config']   ?? (is_array($row->page_config   ?? null) ? $row->page_config   : []);

        $logoUrlPath = null;
        $lu = $headerConfig['logo_url'] ?? null;
        if ($lu && str_contains($lu, '/storage/')) {
            $logoUrlPath = ltrim(substr($lu, strpos($lu, '/storage/') + strlen('/storage/')), '/');
        }
        $headerLogoBase64 = $this->resolveLogoBase64(
            $headerConfig['logo_path'] ?? null,
            $logoUrlPath,
            $client?->logo,
        );

        $document = $row ?: new ClmTradeDocLibrary(['title' => 'Trade document (draft preview)']);

        $cacheKey = 'clm:tdpreview:' . sha1(implode('|', [
            (int) $user->client_id,
            (string) ($row->code ?? 'DRAFT'),
            (string) ($document->title ?? ''),
            md5($processedHtml),
            md5(json_encode($headerConfig)),
            md5(json_encode($footerConfig)),
            md5(json_encode($pageConfig)),
            md5((string) $headerLogoBase64),
            now()->format('Y-m-d'),
        ]));
        $headers = [
            'Content-Type'        => 'application/pdf',
            'Content-Disposition' => 'inline; filename="trade-document-preview.pdf"',
        ];
        try {
            if ($hit = Cache::get($cacheKey)) {
                return response(base64_decode($hit), 200, $headers);
            }
        } catch (\Throwable $e) {
        }

        $pdf = Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $document,
            'party'            => null,
            'modelName'        => 'Trade Document',
            'processedHtml'    => $processedHtml,
            'generatedDate'    => now()->format('d/m/Y'),
            'requestId'        => (string) ($row->code ?? 'DRAFT'),
            'signers'          => [],
            'client'           => $client,
            'headerConfig'     => $headerConfig,
            'footerConfig'     => $footerConfig,
            'pageConfig'       => $pageConfig,
            'headerLogoBase64' => $headerLogoBase64,
        ])->setPaper('a4')->setOption('isPhpEnabled', true);

        $bytes = $pdf->output();
        if (strlen($bytes) <= 5 * 1024 * 1024) {
            try {
                Cache::put($cacheKey, base64_encode($bytes), now()->addMinutes(10));
            } catch (\Throwable $e) {
            }
        }

        return response($bytes, 200, $headers);
    }

    private function resolveLogoBase64(?string ...$candidates): string
    {
        $disk = Storage::disk('public');
        foreach ($candidates as $path) {
            if (!$path) continue;
            try {
                if ($disk->exists($path)) return base64_encode($disk->get($path));
            } catch (\Throwable $e) { continue; }
        }
        return '';
    }

    public function uploadDocx(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmTradeDocLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        /* As in libraryUpdate: the content can change even when the document is used in a lead
           (only its Stage 1 details are frozen), so a Word upload / replace is allowed. */

        $this->validateDocxUpload($request);

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        $file       = $request->file('docx');
        $clientSlug = $user->client_id ? 'c' . $user->client_id : 'public';
        $folder     = "trade_doc_library/{$clientSlug}/t{$row->id}";
        $ext        = strtolower($file->getClientOriginalExtension() ?: 'docx');
        $filename   = Str::random(16) . '.' . $ext;
        $path       = $file->storeAs($folder, $filename, 'public');

        $html = null;
        $convFailed = false;
        $tmpDocx = tempnam(sys_get_temp_dir(), 'docxconv_') . '.docx';
        try {
            file_put_contents($tmpDocx, Storage::disk('public')->get($path));
            $html = $this->docxToHtml($tmpDocx);
        } catch (\Throwable $e) {
            $convFailed = true;
        } finally {
            @unlink($tmpDocx);
        }

        if ($convFailed || trim(strip_tags((string) $html)) === '') {
            Storage::disk('public')->delete($path);
            return response()->json([
                'status'  => false,
                'message' => $ext === 'doc'
                    ? 'This looks like an older .doc file, which can\'t be read. Open it in Word and use "Save As → Word Document (.docx)", then upload the .docx.'
                    : 'We couldn\'t read any content from this Word file. Make sure it\'s a valid .docx that contains text, then try again.',
            ], 422);
        }

        if (($len = $this->htmlTextLength($html)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            Storage::disk('public')->delete($path);
            return response()->json([
                'status'  => false,
                'message' => 'This document is too large — '
                    . number_format(round($len / 1024 / 1024, 2), 2) . ' MB (' . number_format($len) . ' characters). '
                    . 'The limit is ' . number_format(self::RENDER_MAX_CHARS) . ' characters of text. Please upload a smaller file or split it.',
            ], 422);
        }

        $row->update([
            'docx_path'          => $path,
            'docx_original_name' => $file->getClientOriginalName(),
            'content'            => $html,
            'updated_by'         => $user->id,
        ]);

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    private function validateDocxUpload(Request $request): void
    {
        $request->validate(['docx' => ['required', 'file', 'max:' . self::DOCX_MAX_KB]]);
        $ext = strtolower((string) $request->file('docx')->getClientOriginalExtension());
        if (!in_array($ext, ['doc', 'docx'], true)) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'docx' => 'The file must be a Word document (.doc or .docx).',
            ]);
        }
    }

    public function docxToHtmlPreview(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $this->validateDocxUpload($request);

        try {
            $abs  = $request->file('docx')->getRealPath();
            $html = $this->docxToHtml($abs);
            if (($len = $this->htmlTextLength($html)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
                return response()->json(['status' => false, 'message' => 'This document converts to '
                    . number_format($len) . ' characters. The limit is ' . number_format(self::RENDER_MAX_CHARS)
                    . ' characters of text — past it the PDF and Word exports stop working. '
                    . 'Please shorten it, or split it into smaller documents.'], 422);
            }
        } catch (\Throwable $e) {
            return response()->json(['status' => false, 'message' => 'Could not read this document.'], 422);
        }

        return response()->json(['status' => true, 'html' => $html ?: '']);
    }

    public function uploadHeaderLogo(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $request->validate(['logo' => 'required|file|mimes:png,jpg,jpeg,svg,webp|max:5120']);

        $clientSlug = $user->client_id ? 'c' . $user->client_id : 'public';
        $folder = "trade_doc_library/{$clientSlug}/logos";
        $file   = $request->file('logo');
        $ext    = strtolower($file->getClientOriginalExtension() ?: 'png');
        $filename = Str::random(16) . '.' . $ext;
        $path = $file->storeAs($folder, $filename, 'public');

        return response()->json([
            'path' => $path,
            'url'  => file_url($path),
        ]);
    }

    public function libraryForParty(Request $request, $party)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }

        /* Always list columns only. This fed a picker and was shipping every row's drafted
           body - 69.7 MB for one party - which the picker never reads. */
        $q = ClmTradeDocLibrary::where('client_id', $user->client_id)->select(self::LIST_COLUMNS);
        $key = strtolower(trim((string) $party));

        if ($key === 'buyer' || $key === 'customer') {
            $q->where('party', 'like', '%Buyer%');
        } elseif ($key === 'consignee') {
            $q->where('party', 'like', '%Consignee%');
        } elseif ($key === 'supplier') {
            $token = \App\Support\SupplierPartyToken::forVendorTypeId(
                $request->integer('vendor_type_id') ?: null,
                (int) $user->client_id,
            ) ?: \App\Support\SupplierPartyToken::forVendorTypeName($request->query('vendor_type'));

            if ($token) {
                \App\Support\SupplierPartyToken::applyToQuery($q, $token);
            } else {
                $q->where('party', 'like', '%Supplier-%');
            }
        } else {
            $q->where('party', 'like', '%' . $party . '%');
        }

        // Only documents that are switched on can be attached to a party.
        if (!$request->boolean('include_inactive')) $q->where('status', 'active');

        $q->orderBy('id');
        $perPage = $this->perPage($request);
        if (!$perPage && ($stop = $this->unpagedTooLarge($q))) return $stop;
        $rows = $perPage ? $q->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $q->get();

        return response()->json(['status' => true, 'data' => $rows, 'count' => $rows->count()]);
    }
}
