<?php

namespace App\Http\Controllers\Api\P2p;

use App\Http\Controllers\Controller;
use App\Models\Masters\Conditions;
use App\Models\Masters\Currencies;
use App\Models\Masters\Departments;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\HazClass;
use App\Models\Masters\HsnCodes;
use App\Models\Masters\PackagingMaterial;
use App\Models\Masters\Segments;
use App\Models\Masters\ServiceCategory;
use App\Models\Masters\Uom;
use App\Models\P2p\Service;
use App\Models\P2p\ServiceImage;
use App\Models\P2p\ServiceSupplier;
use App\Models\Vendor;
use App\Services\P2p\ServiceSupplierMapping;
use App\Support\ClmDateSearch;
use App\Support\JsonEagerLoad;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Support\RelatedIn;
use App\Support\SupplierPricing;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ServiceController extends Controller
{
    private const IMAGE_MIMES = 'jpg,jpeg,png,webp';

    private const ATTACHMENT_MIMES = 'pdf,doc,docx,xls,xlsx,csv,jpg,jpeg,png,webp';

    private function mapping(): ServiceSupplierMapping
    {
        return app(ServiceSupplierMapping::class);
    }

    private function scoped(Request $request, bool $applyBranchFilter = false, bool $withTrashed = false)
    {
        $branchFilter = $applyBranchFilter ? ($request->integer('branch_id') ?: null) : null;

        return $this->mapping()->services($request->user(), $branchFilter, $withTrashed);
    }

    private function findService(Request $request, int $id): Service
    {
        return $this->scoped($request)->find($id) ?? abort(404, 'Service not found.');
    }

    /** The service with everything detail() shows, in one query (same scope and 404 as findService). */
    private function findDetailed(Request $request, int $id): Service
    {
        $service = JsonEagerLoad::select($this->scoped($request), $this->detailTree())->find($id)
            ?? abort(404, 'Service not found.');
        JsonEagerLoad::hydrate($service, $this->detailTree());

        return $service;
    }

    /** Same row as $service->fresh() (no scopes, write connection), with detail()'s relations. */
    private function freshDetailed(Service $service): Service
    {
        $query = $service->newQueryWithoutScopes()->whereKey($service->getKey())->useWritePdo();
        $fresh = JsonEagerLoad::select($query, $this->detailTree())->first();
        JsonEagerLoad::hydrate($fresh, $this->detailTree());

        return $fresh;
    }

    /** Relations shown by detail() (JsonEagerLoad tree; same columns and order as the former with()). */
    private function detailTree(): array
    {
        return [
            'category' => ['id', 'name', 'service_type', 'classification'],
            'segment' => ['id', 'name'],
            'hsn' => ['id', 'hsn_code', 'description'],
            'uom' => ['id', 'title', 'short_code'],
            'hazClass' => ['id', 'name'],
            'condition' => ['id', 'title'],
            'packaging' => ['id', 'title'],
            'department' => ['id', 'name', 'code'],
            'gst' => ['id', 'percentage'],
            'images' => ['scope' => fn ($q) => $q->orderByDesc('is_primary')->orderBy('sort_order')->orderBy('id')],
            'attachments' => ['scope' => fn ($q) => $q->orderBy('id')],
            'creator' => ['id', 'name'],
            'suppliers' => [
                'scope' => fn ($q) => $q->orderBy('id'),
                'with' => ['vendor' => ['cols' => ['id', 'vendor_code', 'company_name', 'vendor_type_id', 'status'], 'with' => self::MAPPED_VENDOR_TREE]],
            ],
        ];
    }

    /** What supplierRow() reads from a mapped vendor (vendorTypes: Vendor::typeList()). */
    private const MAPPED_VENDOR_TREE = [
        'vendorType' => ['id', 'name'],
        'primaryAddress' => [
            'cols' => ['id', 'vendor_id', 'country_id', 'state_id', 'state_code', 'city', 'contact_name', 'contact_no', 'email'],
            'with' => ['state' => ['id', 'name'], 'country' => ['id', 'name']],
        ],
        'vendorTypes' => ['*'],
    ];

    /** ServiceSupplierMapping::VENDOR_WITH as a JsonEagerLoad tree (vendorCard()). */
    private function findMapping(Service $service, int $mapId): ServiceSupplier
    {
        return $service->suppliers()->find($mapId) ?? abort(404, 'Supplier mapping not found for this service.');
    }

    private function editDenial($user, Service $service, string $action = 'edit'): ?string
    {
        return $this->mapping()->serviceEditDenial($user, $service, $action);
    }

    private function deny(string $message)
    {
        return response()->json(['message' => $message], 403);
    }

    private function masterQuery(string $modelClass, $user)
    {
        return $modelClass::query()
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $user));
    }

    private function disk(): string
    {
        return config('filesystems.documents') ?: config('filesystems.default', 'public');
    }

    private function nextCode(?int $clientId, ?int $branchId): string
    {
        $q = Service::withTrashed();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        $max = 0;
        foreach ($q->pluck('code') as $code) {
            if ($code && preg_match('/(\d+)$/', (string) $code, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }

        return 'SVC-'.str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    private const BUNDLE_SECTIONS = [
        'service_types', 'delivery_types', 'billing_frequencies', 'haz_types',
        'service_categories', 'segments', 'hsn_codes', 'uom', 'haz_class', 'conditions',
        'packaging_material', 'departments', 'gst_percentage', 'supplier_origins', 'currencies',
    ];

    public function masterBundle(Request $request)
    {
        $request->validate([
            'only' => ['nullable', 'string', function ($attr, $value, $fail) {
                $bad = array_diff(array_map('trim', explode(',', $value)), self::BUNDLE_SECTIONS);
                if ($bad) {
                    $fail('Unknown section(s): '.implode(', ', $bad).'. Allowed: '.implode(', ', self::BUNDLE_SECTIONS).'.');
                }
            }],
            'service_type' => ['nullable', Rule::in(array_keys(Service::TYPES))],
        ]);

        $user = $request->user();
        $only = $request->filled('only')
            ? array_values(array_unique(array_map('trim', explode(',', $request->query('only')))))
            : self::BUNDLE_SECTIONS;
        sort($only);
        $type = $request->query('service_type');
        $key = MasterBundleCache::key('service:master-bundle:v5:'.md5(implode(',', $only).':'.($type ?? 'all')), $user?->id);

        $bundle = MasterBundleCache::remember($key, now()->addMinutes(5), function () use ($user, $only, $type) {
            $active = fn (string $cls, array $cols) => $this->masterQuery($cls, $user)->orderBy('id')->select($cols);
            // Every row, active and inactive, with its status: the form lists inactive ones greyed out (not selectable).
            $all = fn (string $cls, array $cols) => $cls::query()
                ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $user))
                ->orderBy('id')->select([...$cols, 'status']);
            // Master lists: all requested ones are read in ONE query (JsonEagerLoad::many).
            $queries = array_intersect_key([
                'service_categories' => fn () => $this->masterQuery(ServiceCategory::class, $user)
                    ->when($type, fn ($q) => $q->where('service_type', $type))
                    ->orderBy('id')->select(['id', 'name', 'service_type', 'classification']),
                'segments' => fn () => $all(Segments::class, ['id', 'name', 'regulatory_status']),
                'hsn_codes' => fn () => $all(HsnCodes::class, ['id', 'hsn_code', 'description']),
                'uom' => fn () => $all(Uom::class, ['id', 'title', 'short_code', 'unit_type']),
                'haz_class' => fn () => $all(HazClass::class, ['id', 'name']),
                'conditions' => fn () => $all(Conditions::class, ['id', 'title']),
                'packaging_material' => fn () => $all(PackagingMaterial::class, ['id', 'title']),
                'departments' => fn () => $all(Departments::class, ['id', 'name', 'code']),
                'gst_percentage' => fn () => $all(GstPercentage::class, ['id', 'percentage']),
                'currencies' => fn () => $active(Currencies::class, ['id', 'code', 'name', 'symbol', 'exchange_rate']),
            ], array_flip($only));
            $rows = $queries ? JsonEagerLoad::many(array_map(fn ($q) => $q(), $queries)) : [];

            $sections = [
                'service_types' => fn () => $this->taxonomy(),
                'delivery_types' => fn () => Service::DELIVERY_TYPES,
                'billing_frequencies' => fn () => Service::BILLING_FREQUENCIES,
                'haz_types' => fn () => Service::HAZ_TYPES,
                'segments' => fn () => $rows['segments']
                    ->map(fn ($seg) => [
                        'id' => $seg->id,
                        'name' => $seg->name,
                        'title' => $seg->title,
                        'regulatory_status' => strtolower((string) $seg->regulatory_status) === 'highly' ? 'High' : 'Low',
                        'status' => $seg->status,
                    ])->values(),
                'supplier_origins' => fn () => [
                    ['value' => SupplierPricing::DOMESTIC,      'label' => 'Domestic Supplier',      'note' => 'Supplier based in India — price in ₹ with GST applied'],
                    ['value' => SupplierPricing::INTERNATIONAL, 'label' => 'International Supplier', 'note' => 'Overseas supplier — price in its currency, no GST'],
                ],
                'currencies' => fn () => $rows['currencies']
                    ->reject(fn ($c) => strtoupper((string) $c->code) === 'INR')->values(),
            ];

            $out = [];
            foreach (self::BUNDLE_SECTIONS as $name) {
                if (in_array($name, $only, true)) {
                    $out[$name] = isset($sections[$name]) ? $sections[$name]() : $rows[$name];
                }
            }

            return $out;
        });

        return response()->json($bundle);
    }

    public function supplierPool(Request $request)
    {
        $data = $request->validate([
            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'q' => 'nullable|string|max:100',
            'status' => ['nullable', Rule::in(['active', 'inactive', 'draft'])],
            'service_id' => 'nullable|integer',
            'service_type' => ['nullable', Rule::in(array_keys(Service::TYPES))],
            'classification' => 'nullable|string|max:32',
            'segment_id' => 'nullable|integer',
            'per_page' => 'nullable|integer|min:1|max:100',
            'page' => 'nullable|integer|min:1',
        ]);
        $user = $request->user();

        // The service is looked up once (404 as before); its active suppliers are left out by sub-query.
        $mapped = ($sid = $data['service_id'] ?? null)
            ? $this->findService($request, (int) $sid)->suppliers()->where('status', 'active')->select('vendor_id')
            : null;

        $abroad = fn ($q) => $q->whereRaw('LOWER(name) <> ?', ['india']);
        $base = fn () => Vendor::query()->forUser($user)
            ->when($data['q'] ?? null, function ($q, $term) {
                $like = '%'.mb_strtolower(trim($term)).'%';
                $q->where(fn ($w) => $w->whereRaw('LOWER(company_name) LIKE ?', [$like])->orWhereRaw('LOWER(vendor_code) LIKE ?', [$like]));
            })
            ->when($data['status'] ?? null, fn ($q, $st) => $q->whereRaw('LOWER(status) = ?', [$st]))
            ->when($mapped, fn ($q) => $q->whereNotIn('id', $mapped))
            // The supplier's primary segment or any of its vendor_segments (as ServiceSupplierMapping::vendorSegmentIds).
            ->when($data['segment_id'] ?? null, fn ($q, $seg) => $q->where(fn ($w) => $w->where('vendors.segment_id', $seg)
                ->orWhereExists(fn ($e) => $e->selectRaw('1')->from('vendor_segments')
                    ->whereColumn('vendor_segments.vendor_id', 'vendors.id')->where('vendor_segments.segment_id', $seg))))
            ->when($data['service_type'] ?? null, function ($q, $st) use ($data) {
                $cls = $data['classification'] ?? null;
                $legacy = array_keys(array_filter(
                    self::VENDOR_TYPE_BY_NAME,
                    fn ($v) => $v[0] === $st && ($cls === null || $v[1] === $cls),
                ));
                $fits = function ($t) use ($st, $cls, $legacy) {
                    $t->where(function ($w) use ($st, $cls, $legacy) {
                        $w->where(function ($c) use ($st, $cls) {
                            $c->where('service_type', $st);
                            if ($cls !== null) $c->where('classification', $cls);
                        });
                        if ($legacy) {
                            $w->orWhere(function ($n) use ($legacy) {
                                $n->whereNull('service_type')->whereRaw(
                                    'LOWER(TRIM(name)) IN ('.implode(',', array_fill(0, count($legacy), '?')).')',
                                    $legacy,
                                );
                            });
                        }
                    });
                };
                // Any of the supplier's types counts, not only the first.
                $q->where(fn ($w) => $w->whereHas('vendorType', $fits)->orWhereHas('vendorTypes', $fits));
            });
        $origin = fn ($q, $o) => $o === SupplierPricing::INTERNATIONAL
            ? $q->whereHas('primaryAddress.country', $abroad)
            : $q->whereDoesntHave('primaryAddress.country', $abroad);

        // Both origin counts in one query. Every vendor is either domestic or international,
        // so they also give the page total (no separate count query).
        $count = fn (string $o) => $origin($base(), $o)->toBase()->selectRaw('count(*)');
        $counts = DB::query()
            ->selectSub($count(SupplierPricing::DOMESTIC), 'domestic')
            ->selectSub($count(SupplierPricing::INTERNATIONAL), 'international')
            ->first();
        $counts = ['domestic' => (int) $counts->domestic, 'international' => (int) $counts->international];
        $total = match ($data['origin'] ?? null) {
            null => $counts['domestic'] + $counts['international'],
            SupplierPricing::INTERNATIONAL => $counts['international'],
            default => $counts['domestic'],
        };

        $rows = $base()
            ->when($data['origin'] ?? null, $origin)
            ->select(['id', 'vendor_code', 'company_name', 'status', 'vendor_type_id'])
            ->orderBy('company_name');
        $page = JsonEagerLoad::select($rows, ServiceSupplierMapping::VENDOR_TREE)
            ->paginate($data['per_page'] ?? 20, ['*'], 'page', null, $total);
        JsonEagerLoad::hydrate($page->getCollection(), ServiceSupplierMapping::VENDOR_TREE);

        return response()->json([
            'data' => collect($page->items())->map(fn ($v) => $this->vendorCard($v))->values(),
            'current_page' => $page->currentPage(),
            'last_page' => $page->lastPage(),
            'per_page' => $page->perPage(),
            'total' => $page->total(),
            'counts' => $counts,
        ]);
    }

    private function taxonomy(): array
    {
        $out = [];
        foreach (Service::TYPES as $key => $t) {
            $classes = [];
            foreach ($t['classifications'] as $ck => $c) {
                $classes[] = ['key' => $ck] + $c;
            }
            $out[] = [
                'key' => $key,
                'label' => $t['label'],
                'short' => $t['short'],
                'description' => $t['description'],

                'pick_classification' => ! empty($t['classifications']),
                'classifications' => $classes,
            ];
        }

        return $out;
    }

    public function nextCodePreview(Request $request)
    {
        $user = $request->user();

        return response()->json(['code' => $this->nextCode($user->client_id, $user->branch_id)]);
    }

    public function stats(Request $request)
    {
        $request->validate([
            'status' => ['nullable', Rule::in(Service::STATUSES)],
            'supplier' => 'nullable|in:mapped,zero',
        ]);

        return response()->json($this->tabCounts($this->tabCountRows($request)));
    }

    private function applyRowFilters($query, Request $request): void
    {
        if ($status = $request->query('status')) {
            $query->where('status', $status);
        }
        match ($request->query('supplier')) {
            'mapped' => $query->has('activeSuppliers'),
            'zero' => $query->doesntHave('activeSuppliers'),
            default => null,
        };

        if ($q = trim((string) $request->query('q', ''))) {
            $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $q).'%';
            $query->where(function ($w) use ($like, $q) {
                $w->where('code', 'ilike', $like)
                    ->orWhere('name', 'ilike', $like)
                    ->orWhere('description', 'ilike', $like)
                    ->orWhere('provider_brand', 'ilike', $like)
                    ->orWhere('delivery_type', 'ilike', $like)
                    ->orWhere('billing_frequency', 'ilike', $like);
                // Related names as `IN (select …)`: matched once, not once per service (see RelatedIn).
                RelatedIn::orWhereHas($w, 'category', fn ($r) => $r->where('name', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'segment', fn ($r) => $r->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'hsn', fn ($r) => $r->where('hsn_code', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'uom', fn ($r) => $r->where('title', 'ilike', $like)->orWhere('short_code', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'condition', fn ($r) => $r->where('title', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'activeSuppliers.vendor', fn ($r) => $r->where('company_name', 'ilike', $like)->orWhere('vendor_code', 'ilike', $like));
                ClmDateSearch::orWhereDateMatches($w, $q);
            });
        }

        // ── faceted filter drawer (multi-select; each param is an array) ──
        $idIn = function (string $param, string $col) use ($query, $request) {
            $vals = array_values(array_filter(array_map('intval', (array) $request->query($param, []))));
            if ($vals) $query->whereIn($col, $vals);
        };
        $idIn('category_id', 'category_id');
        $idIn('segment_id', 'segment_id');
        $idIn('hsn_id', 'hsn_id');
        $idIn('condition_id', 'condition_id');
        $idIn('uom_id', 'uom_id');
        $idIn('department_id', 'department_id');
        $idIn('gst_id', 'gst_id');

        $strIn = function (string $param, string $col) use ($query, $request) {
            $vals = array_values(array_filter(array_map(fn ($v) => trim((string) $v), (array) $request->query($param, [])), fn ($v) => $v !== ''));
            if ($vals) $query->whereIn($col, $vals);
        };
        $strIn('delivery_type', 'delivery_type');
        $strIn('billing_frequency', 'billing_frequency');
        $strIn('provider_brand', 'provider_brand');

        // Regulatory Type (High / Low) resolves through the service's segment.
        $reg = array_filter(array_map(fn ($v) => strtolower(trim((string) $v)), (array) $request->query('regulatory', [])));
        if ($reg) {
            $wantHigh = array_intersect($reg, ['high', 'highly']) !== [];
            $wantLow = array_intersect($reg, ['low', 'less']) !== [];
            if ($wantHigh xor $wantLow) {
                $op = $wantHigh ? '=' : '<>';
                $query->whereHas('segment', fn ($q) => $q->whereRaw('LOWER(regulatory_status) '.$op.' ?', ['highly']));
            }
        }

        // Mapped-supplier buckets: none / 1–2 / 3+ (OR across the chosen buckets).
        $buckets = array_filter(array_map(fn ($v) => strtolower(trim((string) $v)), (array) $request->query('suppliers', [])));
        if ($buckets) {
            $query->where(function ($w) use ($buckets) {
                foreach ($buckets as $b) {
                    if (in_array($b, ['none', '0', 'zero'], true)) {
                        $w->orWhereDoesntHave('activeSuppliers');
                    } elseif (in_array($b, ['1-2', '1_2', 'few'], true)) {
                        $w->orWhere(fn ($x) => $x->has('activeSuppliers', '>=', 1)->has('activeSuppliers', '<=', 2));
                    } elseif (in_array($b, ['3+', '3plus', '3_plus', 'many'], true)) {
                        $w->orHas('activeSuppliers', '>=', 3);
                    }
                }
            });
        }

        // Creation-date buckets.
        $created = array_filter(array_map(fn ($v) => strtolower(trim((string) $v)), (array) $request->query('created', [])));
        if ($created) {
            $query->where(function ($w) use ($created) {
                foreach ($created as $c) {
                    match (str_replace([' ', '–'], ['', '-'], $c)) {
                        'last7', 'last-7' => $w->orWhere('created_at', '>=', now()->subDays(7)),
                        '8-30' => $w->orWhereBetween('created_at', [now()->subDays(30), now()->subDays(8)]),
                        '31-90' => $w->orWhereBetween('created_at', [now()->subDays(90), now()->subDays(31)]),
                        'older', 'older90', 'older-90' => $w->orWhere('created_at', '<', now()->subDays(90)),
                        default => null,
                    };
                }
            });
        }

        // Quick-filter preset chips.
        if ($request->boolean('no_supplier_mapped')) $query->whereDoesntHave('activeSuppliers');
        if ($request->boolean('added_this_week')) $query->where('created_at', '>=', now()->subDays(7));
        if ($request->boolean('well_covered')) $query->has('activeSuppliers', '>=', 3);
        if ($request->boolean('high_regulatory')) {
            $query->whereHas('segment', fn ($q) => $q->whereRaw('LOWER(regulatory_status) = ?', ['highly']));
        }
    }

    /** Service counts per (service_type, classification) under the row filters (not the tab). */
    private function tabCountRows(Request $request)
    {
        $query = $this->scoped($request, true);
        $this->applyRowFilters($query, $request);

        return $query
            ->selectRaw('service_type, classification, COUNT(*) AS n')
            ->groupBy('service_type', 'classification')
            ->get();
    }

    private function tabCounts($rows): array
    {
        $counts = [];
        foreach (Service::TYPES as $type => $t) {
            $counts[$type] = ['total' => 0] + array_fill_keys(array_keys($t['classifications']), 0);
        }
        foreach ($rows as $r) {
            if (! isset($counts[$r->service_type])) {
                continue;
            }
            $counts[$r->service_type]['total'] += (int) $r->n;
            if ($r->classification && array_key_exists($r->classification, $counts[$r->service_type])) {
                $counts[$r->service_type][$r->classification] += (int) $r->n;
            }
        }
        $counts['all'] = array_sum(array_column($counts, 'total'));

        return $counts;
    }

    public function index(Request $request)
    {
        $request->validate([
            'service_type' => ['nullable', Rule::in(array_keys(Service::TYPES))],
            'classification' => 'nullable|string|max:30',
            'status' => ['nullable', Rule::in(Service::STATUSES)],
            'supplier' => 'nullable|in:mapped,zero',
            'sort' => 'nullable|in:recent,oldest,name',
            'per_page' => 'nullable|integer|min:1|max:200',
        ]);

        $query = $this->scoped($request, true)
            // A deleted supplier's mapping stays on file but is not counted or named in the list.
            ->withCount(['activeSuppliers as suppliers_count' => fn ($q) => $q->whereHas('vendor', fn ($v) => $v->whereNull('vendors.deleted_at'))]);

        $type = $request->query('service_type');
        $class = $request->query('classification');
        if ($type) {
            $query->where('service_type', $type);
        }
        if ($class) {
            $query->where('classification', $class);
        }
        $this->applyRowFilters($query, $request);

        match ($request->query('sort')) {
            'oldest' => $query->orderBy('created_at')->orderBy('id'),
            'name' => $query->orderBy('name'),
            default => $query->orderByDesc('created_at')->orderByDesc('id'),
        };

        // The tab counts are grouped by type / classification under the same row filters,
        // so the page total (this tab) is their sum — no separate count query.
        $countRows = $this->tabCountRows($request);
        $total = $countRows
            ->filter(fn ($r) => (! $type || $r->service_type === $type) && (! $class || $r->classification === $class))
            ->sum(fn ($r) => (int) $r->n);

        // The page's ids first (sort + limit on the bare rows), then the rows with their counts and
        // embedded relations for those ids only: the planner may otherwise build the embeds for
        // every service before the sort / limit (~200 ms at 20,000 services).
        $perPage = (int) $request->query('per_page', 10);
        $pageNo = \Illuminate\Pagination\Paginator::resolveCurrentPage('page');
        $pageIds = (clone $query)->toBase()->select('p2p_services.id')->forPage($pageNo, $perPage)->pluck('id')->all();
        $rows = $pageIds
            ? JsonEagerLoad::select((clone $query)->whereIn('p2p_services.id', $pageIds), self::LIST_TREE)->get()
            : new \Illuminate\Database\Eloquent\Collection();
        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $perPage, $pageNo, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(),
            'pageName' => 'page',
        ]);
        JsonEagerLoad::hydrate($page->getCollection(), self::LIST_TREE);
        $page->setCollection($page->getCollection()->map(fn (Service $s) => $this->listRow($s)));

        return response()->json($page->toArray() + ['counts' => $this->tabCounts($countRows)]);
    }

    /**
     * Facets + counts for the service list filter drawer (same idea as
     * /products/filter-options). Counts are within the current tab
     * (service_type / classification) but not re-narrowed by the other facets,
     * so each option shows how many services it would match.
     * NOTE: a "TDS %" facet is intentionally absent — there is no tds column
     * on services yet; add tds_section/tds_percentage first to surface it.
     */
    public function filterOptions(Request $request)
    {
        $request->validate([
            'service_type' => ['nullable', Rule::in(array_keys(Service::TYPES))],
            'classification' => 'nullable|string|max:30',
        ]);

        $base = function () use ($request) {
            $q = $this->scoped($request, true);
            if ($t = $request->query('service_type')) $q->where('service_type', $t);
            if ($c = $request->query('classification')) $q->where('classification', $c);
            return $q;
        };

        // Every facet's distinct values and their labels are read in ONE query: per facet the
        // same "select distinct" as before, plus its labels for exactly those ids.
        $idFacets = [
            'category' => ['category_id', ServiceCategory::class, 'name'],
            'segment' => ['segment_id', Segments::class, 'name'],
            'hsn' => ['hsn_id', HsnCodes::class, 'hsn_code'],
            'condition' => ['condition_id', Conditions::class, 'title'],
            'uom' => ['uom_id', Uom::class, 'title'],
            'department' => ['department_id', Departments::class, 'name'],
            'gst' => ['gst_id', GstPercentage::class, 'percentage'],
        ];
        $strFacets = ['provider_brand', 'delivery_type', 'billing_frequency'];
        $queries = [];
        foreach ($idFacets as $key => [$col, $modelClass, $labelCol]) {
            $ids = fn () => (clone $base())->whereNotNull($col)->distinct()->select($col);
            $queries[$key] = $ids()->toBase();
            $queries[$key.'_labels'] = $modelClass::whereIn('id', $ids())->select([$labelCol, 'id'])->toBase();
        }
        foreach ($strFacets as $col) {
            $queries[$col] = (clone $base())->whereNotNull($col)->where($col, '<>', '')->distinct()->select($col)->toBase();
        }
        $found = JsonEagerLoad::rows($queries);

        $facetId = function (string $key, ?callable $fmt = null) use ($idFacets, $found) {
            [$col, , $labelCol] = $idFacets[$key];
            $ids = collect(array_column($found[$key], $col));
            if ($ids->isEmpty()) return [];
            $labels = array_column($found[$key.'_labels'], $labelCol, 'id');
            return $ids->map(fn ($id) => [
                'value' => (int) $id,
                'label' => $fmt ? $fmt($labels[$id] ?? $id) : (string) ($labels[$id] ?? $id),
            ])->sortBy('label', SORT_NATURAL | SORT_FLAG_CASE)->values();
        };

        $facetStr = fn (string $col) => collect(array_column($found[$col], $col))
            ->map(fn ($v) => ['value' => (string) $v, 'label' => (string) $v])
            ->sortBy('label', SORT_NATURAL | SORT_FLAG_CASE)->values();

        $pct = fn ($v) => rtrim(rtrim(number_format((float) $v, 2, '.', ''), '0'), '.') ?: '0';

        $supplierBuckets = [
            ['value' => 'none', 'label' => 'No supplier'],
            ['value' => '1-2',  'label' => '1 – 2 suppliers'],
            ['value' => '3+',   'label' => '3+ suppliers'],
        ];
        $created = [
            ['value' => 'last7', 'label' => 'Last 7 days'],
            ['value' => '8-30',  'label' => '8 – 30 days ago'],
            ['value' => '31-90', 'label' => '31 – 90 days ago'],
            ['value' => 'older', 'label' => 'Older than 90 days'],
        ];
        $regulatory = [
            ['value' => 'High', 'label' => 'High Regulatory'],
            ['value' => 'Low',  'label' => 'Low Regulatory'],
        ];

        return response()->json(['data' => [
            'category'          => $facetId('category'),
            'segment'           => $facetId('segment'),
            'regulatory_type'   => $regulatory,
            'hsn'               => $facetId('hsn'),
            'condition'         => $facetId('condition'),
            'uom'               => $facetId('uom'),
            'department'        => $facetId('department'),
            'gst'               => $facetId('gst', fn ($v) => $pct($v).'%'),
            'provider_brand'    => $facetStr('provider_brand'),
            'delivery_type'     => $facetStr('delivery_type'),
            'billing_frequency' => $facetStr('billing_frequency'),
            'suppliers'         => $supplierBuckets,
            'created'           => $created,
            'quick' => [
                ['param' => 'no_supplier_mapped', 'label' => 'No supplier mapped'],
                ['param' => 'added_this_week',    'label' => 'Added this week'],
                ['param' => 'well_covered',       'label' => 'Well covered'],
                ['param' => 'high_regulatory',    'label' => 'High regulatory'],
            ],
        ]]);
    }

    /** Relations read by listRow() (JsonEagerLoad tree, same columns as the former with()). */
    private const LIST_TREE = [
        'category' => ['id', 'name'],
        'segment' => ['id', 'name'],
        'hsn' => ['id', 'hsn_code'],
        'uom' => ['id', 'title', 'short_code'],
        'condition' => ['id', 'title'],
        'department' => ['id', 'name'],
        'primaryImage' => ['id', 'service_id', 'file_path', 'original_name'],
        'activeSuppliers' => [
            'cols' => ['id', 'service_id', 'vendor_id', 'status'],
            'with' => ['vendor' => ['id', 'vendor_code', 'company_name', 'deleted_at']],
        ],
    ];

    private function listRow(Service $s): array
    {
        return [
            'id' => $s->id,
            'code' => $s->code,
            'created_at' => $s->created_at,
            'name' => $s->name,
            'description' => $s->description,
            'service_type' => $s->service_type,
            'service_type_label' => $s->service_type_label,
            'classification' => $s->classification,
            'classification_label' => $s->classification_label,
            'category' => $s->category?->name,
            'segment_id' => $s->segment_id,
            'segment' => $s->segment?->name,
            'provider_brand' => $s->provider_brand,
            'delivery_type' => $s->delivery_type,
            'billing_frequency' => $s->billing_frequency,
            'department' => $s->department?->name,
            'hsn_code' => $s->hsn?->hsn_code,
            'gst_id' => $s->gst_id,
            'gst_percentage' => $s->gst_percentage !== null ? (float) $s->gst_percentage : null,
            'uom' => $s->uom?->short_code ?: $s->uom?->title,
            'condition' => $s->condition?->title,
            'status' => $s->status,
            'step_completed' => $s->step_completed,
            'primary_image' => $s->primaryImage?->file_path,
            'suppliers_count' => (int) $s->suppliers_count,

            'supplier_names' => $s->activeSuppliers->filter(fn ($m) => $m->vendor && !$m->vendor->trashed())
                ->map(fn ($m) => $m->vendor->company_name)->filter()->values(),
        ];
    }

    public function show(Request $request, int $id)
    {
        return response()->json($this->detail($this->findDetailed($request, $id)));
    }

    /** $service must come from findDetailed() / freshDetailed() (relations loaded). */
    private function detail(Service $service): array
    {
        $data = $service->toArray();
        $data['suppliers'] = $service->suppliers->map(fn ($m) => $this->supplierRow($m))->values();
        $active = $service->suppliers->where('status', 'active');
        $data['suppliers_summary'] = [
            'count' => $active->count(),
            'domestic_count' => $active->where('origin', '!=', SupplierPricing::INTERNATIONAL)->count(),
            'international_count' => $active->where('origin', SupplierPricing::INTERNATIONAL)->count(),
            'inactive_count' => $service->suppliers->count() - $active->count(),

            'total_amount' => round((float) $active->sum(fn ($m) => (float) ($m->inr_amount ?? $m->total_amount)), 2),
        ];

        return $data;
    }

    private const VENDOR_TYPE_BY_NAME = ServiceSupplierMapping::VENDOR_TYPE_BY_NAME;

    private function vendorServiceType($type): array
    {
        return $this->mapping()->vendorServiceType($type);
    }

    private function vendorCard(Vendor $v): array
    {
        return $this->mapping()->vendorCard($v);
    }

    private function supplierRow(ServiceSupplier $m): array
    {
        $card = $m->vendor ? $this->vendorCard($m->vendor) : ['id' => $m->vendor_id];

        return [
            'id' => $m->id,
            'vendor_id' => $m->vendor_id,
            'vendor_code' => $card['vendor_code'] ?? null,
            'vendor_name' => $card['company_name'] ?? null,
            'supplier_type' => $card['supplier_type'] ?? null,
            'origin' => $m->origin ?: SupplierPricing::DOMESTIC,
            'country' => $card['country'] ?? null,
            'state' => $card['state'] ?? null,
            'gst_state_code' => $card['gst_state_code'] ?? null,
            'city' => $card['city'] ?? null,
            'contact_person' => $card['contact_person'] ?? null,
            'currency' => $m->currency_code ?: 'INR',
            'price' => (float) $m->price,
            'exchange_rate' => $m->exchange_rate !== null ? (float) $m->exchange_rate : null,
            'gst_id' => $m->gst_id,
            'gst_percentage' => (float) $m->gst_percentage,
            'gst_amount' => (float) $m->gst_amount,
            'total_amount' => (float) $m->total_amount,
            'inr_amount' => (float) ($m->inr_amount ?? $m->total_amount),
            'remarks' => $m->remarks,
            'status' => $m->status ?? 'active',
            'mapped_at' => $m->created_at,
        ];
    }

    public function storeCore(Request $request)
    {
        $user = $request->user();
        $this->normaliseCoreInput($request);

        $service = null;
        if ($request->filled('id')) {
            $service = $this->findService($request, (int) $request->input('id'));
            if ($denial = $this->editDenial($user, $service, 'edit')) {
                return $this->deny($denial);
            }
        }

        $data = $this->validateCore($request, $service);

        if ($data['service_type'] === Service::TYPE_SELF && is_array($request->input('images'))) {
            // Every kept "id" must be one of this service's own images.
            $ownIds = $service ? $service->images()->pluck('id')->all() : [];
            foreach ((array) $request->input('images') as $it) {
                $id = (int) ($it['id'] ?? 0);
                if ($id && ! in_array($id, $ownIds, true)) {
                    throw ValidationException::withMessages(['images' => ['An image is not part of this service — upload it as a new file.']]);
                }
            }
        }

        $service = DB::transaction(function () use ($request, $user, $service, $data) {
            $isNew = ! $service;
            if ($isNew) {
                DB::select('SELECT pg_advisory_xact_lock(?)', [crc32('p2p_services:'.$user->client_id.':'.$user->branch_id)]);
                $service = new Service([
                    'client_id' => $user->client_id,
                    'branch_id' => $user->branch_id,
                    'created_by' => $user->id,
                ]);
                $service->code = $this->nextCode($user->client_id, $user->branch_id);
                $service->status = 'draft';
            }

            $owned = Service::TYPE_FIELDS[$data['service_type']];
            foreach (Service::SWITCHABLE_FIELDS as $col) {
                if (! in_array($col, $owned, true)) {
                    $data[$col] = null;
                }
            }
            if (($data['haz_type'] ?? null) !== 'Hazardous') {
                $data['haz_class_id'] = null;
            }

            $service->fill(collect($data)->only((new Service)->getFillable())->except(['client_id', 'branch_id', 'created_by', 'code', 'status'])->all());
            $gstChanged = ! $isNew && $service->isDirty('gst_id');
            $service->updated_by = $user->id;
            $service->step_completed = max((int) $service->step_completed, 1);
            $service->save();

            if ($gstChanged) {
                $this->repriceDomesticSuppliers($service, $user->id);
            }

            $this->syncImages($request, $service);
            $this->syncAttachments($request, $service);

            return $service;
        });

        return response()->json($this->detail($this->freshDetailed($service)), $request->filled('id') ? 200 : 201);
    }

    private function normaliseCoreInput(Request $request): void
    {
        $merge = [];
        foreach (['description', 'remark', 'confidential_info'] as $f) {
            if (is_string($request->input($f))) {
                $merge[$f] = str_replace(["\r\n", "\r"], "\n", $request->input($f));
            }
        }
        foreach (['classification', 'category_id', 'segment_id', 'haz_class_id', 'gst_id'] as $f) {
            if ($request->input($f) === '') {
                $merge[$f] = null;
            }
        }
        if ($merge) {
            $request->merge($merge);
        }
    }

    private function validateCore(Request $request, ?Service $existing): array
    {
        $user = $request->user();
        $type = (string) $request->input('service_type', $existing?->service_type);
        $types = array_keys(Service::TYPES);

        // A value the service already has stays valid after its master row is made inactive.
        $unchanged = fn (string $col, $value) => $existing && $value !== null && (int) $existing->{$col} === (int) $value;
        $exists = fn (string $cls) => function ($attr, $value, $fail) use ($cls, $user, $unchanged) {
            if ($value !== null && ! $unchanged($attr, $value) && ! $this->masterQuery($cls, $user)->whereKey($value)->exists()) {
                $fail('The selected '.str_replace('_', ' ', preg_replace('/_id$/', '', $attr)).' is invalid or inactive.');
            }
        };

        $rules = [
            'id' => 'nullable|integer',
            'service_type' => ['required', Rule::in($types)],
            'name' => 'required|string|max:150',
            'description' => 'required|string|max:10000',
            'provider_brand' => 'required|string|max:255',
            'hsn_id' => ['required', 'integer', $exists(HsnCodes::class)],
            'uom_id' => ['required', 'integer', $exists(Uom::class)],
            'gst_id' => ['required', 'integer', $exists(GstPercentage::class)],

            'attachment_files' => 'nullable|array|max:10',
            'attachment_files.*' => 'file|mimes:'.self::ATTACHMENT_MIMES.'|max:10240',
            'remove_attachment_ids' => 'nullable|array',
            'remove_attachment_ids.*' => 'integer',
        ];

        if ($type === Service::TYPE_SELF) {
            $rules += [
                'classification' => ['required', Rule::in(Service::classificationsOf(Service::TYPE_SELF))],
                'segment_id' => ['required', 'integer'],
                'haz_type' => ['required', Rule::in(Service::HAZ_TYPES)],
                'haz_class_id' => ['nullable', 'required_if:haz_type,Hazardous', 'integer', $exists(HazClass::class)],
                'condition_id' => ['required', 'integer', $exists(Conditions::class)],
                'packaging_id' => ['required', 'integer', $exists(PackagingMaterial::class)],
                'confidential_info' => 'nullable|string|max:2000',
                // Single ordered image list (first = Main / primary unless one is
                // flagged is_primary). Each item keeps an existing image by id or
                // adds a new one by file. Same shape as the product image list.
                'images' => [$request->filled('id') ? 'sometimes' : 'required', 'array', 'min:1', 'max:10'],
                'images.*' => 'array',
                'images.*.id' => 'nullable|integer',
                'images.*.file' => 'nullable|file|mimes:'.self::IMAGE_MIMES.'|max:2048|required_without:images.*.id',
                'images.*.is_primary' => 'nullable|in:0,1,true,false',
            ];
        } elseif ($type === Service::TYPE_SOFT) {
            $rules += [
                'category_id' => ['required', 'integer'],
                'segment_id' => ['required', 'integer'],
                'delivery_type' => ['required', Rule::in(Service::DELIVERY_TYPES)],
                'remark' => 'nullable|string|max:2000',
            ];
        } elseif ($type === Service::TYPE_OTHER) {
            $rules += [
                'classification' => ['required', Rule::in(Service::classificationsOf(Service::TYPE_OTHER))],
                'category_id' => ['required', 'integer'],
                'segment_id' => ['required', 'integer'],
                'department_id' => ['required', 'integer', $exists(Departments::class)],
                'billing_frequency' => ['required', Rule::in(Service::BILLING_FREQUENCIES)],
                'remark' => 'nullable|string|max:2000',
            ];
        }

        $data = $request->validate($rules, [
            'gst_id.required' => 'Map a GST % to this service (GST is mandatory).',
            'images.required' => 'Add at least one service image.',
            'images.min' => 'Add at least one service image.',
            'images.max' => 'You can add up to 10 service images.',
            'images.*.file.mimes' => 'Service images must be PNG or JPG.',
            'images.*.file.max' => 'Each service image must be 2 MB or smaller.',
        ]);
        $errors = [];

        if (array_key_exists('category_id', $data)) {
            $cats = $unchanged('category_id', $data['category_id']) ? ServiceCategory::query() : $this->masterQuery(ServiceCategory::class, $user);
            $cat = $cats->whereKey($data['category_id'])
                ->where('service_type', $type)->first();
            if (! $cat || ($type === Service::TYPE_OTHER && $cat->classification !== $data['classification'])) {
                $errors['category_id'] = ['The selected service category does not belong to this service type.'];
            }
        }

        if ($type === Service::TYPE_SOFT) {
            $data['classification'] = null;
        }

        if (array_key_exists('segment_id', $data) && ! $unchanged('segment_id', $data['segment_id'])
            && ! $this->masterQuery(Segments::class, $user)->whereKey($data['segment_id'])->exists()) {
            $errors['segment_id'] = ['The selected segment is invalid or inactive.'];
        }

        // Mapped suppliers belong to the saved segment: they are unmapped before it changes.
        if (empty($errors['segment_id']) && $existing?->segment_id && ! $unchanged('segment_id', $data['segment_id'] ?? null)
            && ($mapped = $existing->activeSuppliers()->whereHas('vendor')->count())) {
            $errors['segment_id'] = [$mapped.' supplier'.($mapped === 1 ? ' is' : 's are').' mapped to this service under the current segment. Unmap '
                .($mapped === 1 ? 'it' : 'them').' first, then change the segment.'];
        }

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        $data['gst_percentage'] = (float) GstPercentage::whereKey($data['gst_id'])->value('percentage');

        return $data;
    }

    /**
     * One ordered image list (like the product form): each item either keeps an
     * existing image by id or adds a new one by file; the list order is the
     * sort order and the first item (or the one flagged is_primary) is primary.
     * Images are a Self-Consumable concept only; other types never carry any.
     */
    private function syncImages(Request $request, Service $service): void
    {
        $existing = $service->images()->get()->keyBy('id');

        // Non-SELF services hold no images — clear any that linger and stop.
        if ($service->service_type !== Service::TYPE_SELF) {
            foreach ($existing as $img) {
                $this->deleteFile($img->file_path);
                $img->delete();
            }
            return;
        }

        $items = $request->input('images');
        if (! is_array($items)) {
            return;   // edit that didn't touch images → leave them as they are
        }
        $items = array_values($items);

        $disk = $this->disk();
        $flagged = collect($items)->contains(fn ($it) => filter_var($it['is_primary'] ?? false, FILTER_VALIDATE_BOOLEAN));
        $keepIds = [];
        $primaryDone = false;
        $order = 0;

        foreach ($items as $i => $it) {
            $wantPrimary = $flagged ? filter_var($it['is_primary'] ?? false, FILTER_VALIDATE_BOOLEAN) : ($i === 0);
            $isPrimary = $wantPrimary && ! $primaryDone;
            if ($isPrimary) $primaryDone = true;

            $id = (int) ($it['id'] ?? 0);
            $file = $request->file("images.$i.file");

            if ($id && $existing->has($id)) {
                $existing[$id]->update(['is_primary' => $isPrimary, 'sort_order' => $order++]);
                $keepIds[] = $id;
            } elseif ($file) {
                $service->images()->create(
                    $this->fileRow($file, "p2p/services/images/{$service->id}", $disk, $service)
                    + ['is_primary' => $isPrimary, 'sort_order' => $order++]
                );
            }
        }

        foreach ($existing as $id => $img) {
            if (! in_array($id, $keepIds, true)) {
                $this->deleteFile($img->file_path);
                $img->delete();
            }
        }
    }

    private function syncAttachments(Request $request, Service $service): void
    {
        $disk = $this->disk();
        $ids = (array) $request->input('remove_attachment_ids', []);
        foreach ($ids ? $service->attachments()->whereIn('id', $ids)->get() : [] as $att) {
            $this->deleteFile($att->file_path);
            $att->delete();
        }
        foreach ((array) $request->file('attachment_files', []) as $file) {
            if (! $file) {
                continue;
            }
            $row = $this->fileRow($file, "p2p/services/attachments/{$service->id}", $disk, $service);
            $service->attachments()->create($row + [
                'mime_type' => $file->getClientMimeType(),
                'size' => $file->getSize(),
                'uploaded_by' => $request->user()?->id,
            ]);
        }
    }

    private function fileRow(UploadedFile $file, string $dir, string $disk, Service $service): array
    {
        $original = $file->getClientOriginalName() ?: 'file';
        $safe = preg_replace('/[^A-Za-z0-9 ._-]/', '_', $original) ?: 'file';
        $path = $file->storeAs($dir.'/'.bin2hex(random_bytes(4)), $safe, $disk);

        return ['file_path' => $path, 'original_name' => $original, 'client_id' => $service->client_id];
    }

    private function deleteFile(?string $path): void
    {
        if (! $path) {
            return;
        }
        try {
            Storage::disk($this->disk())->delete($path);
        } catch (\Throwable $e) {
            Log::warning('Service file delete failed', ['path' => $path, 'error' => $e->getMessage()]);
        }
    }

    public function storeSuppliers(Request $request, int $id)
    {
        $service = $this->findService($request, $id);
        if ($denial = $this->editDenial($request->user(), $service, 'edit')) {
            return $this->deny($denial);
        }

        $data = $request->validate([
            'suppliers' => 'present|array',
            'suppliers.*.vendor_id' => 'required|integer|distinct',
            'suppliers.*.origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'suppliers.*.price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'suppliers.*.gst_id' => 'nullable|integer',
            'suppliers.*.currency' => 'nullable|string|size:3|alpha',
            'suppliers.*.exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'suppliers.*.remarks' => 'nullable|string|max:1000',
        ], $this->priceMessages());

        $this->assertVendorsVisible($request, array_column($data['suppliers'], 'vendor_id'), 'suppliers');
        $this->assertVendorsInSegment($service, array_column($data['suppliers'], 'vendor_id'), 'suppliers');

        $priced = [];
        foreach ($data['suppliers'] as $i => $row) {
            $priced[$i] = $this->priceFields($request, $row, $service, "suppliers.$i.");
        }

        DB::transaction(function () use ($service, $data, $priced, $request) {
            $userId = $request->user()?->id;
            $keep = [];
            foreach ($data['suppliers'] as $i => $row) {
                $amounts = $priced[$i];
                $map = ServiceSupplier::firstOrNew(['service_id' => $service->id, 'vendor_id' => $row['vendor_id']]);
                if (! $map->exists) {
                    $map->created_by = $userId;
                }
                $map->fill($amounts + ['remarks' => $row['remarks'] ?? null, 'status' => 'active', 'updated_by' => $userId])->save();
                $keep[] = $map->id;
            }

            $service->suppliers()->whereNotIn('id', $keep ?: [0])->where('status', 'active')
                ->update(['status' => 'inactive', 'updated_by' => $userId, 'updated_at' => now()]);

            $service->status = 'active';
            $service->step_completed = 2;
            $service->updated_by = $userId;
            $service->save();
        });

        return response()->json($this->detail($this->freshDetailed($service)));
    }

    public function suppliers(Request $request, int $id)
    {
        $service = $this->findDetailed($request, $id);
        $detail = $this->detail($service);

        return response()->json([
            'service' => ['id' => $service->id, 'code' => $service->code, 'name' => $service->name],
            'data' => $detail['suppliers'],
            'summary' => $detail['suppliers_summary'],
        ]);
    }

    public function storeSupplier(Request $request, int $id)
    {
        $service = $this->findService($request, $id);
        if ($denial = $this->editDenial($request->user(), $service, 'edit')) {
            return $this->deny($denial);
        }

        $data = $request->validate([
            'vendor_id' => 'required|integer',
            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_id' => 'nullable|integer',
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'remarks' => 'nullable|string|max:1000',
        ], $this->priceMessages());
        $this->assertVendorsVisible($request, [$data['vendor_id']], 'vendor_id');

        $existing = $service->suppliers()->where('vendor_id', $data['vendor_id'])->first();
        if ($existing && $existing->status === 'active') {
            throw ValidationException::withMessages(['vendor_id' => ['This supplier is already mapped to the service.']]);
        }
        $this->assertVendorsInSegment($service, [$data['vendor_id']], 'vendor_id');

        $userId = $request->user()?->id;
        $fields = $this->priceFields($request, $data, $service) + [
            'remarks' => $data['remarks'] ?? null,
            'status' => 'active',
        ];

        $map = DB::transaction(function () use ($service, $existing, $fields, $data, $userId) {
            if ($existing) {
                $existing->fill($fields + ['updated_by' => $userId])->save();
                $map = $existing;
            } else {
                $map = $service->suppliers()->create($fields + ['vendor_id' => $data['vendor_id'], 'created_by' => $userId]);
            }
            $this->completeStageTwo($service, $userId);

            return $map;
        });

        return response()->json($this->supplierRowFresh($map) + [
            'service_status' => $service->status,
            'step_completed' => (int) $service->step_completed,
        ], $existing ? 200 : 201);
    }

    private function completeStageTwo(Service $service, ?int $userId): void
    {
        $this->mapping()->completeStageTwo($service, $userId);
    }

    public function updateSupplier(Request $request, int $id, int $mapId)
    {
        $service = $this->findService($request, $id);
        if ($denial = $this->editDenial($request->user(), $service, 'edit')) {
            return $this->deny($denial);
        }
        $map = $this->findMapping($service, $mapId);

        $data = $request->validate([
            'price' => 'sometimes|required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_id' => 'sometimes|nullable|integer',
            'currency' => 'sometimes|required|string|size:3|alpha',
            'exchange_rate' => 'sometimes|required|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'remarks' => 'sometimes|nullable|string|max:1000',
        ], $this->priceMessages());

        $amounts = $this->priceFields($request, [
            'vendor_id' => $map->vendor_id,
            'origin' => $map->origin ?: SupplierPricing::DOMESTIC,
            'price' => $data['price'] ?? $map->price,
            'gst_id' => $data['gst_id'] ?? null,
            'currency' => $data['currency'] ?? $map->currency_code,
            'exchange_rate' => $data['exchange_rate'] ?? $map->exchange_rate,
        ], $service);
        $map->fill($amounts + ['updated_by' => $request->user()?->id]);
        if (array_key_exists('remarks', $data)) {
            $map->remarks = $data['remarks'];
        }
        $map->save();

        return response()->json($this->supplierRowFresh($map));
    }

    public function updateSupplierStatus(Request $request, int $id, int $mapId)
    {
        $service = $this->findService($request, $id);
        if ($denial = $this->editDenial($request->user(), $service, 'edit')) {
            return $this->deny($denial);
        }
        $map = $this->findMapping($service, $mapId);
        $data = $request->validate(['status' => ['required', Rule::in(ServiceSupplier::STATUSES)]]);

        $map->fill(['status' => $data['status'], 'updated_by' => $request->user()?->id])->save();

        return response()->json($this->supplierRowFresh($map) + [
            'suppliers_count' => $service->activeSuppliers()->count(),
        ]);
    }

    private function priceFields(Request $request, array $in, Service $service, string $prefix = ''): array
    {
        return $this->mapping()->priceFields($request->user(), $in, $service, $prefix);
    }

    private function domesticAmounts(float $price, Service $service): array
    {
        return $this->mapping()->domesticAmounts($price, $service);
    }

    private function repriceDomesticSuppliers(Service $service, ?int $userId): void
    {
        $service->suppliers()->where(fn ($q) => $q->where('origin', SupplierPricing::DOMESTIC)->orWhereNull('origin'))
            ->get()
            ->each(fn (ServiceSupplier $m) => $m->fill($this->domesticAmounts((float) $m->price, $service) + ['updated_by' => $userId])->save());
    }

    private function priceMessages(): array
    {
        return [
            'price.required' => "Enter the supplier's price.",
            'price.gt' => 'The price must be more than 0.',
            'suppliers.*.price.required' => "Enter the supplier's price.",
            'suppliers.*.price.gt' => 'The price must be more than 0.',
            'price.max' => 'The price cannot be more than '.number_format(SupplierPricing::MAX_PRICE, 2).'.',
            'suppliers.*.price.max' => 'The price cannot be more than '.number_format(SupplierPricing::MAX_PRICE, 2).'.',
            'exchange_rate.gt' => 'The exchange rate must be more than 0.',
            'exchange_rate.max' => 'The exchange rate cannot be more than '.SupplierPricing::MAX_RATE.'.',
            'gst_id.required' => 'Map a GST % to this service.',
            'currency.size' => 'Pick a currency (3-letter code, e.g. USD).',
        ];
    }

    private function supplierRowFresh(ServiceSupplier $map): array
    {
        // The vendor with what supplierRow() reads, in one query.
        $vendor = null;
        if ($map->vendor_id !== null) {
            $query = $map->vendor()->getQuery()->select(['id', 'vendor_code', 'company_name', 'vendor_type_id', 'status']);
            $vendor = JsonEagerLoad::select($query, self::MAPPED_VENDOR_TREE)->first();
            JsonEagerLoad::hydrate($vendor, self::MAPPED_VENDOR_TREE);
        }
        $map->setRelation('vendor', $vendor);

        return $this->supplierRow($map);
    }

    private function assertVendorsVisible(Request $request, array $ids, string $field): void
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        if (! $ids) {
            return;
        }
        $found = Vendor::query()->forUser($request->user())->whereIn('id', $ids)->pluck('id')->map(fn ($x) => (int) $x)->all();
        $missing = array_diff($ids, $found);
        if ($missing) {
            throw ValidationException::withMessages([$field => ['Unknown supplier id(s): '.implode(', ', $missing).'.']]);
        }
    }

    /** Newly mapped suppliers must carry the service's segment; the ones already mapped stay as they are. */
    private function assertVendorsInSegment(Service $service, array $ids, string $field): void
    {
        if (! $service->segment_id) {
            return;
        }
        $mapped = $service->suppliers()->where('status', 'active')->pluck('vendor_id')->map(fn ($x) => (int) $x)->all();
        $new = array_diff(array_map('intval', $ids), $mapped);
        foreach ($new ? Vendor::query()->whereIn('id', $new)->get(['id', 'company_name', 'segment_id']) : [] as $vendor) {
            if (! in_array((int) $service->segment_id, $this->mapping()->vendorSegmentIds($vendor), true)) {
                $segment = $service->segment()->value('name') ?: 'this service\'s segment';
                throw ValidationException::withMessages([$field => [
                    "{$vendor->company_name} does not deal in the segment \"{$segment}\". Only a supplier in the same segment as the service can be mapped.",
                ]]);
            }
        }
    }

    public function updateStatus(Request $request, int $id)
    {
        $service = $this->findService($request, $id);
        if ($denial = $this->editDenial($request->user(), $service, 'edit')) {
            return $this->deny($denial);
        }

        $data = $request->validate(['status' => ['required', Rule::in(['active', 'inactive'])]]);
        if ($data['status'] === 'active' && (int) $service->step_completed < 2) {
            throw ValidationException::withMessages(['status' => ['Complete Stage 2 (Map Service Suppliers) before activating this service.']]);
        }

        $service->status = $data['status'];
        $service->updated_by = $request->user()?->id;
        $service->save();

        return response()->json([
            'id' => $service->id,
            'code' => $service->code,
            'status' => $service->status,
            'message' => 'Service '.$service->code.' is now '.$service->status.'.',
        ]);
    }
}
