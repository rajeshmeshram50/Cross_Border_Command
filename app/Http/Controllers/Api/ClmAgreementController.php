<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Concerns\FiltersClmMasterList;
use App\Http\Controllers\Concerns\HandlesDocxHtmlRoundtrip;
use App\Models\ClmAgreementLibrary;
use App\Models\ClmAgreementType;
use App\Models\ClmSegment;
use App\Models\ClmSignatureRequest;
use App\Models\ClmTradeDocLibrary;
use App\Models\Consignee;
use App\Models\Customer;
use App\Models\Lead;
use App\Models\ProformaInvoice;
use App\Models\Quotation;
use App\Models\Product;
use App\Models\SegmentDocUpload;
use App\Support\ClmPartyLabels;
use App\Support\MasterVisibility;
use App\Support\SupplierPartyToken;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use PhpOffice\PhpWord\IOFactory;
use PhpOffice\PhpWord\PhpWord;

class ClmAgreementController extends Controller
{
    use HandlesDocxHtmlRoundtrip;
    use FiltersClmMasterList;

    private const MODULE = 'clm.agreements';

    private const DOCX_MAX_KB = 1024;

    private const RENDER_MAX_CHARS = 1000000;

    /** The only agr_status values the master recognises; it used to take any 32 characters. */
    private const AGR_STATUSES = ['Active', 'Inactive', 'Draft'];

    /** An unpaged list past this many rows is refused, so a large tenant cannot exhaust memory. */
    private const UNPAGED_MAX = 5000;

    /* Columns a list row needs. content / header_config / footer_config are never among
       them - they are ~8 KB a row and the list renders none of it; /{id} serves them. */
    private const LIST_COLUMNS = [
        'id', 'client_id', 'branch_id', 'code', 'agreement_type', 'document_scope', 'title', 'purpose',
        'party', 'regulatory', 'signing', 'segment', 'agr_status',
        'docx_path', 'docx_original_name',
        'status', 'created_by', 'updated_by', 'created_at', 'updated_at',
    ];

