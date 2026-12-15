<?php

namespace App\Services\Sales;

use App\Models\Consignee;
use App\Models\Customer;
use App\Models\Masters\Countries;
use App\Support\Gst;
use App\Support\SegmentGuard;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;

/**
 * List filters for GET /customers and GET /consignees (also used by their export and
 * filter-options endpoints). Every array filter takes `key[]=a&key[]=b` or `key=a,b`.
 *
 * Shared:   q, origin (domestic|international), classification[], risk_level[],
 *           segment_ids[], country[], whatsapp (yes|no), status (Active|Inactive),
 *           created_from / created_to (Y-m-d), sort, ids[]
 * Customer: type[] (Customer Category), has_consignees (yes|no)
 * Consignee: type[] (Consignee Category), same_as_customer (yes|no), customer_id, customer_ids[]
 */
final class PartyListQuery
{
    public const SORTS = ['newest', 'oldest', 'name_asc', 'name_desc', 'code_asc', 'code_desc'];

    public static function arr(Request $r, string $key): array
    {
        $v = $r->query($key);
        if ($v === null || $v === '') return [];
        $list = is_array($v) ? $v : explode(',', (string) $v);
        return array_values(array_filter(array_map(fn ($x) => trim((string) $x), $list), fn ($x) => $x !== ''));
    }

    private static function yesNo(Request $r, string $key): ?string
    {
        $v = PartyContacts::yesNo($r->query($key));
        return in_array($v, ['yes', 'no'], true) ? $v : null;
    }

    /** Domestic = main contact in India. */
    public static function origin(Builder $q, $origin): void
    {
        if (!is_string($origin) || !in_array($origin, ['domestic', 'international'], true)) return;
        $india = fn ($a) => $a->where('country', Gst::DOMESTIC_COUNTRY);
        $origin === 'domestic' ? $q->whereHas('primaryAddress', $india) : $q->whereDoesntHave('primaryAddress', $india);
    }

    /** Filters shared by both lists — everything except `origin` (counted separately). */
    private static function common(Builder $q, Request $r, string $codeCol): void
    {
        if ($ids = array_filter(array_map('intval', self::arr($r, 'ids')))) $q->whereIn('id', $ids);
        if ($v = self::arr($r, 'classification')) $q->whereIn('classification', $v);
        if ($v = self::arr($r, 'risk_level'))     $q->whereIn('risk_level', $v);
        if ($v = self::arr($r, 'status'))         $q->whereIn('status', $v);

        if ($seg = array_filter(array_map('intval', self::arr($r, 'segment_ids')))) {
            $q->where(function ($w) use ($seg) {
                foreach ($seg as $id) $w->orWhereRaw('segment_ids::jsonb @> ?::jsonb', [json_encode([$id])]);
            });
        }
        if ($countries = self::arr($r, 'country')) {
            $q->whereHas('primaryAddress', fn ($a) => $a->whereIn('country', $countries));
        }
        if ($wa = self::yesNo($r, 'whatsapp')) {
            $q->whereHas('primaryAddress', fn ($a) => $a->where('cp_whatsapp', $wa));
        }
        if ($from = self::date($r, 'created_from')) $q->whereDate('created_at', '>=', $from);
        if ($to = self::date($r, 'created_to'))     $q->whereDate('created_at', '<=', $to);
    }

    /** A query-string value as a trimmed string; arrays and other junk count as empty. */
    public static function str(Request $r, string $key): string
    {
        $v = $r->query($key);
        return is_scalar($v) ? trim((string) $v) : '';
    }

