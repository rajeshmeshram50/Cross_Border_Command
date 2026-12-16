<?php

namespace App\Services\P2p\Supplier;

use App\Models\Vendor;
use App\Support\SupplierCompliance;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Supplier Management list: search, scope tabs, type tabs and the filter drawer
 * (same facets as the Figma "Filter Suppliers" drawer). Shared by the list,
 * the filter-options counts and the export so all three always agree.
 *
 * Query params (all optional, comma-separated or array):
 *   q                    search (code, name, legal name, email, GST/TIN, type, segment, state, country, contact)
 *   scope                domestic | international
 *   kind                 all | material | logistics | services          (type sub-tabs)
 *   type_ids             Supplier Type ids
 *   segment_ids          Segment ids
 *   regulatory           high | low                                     (segment regulatory level)
 *   categories           star, general, high_risk, blacklisted
 *   risk_level_ids       Risk Level ids
 *   behaviour_ids        Supplier Behaviour ids
 *   country_ids          Country ids
 *   state_ids            State ids
 *   compliance           compliant, non_compliant
 *   mapped               none, 1-3, 4-6, 7+                             (products + active services)
 *   since                0-3, 3-6, 6-12, 12+                            (months since created)
 *   status               draft | inactive | active
 *   ids                  only these supplier ids (export of selected rows)
 */
final class SupplierListQuery
{
    public const FILTERS = [
        'type_ids', 'segment_ids', 'regulatory', 'categories', 'risk_level_ids', 'behaviour_ids',
        'country_ids', 'state_ids', 'compliance', 'mapped', 'since',
    ];

    public const MAPPED_BUCKETS = ['none' => 'Not mapped', '1-3' => '1 – 3 mapped', '4-6' => '4 – 6 mapped', '7+' => '7 or more mapped'];
    public const SINCE_BUCKETS  = ['0-3' => 'Last 3 months', '3-6' => '3 – 6 months', '6-12' => '6 – 12 months', '12+' => 'Over 12 months'];
    public const REGULATORY     = ['high' => 'High Regulatory', 'low' => 'Low Regulatory'];
    public const CATEGORIES     = ['star' => 'Star Supplier', 'general' => 'Regular Supplier', 'high_risk' => 'High Risk Supplier', 'blacklisted' => 'Blacklisted Supplier'];
    public const KINDS          = ['material' => 'Material/ Goods Suppliers', 'logistics' => 'FFD/ Transporter Suppliers', 'services' => 'Service Suppliers'];

    public static function list(Request $r, string $key): array
    {
        $v = $r->query($key, $r->input($key));
        $parts = is_array($v) ? $v : explode(',', (string) $v);
        return array_values(array_unique(array_filter(array_map(fn ($x) => trim((string) $x), $parts), fn ($x) => $x !== '')));
    }

    public static function ints(Request $r, string $key): array
    {
        return array_values(array_filter(array_map('intval', self::list($r, $key)), fn ($x) => $x > 0));
    }

    /** SQL expression: mapped products + active mapped services of vendors.id */
    public static function mappedCountSql(): string
    {
        return '((select count(*) from vendor_product_mappings vpm where vpm.vendor_id = vendors.id and vpm.deleted_at is null)'
            . ' + (select count(*) from p2p_service_suppliers pss where pss.vendor_id = vendors.id and pss.status = \'active\'))';
    }

    public static function search(Builder $q, ?string $term): void
    {
        $term = trim((string) $term);
        if ($term === '') return;
        $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $term) . '%';
        $cat = str_replace(' ', '_', mb_strtolower($term));

