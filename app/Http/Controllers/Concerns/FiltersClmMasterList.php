<?php

namespace App\Http\Controllers\Concerns;

use App\Models\ClmAuthority;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;

/*
| Filters for the CLM compliance master list endpoints. Each one is optional, so a request
| with no filter returns the same rows as before.
*/
trait FiltersClmMasterList
{
    /** Rejects bad list filters and paging with a 422, instead of ignoring them. */
    protected function clmValidateList(Request $request): void
    {
        $request->validate([
            'per_page' => 'nullable|integer|min:1|max:200',
            'page' => 'nullable|integer|min:1',
            'status' => 'nullable|in:active,inactive',
            'created_by' => ['nullable', 'regex:/^[1-9][0-9]*(,[1-9][0-9]*)*$/'],
            'created_from' => 'nullable|date_format:Y-m-d',
            'created_to' => 'nullable|date_format:Y-m-d',
            'branch_id' => 'nullable|integer|min:1',
            'sort' => 'nullable|in:newest,oldest,name_asc,name_desc,code_asc,code_desc',
            'regulatory_status' => 'nullable|in:highly,less',
            'buyer_consignee' => 'nullable|in:allowed,not_allowed',
            'doc_type' => 'nullable|in:cert,comp',
            'tab' => 'nullable|in:all,high,low,highly,less',
        ]);
    }
    /**
     * Runs the duplicate check and the insert under a lock on the client row, so parallel creates
     * cannot both pass the check. A unique-key violation becomes a 422 instead of a 500.
     */
    protected function clmCreateLocked(int $clientId, callable $check, callable $create)
    {
        try {
            return \Illuminate\Support\Facades\DB::transaction(function () use ($clientId, $check, $create) {
                \Illuminate\Support\Facades\DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
                $blocked = $check();
                return $blocked ?? $create();
            });
        } catch (\Illuminate\Database\UniqueConstraintViolationException $e) {
            $msg = 'This record already exists.';
            return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
        }
    }
    /** Cached per client and CLM version: rebuilt after any CLM save, so reads stay warm. */
    protected function clmCached(string $key, int $clientId, callable $build)
    {
        // Inside a transaction the value may belong to rows that will roll back, so it is not cached.
        if (\Illuminate\Support\Facades\DB::transactionLevel() > 0) return $build();
        $cacheKey = "clm:" . $key . ":" . $clientId . ":v" . \App\Support\ClmClauseUsage::version($clientId);
        return \Illuminate\Support\Facades\Cache::remember($cacheKey, now()->addDay(), $build);
    }

