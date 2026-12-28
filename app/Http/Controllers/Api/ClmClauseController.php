<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmClauseLibrary;
use App\Models\ClmClauseType;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class ClmClauseController extends Controller
{
    private const MODULE = 'clm.clause_library';

    /** Clause bodies are prose; 3 MB payloads were being accepted. */
    private const CONTENT_MAX = 262144;

    /** The only values clause_status may hold; it used to accept any 32 characters. */
    private const CLAUSE_STATUSES = ['Active', 'Inactive', 'Draft', 'active', 'inactive', 'draft'];

    /** 403 body when the user lacks the permission, or null when allowed. */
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

    /** Sort keys both lists accept; anything else falls back to newest first. */
    private const SORTS = [
        'newest' => ['id', 'desc'],    'oldest'    => ['id', 'asc'],
        'name_asc' => ['name', 'asc'], 'name_desc' => ['name', 'desc'],
        'code_asc' => ['code', 'asc'], 'code_desc' => ['code', 'desc'],
    ];

    /** Applies sort, created_by and the created date range; id desc keeps paging stable. */
    private function applyListOptions($query, Request $request): void
    {
        [$col, $dir] = self::SORTS[(string) $request->input('sort', '')] ?? self::SORTS['newest'];
        $query->reorder($col, $dir);
        if ($col !== 'id') $query->orderBy('id', 'desc');   // ties need a stable order across pages
        if ($id = $request->integer('created_by')) $query->where('created_by', $id);
        if ($from = $request->input('created_from')) $query->whereDate('created_at', '>=', $from);
        if ($to   = $request->input('created_to'))   $query->whereDate('created_at', '<=', $to);
    }

    /** Rejects a bad status, page or sort instead of silently ignoring it. */
    private function validateListParams(Request $request): void
    {
        $request->validate([
            'status' => 'nullable|in:active,inactive',
            'page'   => 'nullable|integer|min:1',
            'sort'   => ['nullable', Rule::in(array_keys(self::SORTS))],
        ]);
    }

    /** A clause must point at a clause type that exists for this client, matched by name. */
    private function clauseTypeExists($user, string $name, ?int $branch = null): bool
    {
        $q = ClmClauseType::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($name))]);
        MasterVisibility::applyReadScope($q, $user, $branch ?? ($user->branch_id ?: null));
        return $q->exists();
    }

    /** Page size, or null for "everything". Rejects a non-numeric or zero per_page. */
    private function perPage(Request $request): ?int
    {
        if (!$request->filled('per_page')) return null;
        $request->validate(['per_page' => 'integer|min:1|max:200']);
        return (int) $request->input('per_page');
    }


    public function typesIndex(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }
        $this->validateListParams($request);
        // The unpaged dropdown list is ~1,500 rows; cache it until a clause or type changes.
        $cacheKey = $request->filled('per_page') || DB::transactionLevel() > 0 ? null
            : 'clm:types-all:t:' . $user->client_id . ':u:' . $user->id . ':b:' . ($user->branch_id ?: 0) . ':'
              . md5(json_encode($request->only(['q', 'search', 'status', 'sort', 'created_by', 'created_from', 'created_to', 'with_clauses', 'branch_id'])))
              . ':v' . \App\Support\ClmClauseUsage::version($user->client_id);
        if ($cacheKey && ($hit = \Illuminate\Support\Facades\Cache::get($cacheKey))) return response()->json($hit);
        $branchFilter = $request->integer('branch_id') ?: null;
        $typeQuery = ClmClauseType::query()->with('creator:id,name')
            ->orderBy('id', 'desc');   // same order paged or not; it used to flip
        MasterVisibility::applyReadScope($typeQuery, $user, $branchFilter);
        if (in_array($request->input('status'), ['active', 'inactive'], true)) {
            $typeQuery->where('status', $request->input('status'));
        }

        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            /* A literal % or _ in the box is a character to find, not a wildcard. */
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $typeQuery->where(function ($w) use ($like, $search) {
                $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)
                    ->orWhere('description', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        if ($request->boolean('with_clauses')) {
            $usedQuery = ClmClauseLibrary::query();
            MasterVisibility::applyReadScope($usedQuery, $user, $branchFilter);
            $used = $usedQuery->selectRaw('DISTINCT LOWER(TRIM(clause_type)) AS t')->pluck('t')->all();
            $typeQuery->whereIn(DB::raw('LOWER(TRIM(name))'), $used ?: ['']);
        }

        $this->applyListOptions($typeQuery, $request);
        $perPage = $this->perPage($request);
        $page  = max(1, (int) $request->input('page', 1));
        $total = $perPage ? (clone $typeQuery)->reorder()->count() : null;

        $rows = $perPage ? $typeQuery->forPage($page, $perPage)->get() : $typeQuery->get();

        $usage = $this->typeUsageMap($user);
        $rows->each(function ($row) use ($usage) {
            $row->in_use = (int) ($usage[mb_strtolower((string) $row->name)] ?? 0);
            $row->in_use_label = $row->in_use > 0 ? 'Yes' : 'No';
        });

        $payload = [
            'status' => true,
            'data'   => $rows->toArray(),
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
        ];
        if ($cacheKey) \Illuminate\Support\Facades\Cache::put($cacheKey, $payload, now()->addDay());
        return response()->json($payload);
    }

    public function typesStore(Request $request)
    {
        $user = $request->user();
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate([
            'name'        => ['required', 'string', 'max:100', 'regex:/^[^<>]*$/'],
            'description' => 'nullable|string|max:500',
            'status'      => ['sometimes', Rule::in(['active', 'inactive'])],
        ]);

        $row = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Inside the lock: parallel creates of one name cannot all pass the check.
            $dup = ClmClauseType::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['name']))]);
            MasterVisibility::applyReadScope($dup, $user, $saveBranch);
            if ($dup->exists()) {
                throw new HttpResponseException(response()->json(
                    ['status' => false, 'message' => 'A clause type with this name already exists.'], 409));
            }
            $code = $this->nextCode(ClmClauseType::class, $user->client_id, $saveBranch, 'CLT');
            return ClmClauseType::create([
                'client_id'   => $user->client_id,
                'branch_id'   => $saveBranch,
                'code'        => $code,
                'name'        => trim($data['name']),
                'description' => trim($data['description'] ?? ''),
                'status'      => $data['status'] ?? 'active',
                'created_by'  => $user->id,
                'updated_by'  => $user->id,
            ]);
        });
        return response()->json(['status' => true, 'data' => $row], 201);
    }

    public function typesUpdate(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        $lookup = ClmClauseType::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        // Disable / enable only: a status change does not rename or relink the type, so it is allowed while in use.
        if ($request->has('status') && !$request->hasAny(['name', 'description'])) {
            $data = $request->validate(['status' => ['required', Rule::in(['active', 'inactive'])]]);
            $row->update(['status' => $data['status'], 'updated_by' => $user->id]);
            return response()->json(['status' => true, 'data' => $row->fresh()]);
        }

        /* Only a rename breaks the clauses that point at this type by name; a description
           edit does not, so it is no longer refused along with it. */
        $renaming = $request->has('name')
            && mb_strtolower(trim((string) $request->input('name'))) !== mb_strtolower(trim((string) $row->name));
        $inUse = $renaming ? $this->clauseTypeUseCount($user, $row) : 0;
        if ($inUse > 0) {
            return response()->json([
                'status'  => false,
                'message' => "This clause type is used by {$inUse} clause" . ($inUse === 1 ? '' : 's') . " in the Clause Library, so it can't be edited. Remove or reassign " . ($inUse === 1 ? 'that clause' : 'those clauses') . " first.",
            ], 409);
        }

        if ($request->has('name')) $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate([
            'name'        => ['sometimes', 'required', 'string', 'max:100', 'regex:/^[^<>]*$/'],
            'description' => 'sometimes|nullable|string|max:500',
            'status'      => ['sometimes', Rule::in(['active', 'inactive'])],
        ]);
        if (isset($data['name']))        $data['name']        = trim($data['name']);
        if (array_key_exists('description', $data)) $data['description'] = trim((string) $data['description']);

        if (isset($data['name'])) {
            /* Same scope as the create check, so a name a branch may create is also a name it may rename to. */
            $clashQuery = ClmClauseType::query()->where('id', '!=', $row->id)
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['name']))]);
            MasterVisibility::applyReadScope($clashQuery, $user, $user->branch_id ?: null);
            if ($clashQuery->exists()) {
                return response()->json(['status' => false, 'message' => 'A clause type with this name already exists.'], 409);
            }
        }

        $data['updated_by'] = $user->id;
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function typesDestroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        $lookup = ClmClauseType::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        /* Clauses point at the type by name, so removing it would orphan every one of them. */
        if ($inUse = $this->clauseTypeUseCount($user, $row)) {
            return response()->json([
                'status'  => false,
                'message' => "This clause type is used by {$inUse} clause" . ($inUse === 1 ? '' : 's')
                    . " in the Clause Library, so it can't be deleted. Reassign "
                    . ($inUse === 1 ? 'that clause' : 'those clauses') . ' first.',
            ], 409);
        }
        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    /** How many clauses in the caller's scope carry this type's name. */
    /** Clauses per type name across the client, cached until a clause or type changes. */
    private function typeUsageMap($user)
    {
        $build = fn () => ClmClauseLibrary::query()->where('client_id', $user->client_id)
            ->selectRaw('LOWER(TRIM(clause_type)) as t, COUNT(*) as c')
            ->groupBy(DB::raw('LOWER(TRIM(clause_type))'))
            ->pluck('c', 't')->all();
        if (DB::transactionLevel() > 0) return collect($build());
        $key = 'clm:type-usage:t:' . $user->client_id . ':v' . \App\Support\ClmClauseUsage::version($user->client_id);
        return collect(\Illuminate\Support\Facades\Cache::remember($key, now()->addDay(), $build));
    }

    /* Counts clauses in every branch of the client: a rename or delete orphans those too. */
    private function clauseTypeUseCount($user, $type): int
    {
        return (int) ClmClauseLibrary::query()->where('client_id', $user->client_id)
            ->whereRaw('LOWER(TRIM(clause_type)) = ?', [mb_strtolower(trim((string) $type->name))])
            ->count();
    }

    public function libraryIndex(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'view')) return $stop;
        if (!$user->client_id) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }
        @ini_set('memory_limit', '512M');
        $this->validateListParams($request);

        $query = ClmClauseLibrary::query()->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($query, $user, $request->integer('branch_id') ?: null);

        if ($type = trim((string) $request->input('clause_type', ''))) {
            $query->where('clause_type', $type);
        }
        if (in_array($request->input('status'), ['active', 'inactive'], true)) {
            $query->where('status', $request->input('status'));
        }

        if ($search = trim((string) ($request->input('q') ?? $request->input('search', '')))) {
            /* A literal % or _ in the box is a character to find, not a wildcard. */
            $like = '%' . addcslashes($search, '%_\\') . '%';
            /* The Clause Type ID (e.g. CLT-019) is on the type, not the clause: find the types it matches and search by their names. */
            $typeQ = ClmClauseType::query()->where('code', 'ilike', $like);
            MasterVisibility::applyReadScope($typeQ, $user, $request->integer('branch_id') ?: null);
            $typeNames = $typeQ->limit(200)->pluck('name')->all();
            $query->where(function ($w) use ($like, $search, $typeNames) {
                $w->where('name', 'ilike', $like)
                    ->orWhere('code', 'ilike', $like)
                    ->orWhere('clause_type', 'ilike', $like)
                    ->when($typeNames, fn ($q) => $q->orWhereIn('clause_type', $typeNames))
                    ->orWhere('party', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        $perPage = $this->perPage($request);
        $page  = max(1, (int) $request->input('page', 1));
        $lite  = $request->boolean('lite');
        $this->applyListOptions($query, $request);
        $countQuery = clone $query;

        // One round trip: creator name as a subquery and the total as a window count on the page query.
        $query->addSelect(['creator_name' => \App\Models\User::select('name')
            ->whereColumn('users.id', 'clm_clause_library.created_by')->limit(1)]);
        if ($perPage) {
            $query->selectRaw('COUNT(*) OVER() AS __total')->forPage($page, $perPage);
        }
        $rows = $query->get();
        $total = $perPage ? (int) ($rows->first()->__total ?? 0) : null;
        if ($perPage && $rows->isEmpty() && $page > 1) {
            $total = (int) $countQuery->count();
        }

        $used = $this->clauseUsageSet((int) $user->client_id);
        foreach ($rows as $row) {
            $creator = (new \App\Models\User)->setRawAttributes(['id' => $row->created_by, 'name' => $row->creator_name], true);
            $row->setRelation('creator', $row->created_by ? $creator : null);
            $row->in_use = isset($used[mb_strtolower(e(trim((string) $row->name)))]) ? 1 : 0;
            $row->setRawAttributes(collect($row->getAttributes())->except(['creator_name', '__total'])->all(), true);
            /* The edit modal reads the body straight off the list row and there is no
               single-row route, so content ships by default. Pass lite=1 to leave it out. */
            $row->setAttribute('has_content', trim(strip_tags((string) $row->content)) !== '');
            if ($lite) $row->makeHidden('content');
        }

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
        ]);
    }

    /**
     * Lowercased clause headings (<h3>) printed in the client's CTC contracts, agreement, T&C and
     * trade-document templates. Built once per template change and cached: a fingerprint of each
     * table (row count and latest update) is the cache key, so an edit gives a fresh set.
     */
    private function clauseUsageSet(int $clientId): array
    {
        $sources = [
            // Older version contents live in ctc_contract_versions (no longer in the versions JSON).
            ['ctc_contracts', "coalesce(t.content, '')"],
            ['ctc_contract_versions', "coalesce(t.content, '')"],
            ['clm_agreement_library', "coalesce(t.content, '')"],
            ['clm_tnc_library', "coalesce(t.content, '')"],
            ['clm_trade_doc_library', "coalesce(t.content, '')"],
        ];
        $build = function () use ($clientId, $sources): array {
            $set = [];
            foreach ($sources as [$table, $text]) {
                $heads = DB::select(
                    "select distinct lower(m[1]) as h from {$table} t, regexp_matches({$text}, '<h3>([^<]*)</h3>', 'g') m where t.client_id = ?",
                    [$clientId]
                );
                foreach ($heads as $r) $set[$r->h] = true;
            }
            return $set;
        };

        try {
            return \Illuminate\Support\Facades\Cache::remember(
                'clm:clause:usage:' . $clientId . ':v' . \App\Support\ClmClauseUsage::version($clientId),
                now()->addDay(),
                $build
            );
        } catch (\Throwable $e) {
            return $build();
        }
    }

    /**
     * Marks each item whose needle appears in a CTC contract (content and versions) or in a
     * Clause Library-linked template. The match runs in SQL, so no content is loaded into PHP.
     */
    private function scanCtcForClauses(int $clientId, array $items): void
    {
        $items = array_values(array_filter($items, fn($it) => ($it['needle'] ?? '') !== ''));
        if (!$items) return;

        // The same Clause Library picker also inserts clauses into Agreement Library templates, T&C
        // entries and Trade Document drafts - a clause printed in any of them is in use too.
        $sources = [
            ['ctc_contracts', "coalesce(content, '')"],
            ['ctc_contract_versions', "coalesce(content, '')"],
            ['clm_agreement_library', "coalesce(content, '')"],
            ['clm_tnc_library', "coalesce(content, '')"],
            ['clm_trade_doc_library', "coalesce(content, '')"],
        ];
        foreach ($sources as [$table, $text]) {
            $left = array_values(array_filter($items, fn($it) => !$it['row']->in_use));
            if (!$left) return;
            $found = $this->needlesFoundIn($table, $text, $clientId, array_map(fn($it) => $it['needle'], $left));
            foreach ($left as $it) {
                if (isset($found[$it['needle']])) $it['row']->in_use = 1;
            }
        }
    }

    /** Which of the needles occur in the table's text for this client: one query, returns the matches only. */
    private function needlesFoundIn(string $table, string $text, int $clientId, array $needles): array
    {
        $needles = array_values(array_unique($needles));
        $literal = '{' . implode(',', array_map(
            fn ($n) => '"' . str_replace(['\\', '"'], ['\\\\', '\\"'], $n) . '"',
            $needles
        )) . '}';
        // Lowercase each row once; the needles are then matched against that one copy.
        $rows = DB::select(
            "with h as materialized (select lower({$text}) as hay from {$table} t where t.client_id = ?)
             select distinct n.needle from unnest(?::text[]) as n(needle)
             join h on position(n.needle in h.hay) > 0",
            [$clientId, $literal]
        );
        $found = [];
        foreach ($rows as $r) $found[$r->needle] = true;
        return $found;
    }

    private function clauseNeedle(string $name): string
    {
        $name = trim($name);
        return $name === '' ? '' : mb_strtolower('<h3>' . e($name) . '</h3>');
    }

    public function libraryStore(Request $request)
    {
        $user = $request->user();
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate([
            'clause_type'   => 'required|string|max:255',
            'name'          => ['required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'party'         => 'nullable|string|max:255',
            'clause_status' => ['nullable', Rule::in(self::CLAUSE_STATUSES)],
            'content'       => 'nullable|string|max:' . self::CONTENT_MAX,
            'status'        => ['sometimes', Rule::in(['active', 'inactive'])],
        ], ['content.max' => 'The clause is too long. Keep it under 256 KB.']);
        if (!$this->clauseTypeExists($user, $data['clause_type'], $saveBranch)) {
            return response()->json(['status' => false, 'message' => 'Pick one of the clause types.',
                'errors' => ['clause_type' => ['That clause type was not found.']]], 422);
        }

        $row = DB::transaction(function () use ($user, $data, $saveBranch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            $dup = ClmClauseLibrary::query()->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['name']))]);
            MasterVisibility::applyReadScope($dup, $user, $saveBranch);
            if ($dup->exists()) {
                throw new HttpResponseException(response()->json(
                    ['status' => false, 'message' => 'A clause with this name already exists.'], 409));
            }
            $code = $this->nextCode(ClmClauseLibrary::class, $user->client_id, $saveBranch, 'CL');
            return ClmClauseLibrary::create([
                'client_id'     => $user->client_id,
                'branch_id'     => $saveBranch,
                'code'          => $code,
                'clause_type'   => trim($data['clause_type']),
                'name'          => trim($data['name']),
                'party'         => trim($data['party'] ?? ''),
                'clause_status' => ($data['clause_status'] ?? null) ?: 'Active',   // null hit a NOT NULL column
                'content'       => $data['content']       ?? null,
                'created_by'    => $user->id,
                'updated_by'    => $user->id,
            ]);
        });
        return response()->json(['status' => true, 'data' => $row->makeHidden('content')], 201);
    }

    public function libraryUpdate(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        $lookup = ClmClauseLibrary::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        if ($request->has('name')) $request->merge(['name' => trim((string) $request->input('name'))]);
        $data = $request->validate([
            'clause_type'   => 'sometimes|required|string|max:255',
            'name'          => ['sometimes', 'required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'party'         => 'sometimes|nullable|string|max:255',
            'clause_status' => ['nullable', Rule::in(self::CLAUSE_STATUSES)],
            'content'       => 'nullable|string|max:' . self::CONTENT_MAX,
            'status'        => ['sometimes', Rule::in(['active', 'inactive'])],
        ], ['content.max' => 'The clause is too long. Keep it under 256 KB.']);
        if (array_key_exists('clause_status', $data) && $data['clause_status'] === null) unset($data['clause_status']);

        if (isset($data['clause_type']) && !$this->clauseTypeExists($user, $data['clause_type'])) {
            return response()->json(['status' => false, 'message' => 'Pick one of the clause types.',
                'errors' => ['clause_type' => ['That clause type was not found.']]], 422);
        }
        if (isset($data['name'])) {
            /* Same scope the create check uses; this one was client-wide and the two disagreed. */
            $clashQuery = ClmClauseLibrary::query()->where('id', '!=', $row->id)
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($data['name']))]);
            MasterVisibility::applyReadScope($clashQuery, $user, $user->branch_id ?: null);
            if ($clashQuery->exists()) {
                return response()->json(['status' => false, 'message' => 'A clause with this name already exists.'], 409);
            }
        }

        if (array_key_exists('party', $data)) $data['party'] = trim((string) $data['party']);
        $data['updated_by'] = $user->id;
        $row->update($data);
        return response()->json(['status' => true, 'data' => $row->fresh()->makeHidden('content')]);
    }

    public function libraryDestroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($stop = $this->denied($user, 'add')) return $stop;
        $lookup = ClmClauseLibrary::query()->whereKey($this->intId($id));
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: ($user->branch_id ?: null));
        $row = $lookup->firstOrFail();
        if ($msg = MasterVisibility::hierarchicalDenial($user, $row, 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $needle = $this->clauseNeedle((string) $row->name);
        if ($needle !== '') {
            $probe = (object) ['in_use' => 0];
            $this->scanCtcForClauses((int) $user->client_id, [['row' => $probe, 'needle' => $needle]]);
            if ($probe->in_use) {
                return response()->json(['status' => false, 'message' => 'This clause is used in a CTC agreement, Agreement Library, Terms and Conditions or Trade Document and cannot be deleted.'], 409);
            }
        }
        $row->delete();
        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private function nextCode(string $model, int $clientId, ?int $branchId, string $prefix): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        return $this->previewCode($model, $clientId, $branchId, $prefix);
    }
    private function previewCode(string $model, int $clientId, ?int $branchId, string $prefix): string
    {
        $query = $model::where('client_id', $clientId);
        $branchId === null ? $query->whereNull('branch_id') : $query->where('branch_id', $branchId);
        $codes = $query->pluck('code')->all();
        $maxN = 0;
        $taken = [];
        foreach ($codes as $c) {
            if (preg_match('/^' . preg_quote($prefix, '/') . '-(\d+)$/', (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $maxN) $maxN = $n;
            }
            $taken[(string) $c] = true;
        }
        $n = $maxN;
        do {
            $n++;
            $code = sprintf('%s-%03d', $prefix, $n);
        } while (isset($taken[$code]));
        return $code;
    }
}
