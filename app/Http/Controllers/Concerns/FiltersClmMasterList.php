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
        $by = $request->integer('created_by');
        if ($by > 0) {
            $q->where('created_by', $by);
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

        $byStatus = (clone $base)->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status');
        $filters['status'] = [
            ['value' => 'active',   'label' => 'Active',   'count' => (int) ($byStatus['active'] ?? 0)],
            ['value' => 'inactive', 'label' => 'Inactive', 'count' => (int) ($byStatus['inactive'] ?? 0)],
        ];

        $byCreator = (clone $base)->whereNotNull('created_by')
            ->selectRaw('created_by, count(*) as n')->groupBy('created_by')->pluck('n', 'created_by');
        $names = $byCreator->isEmpty() ? collect() : User::whereIn('id', $byCreator->keys())->pluck('name', 'id');
        $filters['created_by'] = $byCreator->map(fn ($n, $id) => [
            'value' => (int) $id,
            'label' => $names[$id] ?? ('User #' . $id),
            'count' => (int) $n,
        ])->values()->all();

        foreach ($enums as $col => $labels) {
            $counts = (clone $base)->selectRaw("{$col} as v, count(*) as n")->groupBy($col)->pluck('n', 'v');
            $filters[$col] = collect($labels)->map(fn ($label, $value) => [
                'value' => $value, 'label' => $label, 'count' => (int) ($counts[$value] ?? 0),
            ])->values()->all();
        }

        if ($authorityCol !== null) {
            $tally = [];
            foreach ((clone $base)->whereNotNull($authorityCol)->pluck($authorityCol) as $stored) {
                foreach (explode(',', (string) $stored) as $tok) {
                    $tok = trim($tok);
                    if (ctype_digit($tok)) $tally[$tok] = ($tally[$tok] ?? 0) + 1;
                }
            }
            $ids   = array_map('intval', array_keys($tally));
            $names = $ids ? ClmAuthority::where('client_id', $clientId)->whereIn('id', $ids)->orderBy('name')->pluck('name', 'id') : collect();
            $filters['authority'] = collect($tally)
                ->filter(fn ($n, $id) => $names->has((int) $id))
                ->map(fn ($n, $id) => ['value' => (int) $id, 'label' => $names[(int) $id], 'count' => $n])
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
            $q->where(function ($w) use ($like, $searchCols, $extra) {
                foreach ($searchCols as $col) {
                    $w->orWhere($col, 'ilike', $like);
                }
                if ($extra) $extra($w, $like);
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