    /** The request values that change a list result, for cache keys. */
    protected function clmListParams(Request $request): array
    {
        return $request->only(["q", "search", "status", "created_by", "created_from", "created_to", "branch_id", "regulatory_status", "buyer_consignee", "doc_type", "authority", "tab"]);
    }
    /**
     * Rows that can clash with a name in this scope. A client-level row (branch NULL) clashes
     * with every branch; a branch row clashes with its own branch and client-level only.
     */
    protected function clmNameScope(string $modelClass, int $clientId, ?int $branchId): Builder
    {
        $q = $modelClass::query()->where('client_id', $clientId);
        if ($branchId !== null) {
            $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branchId));
        }
        return $q;
    }

    /** status=active|inactive (the Disable / Enable state). */
    protected function filterClmStatus(Builder $q, Request $request): void
    {
        $status = (string) $request->input('status', '');
        if (in_array($status, ['active', 'inactive'], true)) {
            $q->where('status', $status);
        }
    }

    /** created_by=<user id>: rows one user created. */
    protected function filterClmCreatedBy(Builder $q, Request $request): void
    {
        // One id, or several as "3,7" / created_by[]=3&created_by[]=7.
        $raw = $request->input('created_by');
        $ids = array_values(array_unique(array_filter(
            array_map('intval', is_array($raw) ? $raw : explode(',', (string) $raw)),
            fn ($id) => $id > 0
        )));
        if (count($ids) === 1) {
            $q->where('created_by', $ids[0]);
        } elseif ($ids) {
            $q->whereIn('created_by', $ids);
        }
    }

    /**
     * authority=<authority id>: rows whose comma-separated authority column holds that id.
     * Matches whole tokens only, so id 1 does not match 12.
     */
    protected function filterClmAuthority(Builder $q, Request $request, string $column): void
    {
        $id = $request->integer('authority');
        if ($id > 0) {
            $grammar = $q->getQuery()->getGrammar();
            $q->whereRaw("(',' || replace({$grammar->wrap($column)}, ' ', '') || ',') like ?", ['%,' . $id . ',%']);
        }
    }

    /**
     * One reply with every filter in the popup and its count, over the same scope as the list.
     * $enums: column => [value => label]. $authorityCol: comma-id column, or null.
     * Authority options list only the authorities that rows use (a tenant can hold 10k).
     */
    protected function clmFilterOptions(Builder $base, array $enums, ?string $authorityCol, int $clientId): array
    {
        $filters = [];

        $filters['status'] = [
            ['value' => 'active',   'label' => 'Active'],
            ['value' => 'inactive', 'label' => 'Inactive'],
        ];

        $creatorIds = (clone $base)->whereNotNull('created_by')->distinct()->pluck('created_by')->all();
        $names = $creatorIds ? User::whereIn('id', $creatorIds)->pluck('name', 'id') : collect();
        $filters['created_by'] = collect($creatorIds)->map(fn ($id) => [
            'value' => (int) $id,
            'label' => $names[$id] ?? ('User #' . $id),
        ])->values()->all();

        foreach ($enums as $col => $labels) {
            $filters[$col] = collect($labels)->map(fn ($label, $value) => [
                'value' => $value, 'label' => $label,
            ])->values()->all();
        }

        if ($authorityCol !== null) {
            $used = [];
            foreach ((clone $base)->whereNotNull($authorityCol)->pluck($authorityCol) as $stored) {
                foreach (explode(',', (string) $stored) as $tok) {
                    $tok = trim($tok);
                    if (ctype_digit($tok)) $used[$tok] = true;
                }
            }
            $ids   = array_map('intval', array_keys($used));
            // PostgreSQL allows 65,535 bind parameters per query, so look the ids up in chunks.
            $names = collect();
            foreach (array_chunk($ids, 5000) as $chunk) {
                $names = $names->merge(ClmAuthority::where('client_id', $clientId)->whereIn('id', $chunk)->pluck('name', 'id'));
            }
            $filters['authority'] = $names->map(fn ($label, $id) => ['value' => (int) $id, 'label' => $label])
                ->sortBy('label')->values()->all();
        }

        return ['total' => (clone $base)->count(), 'filters' => $filters];
    }
    /** Search (q, or search), status, created_by, sort and dates, for the contract list APIs. */
    protected function applyClmListParams(Builder $q, Request $request, array $searchCols, ?\Closure $extra = null): void
    {
        $term = trim((string) ($request->input('q') ?? $request->input('search', '')));
        if ($term !== '' && ($searchCols || $extra)) {
            $like = '%' . addcslashes($term, '%_\\') . '%';
            $q->where(function ($w) use ($like, $searchCols, $extra, $term) {
                foreach ($searchCols as $col) {
                    $w->orWhere($col, 'ilike', $like);
                }
                if ($extra) $extra($w, $like);
                // "20-Nov-2026" finds the rows created that day, as the list shows the date.
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $term);
            });
        }
        $this->filterClmStatus($q, $request);
        $this->filterClmCreatedBy($q, $request);
        $this->filterClmSortAndDates($q, $request);
    }

    /**
     * sort=newest|oldest|name_asc|name_desc|code_asc|code_desc (default newest),
     * created_from=Y-m-d, created_to=Y-m-d (inclusive).
     */
    protected function filterClmSortAndDates(Builder $q, Request $request): void
    {
        // Tables without a name or code column sort by their own text column.
        $table = $q->getModel()->getTable();
        $nameCol = ['clm_segment_rules' => 'rule_code', 'clm_agreement_library' => 'title', 'clm_tnc_library' => 'category'][$table] ?? 'name';
        $codeCol = $table === 'clm_segment_rules' ? 'rule_code' : 'code';
        $orders = [
            'newest' => ['id', 'desc'], 'oldest' => ['id', 'asc'],
            'name_asc' => [$nameCol, 'asc'], 'name_desc' => [$nameCol, 'desc'],
            'code_asc' => [$codeCol, 'asc'], 'code_desc' => [$codeCol, 'desc'],
        ];
        $sort = (string) $request->input('sort', 'newest');
        if (isset($orders[$sort]) && $sort !== 'newest') {
            $q->reorder($orders[$sort][0], $orders[$sort][1]);
        }
        $from = (string) $request->input('created_from', '');
        $to   = (string) $request->input('created_to', '');
        if ($from !== '' && strtotime($from) !== false) {
            $q->where('created_at', '>=', date('Y-m-d', strtotime($from)) . ' 00:00:00');
        }
        if ($to !== '' && strtotime($to) !== false) {
            $q->where('created_at', '<=', date('Y-m-d', strtotime($to)) . ' 23:59:59');
        }
    }

    /** Export rows: the same scope, search and filters as the list, without the list's extra work. */
    /** Largest export in one file. Bigger exports ask for narrower filters instead of running out of memory. */
    protected function clmExportLimit(): int
    {
        return 50000;
    }

    /** Export rows from the list query itself, so the export matches what the list shows. */
    protected function clmExportFromQuery(Builder $q, array $columns): array
    {
        $base = $q->reorder()->orderBy('id', 'desc')->without('creator')->toBase();
        if ((clone $base)->count() > $this->clmExportLimit()) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'export' => ['This export has more than ' . number_format($this->clmExportLimit()) . ' rows, the most one file can hold. '
                    . 'Filter by branch, status or date range, then export each part.'],
            ]);
        }
        return $base->get(array_values(array_unique(array_merge(['id'], $columns))))
            ->map(fn ($r) => (array) $r)
            ->all();
    }
    protected function clmExportRows(Request $request, string $modelClass, array $searchCols, array $columns): array
    {
        $q = $modelClass::query();
        \App\Support\MasterVisibility::applyReadScope($q, $request->user(), $request->integer('branch_id') ?: null);
        $this->applyClmListParams($q, $request, $searchCols);
        return $q->orderBy('id', 'desc')
            ->get(array_values(array_unique(array_merge(['id'], $columns))))
            ->map(fn ($r) => $r->toArray())
            ->all();
    }
}
