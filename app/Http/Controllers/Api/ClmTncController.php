<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmSegment;
use App\Models\ClmDocumentCategory;
use App\Models\ClmTncLibrary;
use App\Models\Product;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use App\Support\SegmentGuard;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ClmTncController extends Controller
{
    /** The module slug every endpoint here is gated by. */
    private const MODULE = 'clm.terms_conditions';

    /** Terms are prose, not a file; 3 MB bodies were being accepted and printed into PDFs. */
    private const CONTENT_MAX = 262144;

    /** The name or short code already in this tenant's catalogue, or null. */
    private function duplicateCategory($user, string $name, ?string $shortCode, $exceptId = null): ?string
    {
        $q = ClmDocumentCategory::query();
        MasterVisibility::applyReadScope($q, $user, $user->branch_id ?: null);
        if ($exceptId) $q->where('id', '!=', $exceptId);
        $row = $q->where(function ($w) use ($name, $shortCode) {
            $w->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($name))]);
            if ($shortCode !== null && trim($shortCode) !== '') {
                $w->orWhereRaw('UPPER(TRIM(short_code)) = ?', [mb_strtoupper(trim($shortCode))]);
            }
        })->first();

        return $row?->name;
    }

    /* Route ids arrive as strings; a non-numeric one reached the bigint column and
       came back as a 500 instead of a 404. */
    private function intId($id): int
    {
        if (!is_numeric($id) || (string) (int) $id !== (string) $id || (int) $id < 1) abort(404);
        return (int) $id;
    }

    /** 403 body when the user lacks the permission, or null when allowed. */
    private function denied($user, string $action)
    {
        if ($msg = ClmMasterAccess::accessDenial($user, self::MODULE, $action)) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return null;
    }

    /* Rows with no client are the catalogue every tenant shares; only a super admin
       may rename or remove one, or the change hits every client at once. */
    private function sharedRowDenial($user, $row, string $verb)
    {
        if (($row->client_id ?? null) !== null) return null;
        if (($user->user_type ?? null) === 'super_admin') return null;
        return response()->json([
            'status'  => false,
            'message' => "This is a shared entry used by every client, so it cannot be {$verb}. Add your own instead.",
        ], 403);
    }

    /** Client-level rows (no branch) are the client admin's; branch users change only their own branch. */
    private function clientLevelDenial($user, $row)
    {
        if (($row->branch_id ?? null) !== null) return null;
        if (in_array($user->user_type ?? null, ['super_admin', 'client_admin', 'client_user'], true)) return null;
        return response()->json(['status' => false, 'message' => 'Client-level entries can only be changed by the client admin.'], 403);
    }

    public function categoriesIndex(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        $request->validate([
            'status'   => 'nullable|in:active,inactive',
            'sort'     => 'nullable|in:id_asc,id_desc,name_asc,name_desc',
            'per_page' => 'nullable|integer|min:1|max:200',
            'page'     => 'nullable|integer|min:1',
        ]);
        $sort = (string) $request->input('sort', 'id_asc');
        $query = ClmDocumentCategory::query()->orderBy(str_starts_with($sort, 'name') ? 'name' : 'id', str_ends_with($sort, 'desc') ? 'desc' : 'asc');
        MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);
        if ($request->filled('status')) $query->where('status', $request->input('status'));
        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $query->where(function ($w) use ($like, $search) {
                $w->where('name', 'ilike', $like)->orWhere('short_code', 'ilike', $like)->orWhere('code', 'ilike', $like);
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }
        $perPage = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : null;
        $total = $perPage ? (clone $query)->count() : null;
        $rows = $perPage ? $query->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $query->get();
        return response()->json(['status' => true, 'data' => $rows, 'count' => $rows->count(), 'total' => $total ?? $rows->count()]);
    }
    public function categoriesStore(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $request->validate([
            'short_code' => 'required|string|max:12',
            'name'       => ['required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'status'     => ['sometimes', Rule::in(['active', 'inactive'])],
        ]);

        $row = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Inside the lock: two parallel saves of the same name cannot both pass.
            if ($dup = $this->duplicateCategory($user, $data['name'], $data['short_code'])) {
                throw new HttpResponseException(response()->json([
                    'status'  => false,
                    'message' => "\"{$dup}\" already exists as a document category.",
                    'errors'  => ['name' => ['This document category already exists.']],
                ], 422));
            }
            $code = $this->nextCode(ClmDocumentCategory::class, $user->client_id, $saveBranch, 'DC-');
            return ClmDocumentCategory::create([
                'client_id'  => $user->client_id,
                'branch_id'  => $saveBranch,
                'code'       => $code,
                'short_code' => strtoupper(trim($data['short_code'])),
                'name'       => trim($data['name']),
                'status'     => $data['status'] ?? 'active',
                'created_by' => $user->id,
                'updated_by' => $user->id,
            ]);
        });
        return response()->json(['status' => true, 'data' => $row], 201);
    }

    public function categoriesUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        $lookup = ClmDocumentCategory::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if ($stop = $this->clientLevelDenial($user, $row)) return $stop;
        /* Only the rename is refused on a shared row. The Active / Inactive switch stays
           open, or no one but a super admin could work the 29 shared categories at all. */
        if ($request->hasAny(['name', 'short_code'])
            && ($stop = $this->sharedRowDenial($user, $row, 'renamed'))) return $stop;

        $data = $request->validate([
            'short_code' => 'sometimes|required|string|max:12',
            'name'       => ['sometimes', 'required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'status'     => ['sometimes', Rule::in(['active', 'inactive'])],
        ]);
        if (isset($data['short_code'])) $data['short_code'] = strtoupper(trim($data['short_code']));
        if (isset($data['name']))       $data['name']       = trim($data['name']);
        if ((isset($data['name']) || isset($data['short_code']))
            && ($dup = $this->duplicateCategory($user, $data['name'] ?? $row->name, $data['short_code'] ?? $row->short_code, $row->id))) {
            return response()->json([
                'status'  => false,
                'message' => "\"{$dup}\" already exists as a document category.",
                'errors'  => ['name' => ['This document category already exists.']],
            ], 422);
        }
        $data['updated_by'] = $user->id;
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function categoriesDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        $lookup = ClmDocumentCategory::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if ($stop = $this->sharedRowDenial($user, $row, 'deleted')) return $stop;
        if ($stop = $this->clientLevelDenial($user, $row)) return $stop;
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
        $request->validate([
            'status'     => 'nullable|in:active,inactive',
            'regulatory' => ['nullable', Rule::in(ClmSegment::REG_VALUES)],
            'segment_id' => 'nullable|integer|min:1',
            'created_by' => 'nullable|integer|min:1',
            'per_page'   => 'nullable|integer|min:1|max:200',
            'page'       => 'nullable|integer|min:1',
        ]);
        $query = ClmTncLibrary::query()
            ->where('scope', ClmTncLibrary::SCOPE_SEGMENT)
            ->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);

        if (in_array($status = (string) $request->input('status', ''), ['active', 'inactive'], true)) {
            $query->whereRaw("LOWER(TRIM(COALESCE(status, 'active'))) = ?", [$status]);
        }
        if ($request->filled('segment_id')) {
            $query->whereJsonContains('segment_ids', (int) $request->input('segment_id'));
        }
        if ($request->filled('regulatory')) {
            $query->whereRaw('LOWER(TRIM(regulatory)) = ?', [mb_strtolower(trim((string) $request->input('regulatory')))]);
        }
        if ($request->filled('created_by')) {
            $query->where('created_by', (int) $request->input('created_by'));
        }
        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $query->where(function ($w) use ($like, $search) {
                $w->where('code', 'ilike', $like)->orWhere('category', 'ilike', $like)
                    ->orWhere('segment', 'ilike', $like)->orWhere('regulatory', 'ilike', $like);
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        /* Paged only when the caller asks; without per_page the whole list still comes back,
           so callers written against the old response keep working. */
        $perPage = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : null;
        $total   = $perPage ? (clone $query)->reorder()->toBase()->count() : null;
        $rows    = $perPage ? $query->forPage(max(1, (int) $request->input('page', 1)), $perPage)->get() : $query->get();
        /* The edit wizard reads the terms straight off the list row and there is no
           single-row route, so content ships by default. Pass lite=1 to leave it out. */
        $lite = $request->boolean('lite');
        $rows->each(function ($r) use ($lite) {
            $r->setAttribute('has_content', trim(strip_tags((string) $r->content)) !== '');
            if ($lite) $r->makeHidden('content');
        });
        $this->segmentsOfClient = $this->usageBySegments = [];
        $names = $rows->flatMap(fn ($r) => \App\Support\SegmentGuard::names($r->segment))
            ->map(fn ($n) => mb_strtolower(trim((string) $n)))->filter()->unique()->values()->all();
        foreach ($rows->pluck('client_id')->unique() as $cid) {
            $this->segmentsOfClient[(int) $cid] = $names
                ? ClmSegment::where('client_id', $cid)
                    ->whereRaw('LOWER(TRIM(name)) IN (' . implode(',', array_fill(0, count($names), '?')) . ')', $names)
                    ->get(['id', 'name', 'regulatory_status'])
                : collect();
        }
        $usage = $this->proformaUsage($rows);
        $this->primeTncUsage($rows);
        foreach ($rows as $r) {
            $codes = $usage[(int) $r->id] ?? [];
            $byType = $this->tncInUse($r);
            $piCodes = count(array_filter($codes, fn ($c) => str_starts_with((string) $c, 'PI')));
            $count = max($byType['pi'], $piCodes) + $byType['quote'] + (count($codes) - $piCodes);
            $r->setAttribute('in_use', $count > 0);
            $r->setAttribute('used_count', $count);
            $r->setAttribute('used_in', array_slice($codes, 0, 5));
        }
        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
        ]);
    }

    public function libraryStore(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $request->validate([
            'segment'    => 'nullable|string|max:1024',
            'regulatory' => ['nullable', Rule::in(ClmSegment::REG_VALUES)],
            'category'   => 'required|string|max:255',
            'content'    => 'nullable|string|max:' . self::CONTENT_MAX,
            'status'     => ['sometimes', Rule::in(['active', 'inactive'])],
        ], ['content.max' => 'The terms are too long. Keep them under 256 KB.']);

        $this->assertCategorySegment($user, $data['category'], $data['segment'] ?? null, $data['regulatory'] ?? null);

        $data['party'] = '';

        if ($this->isNoteCategory($data['category'] ?? '')) {
            $data['segment'] = '';
            $data['regulatory'] = '';
        }

        $regulatory = $data['regulatory'] ?? ($this->segmentRegulatory($user, $data['segment'] ?? null) ?? 'highly');
        $row = DB::transaction(function () use ($user, $data, $regulatory, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // The duplicate checks run under the lock, so two requests cannot both pass them.
            if ($conflict = $this->libraryConflict($user, $data)) return $conflict;
            $code = $this->nextCode(ClmTncLibrary::class, $user->client_id, $saveBranch, 'TNC-');
            return ClmTncLibrary::create([
                'client_id'  => $user->client_id,
                'branch_id'  => $saveBranch,
                'code'       => $code,
                'segment'    => $data['segment'] ?? 'General',
                'segment_ids' => $this->segmentIdsFor($user->client_id, $user->branch_id, $data['segment'] ?? '', $regulatory),
                'regulatory' => $regulatory,
                'status'     => $data['status'] ?? 'active',
                'category'   => trim($data['category']),
                'scope'      => ClmTncLibrary::SCOPE_SEGMENT,
                'party'      => trim((string) ($data['party'] ?? '')),
                'content'    => $data['content'] ?? null,
                'created_by' => $user->id,
                'updated_by' => $user->id,
            ]);
        });
        if ($row instanceof \Illuminate\Http\JsonResponse) return $row;
        return response()->json(['status' => true, 'data' => $row->makeHidden('content')], 201);
    }

    public function libraryUpdate(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'edit')) return $stop;
        /* Segment-wise rows only: a global entry is edited through PUT /clm/tnc-global. */
        $lookup = ClmTncLibrary::query()->whereKey($this->intId($id))->where('scope', ClmTncLibrary::SCOPE_SEGMENT);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if ($stop = $this->clientLevelDenial($user, $row)) return $stop;

        // Disable / enable only: the entry keeps its segment and category, so skip the duplicate check.
        if ($request->has('status') && !$request->hasAny(['segment', 'regulatory', 'category', 'content'])) {
            $only = $request->validate(['status' => ['required', Rule::in(['active', 'inactive'])]]);
            $row->update(['status' => $only['status'], 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()->makeHidden('content')]);
        }

        $data = $request->validate([
            'segment'    => 'nullable|string|max:1024',
            'regulatory' => ['nullable', Rule::in(ClmSegment::REG_VALUES)],
            'category'   => 'sometimes|required|string|max:255',
            'content'    => 'nullable|string|max:' . self::CONTENT_MAX,
            'status'     => ['sometimes', Rule::in(['active', 'inactive'])],
        ], ['content.max' => 'The terms are too long. Keep them under 256 KB.']);
        $data['updated_by'] = $user->id;
        $data['party'] = '';
        if ($this->isNoteCategory($data['category'] ?? $row->category)) {
            $data['segment'] = '';
            $data['regulatory'] = '';
        }

        $effCategory = $data['category'] ?? $row->category;
        $effSegment  = array_key_exists('segment', $data) ? $data['segment'] : $row->segment;
        $effRegulatory = array_key_exists('regulatory', $data) ? $data['regulatory'] : $row->regulatory;
        $this->assertCategorySegment($user, (string) $effCategory, $effSegment, $effRegulatory);
        if ($dup = $this->findDuplicate($row->client_id, $row->branch_id, $effCategory, $effSegment, $row->id, $effRegulatory)) {
            return response()->json([
                'status'  => false,
                'message' => 'A Terms & Conditions entry already exists for this segment and document category (' . $dup->code . ').',
                'errors'  => ['category' => ['This segment already has a "' . trim((string) $effCategory) . '" entry.']],
            ], 422);
        }
        $data['segment_ids'] = $this->segmentIdsFor($row->client_id, $row->branch_id, $effSegment, $effRegulatory);
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()->makeHidden('content')]);
    }

    /** The category, segment and regulatory checks; create and update both run them. */
    private function assertCategorySegment($user, string $category, ?string $segment, ?string $regulatory): void
    {
        $catExists = ClmDocumentCategory::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($category))]);
        MasterVisibility::applyReadScope($catExists, $user, null);
        if (!$catExists->exists()) {
            throw ValidationException::withMessages(['category' => 'Pick one of the document categories.']);
        }
        if (trim((string) ($segment ?? '')) === '') return;
        $names = array_map(fn ($n) => mb_strtolower(trim((string) $n)), \App\Support\SegmentGuard::names($segment));
        $segs = ClmSegment::where('client_id', $user->client_id)
            ->whereRaw('LOWER(TRIM(name)) IN (' . implode(',', array_fill(0, max(1, count($names)), '?')) . ')', $names ?: ['']);
        if ((clone $segs)->doesntExist()) {
            throw ValidationException::withMessages(['segment' => 'That segment was not found. Pick one from the list.']);
        }
        if (!empty($regulatory) && (clone $segs)->where('regulatory_status', $regulatory)->doesntExist()) {
            throw ValidationException::withMessages(['regulatory' => 'The regulatory status does not match the segment.']);
        }
    }

    /** Duplicate and general-entry checks for a new library row; returns the 422 or null. */
    private function libraryConflict($user, array $data): ?\Illuminate\Http\JsonResponse
    {
        if (trim((string) ($data['segment'] ?? '')) === '') {
            $general = ClmTncLibrary::where('client_id', $user->client_id)->where('scope', ClmTncLibrary::SCOPE_SEGMENT)
                ->whereRaw('LOWER(TRIM(category)) = ?', [mb_strtolower(trim($data['category']))]);
            if ($user->branch_id) { $general->where('branch_id', $user->branch_id); } else { $general->whereNull('branch_id'); }
            if ($general->exists()) {
                return response()->json([
                    'status'  => false,
                    'message' => 'A general entry already exists for this document category.',
                    'errors'  => ['category' => ['This document category already has a general entry.']],
                ], 422);
            }
        }
        if ($dup = $this->findDuplicate($user->client_id, $user->branch_id, $data['category'], $data['segment'] ?? null, null, $data['regulatory'] ?? null)) {
            return response()->json([
                'status'  => false,
                'message' => 'A Terms & Conditions entry already exists for this segment and document category (' . $dup->code . ').',
                'errors'  => ['category' => ['This segment already has a "' . trim($data['category']) . '" entry.']],
            ], 422);
        }
        return null;
    }

    /** Regulatory status of the first named segment, so a Low segment is not saved as High. */
    private function segmentRegulatory($user, ?string $segment): ?string
    {
        $name = trim((string) explode(',', (string) $segment)[0]);
        if ($name === '') return null;
        return ClmSegment::query()->where('client_id', $user->client_id)
            ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)])
            ->value('regulatory_status');
    }

    private function segmentIdsFor(?int $clientId, ?int $branchId, ?string $segmentCsv, ?string $regulatory): ?array
    {
        $names = \App\Support\SegmentGuard::names($segmentCsv);
        if (!$names || trim((string) $regulatory) === '') return null;
        return \App\Support\SegmentGuard::resolveIds($clientId, $branchId, $names, [], $regulatory) ?: null;
    }

    private function isNoteCategory(?string $name): bool
    {
        return in_array(mb_strtolower(trim((string) $name)), ['debit note', 'credit note'], true);
    }

    private function findDuplicate(int $clientId, ?int $branchId, ?string $category, ?string $segmentCsv, $ignoreId = null, ?string $regulatory = null): ?ClmTncLibrary
    {
        $cat = mb_strtolower(trim((string) $category));
        if ($cat === '' || $this->isNoteCategory($category)) return null;

        $incoming = $this->segmentTokens($segmentCsv);
        if (empty($incoming)) return null;

        $query = ClmTncLibrary::where('client_id', $clientId)
            ->whereRaw('LOWER(TRIM(category)) = ?', [$cat]);
        $branchId === null ? $query->whereNull('branch_id') : $query->where('branch_id', $branchId);
        if ($ignoreId !== null) $query->where('id', '!=', $ignoreId);
        if ($regulatory !== null && $regulatory !== '') $query->whereRaw('LOWER(TRIM(regulatory)) = ?', [mb_strtolower(trim($regulatory))]);

        foreach ($query->get(['id', 'code', 'segment']) as $existing) {
            if (array_intersect($incoming, $this->segmentTokens($existing->segment))) {
                return $existing;
            }
        }
        return null;
    }

    private function segmentTokens(?string $csv): array
    {
        return array_values(array_unique(array_filter(array_map(
            fn ($s) => mb_strtolower(trim($s)),
            explode(',', (string) $csv)
        ), fn ($s) => $s !== '')));
    }

    public function libraryDestroy(Request $request, $id)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'delete')) return $stop;
        /* Segment-wise rows only: a global entry is edited through PUT /clm/tnc-global. */
        $lookup = ClmTncLibrary::query()->whereKey($this->intId($id))->where('scope', ClmTncLibrary::SCOPE_SEGMENT);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if ($stop = $this->clientLevelDenial($user, $row)) return $stop;

        $this->segmentsOfClient = $this->usageBySegments = [];
        $used = $this->tncInUse($row);
        if (($used['pi'] + $used['quote']) > 0) {
            $parts = [];
            if ($used['pi'])    $parts[] = $used['pi'] . ' Proforma Invoice' . ($used['pi'] === 1 ? '' : 's');
            if ($used['quote']) $parts[] = $used['quote'] . ' Quotation' . ($used['quote'] === 1 ? '' : 's');
            return response()->json([
                'status'  => false,
                'message' => 'These Terms & Conditions are in use by ' . implode(' and ', $parts)
                    . ' (a product in this segment is on those documents) and cannot be deleted. Set it to Inactive instead.',
            ], 409);
        }

        if ($row->scope === ClmTncLibrary::SCOPE_SEGMENT) {
            $codes = $this->proformaUsage(collect([$row]))[(int) $row->id] ?? [];
            if ($codes) {
                $n = count($codes);
                $list = implode(', ', array_slice($codes, 0, 3)) . ($n > 3 ? ' and ' . ($n - 3) . ' more' : '');
                return response()->json([
                    'status'  => false,
                    'message' => "This Terms & Conditions entry is used by {$n} document" . ($n === 1 ? '' : 's') . " ({$list}) and can't be deleted.",
                ], 409);
            }
        }
        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private array $segmentsOfClient = [];
    private array $usageBySegments = [];

    private function primeTncUsage(\Illuminate\Support\Collection $rows): void
    {
        $sets = [];
        foreach ($rows as $row) {
            $segIds = SegmentGuard::ids($row->segment_ids ?? []);
            if (!$segIds) {
                $segIds = ($this->segmentsOfClient[(int) $row->client_id] ??= ClmSegment::where('client_id', $row->client_id)
                    ->get(['id', 'name', 'regulatory_status']))
                    ->filter(fn ($s) => SegmentGuard::tncMatches($row, $s))
                    ->pluck('id')->map(fn ($i) => (int) $i)->all();
            }
            if (!$segIds) continue;
            $sorted = $segIds;
            sort($sorted);
            $key = (int) $row->client_id . ':' . implode(',', $sorted);
            if (isset($this->usageBySegments[$key])) continue;
            $sets[$key] = [(int) $row->client_id, array_map('intval', $sorted)];
        }
        if (!$sets) return;

        $segsByClient = [];
        foreach ($sets as [$clientId, $segIds]) {
            $segsByClient[$clientId] = array_merge($segsByClient[$clientId] ?? [], $segIds);
        }
        $productSeg = [];
        foreach ($segsByClient as $clientId => $segIds) {
            foreach (Product::where('client_id', $clientId)->whereIn('segment_id', array_values(array_unique($segIds)))->get(['id', 'segment_id']) as $p) {
                $productSeg[$clientId][(int) $p->segment_id][] = (int) $p->id;
            }
        }
        $allProducts = [];
        foreach ($productSeg as $bySeg) foreach ($bySeg as $ids) foreach ($ids as $id) $allProducts[$id] = true;

        $piByProduct = []; $qtByProduct = [];
        if ($allProducts) {
            foreach (array_chunk(array_keys($allProducts), 5000) as $chunk) {
                foreach (DB::table('proforma_invoice_items')->whereIn('product_id', $chunk)->whereNotNull('proforma_invoice_id')
                    ->distinct()->get(['product_id', 'proforma_invoice_id']) as $it) {
                    $piByProduct[(int) $it->product_id][] = (string) $it->proforma_invoice_id;
                }
                foreach (DB::table('quotation_items')->whereIn('product_id', $chunk)->whereNotNull('quotation_id')
                    ->distinct()->get(['product_id', 'quotation_id']) as $it) {
                    $qtByProduct[(int) $it->product_id][] = (string) $it->quotation_id;
                }
            }
        }

        foreach ($sets as $key => [$clientId, $segIds]) {
            $productIds = [];
            foreach ($segIds as $s) foreach ($productSeg[$clientId][$s] ?? [] as $pid) $productIds[$pid] = true;
            if (!$productIds) { $this->usageBySegments[$key] = ['pi' => 0, 'quote' => 0]; continue; }
            $pi = []; $qt = [];
            foreach (array_keys($productIds) as $pid) {
                foreach ($piByProduct[$pid] ?? [] as $d) $pi[$d] = true;
                foreach ($qtByProduct[$pid] ?? [] as $d) $qt[$d] = true;
            }
            $this->usageBySegments[$key] = ['pi' => count($pi), 'quote' => count($qt)];
        }
    }

    private function tncInUse(ClmTncLibrary $row): array
    {
        $segIds = SegmentGuard::ids($row->segment_ids ?? []);
        if (!$segIds) {
            $segIds = ($this->segmentsOfClient[(int) $row->client_id] ??= ClmSegment::where('client_id', $row->client_id)
                ->get(['id', 'name', 'regulatory_status']))
                ->filter(fn ($s) => SegmentGuard::tncMatches($row, $s))
                ->pluck('id')->map(fn ($i) => (int) $i)->all();
        }
        if (!$segIds) return ['pi' => 0, 'quote' => 0];

        $sorted = $segIds;
        sort($sorted);
        $key = (int) $row->client_id . ':' . implode(',', $sorted);
        if (isset($this->usageBySegments[$key])) return $this->usageBySegments[$key];

        $productIds = Product::where('client_id', $row->client_id)
            ->whereIn('segment_id', $segIds)->pluck('id');
        if ($productIds->isEmpty()) return $this->usageBySegments[$key] = ['pi' => 0, 'quote' => 0];

        return $this->usageBySegments[$key] = [
            'pi'    => (int) DB::table('proforma_invoice_items')->whereIn('product_id', $productIds)->distinct()->count('proforma_invoice_id'),
            'quote' => (int) DB::table('quotation_items')->whereIn('product_id', $productIds)->distinct()->count('quotation_id'),
        ];
    }

    private function proformaUsage(\Illuminate\Support\Collection $rows): array
    {
        $kinds = [
            'proforma invoice' => ['proforma_invoices', 'proforma_invoice_items', 'proforma_invoice_id', 'doc_type', 'international'],
            'purchase order'   => ['p2p_purchase_orders', 'p2p_purchase_order_items', 'purchase_order_id', 'document_type', 'domestic'],
        ];
        $out = [];
        foreach ($kinds as $kw => [$docTable, $itemTable, $fk, $typeCol, $fallback]) {
            $mine = $rows->filter(fn ($r) => str_contains(mb_strtolower((string) $r->category), $kw));
            if ($mine->isEmpty()) continue;
            try {
                $q = DB::table("$docTable as d")
                    ->whereIn('d.client_id', $mine->pluck('client_id')->filter()->unique()->values()->all())
                    ->join("$itemTable as it", "it.$fk", '=', 'd.id')
                    ->join('products as p', 'p.id', '=', 'it.product_id')
                    ->join('clm_segments as s', 's.id', '=', 'p.segment_id')
                    ->select('d.client_id', 'd.code', "d.$typeCol as doc_type", 's.id as seg_id', 's.name as seg_name', 's.regulatory_status')
                    ->distinct();
                // Schema does not change at runtime, so the check is cached rather than run per request.
                $hasDeleted = \Illuminate\Support\Facades\Cache::rememberForever("clm:schema:has:{$docTable}:deleted_at",
                    fn () => \Illuminate\Support\Facades\Schema::hasColumn($docTable, 'deleted_at'));
                if ($hasDeleted) $q->whereNull('d.deleted_at');
                $pairs = $q->get();
            } catch (\Throwable $e) {
                report($e);
                continue;
            }
            foreach ($mine as $t) {
                $want = str_contains(mb_strtolower((string) $t->category), 'domestic') ? 'domestic' : 'international';
                $codes = [];
                foreach ($pairs as $pr) {
                    if ((int) $pr->client_id !== (int) $t->client_id) continue;
                    $dt = mb_strtolower(trim((string) $pr->doc_type));
                    $type = str_contains($dt, 'international') ? 'international' : (str_contains($dt, 'domestic') ? 'domestic' : $fallback);
                    if ($type !== $want) continue;
                    if (isset($codes[$pr->code])) continue;
                    $seg = (object) ['id' => $pr->seg_id, 'name' => $pr->seg_name, 'regulatory_status' => $pr->regulatory_status];
                    if (\App\Support\SegmentGuard::tncMatches($t, $seg)) $codes[(string) $pr->code] = true;
                }
                if ($codes) $out[(int) $t->id] = array_merge($out[(int) $t->id] ?? [], array_keys($codes));
            }
        }
        return $out;
    }

    public function globalIndex(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) return response()->json(['status' => true, 'data' => [], 'count' => 0]);

        $branchId = $request->integer('branch_id') ?: null;

        $cats = ClmDocumentCategory::query()->whereRaw("LOWER(TRIM(COALESCE(status, 'active'))) = 'active'");
        MasterVisibility::applyReadScope($cats, $user, $branchId);

        /* The list is one line per document category, so the search and the page both
           run on the category master; the global entry is joined on afterwards. */
        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            /* A typed date ("20-Nov-2026") finds the categories whose global T&C was last
               updated that day: the date this list shows. */
            $datedCats = [];
            if (\App\Support\ClmDateSearch::parse($search)) {
                $dated = ClmTncLibrary::query()->where('scope', ClmTncLibrary::SCOPE_GLOBAL);
                MasterVisibility::applyReadScope($dated, $user, $branchId);
                $dated->where(fn ($w) => \App\Support\ClmDateSearch::orWhereDateMatches($w, $search, 'updated_at'));
                $datedCats = $dated->pluck('category')->map(fn ($c) => mb_strtolower(trim((string) $c)))->unique()->values()->all();
            }
            $cats->where(function ($w) use ($like, $datedCats) {
                $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like);
                if ($datedCats) $w->orWhereIn(\Illuminate\Support\Facades\DB::raw('LOWER(TRIM(name))'), $datedCats);
            });
        }
        $perPage  = $request->filled('per_page') ? min(200, max(1, (int) $request->input('per_page'))) : null;
        $total    = $perPage ? (clone $cats)->reorder()->toBase()->count() : null;
        $catsPage = $cats->orderBy('id');
        if ($perPage) $catsPage->forPage(max(1, (int) $request->input('page', 1)), $perPage);

        $rows = ClmTncLibrary::query()->where('scope', ClmTncLibrary::SCOPE_GLOBAL);
        MasterVisibility::applyReadScope($rows, $user, $branchId);
        $own = $branchId ?: ($user->branch_id ? (int) $user->branch_id : null);
        $byCategory = $rows->get()
            ->sortBy(fn ($r) => (int) ($own !== null && (int) $r->branch_id === $own))
            ->keyBy(fn ($r) => mb_strtolower(trim((string) $r->category)));

        $data = $catsPage->get(['id', 'code', 'name'])->map(function ($c) use ($byCategory) {
            $row = $byCategory->get(mb_strtolower(trim((string) $c->name)));
            return [
                'category_id'   => (int) $c->id,
                'category_code' => $c->code,
                'category'      => $c->name,
                'id'            => $row?->id,
                'code'          => $row?->code,
                'content'       => $row?->content,
                'status'        => $row?->status ?? 'active',
                'updated_at'    => $row?->updated_at?->toIso8601String(),
            ];
        })->values();

        return response()->json([
            'status' => true,
            'data'   => $data,
            'count'  => $data->count(),
            'total'  => $total ?? $data->count(),
        ]);
    }

    public function globalSave(Request $request)
    {
        $user = $request->user(); if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $request->validate([
            'category' => 'required|string|max:255',
            'content'  => 'nullable|string|max:' . self::CONTENT_MAX,
            'status'   => ['nullable', Rule::in(['active', 'inactive'])],
        ], ['category.required' => 'Select the document category.']);

        $branchId = $user->branch_id ? (int) $user->branch_id : null;
        $row = ClmTncLibrary::query()
            ->where('scope', ClmTncLibrary::SCOPE_GLOBAL)
            ->where('client_id', $user->client_id)
            ->when($branchId !== null, fn ($q) => $q->where('branch_id', $branchId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'))
            ->whereRaw('LOWER(TRIM(category)) = ?', [mb_strtolower(trim($data['category']))])
            ->first();

        if ($row) {
            if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
                return response()->json(['status' => false, 'message' => $msg], 403);
            }
            // A status-only save must keep the existing text, so content is written only when sent.
            $update = [
                'status'     => $data['status'] ?? $row->status ?? 'active',
                'updated_by' => $user->id,
            ];
            if (array_key_exists('content', $data)) $update['content'] = $data['content'];
            $row->update($update);
            return response()->json(['status' => true, 'data' => $row->makeHidden('content')]);
        }

        $known = ClmDocumentCategory::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['category']))]);
        MasterVisibility::applyReadScope($known, $user, null);
        if (!$known->exists()) {
            return response()->json([
                'status'  => false,
                'message' => 'Pick one of the document categories — a global T&C belongs to a category.',
                'errors'  => ['category' => ['Unknown document category.']],
            ], 422);
        }
        /* The global list shows active categories only, so an entry filed under an inactive
           one would save and then never appear. Same status test as globalIndex. */
        if (!(clone $known)->whereRaw("LOWER(TRIM(COALESCE(status, 'active'))) = 'active'")->exists()) {
            return response()->json([
                'status'  => false,
                'message' => 'This document category is inactive. Activate it first, or pick another one.',
                'errors'  => ['category' => ['The document category is inactive.']],
            ], 422);
        }

        [$row, $created] = DB::transaction(function () use ($user, $data, $branchId) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();

            /* Look again inside the lock: two parallel saves of the same category both
               found nothing above and would otherwise both insert, and the PDF would
               then print that T&C twice. */
            $again = ClmTncLibrary::query()
                ->where('scope', ClmTncLibrary::SCOPE_GLOBAL)
                ->where('client_id', $user->client_id)
                ->when($branchId !== null, fn ($q) => $q->where('branch_id', $branchId))
                ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'))
                ->whereRaw('LOWER(TRIM(category)) = ?', [mb_strtolower(trim($data['category']))])
                ->lockForUpdate()->first();
            if ($again) {
                $again->update([
                    'content'    => $data['content'] ?? null,
                    'status'     => $data['status'] ?? $again->status ?? 'active',
                    'updated_by' => $user->id,
                ]);
                return [$again, false];
            }

            return [ClmTncLibrary::create([
                'client_id'  => $user->client_id,
                'branch_id'  => $user->branch_id,
                'code'       => $this->nextCode(ClmTncLibrary::class, $user->client_id, $branchId, 'TNC-'),
                'segment'    => '',
                'segment_ids' => null,
                'regulatory' => '',
                'category'   => trim($data['category']),
                'scope'      => ClmTncLibrary::SCOPE_GLOBAL,
                'party'      => '',
                'content'    => $data['content'] ?? null,
                'status'     => $data['status'] ?? 'active',
                'created_by' => $user->id,
                'updated_by' => $user->id,
            ]), true];
        });
        return response()->json(['status' => true, 'data' => $row->makeHidden('content')], $created ? 201 : 200);
    }

    private function nextCode(string $modelClass, int $clientId, ?int $branchId, string $prefix): string
    {
        $query = $modelClass::where('client_id', $clientId);
        $branchId === null ? $query->whereNull('branch_id') : $query->where('branch_id', $branchId);
        $codes = $query->pluck('code')->all();
        /* Document categories share a catalogue with no client, so a branch's first one
           would otherwise be handed DC-001, a code a built-in category already uses. */
        if ($modelClass === ClmDocumentCategory::class) {
            $codes = array_merge($codes, ClmDocumentCategory::whereNull('client_id')->pluck('code')->all());
        }
        $maxN  = 0;
        $taken = [];
        $re    = '/^' . preg_quote($prefix, '/') . '(\d+)$/';
        foreach ($codes as $c) {
            if (preg_match($re, (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $maxN) $maxN = $n;
            }
            $taken[(string) $c] = true;
        }
        $n = $maxN;
        do {
            $n++;
            $code = sprintf('%s%03d', $prefix, $n);
        } while (isset($taken[$code]));
        return $code;
    }
}