        $q->where(function ($w) use ($like, $cat) {
            $w->where('vendors.company_name', 'ilike', $like)
                ->orWhere('vendors.legal_name', 'ilike', $like)
                ->orWhere('vendors.vendor_code', 'ilike', $like)
                ->orWhere('vendors.primary_email', 'ilike', $like)
                ->orWhere('vendors.gst_number', 'ilike', $like)
                ->orWhere('vendors.supplier_category', 'ilike', "%{$cat}%")
                ->orWhereHas('addresses', fn ($a) => $a->where('contact_name', 'ilike', $like)
                    ->orWhere('contact_no', 'ilike', $like)
                    ->orWhere('email', 'ilike', $like)
                    ->orWhere('city', 'ilike', $like)
                    ->orWhere('state_code', 'ilike', $like))
                ->orWhereHas('primaryAddress.state', fn ($s) => $s->where('name', 'ilike', $like))
                ->orWhereHas('primaryAddress.country', fn ($c) => $c->where('name', 'ilike', $like))
                ->orWhereHas('vendorType', fn ($t) => $t->where('name', 'ilike', $like))
                ->orWhereHas('vendorTypes', fn ($t) => $t->where('master_vendor_types.name', 'ilike', $like))
                ->orWhereHas('segments', fn ($g) => $g->where('clm_segments.name', 'ilike', $like));
        });
    }

    /** Domestic = India (or no country yet); International = any other country. */
    public static function scope(Builder $q, ?string $scope): void
    {
        $india = fn ($a) => $a->whereHas('country', fn ($c) => $c->whereRaw('LOWER(name) = ?', ['india']));
        if ($scope === 'domestic') {
            $q->where(fn ($w) => $w->whereHas('primaryAddress', $india)
                ->orWhereDoesntHave('primaryAddress')
                ->orWhereHas('primaryAddress', fn ($a) => $a->whereNull('country_id')));
        } elseif ($scope === 'international') {
            $q->whereHas('primaryAddress', fn ($a) => $a->whereNotNull('country_id')
                ->whereHas('country', fn ($c) => $c->whereRaw('LOWER(name) <> ?', ['india'])));
        }
    }

    /** Type sub-tab: a supplier with several types shows under each of their tabs. */
    public static function kind(Builder $q, ?string $kind): void
    {
        if (!isset(self::KINDS[$kind ?? ''])) return;
        $q->where(fn ($w) => $w->whereHas('vendorTypes', fn ($t) => $t->where('master_vendor_types.kind', $kind))
            ->orWhere(fn ($x) => $x->whereDoesntHave('vendorTypes')
                ->whereHas('vendorType', fn ($t) => $t->where('kind', $kind))));
    }

    /**
     * Filter drawer. Within a facet values are OR-ed, across facets AND-ed.
     * `$compliance` = vendor id => SupplierCompliance status (computed once by the caller).
     */
    public static function filters(Builder $q, Request $r, array $compliance = [], ?string $skip = null): void
    {
        $f = fn (string $k) => $k !== $skip;

        if ($f('type_ids') && ($ids = self::ints($r, 'type_ids'))) {
            $q->where(fn ($w) => $w->whereHas('vendorTypes', fn ($t) => $t->whereIn('master_vendor_types.id', $ids))
                ->orWhere(fn ($x) => $x->whereDoesntHave('vendorTypes')->whereIn('vendors.vendor_type_id', $ids)));
        }
        if ($f('segment_ids') && ($ids = self::ints($r, 'segment_ids'))) {
            $q->where(fn ($w) => $w->whereHas('segments', fn ($s) => $s->whereIn('clm_segments.id', $ids))
                ->orWhereIn('vendors.segment_id', $ids));
        }
        if ($f('regulatory') && ($reg = array_intersect(self::list($r, 'regulatory'), array_keys(self::REGULATORY)))) {
            $values = [];
            if (in_array('high', $reg, true)) $values = array_merge($values, ['highly', 'high']);
            if (in_array('low', $reg, true))  $values = array_merge($values, ['less', 'low']);
            $q->whereHas('segments', fn ($s) => $s->whereIn(DB::raw('LOWER(clm_segments.regulatory_status)'), $values));
        }
        if ($f('categories') && ($cats = array_intersect(self::list($r, 'categories'), array_keys(self::CATEGORIES)))) {
            $q->where(function ($w) use ($cats) {
                $w->whereIn('vendors.supplier_category', $cats);
                if (in_array('general', $cats, true)) $w->orWhereNull('vendors.supplier_category');
            });
        }
        if ($f('risk_level_ids') && ($ids = self::ints($r, 'risk_level_ids'))) {
            $q->whereIn('vendors.risk_level_id', $ids);
        }
        if ($f('behaviour_ids') && ($ids = self::ints($r, 'behaviour_ids'))) {
            $q->whereIn('vendors.vendor_behaviour_id', $ids);
        }
        if ($f('country_ids') && ($ids = self::ints($r, 'country_ids'))) {
            $q->whereHas('primaryAddress', fn ($a) => $a->whereIn('country_id', $ids));
        }
        if ($f('state_ids') && ($ids = self::ints($r, 'state_ids'))) {
            $q->whereHas('primaryAddress', fn ($a) => $a->whereIn('state_id', $ids));
        }
        if ($f('compliance') && ($comp = self::list($r, 'compliance'))) {
            $want = [];
            foreach ($compliance as $vid => $status) {
                $isC = $status === SupplierCompliance::COMPLIANT;
                if (($isC && in_array('compliant', $comp, true)) || (!$isC && in_array('non_compliant', $comp, true))) $want[] = (int) $vid;
            }
            $q->whereRaw('vendors.id = any(?::bigint[])', [self::idArray($want ?: [0])]);
        }
        if ($f('mapped') && ($buckets = array_intersect(self::list($r, 'mapped'), array_keys(self::MAPPED_BUCKETS)))) {
            $n = self::mappedCountSql();
            $q->where(function ($w) use ($buckets, $n) {
                foreach ($buckets as $b) {
                    match ($b) {
                        'none' => $w->orWhereRaw("$n = 0"),
                        '1-3'  => $w->orWhereRaw("$n between 1 and 3"),
                        '4-6'  => $w->orWhereRaw("$n between 4 and 6"),
                        '7+'   => $w->orWhereRaw("$n >= 7"),
                    };
                }
            });
        }
        if ($f('since') && ($buckets = array_intersect(self::list($r, 'since'), array_keys(self::SINCE_BUCKETS)))) {
            $now = now();
            $q->where(function ($w) use ($buckets, $now) {
                foreach ($buckets as $b) {
                    match ($b) {
                        '0-3'  => $w->orWhere('vendors.created_at', '>=', $now->copy()->subMonths(3)),
                        '3-6'  => $w->orWhereBetween('vendors.created_at', [$now->copy()->subMonths(6), $now->copy()->subMonths(3)]),
                        '6-12' => $w->orWhereBetween('vendors.created_at', [$now->copy()->subMonths(12), $now->copy()->subMonths(6)]),
                        '12+'  => $w->orWhere('vendors.created_at', '<', $now->copy()->subMonths(12)),
                    };
                }
            });
        }
    }

    /** The drawer filters that filters() will actually apply for this request (same conditions, same keys). */
    public static function activeFilters(Request $r): array
    {
        $on = [
            'type_ids'       => (bool) self::ints($r, 'type_ids'),
            'segment_ids'    => (bool) self::ints($r, 'segment_ids'),
            'regulatory'     => (bool) array_intersect(self::list($r, 'regulatory'), array_keys(self::REGULATORY)),
            'categories'     => (bool) array_intersect(self::list($r, 'categories'), array_keys(self::CATEGORIES)),
            'risk_level_ids' => (bool) self::ints($r, 'risk_level_ids'),
            'behaviour_ids'  => (bool) self::ints($r, 'behaviour_ids'),
            'country_ids'    => (bool) self::ints($r, 'country_ids'),
            'state_ids'      => (bool) self::ints($r, 'state_ids'),
            'compliance'     => (bool) self::list($r, 'compliance'),
            'mapped'         => (bool) array_intersect(self::list($r, 'mapped'), array_keys(self::MAPPED_BUCKETS)),
            'since'          => (bool) array_intersect(self::list($r, 'since'), array_keys(self::SINCE_BUCKETS)),
        ];
        return array_keys(array_filter($on));
    }

    public static function ids(Builder $q, Request $r): void
    {
        if ($ids = self::ints($r, 'ids')) $q->whereIn('vendors.id', $ids);
    }

    /** A copy of the query for counting / plucking (no eager loads, order or select). */
    public static function bare(Builder $q): Builder
    {
        $b = clone $q;
        $b->setEagerLoads([]);
        $b->reorder();
        $b->getQuery()->columns = null;
        $b->getQuery()->bindings['select'] = [];   // withCount(... where status = ?) bindings belong to the dropped columns
        return $b;
    }

    public static function compliance(array $vendorIds, $user): array
    {
        $clientId = (int) ($user->client_id ?? optional($user->branch ?? null)->client_id ?? 0);
        // Stored per client and recomputed only when its inputs changed (see cachedStatuses()).
        return $vendorIds ? SupplierCompliance::cachedStatuses($vendorIds, $clientId) : [];
    }

    /**
     * Filter drawer option lists with counts. Each facet is counted with every
     * other selected filter applied (not its own), like the Figma drawer.
     */
    public static function facets(Builder $base, Request $r, $user): array
    {
        // toBase(): an Eloquent pluck builds a Vendor per id for the int cast (~2 s at 20,000).
        $allIds = self::bare($base)->toBase()->pluck('vendors.id')->map(fn ($x) => (int) $x)->all();
        $compliance = self::compliance($allIds, $user);

        // Each facet is counted over the ids its "other filters" select. Facets whose other
        // filters are the same set share one read, and all those reads go in one round trip.
        // With no filter picked every facet is just $allIds, so there is no read at all.
        $active = self::activeFilters($r);
        $facetKeys = ['type_ids', 'segment_ids', 'regulatory', 'categories', 'country_ids', 'state_ids', 'compliance', 'mapped', 'since'];
        $setOf = []; $reads = [];
        foreach ($facetKeys as $facet) {
            $others = array_values(array_diff($active, [$facet]));
            if (!$others) continue;
            $key = 'f' . md5(implode(',', $others));
            $setOf[$facet] = $key;
            if (!isset($reads[$key])) {
                $q = self::bare($base);
                self::filters($q, $r, $compliance, $facet);
                $reads[$key] = $q->select('vendors.id');
            }
        }
        $sets = array_map(fn ($rows) => array_map(fn ($x) => (int) $x['id'], $rows), JsonBatch::get($reads));
        // A facet's suppliers: its filtered id set, or (no other filter) all of them. Sent as one
        // array parameter (a sub-select of the base query instead re-runs its scope in every part: slower).
        $in = function ($q, string $col, string $facet) use ($setOf, $sets, $allIds) {
            $ids = isset($setOf[$facet]) ? $sets[$setOf[$facet]] : $allIds;
            return $q->whereRaw("$col = any(?::bigint[])", [self::idArray($ids ?: [0])]);
        };
        $regCase = "case when lower(btrim(s.regulatory_status, E' \\t\\n\\r\\013')) in ('highly','high') then 'high'"
            . " when lower(btrim(s.regulatory_status, E' \\t\\n\\r\\013')) in ('less','low') then 'low' end";

        // Every facet's counts in one round trip (each part the query it was on its own).
        $rows = JsonBatch::get([
            // Supplier Type (pivot, with fallback to vendor_type_id)
            'types' => DB::table('master_vendor_types as t')
                ->leftJoin('vendor_vendor_types as vt', 'vt.vendor_type_id', '=', 't.id')
                ->tap(fn ($w) => $in($w, 'vt.vendor_id', 'type_ids'))
                ->groupBy('t.id', 't.name', 't.kind')
                ->orderBy('t.id')
                ->select(['t.id', 't.name', 't.kind', DB::raw('count(distinct vt.vendor_id) as c')]),
            'legacy' => DB::table('vendors')->tap(fn ($w) => $in($w, 'id', 'type_ids'))->whereNotNull('vendor_type_id')
                ->whereNotExists(fn ($s) => $s->select(DB::raw(1))->from('vendor_vendor_types')->whereColumn('vendor_vendor_types.vendor_id', 'vendors.id'))
                ->groupBy('vendor_type_id')->selectRaw('vendor_type_id, count(*) as c'),
            // The types a legacy count may need that the pivot rows did not bring.
            'legacy_types' => DB::table('master_vendor_types')
                ->whereIn('id', DB::table('vendors')->tap(fn ($w) => $in($w, 'id', 'type_ids'))->whereNotNull('vendor_type_id')->select('vendor_type_id'))
                ->select(['id', 'name', 'kind']),
            // Segment. (vendor_id, segment_id) is unique, so a plain count is the distinct count.
            'segments' => DB::query()->fromSub(DB::table('vendor_segments as vs')
                    ->tap(fn ($w) => $in($w, 'vs.vendor_id', 'segment_ids'))
                    ->groupBy('vs.segment_id')->select(['vs.segment_id', DB::raw('count(*) as count')]), 'n')
                ->join('clm_segments as s', 's.id', '=', 'n.segment_id')
                ->orderBy('s.name')->orderBy('s.id')
                ->select(['s.id', 's.code', 's.name', 's.regulatory_status', 'n.count']),
            // Regulatory level. "offset 0" keeps the level worked out once per segment: inlined,
            // Postgres evaluated the lower(btrim()) case once per supplier-segment link.
            'regulatory' => DB::query()->fromSub(DB::table('vendor_segments as vs')
                    ->joinSub(DB::table('clm_segments as s')->whereRaw("$regCase is not null")->selectRaw("s.id, $regCase as k")->offset(0), 'rs', 'rs.id', '=', 'vs.segment_id')
                    ->tap(fn ($w) => $in($w, 'vs.vendor_id', 'regulatory'))
                    ->distinct()->select(['vs.vendor_id', 'rs.k']), 'r')
                ->groupBy('k')->selectRaw('k, count(*) as c'),
            // Category
            'categories' => DB::table('vendors')->tap(fn ($w) => $in($w, 'id', 'categories'))->groupBy('supplier_category')->selectRaw('supplier_category, count(*) as c'),
            // Country / State (primary address)
            'countries' => DB::query()->fromSub(DB::query()->fromSub(DB::table('vendor_addresses as a')
                    ->where('a.is_primary', true)->tap(fn ($w) => $in($w, 'a.vendor_id', 'country_ids'))
                    ->distinct()->select(['a.vendor_id', 'a.country_id']), 'd')
                    ->groupBy('d.country_id')->select(['d.country_id', DB::raw('count(*) as count')]), 'n')
                ->join('master_countries as c', 'c.id', '=', 'n.country_id')
                ->orderBy('c.name')->orderBy('c.id')
                ->select(['c.id', 'c.name', 'n.count']),
            'states' => DB::query()->fromSub(DB::query()->fromSub(DB::table('vendor_addresses as a')
                    ->where('a.is_primary', true)->tap(fn ($w) => $in($w, 'a.vendor_id', 'state_ids'))
                    ->distinct()->select(['a.vendor_id', 'a.state_id', 'a.country_id']), 'd')
                    ->groupBy('d.state_id', 'd.country_id')->select(['d.state_id', 'd.country_id', DB::raw('count(*) as count')]), 'n')
                ->join('master_states as s', 's.id', '=', 'n.state_id')
                ->orderBy('s.name')->orderBy('s.id')->orderBy('n.country_id')
                ->select(['s.id', 's.name', 'n.country_id', 'n.count']),
            // Mapped products / services
            // Same count as mappedCountSql(), from two grouped reads joined once (not two sub-selects per supplier).
            'mapped' => DB::table('vendors')->tap(fn ($w) => $in($w, 'vendors.id', 'mapped'))
                ->leftJoinSub(DB::table('vendor_product_mappings')->whereNull('deleted_at')->groupBy('vendor_id')->selectRaw('vendor_id, count(*) as c'), 'pm', 'pm.vendor_id', '=', 'vendors.id')
                ->leftJoinSub(DB::table('p2p_service_suppliers')->where('status', 'active')->groupBy('vendor_id')->selectRaw('vendor_id, count(*) as c'), 'ps', 'ps.vendor_id', '=', 'vendors.id')
                ->groupByRaw('coalesce(pm.c, 0) + coalesce(ps.c, 0)')
                ->selectRaw('coalesce(pm.c, 0) + coalesce(ps.c, 0) as n, count(*) as c'),
            // Supplier since
            'since' => DB::table('vendors')->tap(fn ($w) => $in($w, 'vendors.id', 'since'))->whereNotNull('created_at')
                ->groupBy('created_at')->selectRaw('created_at, count(*) as c'),
        ]);

        $types = [];
        foreach ($rows['types'] as $t) $types[(int) $t['id']] = ['id' => (int) $t['id'], 'name' => $t['name'], 'kind' => $t['kind'], 'count' => (int) $t['c']];
        $legacyTypes = array_column($rows['legacy_types'], null, 'id');
        foreach ($rows['legacy'] as $l) {
            $tid = (int) $l['vendor_type_id'];
            $c = (int) $l['c'];
            if (isset($types[$tid])) $types[$tid]['count'] += $c;
            elseif ($t = $legacyTypes[$tid] ?? null) {
                $types[$tid] = ['id' => (int) $t['id'], 'name' => $t['name'], 'kind' => $t['kind'], 'count' => $c];
            }
        }

        $segments = array_map(fn ($s) => ['id' => (int) $s['id'], 'code' => $s['code'], 'name' => $s['name'], 'regulatory' => self::regKey($s['regulatory_status']), 'count' => (int) $s['count']], $rows['segments']);

        // One pass over the rows (was one pass per level): distinct suppliers per level.
        // Distinct suppliers per level, counted in SQL (regCase = regKey()).
        $regN = array_column($rows['regulatory'], 'c', 'k');
        $regulatory = [];
        foreach (self::REGULATORY as $k => $label) {
            $regulatory[] = ['key' => $k, 'label' => $label, 'count' => (int) ($regN[$k] ?? 0)];
        }

        // pluck('c', 'supplier_category') as before: a null category is keyed ''.
        $catRaw = [];
        foreach ($rows['categories'] as $c) $catRaw[(string) $c['supplier_category']] = $c['c'];
        $categories = [];
        foreach (self::CATEGORIES as $k => $label) {
            $c = (int) ($catRaw[$k] ?? 0) + ($k === 'general' ? (int) ($catRaw[''] ?? 0) : 0);
            $categories[] = ['key' => $k, 'label' => $label, 'count' => $c];
        }

        $countries = array_map(fn ($x) => ['id' => (int) $x['id'], 'name' => $x['name'], 'count' => (int) $x['count']], $rows['countries']);
        $states = array_map(fn ($x) => ['id' => (int) $x['id'], 'name' => $x['name'], 'country_id' => (int) $x['country_id'], 'count' => (int) $x['count']], $rows['states']);

        // Compliance
        $cc = ['compliant' => 0, 'non_compliant' => 0];
        foreach (isset($setOf['compliance']) ? $sets[$setOf['compliance']] : $allIds as $id) {
            $cc[($compliance[$id] ?? SupplierCompliance::COMPLIANT) === SupplierCompliance::COMPLIANT ? 'compliant' : 'non_compliant']++;
        }

        // Each row bucketed once (was once per bucket: 4 date parses per supplier).
        $mappedCounts = [];
        foreach ($rows['mapped'] as $x) {
            $n = (int) $x['n'];
            if ($n >= 0) $mappedCounts[self::mappedKey($n)] = ($mappedCounts[self::mappedKey($n)] ?? 0) + (int) $x['c'];
        }
        $mapped = [];
        foreach (self::MAPPED_BUCKETS as $k => $label) {
            $mapped[] = ['key' => $k, 'label' => $label, 'count' => $mappedCounts[$k] ?? 0];
        }

        $sinceCounts = [];
        $sinceKeyOf = [];
        foreach ($rows['since'] as $x) {
            $d = $x['created_at'] ?? null;
            if (!$d) continue;
            $key = $sinceKeyOf[$d] ??= self::sinceKey($d);
            $sinceCounts[$key] = ($sinceCounts[$key] ?? 0) + (int) $x['c'];
        }
        $since = [];
        foreach (self::SINCE_BUCKETS as $k => $label) {
            $since[] = ['key' => $k, 'label' => $label, 'count' => $sinceCounts[$k] ?? 0];
        }

        return [
            'total'       => count($allIds),
            'types'       => array_values($types),
            'segments'    => $segments,
            'regulatory'  => $regulatory,
            'categories'  => $categories,
            'countries'   => $countries,
            'states'      => $states,
            'compliance'  => [
                ['key' => 'compliant', 'label' => SupplierCompliance::COMPLIANT, 'count' => $cc['compliant']],
                ['key' => 'non_compliant', 'label' => SupplierCompliance::NON_COMPLIANT, 'count' => $cc['non_compliant']],
            ],
            'mapped'      => $mapped,
            'since'       => $since,
            'presets'     => [
                ['key' => 'star', 'label' => 'Star suppliers', 'params' => ['categories' => 'star']],
                ['key' => 'high_risk', 'label' => 'High risk only', 'params' => ['categories' => 'high_risk']],
                ['key' => 'non_compliant', 'label' => 'Non compliant', 'params' => ['compliance' => 'non_compliant']],
                ['key' => 'high_regulatory', 'label' => 'High regulatory', 'params' => ['regulatory' => 'high']],
            ],
        ];
    }

    /**
     * Ids as one Postgres array parameter (`col = any(?::bigint[])`): same rows as
     * whereIntegerInRaw(), but 20,000 ids written out in each of ~10 parts made a statement
     * that took about a second to parse and plan.
     */
    public static function idArray(array $ids): string
    {
        return '{' . implode(',', array_map('intval', $ids)) . '}';
    }

    public static function regKey(?string $status): ?string
    {
        $s = mb_strtolower(trim((string) $status));
        return match (true) {
            in_array($s, ['highly', 'high'], true) => 'high',
            in_array($s, ['less', 'low'], true)    => 'low',
            default                                => null,
        };
    }

    public static function sinceKey($date): string
    {
        $months = \Illuminate\Support\Carbon::parse($date)->diffInMonths(now());
        return match (true) {
            $months < 3  => '0-3',
            $months < 6  => '3-6',
            $months < 12 => '6-12',
            default      => '12+',
        };
    }

    public static function mappedKey(int $n): string
    {
        return match (true) {
            $n === 0 => 'none',
            $n <= 3  => '1-3',
            $n <= 6  => '4-6',
            default  => '7+',
        };
    }
}
