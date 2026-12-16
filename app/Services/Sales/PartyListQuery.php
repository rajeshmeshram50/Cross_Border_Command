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
        $q = Customer::query()->forUser($user, $r->integer('branch_id') ?: null);
        self::origin($q, $r->query('origin'));
        $f = self::facetCounts($q, 'customer_addresses', 'customer_id', false);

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
        $q = Consignee::query()->forUser($user, $r->integer('branch_id') ?: null);
        self::origin($q, $r->query('origin'));
        $f = self::facetCounts($q, 'consignee_addresses', 'consignee_id', true);

        $customers = [];
        foreach ($f['customer'] as $json => $n) {
            [$id, $code, $label] = json_decode((string) $json, true);
            $customers[] = ['value' => $id, 'code' => $code, 'label' => $label, 'count' => $n];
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
            'customer'         => $customers,
        ];
    }

    /**
     * Value => count for every facet of the rows of $q, counted by Postgres in ONE statement
     * instead of loading every row into PHP (4-6 s at 20,000 rows; the same counts as the old
     * row-by-row bucket() loop). Values are trimmed like PHP trim() and blanks are skipped.
     *
     * Segments: rows whose segment_ids is a plain id list are counted in SQL, each id once per
     * row (SegmentGuard::ids()). Any other row that may still have segments (legacy names in
     * `segment`, odd json) is read and resolved by SegmentGuard::idsOf() as before; there are few.
     *
     * $consignee adds `same_as_customer` and `customer` (key: json [id, code, name] of each
     * mapped, not deleted customer, counted once per mapping).
     */
    private static function facetCounts(Builder $q, string $addrTable, string $fk, bool $consignee): array
    {
        $model = $q->getModel();
        $t = $model->getTable();
        // The main contact: one index lookup per row (on customer_id/consignee_id + is_primary).
        $primary = \Illuminate\Support\Facades\DB::table($addrTable)
            ->whereColumn("$addrTable.$fk", "$t.id")->where('is_primary', true)
            ->orderBy('id')->limit(1)->select(['country as pa_country', 'cp_whatsapp as pa_whatsapp']);

        $base = (clone $q)
            ->select(array_merge(
                ["$t.id", "$t.type", "$t.classification", "$t.risk_level", "$t.status", "$t.segment", "$t.segment_ids"],
                $consignee ? ["$t.same_as_customer"] : [],
                ['pa.pa_country', 'pa.pa_whatsapp']
            ))
            ->leftJoinLateral($primary, 'pa');

        // PHP trim() characters (NUL cannot occur in Postgres text).
        $trim = fn (string $c) => "btrim($c, E' \\t\\n\\r\\013')";
        $plainIds = "coalesce(segment_ids::text, '') ~ '^\\[\\s*[0-9]+(\\s*,\\s*[0-9]+)*\\s*\\]$'";

        // One pass over the rows for the single-value facets: each row unpivots into (facet, value) pairs.
        $pairs = [
            "('type', {$trim('type')})",
            "('classification', {$trim('classification')})",
            "('risk_level', {$trim('risk_level')})",
            "('status', {$trim('status')})",
            "('country', {$trim('pa_country')})",
            "('whatsapp', {$trim('pa_whatsapp')})",
            "('origin', case when {$trim("coalesce(pa_country, '')")} = ? then 'domestic' else 'international' end)",
        ];
        if ($consignee) $pairs[] = "('same_as_customer', case when same_as_customer then 'yes' else 'no' end)";

        $parts = ["select p.k, p.v from base cross join lateral (values " . implode(', ', $pairs) . ") as p(k, v)"];
        // The CASE keeps json_array_elements_text() off non-array json (it would raise an error).
        $bPlain = str_replace('segment_ids', 'b.segment_ids', $plainIds);
        $parts[] = "select 'segment', s.v from (select distinct b.id, e::bigint::text as v from base b
                        cross join json_array_elements_text(case when $bPlain then b.segment_ids else '[]'::json end) e
                        where e::bigint <> 0) s";
        $parts[] = "select 'legacy', id::text from base where not ($plainIds)
                        and (coalesce(segment_ids::text, '') not in ('', '[]', 'null') or {$trim("coalesce(segment, '')")} <> '')";
        if ($consignee) {
            $parts[] = "select 'customer', json_build_array(c.id, c.customer_code, c.company_name)::text from base b
                            join consignee_customer cc on cc.consignee_id = b.id
                            join customers c on c.id = cc.customer_id and c.deleted_at is null";
        }

        $sql = 'with base as materialized (' . $base->toSql() . ")\n"
             . "select k, v, count(*) as n from (\n" . implode("\nunion all\n", $parts) . "\n) x\n"
             . "where v is not null and v <> '' group by k, v";
        $rows = $model->getConnection()->select($sql, array_merge($base->getBindings(), [Gst::DOMESTIC_COUNTRY]));

        $f = ['type' => [], 'classification' => [], 'risk_level' => [], 'status' => [], 'country' => [],
              'whatsapp' => [], 'segment' => [], 'origin' => [], 'same_as_customer' => [], 'customer' => []];
        $legacy = [];
        foreach ($rows as $row) {
            if ($row->k === 'legacy') { $legacy[] = (int) $row->v; continue; }
            $key = $row->k === 'segment' ? (int) $row->v : $row->v;
            $f[$row->k][$key] = ($f[$row->k][$key] ?? 0) + (int) $row->n;
        }
        if ($legacy) {
            $legacyRows = $model->newQuery()->whereIn('id', $legacy)->get(['id', 'segment', 'segment_ids', 'client_id', 'branch_id']);
            foreach ($legacyRows as $c) {
                foreach (SegmentGuard::idsOf($c) as $id) $f['segment'][(int) $id] = ($f['segment'][(int) $id] ?? 0) + 1;
            }
        }
        return $f;
    }
}