    /** A valid Y-m-d date from the query string, else null (bad dates are ignored, not a 500). */
    private static function date(Request $r, string $key): ?string
    {
        $v = self::str($r, $key);
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m)) return null;
        return checkdate((int) $m[2], (int) $m[3], (int) $m[1]) ? $v : null;
    }

    public static function sort(Builder $q, $sort, string $codeCol): void
    {
        $sort = is_string($sort) ? $sort : null;
        match ($sort) {
            'oldest'    => $q->orderBy('id'),
            'name_asc'  => $q->orderByRaw('LOWER(company_name) ASC')->orderBy('id'),
            'name_desc' => $q->orderByRaw('LOWER(company_name) DESC')->orderByDesc('id'),
            'code_asc'  => $q->orderByRaw("NULLIF(regexp_replace({$codeCol}, '\\D', '', 'g'), '')::numeric ASC NULLS LAST")->orderBy('id'),
            'code_desc' => $q->orderByRaw("NULLIF(regexp_replace({$codeCol}, '\\D', '', 'g'), '')::numeric DESC NULLS LAST")->orderByDesc('id'),
            default     => $q->orderByDesc('id'),
        };
    }

    public static function customerSearch(Builder $q, string $search): void
    {
        $exact = mb_strtoupper($search);
        $q->where(function ($w) use ($search, $exact) {
            $w->where('customer_code', $exact)
                ->orWhere('customer_code', 'ilike', "%{$search}%")
                ->orWhere('primary_email', 'ilike', $search . '%')
                ->orWhere('company_name', 'ilike', "%{$search}%")
                ->orWhere('legal_name', 'ilike', "%{$search}%")
                ->orWhere('segment', 'ilike', "%{$search}%")
                ->orWhere('type', 'ilike', "%{$search}%")
                ->orWhere('classification', 'ilike', "%{$search}%")
                ->orWhere('gst_number', 'ilike', "%{$search}%")
                ->orWhere('tin', 'ilike', "%{$search}%")
                ->orWhereHas('addresses', function ($a) use ($search) {
                    $a->where(function ($x) use ($search) {
                        $x->where('country', 'ilike', "%{$search}%")
                            ->orWhere('state', 'ilike', "%{$search}%")
                            ->orWhere('city', 'ilike', "%{$search}%")
                            ->orWhere('cp_name', 'ilike', "%{$search}%")
                            ->orWhere('cp_email', 'ilike', "%{$search}%")
                            ->orWhere('cp_contact', 'ilike', "%{$search}%");
                    });
                });
        });
    }

    public static function consigneeSearch(Builder $q, string $search): void
    {
        $q->where(function ($w) use ($search) {
            $w->where('company_name', 'ilike', "%{$search}%")
                ->orWhere('legal_name', 'ilike', "%{$search}%")
                ->orWhere('consignee_code', 'ilike', "%{$search}%")
                ->orWhere('type', 'ilike', "%{$search}%")
                ->orWhere('primary_email', 'ilike', "%{$search}%")
                ->orWhere('segment', 'ilike', "%{$search}%")
                ->orWhere('classification', 'ilike', "%{$search}%")
                ->orWhere('gst_number', 'ilike', "%{$search}%")
                ->orWhere('tin', 'ilike', "%{$search}%")
                ->orWhereHas('customers', fn ($c) => $c->where('company_name', 'ilike', "%{$search}%")->orWhere('customer_code', 'ilike', "%{$search}%"))
                ->orWhereHas('addresses', function ($a) use ($search) {
                    $a->where(function ($x) use ($search) {
                        $x->where('country', 'ilike', "%{$search}%")
                            ->orWhere('state', 'ilike', "%{$search}%")
                            ->orWhere('city', 'ilike', "%{$search}%")
                            ->orWhere('cp_name', 'ilike', "%{$search}%")
                            ->orWhere('cp_email', 'ilike', "%{$search}%")
                            ->orWhere('cp_contact', 'ilike', "%{$search}%");
                    });
                });
        });
    }

    /** Customer list filters (all except `origin` and `tab`). */
    public static function customers(Builder $q, Request $r): void
    {
        if ($s = self::str($r, 'q')) self::customerSearch($q, $s);
        self::common($q, $r, 'customer_code');
        if ($v = self::arr($r, 'type')) $q->whereIn('type', $v);
        if ($has = self::yesNo($r, 'has_consignees')) {
            $has === 'yes' ? $q->whereHas('consignees') : $q->whereDoesntHave('consignees');
        }
    }

    /** Consignee list filters (all except `origin`). */
    public static function consignees(Builder $q, Request $r): void
    {
        if ($s = self::str($r, 'q')) self::consigneeSearch($q, $s);
        self::common($q, $r, 'consignee_code');
        if ($v = self::arr($r, 'type')) $q->whereIn('type', $v);
        if ($same = self::yesNo($r, 'same_as_customer')) $q->where('same_as_customer', $same === 'yes');

        $cust = array_filter(array_map('intval', array_merge(self::arr($r, 'customer_ids'), self::arr($r, 'customer_id'))));
        if ($cust) $q->whereHas('customers', fn ($w) => $w->whereIn('customers.id', $cust));
    }

    /** Counts for the Domestic / International tabs on a filtered query. */
    public static function originCounts(Builder $q): array
    {
        $dom = (clone $q)->whereHas('primaryAddress', fn ($a) => $a->where('country', Gst::DOMESTIC_COUNTRY))->count();
        $all = (clone $q)->count();
        return ['all' => $all, 'domestic' => $dom, 'international' => $all - $dom];
    }

    /**
     * Several counts over the rows of $q in ONE query: `json_build_object('name', count(*) filter
     * (where …), …)`. Each condition is a closure that adds wheres to a builder of the same model
     * (null = every row of $q). $q's own scopes and filters stay as they are; its selects and
     * ordering are dropped. Read it with countsOf(), or add it to the page query as a sub-select
     * (uncorrelated, so Postgres runs it once for the whole page).
     */
    public static function countsQuery(Builder $q, array $conditions): \Illuminate\Database\Query\Builder
    {
        $grammar = $q->getQuery()->getGrammar();
        $parts = [];
        $bindings = [];
        foreach ($conditions as $name => $apply) {
            $expr = 'count(*)';
            if ($apply) {
                $w = $q->getModel()->newQueryWithoutScopes();
                $apply($w);
                $sql = $grammar->compileWheres($w->getQuery());
                if ($sql !== '') {
                    $expr .= " filter ({$sql})";
                    array_push($bindings, ...$w->getQuery()->getBindings());
                }
            }
            $parts[] = "'{$name}', {$expr}";
        }

        $sub = (clone $q)->toBase();
        $sub->columns = null;
        $sub->orders = null;
        $sub->bindings['select'] = [];
        $sub->bindings['order'] = [];
        return $sub->selectRaw('json_build_object(' . implode(', ', $parts) . ') as counts', $bindings);
    }

    /** The counts of countsQuery() as ints, from a page row's sub-select (or its own query when the page is empty). */
    public static function countsOf(\Illuminate\Database\Query\Builder $counts, $row = null, string $column = '__counts'): array
    {
        $json = $row ? $row->getAttribute($column) : $counts->value('counts');
        return array_map('intval', json_decode((string) $json, true) ?: []);
    }

    /** The origin condition of origin() as a countsQuery() condition (null when no origin tab is picked). */
    public static function originCondition($origin): ?\Closure
    {
        if (!is_string($origin) || !in_array($origin, ['domestic', 'international'], true)) return null;
        return fn (Builder $w) => self::origin($w, $origin);
    }

    /** Domestic rows (main contact in India) as a countsQuery() condition. */
    public static function domesticCondition(): \Closure
    {
        return fn (Builder $w) => self::origin($w, 'domestic');
    }

    /* ─────────────────────────── filter options ─────────────────────────── */

    private static function bucket(array &$b, $value): void
    {
        $value = trim((string) $value);
        if ($value === '') return;
        $b[$value] = ($b[$value] ?? 0) + 1;
    }

    private static function facet(array $b): array
    {
        ksort($b, SORT_NATURAL | SORT_FLAG_CASE);
        return array_map(fn ($v, $n) => ['value' => $v, 'label' => $v, 'count' => $n], array_keys($b), $b);
    }

    private static function countriesFacet(array $b): array
    {
        ksort($b, SORT_NATURAL | SORT_FLAG_CASE);
        return array_map(fn ($v, $n) => ['value' => $v, 'label' => $v, 'iso' => Countries::isoFor($v), 'count' => $n], array_keys($b), $b);
    }

    private static function segmentsFacet(array $b): array
    {
        $rows = SegmentGuard::rowsFor(array_keys($b));
        $out = [];
        foreach ($rows as $row) {
            $id = (int) ($row['id'] ?? 0);
            $out[] = $row + ['value' => $id, 'label' => $row['name'] ?? (string) $id, 'count' => $b[$id] ?? 0];
        }
        usort($out, fn ($x, $y) => strnatcasecmp((string) $x['label'], (string) $y['label']));
        return $out;
    }

    /** Facet values + counts over the rows the user can see (optionally inside one origin). */
    public static function customerOptions($user, Request $r): array
    {
        $q = Customer::query()->forUser($user, $r->integer('branch_id') ?: null)
            ->select(['id', 'type', 'classification', 'risk_level', 'status', 'segment', 'segment_ids', 'client_id', 'branch_id']);
        self::origin($q, $r->query('origin'));
        // The main contact inside the same query (see JsonRelations).
        JsonRelations::select($q, ['primaryAddress']);
        $rows = $q->get();
        JsonRelations::hydrate($rows, ['primaryAddress']);
        // Segment chips of every row in one query (rowsFor caches them per id).
        SegmentGuard::rowsFor($rows->flatMap(fn ($c) => SegmentGuard::idsOf($c))->all());

        $f = ['type' => [], 'classification' => [], 'risk_level' => [], 'status' => [], 'country' => [], 'whatsapp' => [], 'segment' => [], 'origin' => []];
        foreach ($rows as $c) {
            self::bucket($f['type'], $c->type);
            self::bucket($f['classification'], $c->classification);
            self::bucket($f['risk_level'], $c->risk_level);
            self::bucket($f['status'], $c->status);
            self::bucket($f['country'], $c->primaryAddress?->country);
            self::bucket($f['whatsapp'], $c->primaryAddress?->cp_whatsapp);
            self::bucket($f['origin'], Gst::isDomestic($c->primaryAddress?->country) ? 'domestic' : 'international');
            foreach (SegmentGuard::idsOf($c) as $id) $f['segment'][(int) $id] = ($f['segment'][(int) $id] ?? 0) + 1;
        }

        return [
            'type'           => self::facet($f['type']),
            'classification' => self::facet($f['classification']),
            'risk_level'     => self::facet($f['risk_level']),
            'status'         => self::facet($f['status']),
            'country'        => self::countriesFacet($f['country']),
            'whatsapp'       => self::facet($f['whatsapp']),
            'origin'         => self::facet($f['origin']),
            'segment'        => self::segmentsFacet($f['segment']),
        ];
    }

    public static function consigneeOptions($user, Request $r): array
    {
        $q = Consignee::query()->forUser($user, $r->integer('branch_id') ?: null)
            ->select(['id', 'type', 'classification', 'risk_level', 'status', 'segment', 'segment_ids', 'same_as_customer', 'client_id', 'branch_id']);
        self::origin($q, $r->query('origin'));
        // The main contact and the mapped customers inside the same query (see JsonRelations).
        JsonRelations::select($q, ['primaryAddress', 'customers']);
        $rows = $q->get();
        JsonRelations::hydrate($rows, ['primaryAddress', 'customers']);
        SegmentGuard::rowsFor($rows->flatMap(fn ($c) => SegmentGuard::idsOf($c))->all());

        $f = ['type' => [], 'classification' => [], 'risk_level' => [], 'status' => [], 'country' => [], 'whatsapp' => [], 'segment' => [], 'origin' => [], 'same_as_customer' => []];
        $customers = [];
        foreach ($rows as $c) {
            self::bucket($f['type'], $c->type);
            self::bucket($f['classification'], $c->classification);
            self::bucket($f['risk_level'], $c->risk_level);
            self::bucket($f['status'], $c->status);
            self::bucket($f['country'], $c->primaryAddress?->country);
            self::bucket($f['whatsapp'], $c->primaryAddress?->cp_whatsapp);
            self::bucket($f['origin'], Gst::isDomestic($c->primaryAddress?->country) ? 'domestic' : 'international');
            self::bucket($f['same_as_customer'], $c->same_as_customer ? 'yes' : 'no');
            foreach (SegmentGuard::idsOf($c) as $id) $f['segment'][(int) $id] = ($f['segment'][(int) $id] ?? 0) + 1;
            foreach ($c->customers as $m) {
                $customers[$m->id] ??= ['value' => $m->id, 'code' => $m->customer_code, 'label' => $m->company_name, 'count' => 0];
                $customers[$m->id]['count']++;
            }
        }
        usort($customers, fn ($x, $y) => strnatcasecmp((string) $x['label'], (string) $y['label']));

        return [
            'type'             => self::facet($f['type']),
            'classification'   => self::facet($f['classification']),
            'risk_level'       => self::facet($f['risk_level']),
            'status'           => self::facet($f['status']),
            'country'          => self::countriesFacet($f['country']),
            'whatsapp'         => self::facet($f['whatsapp']),
            'origin'           => self::facet($f['origin']),
            'same_as_customer' => self::facet($f['same_as_customer']),
            'segment'          => self::segmentsFacet($f['segment']),
            'customer'         => array_values($customers),
        ];
    }
}
