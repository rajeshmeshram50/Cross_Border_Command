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
}
