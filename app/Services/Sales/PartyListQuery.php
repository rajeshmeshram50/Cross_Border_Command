<?php

namespace App\Services\Sales;

use App\Models\Consignee;
use App\Models\Customer;
use App\Models\Masters\Countries;
use App\Support\Gst;
use App\Support\SegmentGuard;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;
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

        // These three were filtered in the browser, which made the list download every record
        // unpaged (2–6 MB) as soon as one was set. Same rules as the page (PartyListKit).
        if ($states = self::arr($r, 'state')) {
            $q->whereHas('primaryAddress', fn ($a) => $a->whereIn('state', $states));
        }
        $compliant = array_values(array_intersect(self::arr($r, 'compliant'), ['Compliant', 'Non Compliant']));
        if (count($compliant) === 1) {
            $non = self::nonCompliantSql($q->getModel()->getTable());
            $compliant[0] === 'Non Compliant' ? $q->whereRaw($non) : $q->whereRaw("NOT ({$non})");
        }
        if ($since = self::sinceRanges(self::arr($r, 'since'))) {
            $q->where(function ($w) use ($since) {
                foreach ($since as [$from, $to]) {
                    $w->orWhere(function ($x) use ($from, $to) {
                        if ($from) $x->whereDate('created_at', '>=', $from);
                        if ($to)   $x->whereDate('created_at', '<=', $to);
                    });
                }
            });
        }
    }

    /** Flags that make a record Non Compliant (PartyListKit NON_COMPLIANT_FLAGS); High risk does too. */
    private const NON_COMPLIANT_FLAGS = ['watchlist', 'credit hold', 'blacklisted', 'new / probation'];

    /** PartyListKit compliantOf(): a non-compliant flag, or a risk level that reads "High" (with or without "Risk"). */
    private static function nonCompliantSql(string $table): string
    {
        $flags = implode(', ', array_map(fn ($f) => "'" . str_replace("'", "''", $f) . "'", self::NON_COMPLIANT_FLAGS));
        return "(LOWER(TRIM(COALESCE({$table}.classification, ''))) IN ({$flags})"
             . " OR LOWER(TRIM(regexp_replace(COALESCE({$table}.risk_level, ''), '\\s*risk\\s*$', '', 'i'))) = 'high')";
    }

    /** "Customer Since" buckets (PartyListKit SINCE_OPTS) as date ranges; any mix of buckets, not only adjacent ones. */
    private const SINCE_BUCKETS = ['Last 3 months' => [null, 3], '3 – 6 months' => [3, 6], '6 – 12 months' => [6, 12], 'Over 12 months' => [12, null]];

    private static function sinceRanges(array $picked): array
    {
        $now = now()->startOfMonth();
        $out = [];
        foreach (self::SINCE_BUCKETS as $label => [$lo, $hi]) {
            if (!in_array($label, $picked, true)) continue;
            // As sinceDates(): from the 1st of (this month - hi), to the last day of (this month - lo - 1).
            $out[] = [
                $hi !== null ? $now->copy()->subMonthsNoOverflow($hi)->toDateString() : null,
                $lo !== null ? $now->copy()->subMonthsNoOverflow($lo)->subDay()->toDateString() : null,
            ];
        }
        return $out;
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

    /** Name of the CTE that holds the shared search (see sharedSearch()). */
    private const SEARCH_CTE = '__search';

    /**
     * The search as a materialized CTE of the ids it selects (within the query's scope so far), read
     * by the list query and its counts sub-select in the same statement. A list reads its rows and
     * its counts from the same filters, so with the search inline every row was matched by ~15
     * ILIKEs twice; this matches once, still in one round trip. Run the query with get() /
     * countsOf() and the returned CTE.
     */
    private static function sharedSearch(Builder $q, \Closure $search): \Illuminate\Database\Query\Builder
    {
        $b = (clone $q)->toBase();
        $b->columns = null;
        $b->orders = null;
        $b->bindings['select'] = [];
        $b->bindings['order'] = [];
        $m = $q->getModel();
        $search($m->newQueryWithoutScopes()->setQuery($b));
        $key = $m->qualifyColumn($m->getKeyName());
        $b->select($key);
        $q->whereRaw("$key in (select {$m->getKeyName()} from \"" . self::SEARCH_CTE . '")');
        return $b;
    }

    /**
     * The page rows and countsQuery()'s counts. Without a shared search: $q with the counts as a
     * sub-select column, as before. With one (customers() / consignees() with $shareSearch): one
     * statement, the search CTE read by both, even when the page is empty (a second statement
     * would run the search again). The page keeps its order through an explicit row number.
     *
     * @return array{0: \Illuminate\Database\Eloquent\Collection, 1: array<string, int>}
     */
    public static function pageAndCounts(Builder $q, \Illuminate\Database\Query\Builder $counts, ?\Illuminate\Database\Query\Builder $cte): array
    {
        if (!$cte || $q->getQuery()->bindings['order']) {
            $q->selectSub($counts, '__counts');
            $models = $cte ? self::getWithCte($q, $cte) : $q->get();
            $n = self::countsOf($counts, $models->first(), '__counts', $cte);
            $models->each(fn ($c) => $c->offsetUnset('__counts'));
            return [$models, $n];
        }
        $scoped = $q->applyScopes();
        $base = clone $scoped->getQuery();
        $over = '';
        if ($base->orders) {
            $o = $base->newQuery()->from($base->from);
            $o->orders = $base->orders;
            $o = $o->toSql();
            $over = substr($o, strpos($o, ' order by ') + 1);
        }
        // The page's own ORDER BY again on its (at most per_page) rows when it only names the
        // page's columns (every sort() ends on the id, so the order is total); otherwise a row number.
        $plain = $over !== '' && !str_contains($over, '.') && !str_contains($over, '?');
        if (!$plain) $base->selectRaw("row_number() over ($over) as \"__rn\"");
        $sql = 'with "' . self::SEARCH_CTE . '" as materialized (' . $cte->toSql() . ') '
             . 'select "__p".*, ' . ($plain ? '"__p"."id" is not null as "__rn", ' : '') . '(' . $counts->toSql() . ') as "__counts" from (select 1) as "__one" '
             . 'left join (' . $base->toSql() . ') as "__p" on true ' . ($plain ? $over : 'order by "__p"."__rn"');
        $rows = $base->getConnection()->select($sql, array_merge($cte->getBindings(), $counts->getBindings(), $base->getBindings()));
        $n = array_map('intval', json_decode((string) ($rows[0]->__counts ?? ''), true) ?: []);
        $rows = array_values(array_filter($rows, fn ($r) => $r->__rn !== null && $r->__rn !== false));
        foreach ($rows as $r) unset($r->__rn, $r->__counts);
        $models = $scoped->hydrate($rows)->all();
        if ($models && $scoped->getEagerLoads()) $models = $scoped->eagerLoadRelations($models);
        return [$scoped->getModel()->newCollection($models), $n];
    }

    private static function getWithCte(Builder $q, \Illuminate\Database\Query\Builder $cte): \Illuminate\Database\Eloquent\Collection
    {
        $scoped = $q->applyScopes();
        $base = $scoped->getQuery();
        $rows = $base->getConnection()->select(self::withCte($cte, $base->toSql()), array_merge($cte->getBindings(), $base->getBindings()));
        $models = $scoped->hydrate($rows)->all();
        if ($models && $scoped->getEagerLoads()) $models = $scoped->eagerLoadRelations($models);
        return $scoped->getModel()->newCollection($models);
    }

    private static function withCte(\Illuminate\Database\Query\Builder $cte, string $sql): string
    {
        return 'with "' . self::SEARCH_CTE . '" as materialized (' . $cte->toSql() . ') ' . $sql;
    }

    /** Customer list filters (all except `origin` and `tab`). With $shareSearch the search is a CTE
     *  (returned; run the query with get() / countsOf()), else it is inline. */
    public static function customers(Builder $q, Request $r, bool $shareSearch = false): ?\Illuminate\Database\Query\Builder
    {
        $cte = null;
        if ($s = self::str($r, 'q')) {
            $shareSearch ? $cte = self::sharedSearch($q, fn ($b) => self::customerSearch($b, $s)) : self::customerSearch($q, $s);
        }
        self::common($q, $r, 'customer_code');
        if ($v = self::arr($r, 'type')) $q->whereIn('type', $v);
        if ($has = self::yesNo($r, 'has_consignees')) {
            $has === 'yes' ? $q->whereHas('consignees') : $q->whereDoesntHave('consignees');
        }
        return $cte;
    }

    /** Consignee list filters (all except `origin`). $shareSearch: as customers(). */
    public static function consignees(Builder $q, Request $r, bool $shareSearch = false): ?\Illuminate\Database\Query\Builder
    {
        $cte = null;
        if ($s = self::str($r, 'q')) {
            $shareSearch ? $cte = self::sharedSearch($q, fn ($b) => self::consigneeSearch($b, $s)) : self::consigneeSearch($q, $s);
        }
        self::common($q, $r, 'consignee_code');
        if ($v = self::arr($r, 'type')) $q->whereIn('type', $v);
        if ($same = self::yesNo($r, 'same_as_customer')) $q->where('same_as_customer', $same === 'yes');

        $cust = array_filter(array_map('intval', array_merge(self::arr($r, 'customer_ids'), self::arr($r, 'customer_id'))));
        if ($cust) $q->whereHas('customers', fn ($w) => $w->whereIn('customers.id', $cust));

        // Linked Customers Count (was filtered in the browser on an unpaged download).
        $links = array_values(array_intersect(self::arr($r, 'links'), ['Not linked', 'Single customer', 'Multiple customers']));
        if ($links && count($links) < 3) {
            $n = '(select count(*) from consignee_customer cc where cc.consignee_id = consignees.id)';
            $q->where(function ($w) use ($links, $n) {
                if (in_array('Not linked', $links, true))         $w->orWhereRaw("{$n} = 0");
                if (in_array('Single customer', $links, true))    $w->orWhereRaw("{$n} = 1");
                if (in_array('Multiple customers', $links, true)) $w->orWhereRaw("{$n} >= 2");
            });
        }
        return $cte;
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
        // Origin conditions (originCondition / domesticCondition) read one "main contact in India"
        // flag joined once: as EXISTS each was its own index probe per row, three per row in all.
        if (str_contains(implode(' ', $parts), '"' . self::DOM . '"')) {
            $model = $q->getModel();
            $rel = Relation::noConstraints(fn () => $model->primaryAddress());
            $fk = $rel->getForeignKeyName();
            $sub->leftJoinSub(
                $rel->getQuery()->toBase()->where('country', Gst::DOMESTIC_COUNTRY)->whereNotNull($fk)->distinct()->select("$fk as pid"),
                self::DOM, self::DOM . '.pid', '=', $model->qualifyColumn($model->getKeyName())
            );
        }
        return $sub->selectRaw('json_build_object(' . implode(', ', $parts) . ') as counts', $bindings);
    }

    /** The counts of countsQuery() as ints, from a page row's sub-select (or its own query when the page is empty). */
    public static function countsOf(\Illuminate\Database\Query\Builder $counts, $row = null, string $column = '__counts', ?\Illuminate\Database\Query\Builder $cte = null): array
    {
        $json = $row ? $row->getAttribute($column)
            : ($cte ? $counts->getConnection()->selectOne(self::withCte($cte, $counts->toSql()), array_merge($cte->getBindings(), $counts->getBindings()))?->counts
                : $counts->value('counts'));
        return array_map('intval', json_decode((string) $json, true) ?: []);
    }

    /** countsQuery()'s joined "main contact in India" flag (its party id, null when not domestic). */
    private const DOM = '__dom';

    /** The origin condition of origin() as a countsQuery() condition (null when no origin tab is
     *  picked). Only for countsQuery(): it reads the flag countsQuery() joins. */
    public static function originCondition($origin): ?\Closure
    {
        if (!is_string($origin) || !in_array($origin, ['domestic', 'international'], true)) return null;
        return $origin === 'domestic' ? self::domesticCondition() : fn (Builder $w) => $w->whereNull(self::DOM . '.pid');
    }

    /** Domestic rows (main contact in India) as a countsQuery() condition. */
    public static function domesticCondition(): \Closure
    {
        return fn (Builder $w) => $w->whereNotNull(self::DOM . '.pid');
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
        // Same-name segments in id order, so the list does not depend on the row order of the counts.
        usort($out, fn ($x, $y) => strnatcasecmp((string) $x['label'], (string) $y['label']) ?: $x['value'] <=> $y['value']);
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
        // The main contact (first primary address by id), read once for the rows of the list with
        // DISTINCT ON and hash-joined: a lateral lookup per row (index probe + sort) cost ~2x more.
        $base0 = (clone $q)
            ->select(array_merge(
                ["$t.id", "$t.type", "$t.classification", "$t.risk_level", "$t.status", "$t.segment", "$t.segment_ids"],
                $consignee ? ["$t.same_as_customer"] : []
            ));
        $with = "with base0 as materialized ({$base0->toSql()}),\n"
              . "pa as (select distinct on ($fk) $fk as pid, country as pa_country, cp_whatsapp as pa_whatsapp from $addrTable"
              . " where is_primary = true and $fk in (select id from base0) order by $fk, id),\n"
              . "base as (select base0.*, pa.pa_country, pa.pa_whatsapp from base0 left join pa on pa.pid = base0.id)\n";

        // PHP trim() characters (NUL cannot occur in Postgres text).
        $trim = fn (string $c) => "btrim($c, E' \\t\\n\\r\\013')";
        $plainIds = "coalesce(segment_ids::text, '') ~ '^\\[\\s*[0-9]+(\\s*,\\s*[0-9]+)*\\s*\\]$'";

        // The single-value facets in ONE scan with GROUPING SETS (one hash table per facet), instead of
        // unpivoting every row into one (facet, value) row per facet (~140k rows at 20,000).
        $cols = [
            'type'           => $trim('type'),
            'classification' => $trim('classification'),
            'risk_level'     => $trim('risk_level'),
            'status'         => $trim('status'),
            'country'        => $trim('pa_country'),
            'whatsapp'       => $trim('pa_whatsapp'),
            'origin'         => "case when {$trim("coalesce(pa_country, '')")} = ? then 'domestic' else 'international' end",
        ];
        if ($consignee) $cols['same_as_customer'] = "case when same_as_customer then 'yes' else 'no' end";
        $sel = []; $sets = []; $kCase = []; $vs = [];
        foreach ($cols as $k => $expr) {
            $sel[] = "$expr as c_$k";
            $sets[] = "(c_$k)";
            $kCase[] = "when grouping(c_$k) = 0 then '$k'";
            $vs[] = "c_$k";
        }

        $parts = ["select case " . implode(' ', $kCase) . " end as k, coalesce(" . implode(', ', $vs) . ") as v, count(*) as n
                        from (select " . implode(', ', $sel) . " from base) g group by grouping sets (" . implode(', ', $sets) . ")"];
        // The CASE keeps json_array_elements_text() off non-array json (it would raise an error).
        $bPlain = str_replace('segment_ids', 'b.segment_ids', $plainIds);
        $parts[] = "select 'segment', s.v, 1 from (select distinct b.id, e::bigint::text as v from base b
                        cross join json_array_elements_text(case when $bPlain then b.segment_ids else '[]'::json end) e
                        where e::bigint <> 0) s";
        $parts[] = "select 'legacy', id::text, 1 from base where not ($plainIds)
                        and (coalesce(segment_ids::text, '') not in ('', '[]', 'null') or {$trim("coalesce(segment, '')")} <> '')";
        if ($consignee) {
            $parts[] = "select 'customer', json_build_array(c.id, c.customer_code, c.company_name)::text, 1 from base b
                            join consignee_customer cc on cc.consignee_id = b.id
                            join customers c on c.id = cc.customer_id and c.deleted_at is null";
        }

        $sql = $with
             . "select k, v, sum(n) as n from (\n" . implode("\nunion all\n", $parts) . "\n) x\n"
             . "where v is not null and v <> '' group by k, v";
        $rows = $model->getConnection()->select($sql, array_merge($base0->getBindings(), [Gst::DOMESTIC_COUNTRY]));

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