    /** 403 body when the user lacks the permission, or null when allowed. */
    private function denied($user, string $action)
    {
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, self::MODULE, $action)) {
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

    /* The form's Document Type field holds Domestic / International and sends it as doc_type.
       Move it to the field that owns it, on reads and writes alike, so a save is not refused
       for a value the form never had. */
    private function normaliseScopeAlias(Request $request): void
    {
        if (!$request->filled('doc_type') || $request->filled('document_scope')) return;
        $v = strtolower(trim((string) $request->input('doc_type')));
        if (!in_array($v, ClmAgreementLibrary::SCOPE_VALUES, true)) return;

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

    /** The body is prose; a 3 MB payload used to be accepted. */
    private function contentOverLimit(array $data, int $storedLen = 0)
    {
        if (!array_key_exists('content', $data) || $data['content'] === null) return null;
        $len = $this->htmlTextLength($data['content']);
        if ($len <= $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) return null;
        if ($len <= $storedLen) return null;   // an existing oversized row stays saveable

        return response()->json([
            'status'  => false,
            'message' => 'This agreement is ' . number_format($len) . ' characters. The limit is '
                . number_format(self::RENDER_MAX_CHARS) . ' characters — past it the PDF '
                . 'and Word exports stop working. Shorten it, or split it into smaller agreements.',
            'errors'  => ['content' => ['Over the ' . number_format(self::RENDER_MAX_CHARS) . '-character limit.']],
        ], 422);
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

    /* Shared store / update checks: markup, an unknown type and an unknown segment.
       $branchId is null on every call: the type and segment masters are client-wide, and
       scoping these checks to the caller's branch refused every agreement on a branch that
       owns no master rows. Who may write the row is settled by hierarchicalDenial.
       $docBranch (the agreement's own branch) and the regulatory status only pick between
       segments that share a name; they never hide one. */
    private function rejectLibraryPayload($user, array $data, ?int $branchId, ?int $docBranch = null, $existing = null)
    {
        if (isset($data['title']) && $this->hasMarkup($data['title'])) {
            $msg = 'The title cannot contain HTML or < > characters.';
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['title' => [$msg]]], 422);
        }
        if (isset($data['agreement_type'])) {
            $q = ClmAgreementType::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['agreement_type']))]);
            MasterVisibility::applyReadScope($q, $user, $branchId);
            if (!$q->exists()) {
                $msg = 'There is no agreement type named "' . trim($data['agreement_type']) . '". Add it under Agreement Type first.';
                return response()->json(['status' => false, 'message' => $msg, 'errors' => ['agreement_type' => [$msg]]], 422);
            }
        }
        if (isset($data['segment']) && empty($data['segment_ids'])
            && $msg = \App\Support\LibrarySegments::problemMessage((int) $user->client_id, $data['segment'], $docBranch,
                $data['regulatory'] ?? $existing?->regulatory)) {
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['segment' => [$msg]]], 422);
        }
        return null;
    }

    /** Two agreements of the same type may not share a title inside one scope. */
    private function duplicateTitle($user, string $title, string $type, $exceptId = null): bool
    {
        $q = ClmAgreementLibrary::query()
            ->whereRaw('LOWER(TRIM(title)) = ?', [mb_strtolower(trim($title))])
            ->whereRaw('LOWER(TRIM(agreement_type)) = ?', [mb_strtolower(trim($type))]);
        if ($exceptId) $q->whereKeyNot($exceptId);
        MasterVisibility::applyReadScope($q, $user, $user->branch_id ?: null);
        return $q->exists();
    }

    private function duplicateTitleResponse(string $title)
    {
        $msg = "An agreement titled \"{$title}\" already exists for this type. Pick a different title.";
        return response()->json(['status' => false, 'message' => $msg, 'errors' => ['title' => [$msg]]], 422);
    }

    public function typesIndex(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }
        $this->normaliseListAliases($request);
        $this->clmValidateList($request);

        $branchFilter = $request->integer('branch_id') ?: null;
        $typeQuery = ClmAgreementType::query()->with('creator:id,name')->orderByDesc('id');
        MasterVisibility::applyReadScope($typeQuery, $user, $branchFilter);
        $this->applyClmListParams($typeQuery, $request, ['name', 'code', 'description']);

        $perPage = $this->perPage($request);
        $page    = max(1, (int) $request->input('page', 1));
        if (!$perPage && ($stop = $this->unpagedTooLarge($typeQuery))) return $stop;
        $total = $perPage ? (clone $typeQuery)->reorder()->toBase()->count() : null;
        $rows = $perPage ? $typeQuery->forPage($page, $perPage)->get() : $typeQuery->get();

        /* One GROUP BY over the whole library per call was ~850 ms; it only changes
           when an agreement is saved, which is what the CLM version counter tracks. */
        $usedCounts = $this->clmCached('agt-usage:b' . ($branchFilter ?: 0), (int) $user->client_id,
            function () use ($user, $branchFilter) {
                $q = ClmAgreementLibrary::query();
                MasterVisibility::applyReadScope($q, $user, $branchFilter);
                return $q->selectRaw('LOWER(agreement_type) as t, COUNT(*) as c')
                    ->groupBy('t')->pluck('c', 't')->all();
            });
        $rows->transform(function ($row) use ($usedCounts) {
            $row->in_use = (int) ($usedCounts[mb_strtolower((string) $row->name)] ?? 0);
            // The list shows "Created by" as a name; created_by alone left it as a dash.
            $row->setAttribute('created_by_name', $row->creator?->name);
            return $row;
        });

        return response()->json(['status' => true, 'data' => $rows, 'count' => $rows->count(), 'total' => $total ?? $rows->count()]);
    }

    public function typesStore(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $request->validate([
            'name'        => 'required|string|max:255',
            'description' => 'required|string|max:500',
        ]);

        $name = trim($data['name']);
        if ($this->hasMarkup($name)) {
            $msg = 'The name cannot contain HTML or < > characters.';
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
        }
        $dupQuery = ClmAgreementType::query()->whereRaw('LOWER(name) = ?', [mb_strtolower($name)]);
        MasterVisibility::applyReadScope($dupQuery, $user, $saveBranch);
        if ($dupQuery->exists()) {
            return response()->json([
                'status'  => false,
                'message' => "An agreement type named \"{$name}\" already exists. Pick a different name.",
            ], 409);
        }

        $row = DB::transaction(function () use ($user, $data, $name, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Re-checked under the lock: two parallel creates both cleared the check above.
            $again = ClmAgreementType::query()->whereRaw('LOWER(name) = ?', [mb_strtolower($name)]);
            MasterVisibility::applyReadScope($again, $user, $saveBranch);
            if ($again->exists()) return null;
            $code = $this->nextCode(ClmAgreementType::class, $user->client_id, $saveBranch, 'AT-');
            return ClmAgreementType::create([
                'client_id'   => $user->client_id,
                'branch_id'   => $saveBranch,
                'code'        => $code,
                'name'        => $name,
                'description' => trim($data['description']),
                'created_by'  => $user->id,
                'updated_by'  => $user->id,
            ]);
        });
        if (!$row) {
            return response()->json([
                'status'  => false,
                'message' => "An agreement type named \"{$name}\" already exists. Pick a different name.",
            ], 409);
        }
        return response()->json(['status' => true, 'data' => $row], 201);
    }

    public function typesUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmAgreementType::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        // Disable / enable only: a status change is direct, with no in-use check.
        if ($request->has('status') && count(array_diff(array_keys($request->all()), ['status'])) === 0) {
            $request->validate(['status' => 'required|in:active,inactive']);
            $row->update(['status' => $request->input('status'), 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        $inUse = ClmAgreementLibrary::where('client_id', $user->client_id)
            ->whereRaw('LOWER(agreement_type) = ?', [mb_strtolower($row->name)])
            ->count();
        if ($inUse > 0) {
            return response()->json([
                'status'  => false,
                'message' => "This agreement type is used by {$inUse} agreement" . ($inUse === 1 ? '' : 's') . " in the Agreement Library and can no longer be edited.",
            ], 409);
        }

        $data = $request->validate([
            'name'        => 'sometimes|required|string|max:255',
            'description' => 'sometimes|required|string|max:500',
        ]);
        if (isset($data['name']))        $data['name']        = trim($data['name']);
        if (isset($data['description'])) $data['description'] = trim($data['description']);

        if (isset($data['name']) && $this->hasMarkup($data['name'])) {
            $msg = 'The name cannot contain HTML or < > characters.';
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
        }

        if (isset($data['name'])) {
            $clash = ClmAgreementType::where('client_id', $user->client_id)
                ->where('id', '!=', $row->id)
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($data['name'])])
                ->exists();
            if ($clash) {
                return response()->json([
                    'status'  => false,
                    'message' => "Another agreement type named \"{$data['name']}\" already exists. Pick a different name.",
                ], 409);
            }
        }

        $data['updated_by'] = $user->id;
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function typesDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $row = $this->findForWrite(ClmAgreementType::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $inUse = ClmAgreementLibrary::where('client_id', $user->client_id)
            ->whereRaw('LOWER(agreement_type) = ?', [mb_strtolower($row->name)])
            ->count();
        if ($inUse > 0) {
            return response()->json([
                'status'  => false,
                'message' => "This agreement type is used by {$inUse} agreement" . ($inUse === 1 ? '' : 's') . " in the Agreement Library. Delete " . ($inUse === 1 ? 'that agreement' : 'those agreements') . " first.",
            ], 409);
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
            'regulatory' => ['nullable', Rule::in(ClmAgreementLibrary::REG_VALUES)],
            'agr_status' => ['nullable', Rule::in(self::AGR_STATUSES)],
            'signing'    => 'nullable|boolean',
            'document_scope' => ['nullable', Rule::in(ClmAgreementLibrary::SCOPE_VALUES)],
        ]);

        $branchFilter = $request->integer('branch_id') ?: null;
        /* Never select content / header_config / footer_config: at ~8 KB a row they turned
           the whole library into a 30 MB reply. /{id} has them. */
        $libQuery = ClmAgreementLibrary::query()->select(self::LIST_COLUMNS)
            ->with('creator:id,name')->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($libQuery, $user, $branchFilter);

        if ($t = trim((string) $request->input('agreement_type', ''))) $libQuery->where('agreement_type', $t);
        if ($r = $request->input('regulatory'))  $libQuery->where('regulatory', $r);
        if ($a = $request->input('agr_status'))  $libQuery->where('agr_status', $a);
        if ($request->filled('signing'))         $libQuery->where('signing', $request->boolean('signing'));
        if ($seg = trim((string) $request->input('segment', ''))) {
            $libQuery->where('segment', 'ilike', '%' . addcslashes($seg, '%_\\') . '%');
        }
        $this->applyClmListParams($libQuery, $request, ['title', 'code', 'agreement_type', 'party', 'segment'],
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

        $signedIds = ClmSignatureRequest::signedDraftIds($user->client_id, ClmSignatureRequest::DOC_AGREEMENT);
        $usedIds   = ClmSignatureRequest::usedDraftIds($user->client_id, ClmSignatureRequest::DOC_AGREEMENT);
        $rows->each(function ($r) use ($signedIds, $usedIds) {
            $r->setAttribute('is_signed', in_array((int) $r->id, $signedIds, true));
            $r->setAttribute('in_use', in_array((int) $r->id, $usedIds, true));
            // The list shows the author as a name; created_by alone left it as a dash.
            $r->setAttribute('created_by_name', $r->creator?->name);
        });

        return response()->json(['status' => true, 'data' => $rows, 'count' => $rows->count(),
            'total' => $total ?? $rows->count(), 'scope_counts' => $scopeCounts]);
    }

    public function libraryForParty(Request $request, $party)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }

        /* Always list columns only. This fed a picker and was shipping every row's drafted
           body - 29.8 MB - which the picker never reads. */
        $q = ClmAgreementLibrary::query()->select(self::LIST_COLUMNS)->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($q, $user, $request->integer('branch_id') ?: null);
        $key = strtolower(trim((string) $party));

        if ($key === 'buyer' || $key === 'customer') {
            $q->where('party', 'like', '%Buyer%');
        } elseif ($key === 'consignee') {
            $q->where('party', 'like', '%Consignee%');
        } elseif ($key === 'supplier') {
            $token = SupplierPartyToken::forVendorTypeId(
                $request->integer('vendor_type_id') ?: null,
                (int) $user->client_id,
            ) ?: SupplierPartyToken::forVendorTypeName($request->query('vendor_type'));

            if ($token) {
                SupplierPartyToken::applyToQuery($q, $token);
            } else {
                $q->where('party', 'like', '%Supplier-%');
            }
        } else {
            $q->where('party', 'like', '%' . $party . '%');
        }

        // Only agreements that are switched on can be attached to a party.
        if (!$request->boolean('include_inactive')) $q->where('status', 'active');

        $perPage = $this->perPage($request);
        if (!$perPage && ($stop = $this->unpagedTooLarge($q))) return $stop;
        $rows = $perPage ? $q->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $q->get();

        return response()->json(['status' => true, 'data' => $rows, 'count' => $rows->count()]);
    }

    public function libraryShow(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $lookup = ClmAgreementLibrary::query()->with('creator:id,name')->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);

        $row = $lookup->firstOrFail();
        $row->setAttribute('created_by_name', $row->creator?->name);
        // Picked in a lead (a signature request drafted, sent or signed): the edit wizard freezes Stage 1.
        $row->setAttribute('in_lead', ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_AGREEMENT));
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
            'agreement_type' => 'required|string|max:255',
            'document_scope' => ['sometimes', 'required', Rule::in(ClmAgreementLibrary::SCOPE_VALUES)],
            'title'          => 'required|string|max:255',
            'purpose'        => 'nullable|string|max:1000',
            'party'          => 'required|string|max:255',
            // These three columns are NOT NULL with defaults; a literal null used to be a 500.
            'regulatory'     => ['sometimes', Rule::in(ClmAgreementLibrary::REG_VALUES)],
            'signing'        => 'sometimes|boolean',
            'segment'        => 'nullable|string|max:1024',
            'segment_ids'    => 'nullable|array|max:50',
            'segment_ids.*'  => 'integer',
            'agr_status'     => ['sometimes', Rule::in(self::AGR_STATUSES)],
            'content'        => 'nullable|string',
            'header_config'  => 'nullable|array',
            'footer_config'  => 'nullable|array',
        ]);

        if ($bad = $this->applySegmentIds($user, $data)) return $bad;
        if ($bad = $this->rejectLibraryPayload($user, $data, null, $saveBranch)) return $bad;
        if ($over = $this->contentOverLimit($data)) return $over;

        $row = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Re-checked under the lock: two parallel creates both cleared the check before.
            if ($this->duplicateTitle($user, $data['title'], $data['agreement_type'])) return null;
            $code = $this->nextCode(ClmAgreementLibrary::class, $user->client_id, $saveBranch, 'A-');
            return ClmAgreementLibrary::create([
                'client_id'      => $user->client_id,
                'branch_id'      => $saveBranch,
                'code'           => $code,
                'agreement_type' => trim($data['agreement_type']),
                // Spelled out so the created row answers with its scope, not a null the column defaults away.
                'document_scope' => $data['document_scope'] ?? 'domestic',
                'title'          => trim($data['title']),
                'purpose'        => isset($data['purpose']) ? trim($data['purpose']) : null,
                'party'          => trim($data['party']),
                'regulatory'     => $data['regulatory'] ?? ClmAgreementLibrary::REG_LESS,
                'signing'        => $data['signing']     ?? true,
                'segment'        => $data['segment']     ?? null,
                ...(!empty($data['segment_ids']) ? ['segment_ids' => $data['segment_ids']] : []),
                'agr_status'     => $data['agr_status']  ?? 'Active',
                'content'        => $data['content']     ?? null,
                'header_config'  => $data['header_config'] ?? null,
                'footer_config'  => $data['footer_config'] ?? null,
                'created_by'     => $user->id,
                'updated_by'     => $user->id,
            ]);
        });
        if (!$row) return $this->duplicateTitleResponse($data['title']);
        return response()->json(['status' => true, 'data' => $row->makeHidden('content')], 201);
    }

    public function libraryUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmAgreementLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $this->normaliseScopeAlias($request);

        // Disable / enable only: a status change is direct, even for a used agreement.
        if ($request->has('status') && count(array_diff(array_keys($request->all()), ['status'])) === 0) {
            $request->validate(['status' => 'required|in:active,inactive']);
            $row->update(['status' => $request->input('status'), 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        // Used in a lead: Stage 1 (details and parties) is frozen; only the content, header and footer change.
        $inLead = ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_AGREEMENT);

        $data = $request->validate([
            'agreement_type' => 'sometimes|required|string|max:255',
            'document_scope' => ['sometimes', 'required', Rule::in(ClmAgreementLibrary::SCOPE_VALUES)],
            'title'          => 'sometimes|required|string|max:255',
            'purpose'        => 'nullable|string|max:1000',
            'party'          => 'sometimes|required|string|max:255',
            // Not nullable: these columns are NOT NULL, so a literal null was a 500.
            'regulatory'     => ['sometimes', 'required', Rule::in(ClmAgreementLibrary::REG_VALUES)],
            'signing'        => 'sometimes|required|boolean',
            'segment'        => 'nullable|string|max:1024',
            'segment_ids'    => 'nullable|array|max:50',
            'segment_ids.*'  => 'integer',
            'agr_status'     => ['sometimes', 'required', Rule::in(self::AGR_STATUSES)],
            'content'        => 'nullable|string',
            'header_config'  => 'nullable|array',
            'footer_config'  => 'nullable|array',
        ]);
        if ($inLead) {
            $data = Arr::except($data, ['agreement_type', 'document_scope', 'title', 'purpose', 'party', 'regulatory', 'segment', 'segment_ids']);
        }

        if ($bad = $this->applySegmentIds($user, $data)) return $bad;
        if ($bad = $this->rejectLibraryPayload($user, $data, null, $row->branch_id ? (int) $row->branch_id : null, $row)) return $bad;
        if (isset($data['title']) || isset($data['agreement_type'])) {
            $title = $data['title'] ?? (string) $row->title;
            $type  = $data['agreement_type'] ?? (string) $row->agreement_type;
            if ($this->duplicateTitle($user, $title, $type, $row->id)) return $this->duplicateTitleResponse($title);
        }
        if ($over = $this->contentOverLimit($data, $this->htmlTextLength($row->content))) return $over;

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

    public function uploadHeaderLogo(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $request->validate(['logo' => 'required|file|mimes:png,jpg,jpeg,svg,webp|max:5120']);

        $clientSlug = $user->client_id ? 'c' . $user->client_id : 'public';
        $folder = "agreement_library/{$clientSlug}/logos";
        $file   = $request->file('logo');
        $ext    = strtolower($file->getClientOriginalExtension() ?: 'png');
        $filename = Str::random(16) . '.' . $ext;
        $path = $file->storeAs($folder, $filename, 'public');

        return response()->json([
            'path' => $path,
            'url'  => file_url($path),
        ]);
    }

    public function libraryDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $row = $this->findForWrite(ClmAgreementLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        if (ClmSignatureRequest::hasReferencingDraft($user->client_id, (int) $row->id, ClmSignatureRequest::DOC_AGREEMENT)) {
            return response()->json([
                'status'  => false,
                'message' => 'This agreement is in use (used in a lead / sent for signature) and cannot be deleted.',
            ], 422);
        }

        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    public function applicableForLead(Request $request, $leadId)
    {
        $user = $request->user(); if (!$user) abort(401);

        $lead = Lead::where('client_id', $user->client_id)->findOrFail((int) $leadId);

        $light = $request->boolean('light');

        $stage5Complete = (int) ($lead->lead_stage_id ?? 1) >= 6;

        $pi = ProformaInvoice::where('client_id', $user->client_id)
            ->where('opp_id', $lead->id)
            ->where('status', '!=', 'cancelled')
            ->orderByDesc('id')
            ->first();

        $quotation = Quotation::where('client_id', $user->client_id)
            ->where('opp_id', $lead->id)
            ->where('status', '!=', 'cancelled')
            ->orderByDesc('id')
            ->first();

        $source = $pi ?: $quotation;

        $sourceItems = $source
            ? $source->items()->whereNotNull('product_id')->get(['product_id'])
            : collect();
        $productIds = $sourceItems->pluck('product_id')->filter()->unique()->values();

        $segmentIds = Product::where('client_id', $user->client_id)
            ->whereIn('id', $productIds)
            ->whereNotNull('segment_id')
            ->pluck('segment_id')
            ->unique()
            ->values();

        $segments = ClmSegment::where('client_id', $user->client_id)
            ->whereIn('id', $segmentIds)
            ->orderBy('regulatory_status')
            ->orderBy('code')
            ->get();

        $sigRows = $source
            ? ClmSignatureRequest::where('client_id', $user->client_id)
                ->where('document_type', ClmSignatureRequest::DOC_AGREEMENT)
                ->where('lead_id', $lead->id)
                ->whereNull('deleted_at')
                ->orderByDesc('id')
                ->get()
            : collect();

        $latestPerAgreement = [];
        foreach ($sigRows as $r) {
            $ids = is_array($r->trade_doc_ids) ? $r->trade_doc_ids : [];
            foreach ($ids as $aid) {
                if (!isset($latestPerAgreement[$aid])) {
                    $latestPerAgreement[$aid] = $r;
                }
            }
        }

        $tdSigRows = $source
            ? ClmSignatureRequest::where('client_id', $user->client_id)
                ->where('document_type', ClmSignatureRequest::DOC_TRADE)
                ->where('lead_id', $lead->id)
                ->whereNull('deleted_at')
                ->orderByDesc('id')
                ->get()
            : collect();
        $latestPerTradeDoc = [];
        foreach ($tdSigRows as $r) {
            $ids = is_array($r->trade_doc_ids) && !empty($r->trade_doc_ids)
                ? $r->trade_doc_ids
                : [$r->trade_doc_id];
            foreach ((array) $ids as $tid) {
                $tid = (int) $tid;
                if ($tid && !isset($latestPerTradeDoc[$tid])) {
                    $latestPerTradeDoc[$tid] = $r;
                }
            }
        }

        $customer  = $lead->customer_id  ? Customer::with('primaryAddress')->find($lead->customer_id)   : null;
        $consignee = $lead->consignee_id ? Consignee::with('primaryAddress')->find($lead->consignee_id) : null;
        $partyOwners = array_values(array_filter([
            $customer  ? ['party' => 'customer',  'model' => $customer]  : null,
            $consignee ? ['party' => 'consignee', 'model' => $consignee] : null,
        ]));

        // Same party only when the consignee is this customer's own "Same as Customer" consignee.
        $buyerEqualsConsignee = !$consignee || $consignee->isSameAsCustomer($lead->customer_id);

        $needs = [];
        $attachedAt = [];
        if (\App\Support\TableColumns::tableExists('clm_lead_doc_needs')) {
            foreach (DB::table('clm_lead_doc_needs')->where('lead_id', $lead->id)->get() as $n) {
                $needs[$n->doc_kind . ':' . $n->doc_id] = (bool) $n->needed;
                if ($n->needed && $n->updated_at) $attachedAt[$n->doc_kind . ':' . $n->doc_id] = $n->updated_at;
            }
        }
        $iso = fn($d) => $d ? \Illuminate\Support\Carbon::parse($d)->toISOString() : null;
        // generated_at: when the document was attached to the deal (marked needed), else the PI (or quotation) date.
        $generatedAt = fn(string $kind, $id) => $iso($attachedAt[$kind . ':' . $id] ?? $source?->created_at);
        $shipment = \App\Models\ShipmentOrder::where('client_id', $user->client_id)
            ->where('lead_id', $lead->id)
            ->orderByDesc('id')
            ->first(['id', 'shipment_code', 'created_at']);

        $piDocSig = $pi
            ? ClmSignatureRequest::where('client_id', $user->client_id)
                ->where('lead_id', $lead->id)
                ->where('document_type', ClmSignatureRequest::DOC_PROFORMA_INVOICE)
                ->whereNull('deleted_at')
                ->orderByDesc('id')
                ->first()
            : null;

        $segmentsOut = [];
        $tdUploadsByOwner = null;
        foreach ($segments as $seg) {
            $agreements = $this->libraryRowsForSegment(ClmAgreementLibrary::query(), (int) $user->client_id, $seg, 'agr_status', 'Active')
                ->filter(fn (ClmAgreementLibrary $a) => $this->partyIncluded($a->party, $buyerEqualsConsignee))
                ->values();

            $agreementsOut = $agreements->map(function (ClmAgreementLibrary $a) use ($latestPerAgreement, $needs, $light, $generatedAt) {
                $req = $latestPerAgreement[$a->id] ?? null;
                $sigOut = null;
                if ($req) {
                    $signedPaths = is_array($req->signed_document_paths) ? $req->signed_document_paths : [];
                    $first = $signedPaths[0] ?? [];
                    $sigOut = [
                        'id'                    => $req->id,
                        'status'                => $req->status,
                        'sent_at'               => optional($req->created_at)->toIso8601String(),
                        'completed_at'          => optional($req->completed_at)->toIso8601String(),
                        'signed_url'            => $first['file_url'] ?? $first['url'] ?? null,
                        'certificate_url'       => $req->certificate_path ? file_url($req->certificate_path) : null,
                        'reminder_count'        => (int) ($req->reminder_count ?? 0),
                        'last_reminder_sent_at' => optional($req->last_reminder_sent_at)->toIso8601String(),
                    ];
                }
                return [
                    'id'             => $a->id,
                    'code'           => $a->code,
                    'title'          => $a->title,
                    'agreement_type' => $a->agreement_type,
                    'party'          => $a->party,
                    'regulatory'     => $a->regulatory,
                    'segment'        => $a->segment,
                    'required'       => $a->regulatory === 'highly' ? 'REQ' : 'OPT',
                    'needed'         => $needs['agreement:' . $a->id] ?? null,
                    'updated_at'     => optional($a->updated_at)->toDateString(),
                    'signature_request' => $sigOut,
                    'generated_at'   => $generatedAt('agreement', $a->id),
                    'content'        => $light ? null : $a->content,
                    'header_config'  => is_array($a->header_config) ? $a->header_config : null,
                    'footer_config'  => is_array($a->footer_config) ? $a->footer_config : null,
                ];
            })->values();

            $segmentsOut[] = [
                'id'         => $seg->id,
                'code'       => $seg->code,
                'name'       => $seg->name,
                'regulatory' => $seg->regulatory_status,
                'agreements' => $agreementsOut,
                'trade_documents' => array_map(
                    fn($d) => $d + ['generated_at' => $generatedAt('trade_doc', $d['db_id'] ?? '')],
                    $this->segmentTradeDocs($seg, (int) $user->client_id, $partyOwners, $latestPerTradeDoc, $needs, $buyerEqualsConsignee, $tdUploadsByOwner),
                ),
            ];
        }

        $masterCounts = ClmSegment::where('client_id', $user->client_id)
            ->where('status', 'active')
            ->selectRaw('regulatory_status, COUNT(*) as c')
            ->groupBy('regulatory_status')
            ->pluck('c', 'regulatory_status');
        $leadCounts = collect($segments)->groupBy('regulatory_status')->map->count();

        return response()->json([
            'status' => true,
            'data'   => [
                'stage5Complete'       => $stage5Complete,
                'buyerEqualsConsignee' => $buyerEqualsConsignee,
                'lead' => [
                    'id'   => $lead->id,
                    'code' => $lead->opp_code ?? null,
                    'opportunity_date' => $iso($lead->created_at),
                    'shipment_code'    => $shipment?->shipment_code,
                    'shipment_date'    => $iso($shipment?->created_at),
                    'customer' => $customer ? [
                        'id'      => $customer->id,
                        'code'    => $customer->customer_code,
                        'name'    => $customer->company_name,
                        'email'   => $customer->primary_email,
                        'country' => $customer->primaryAddress?->country,
                        'segment' => $customer->segment,
                    ] : null,
                    'consignee' => $consignee ? [
                        'id'      => $consignee->id,
                        'code'    => $consignee->consignee_code,
                        'name'    => $consignee->company_name,
                        'email'   => $consignee->primary_email,
                        'country' => $consignee->primaryAddress?->country,
                        'segment' => $consignee->segment,
                    ] : null,
                ],
                'pi' => $pi ? [
                    'id'     => $pi->id,
                    'code'   => $pi->code ?? null,
                    'status' => $pi->status ?? null,
                ] : null,
                'pi_document' => $pi ? [
                    'pi_id'   => (int) $pi->id,
                    'pi_code' => (string) ($pi->code ?: ('PI-' . $pi->id)),
                    'name'    => 'Proforma Invoice (' . ($pi->code ?: ('PI-' . $pi->id)) . ')',
                    'generated_at' => $iso($pi->created_at),
                    'status'  => $piDocSig?->status ?? 'Pending',
                    'signature_request' => $piDocSig ? (function () use ($piDocSig) {
                        $signedPaths = is_array($piDocSig->signed_document_paths) ? $piDocSig->signed_document_paths : [];
                        $first = $signedPaths[0] ?? [];
                        return [
                            'id'                    => $piDocSig->id,
                            'status'                => $piDocSig->status,
                            'sent_at'               => optional($piDocSig->created_at)->toIso8601String(),
                            'completed_at'          => optional($piDocSig->completed_at)->toIso8601String(),
                            'signed_url'            => $first['file_url'] ?? $first['url'] ?? null,
                            'certificate_url'       => $piDocSig->certificate_path ? file_url($piDocSig->certificate_path) : null,
                            'reminder_count'        => (int) ($piDocSig->reminder_count ?? 0),
                            'last_reminder_sent_at' => optional($piDocSig->last_reminder_sent_at)->toIso8601String(),
                        ];
                    })() : null,
                ] : null,
                'quotation' => $quotation ? [
                    'id'     => $quotation->id,
                    'code'   => $quotation->code ?? null,
                    'status' => $quotation->status ?? null,
                ] : null,
                'totals' => [
                    'highly' => [
                        'matched' => (int) ($leadCounts['highly'] ?? 0),
                        'total'   => (int) ($masterCounts['highly'] ?? 0),
                    ],
                    'less' => [
                        'matched' => (int) ($leadCounts['less'] ?? 0),
                        'total'   => (int) ($masterCounts['less'] ?? 0),
                    ],
                ],
                'segments' => $segmentsOut,
            ],
        ]);
    }

    private function partyForBuyerConsignee(?string $party): array
    {
        $tokens = array_filter(array_map(
            fn ($t) => strtolower(trim($t)),
            explode(',', (string) $party)
        ));
        $forBuyer     = in_array('buyer', $tokens, true);
        $forConsignee = in_array('consignee', $tokens, true);

        if (empty($tokens)) {
            return [true, true, true];
        }
        return [$forBuyer || $forConsignee, $forBuyer, $forConsignee];
    }

    private function partyIncluded(?string $party, bool $buyerEqualsConsignee): bool
    {
        [$applicable, $forBuyer, $forConsignee] = $this->partyForBuyerConsignee($party);
        if (!$applicable) return false;
        return $buyerEqualsConsignee ? ($forBuyer && !$forConsignee) : true;
    }

    public function setLeadDocNeed(Request $request, int $leadId)
    {
        $user = $request->user(); if (!$user) abort(401);

        $data = $request->validate([
            'items'             => ['required', 'array', 'min:1'],
            'items.*.doc_kind'  => ['required', 'in:trade_doc,agreement'],
            'items.*.doc_id'    => ['required', 'integer'],
            'items.*.needed'    => ['required', 'boolean'],
        ]);

        $lead = Lead::where('client_id', $user->client_id)->findOrFail($leadId);

        foreach ($data['items'] as $it) {
            DB::table('clm_lead_doc_needs')->updateOrInsert(
                ['lead_id' => $lead->id, 'doc_kind' => $it['doc_kind'], 'doc_id' => (int) $it['doc_id']],
                [
                    'client_id'  => $user->client_id,
                    'needed'     => (bool) $it['needed'],
                    'decided_by' => $user->id,
                    'updated_at' => now(),
                    'created_at' => now(),
                ],
            );
        }

        return response()->json(['status' => true, 'saved' => count($data['items'])]);
    }

    /**
     * Active library rows (agreements or trade documents) of one segment: by
     * segment id when the row has ids, else by name/code as before; the row's
     * regulatory must equal the segment's (App\Support\LibrarySegments).
     */
    /* `status` is the Disable / Enable switch, `agr_status` the workflow state. Only
       agr_status was checked here, so a disabled row was still offered and sent. */
    private function libraryRowsForSegment($query, int $cid, $seg, string $statusCol, string $statusVal)
    {
        return \App\Support\LibrarySegments::scopeForSegment($query->where('client_id', $cid), $seg)
            ->where($statusCol, $statusVal)
            ->where('status', 'active')
            ->orderBy('id')
            ->get();
    }

    private function segmentTradeDocs($seg, int $cid, array $partyOwners, array $latestPerTradeDoc = [], array $needs = [], bool $buyerEqualsConsignee = false, ?array &$uploadsCache = null): array
    {
        $docs = $this->libraryRowsForSegment(ClmTradeDocLibrary::query(), $cid, $seg, 'status', 'active');
        if ($docs->isEmpty()) return [];

        if ($uploadsCache === null) {
            $uploadsCache = [];
            foreach ($partyOwners as $owner) {
                $model = $owner['model'];
                $uploadsCache[$owner['party']] = SegmentDocUpload::where('uploadable_type', get_class($model))
                    ->where('uploadable_id', $model->id)
                    ->where('category', 'td')
                    ->get()
                    ->keyBy('doc_code');
            }
        }
        $uploadsByOwner = $uploadsCache;

        $out = [];
        foreach ($docs as $m) {
            $docCode = $m->code;

            [, $forBuyer, $forConsignee] = $this->partyForBuyerConsignee($m->party);
            if (!$this->partyIncluded($m->party, $buyerEqualsConsignee)) { continue; }

            $uploaded = null;
            foreach ($uploadsByOwner as $ups) {
                if ($hit = $ups->get($docCode)) { $uploaded = $hit; break; }
            }

            $req = $latestPerTradeDoc[(int) $m->id] ?? null;
            $sigOut = null;
            if ($req) {
                $signedPaths = is_array($req->signed_document_paths) ? $req->signed_document_paths : [];
                $first = $signedPaths[0] ?? [];
                $sigOut = [
                    'id'                    => $req->id,
                    'status'                => $req->status,
                    'sent_at'               => optional($req->created_at)->toIso8601String(),
                    'completed_at'          => optional($req->completed_at)->toIso8601String(),
                    'signed_url'            => $first['file_url'] ?? $first['url'] ?? null,
                    'certificate_url'       => $req->certificate_path ? file_url($req->certificate_path) : null,
                    'reminder_count'        => (int) ($req->reminder_count ?? 0),
                    'last_reminder_sent_at' => optional($req->last_reminder_sent_at)->toIso8601String(),
                ];
            }

            $out[] = [
                'db_id'            => $m->id,
                'name'             => $m->name ?? ($m->title ?? $docCode),
                'title'            => $m->title ?? ($m->name ?? $docCode),
                'reference'        => $m->code ?? $docCode,
                'doc_code'         => (string) $docCode,
                'requirement'      => $seg->regulatory_status === 'highly' ? 'M' : 'O',
                'needed'           => $needs['trade_doc:' . $m->id] ?? null,
                'applicable_party' => (string) ($m->party ?? ''),
                'for_buyer'        => $forBuyer,
                'for_consignee'    => $forConsignee,
                'status'           => $uploaded ? 'Verified' : 'Pending',
                'attachment'       => $uploaded?->attachment_name,
                'attachment_url'   => $uploaded?->attachment_url,
                'signature_request' => $sigOut,
            ];
        }
        return $out;
    }

    public function downloadDocx(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        $lookup = ClmAgreementLibrary::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $user->branch_id ?: null);
        $row = $lookup->firstOrFail();

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        $sizeRequested = $request->filled('size') || $request->filled('orient');
        if (!$sizeRequested && $row->docx_path && Storage::disk('public')->exists($row->docx_path)) {
            $name = $row->docx_original_name ?: ($row->code ?: 'agreement') . '.docx';
            try {
                return Storage::disk('public')->download($row->docx_path, $name);
            } catch (\Throwable $e) {
            }
        }

        $phpWord = new PhpWord();
        $phpWord->setDefaultFontName('Arial');
        $phpWord->setDefaultFontSize(11);
        $section = $phpWord->addSection($this->docxPageStyle($request));

        $headerCfg = is_array($row->header_config) ? $row->header_config : [];
        $footerCfg = is_array($row->footer_config) ? $row->footer_config : [];
        $client    = \App\Models\Client::find($row->client_id);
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
        $branch = $row->branch_id ? \App\Models\Branch::find($row->branch_id) : null;
        foreach (array_filter([$headerCfg['logo_path'] ?? null, $urlPath, $branch?->logo, $client?->logo]) as $path) {
            $logoAbs = self::docxLogoFile($path);
            if ($logoAbs) break;
        }
        if (!$logoAbs) {
            Log::warning('Agreement DOCX header logo unresolved', [
                'agreement_id' => $row->id,
                'logo_path'    => $headerCfg['logo_path'] ?? null,
                'logo_url'     => $headerCfg['logo_url'] ?? null,
            ]);
        }
        $this->applyDocxHeaderFooter($section, $headerCfg, $footerCfg, $logoAbs);

        if (($len = $this->htmlTextLength($row->content)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This agreement is too large to generate as a Word file — '
                    . number_format(round($len / 1024 / 1024, 2), 2) . ' MB (' . number_format($len) . ' characters). '
                    . 'The limit is ' . number_format(self::RENDER_MAX_CHARS) . ' characters of text. Please shorten or split it into smaller agreements.',
            ], 422);
        }

        $html = trim((string) $row->content);
        if ($html === '') $html = '<p></p>';

        $html    = $this->normaliseEditorHtml($html);
        $html    = $this->ensureTableColWidths($html);
        $html    = $this->toWellFormedHtml($html);

        $this->addHtmlResilient($section, $html);

        $filename = ($row->code ?: 'agreement') . '.docx';
        $tmp      = tempnam(sys_get_temp_dir(), 'agrdocx_');
        IOFactory::createWriter($phpWord, 'Word2007')->save($tmp);

        $this->sanitizeDocxXml($tmp, $this->docxUsableWidthTwips($request));

        return response()->download($tmp, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ])->deleteFileAfterSend(true);
    }

    public function downloadPdf(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        $lookup = ClmAgreementLibrary::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $user->branch_id ?: null);
        $row = $lookup->firstOrFail();

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        if (($len = $this->htmlTextLength($row->content)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This agreement is too large to generate as a PDF — '
                    . number_format(round($len / 1024 / 1024, 2), 2) . ' MB (' . number_format($len) . ' characters). '
                    . 'The limit is ' . number_format(self::RENDER_MAX_CHARS) . ' characters of text. Please shorten or split it into smaller agreements.',
            ], 422);
        }

        $html = trim((string) $row->content);
        if ($html === '') $html = '<p><em>No content saved for this agreement yet.</em></p>';
        $processedHtml = $this->normaliseEditorHtml($html);

        $headerConfig = is_array($row->header_config) ? $row->header_config : [];
        $footerConfig = is_array($row->footer_config) ? $row->footer_config : [];
        $client = \App\Models\Client::find($row->client_id);

        $urlPath = (isset($headerConfig['logo_url']) && preg_match('#/storage/(.+)$#', (string) $headerConfig['logo_url'], $m)) ? $m[1] : null;
        $headerLogoBase64 = '';
        foreach (array_filter([$headerConfig['logo_path'] ?? null, $urlPath, $client?->logo]) as $path) {
            try {
                if (Storage::disk('public')->exists($path)) { $headerLogoBase64 = base64_encode(Storage::disk('public')->get($path)); break; }
            } catch (\Throwable $e) { }
        }

        $pdf = \Barryvdh\DomPDF\Facade\Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $row,
            'party'            => null,
            'modelName'        => '',
            'processedHtml'    => $processedHtml,
            'generatedDate'    => now()->format('d/m/Y'),
            'requestId'        => $row->code ?: 'SAMPLE',
            'signers'          => [],
            'client'           => $client,
            'headerConfig'     => $headerConfig,
            'footerConfig'     => $footerConfig,
            'headerLogoBase64' => $headerLogoBase64,
        ])->setPaper(
            strtolower((string) $request->query('size', 'a4')) === 'a3' ? 'a3' : 'a4',
            strtolower((string) $request->query('orient', 'portrait')) === 'landscape' ? 'landscape' : 'portrait'
        )->setOption('isPhpEnabled', true);

        return $pdf->download(($row->code ?: 'agreement') . '.pdf');
    }

    public function uploadDocx(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $row = $this->findForWrite(ClmAgreementLibrary::class, $user, $id);
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        /* As in libraryUpdate: the content can change even when the agreement is used in a lead
           (only its Stage 1 details are frozen), so a Word upload / replace is allowed. */

        $request->validate(['docx' => ['required', 'file', 'max:' . self::DOCX_MAX_KB]]);
        $uploadExt = strtolower((string) $request->file('docx')->getClientOriginalExtension());
        if (!in_array($uploadExt, ['doc', 'docx'], true)) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'docx' => 'The file must be a Word document (.doc or .docx).',
            ]);
        }

        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        $file       = $request->file('docx');
        $clientSlug = $user->client_id ? 'c' . $user->client_id : 'public';
        $folder     = "agreement_library/{$clientSlug}/a{$row->id}";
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
            $row = ClmAgreementLibrary::where('client_id', $user->client_id)->find($data['id']);
        }

        $html = trim((string) ($data['content'] ?? ($row->content ?? '')));
        if ($html === '') {
            $html = '<p><em>Nothing to preview yet — start typing in the editor.</em></p>';
        }

        if (($len = $this->htmlTextLength($html)) > $this->renderLimitWithMargin(self::RENDER_MAX_CHARS)) {
            return response()->json([
                'status'  => false,
                'message' => 'This draft is too large to preview — ' . number_format($len)
                    . ' characters against a limit of ' . number_format(self::RENDER_MAX_CHARS) . '.',
            ], 422);
        }

        $processedHtml = preg_replace_callback(
            '/(<[^>]*>)|\{\{\s*([^{}]+?)\s*\}\}/',
            fn ($m) => $m[1] !== '' ? $m[1] : '<span style="color:#0e7490;background:#ecfeff;border:1px solid #a5e6f1;border-radius:5px;padding:0 4px;font-size:9pt">{{' . $m[2] . '}}</span>',
            $html
        );

        $client       = \App\Models\Client::find($user->client_id);
        $headerConfig = $data['header_config'] ?? (is_array($row->header_config ?? null) ? $row->header_config : []);
        $footerConfig = $data['footer_config'] ?? (is_array($row->footer_config ?? null) ? $row->footer_config : []);
        $pageConfig   = $data['page_config']   ?? [];

        $urlPath = (isset($headerConfig['logo_url']) && preg_match('#/storage/(.+)$#', (string) $headerConfig['logo_url'], $lm)) ? $lm[1] : null;
        $headerLogoBase64 = '';
        foreach (array_filter([$headerConfig['logo_path'] ?? null, $urlPath, $client?->logo]) as $path) {
            try {
                if (Storage::disk('public')->exists($path)) {
                    $headerLogoBase64 = base64_encode(Storage::disk('public')->get($path));
                    break;
                }
            } catch (\Throwable $e) { }
        }

        $document = $row ?: new ClmAgreementLibrary(['title' => 'Agreement (draft preview)']);

        $cacheKey = 'clm:agrpreview:' . sha1(implode('|', [
            (int) $user->client_id,
            (string) ($row->code ?? 'DRAFT'),
            md5($processedHtml),
            md5(json_encode($headerConfig)),
            md5(json_encode($footerConfig)),
            md5(json_encode($pageConfig)),
            md5((string) $headerLogoBase64),
            now()->format('Y-m-d'),
        ]));
        $headers = [
            'Content-Type'        => 'application/pdf',
            'Content-Disposition' => 'inline; filename="agreement-preview.pdf"',
        ];
        try {
            if ($hit = \Illuminate\Support\Facades\Cache::get($cacheKey)) {
                return response(base64_decode($hit), 200, $headers);
            }
        } catch (\Throwable $e) {
        }

        $pdf = \Barryvdh\DomPDF\Facade\Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $document,
            'party'            => null,
            'modelName'        => 'Agreement',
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
                \Illuminate\Support\Facades\Cache::put($cacheKey, base64_encode($bytes), now()->addMinutes(10));
            } catch (\Throwable $e) {
            }
        }

        return response($bytes, 200, $headers);
    }
}
