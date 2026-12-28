<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\LeadProduct;
use App\Models\ProformaInvoiceItem;
use App\Models\Masters\Conditions;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\HazClass;
use App\Models\Masters\HsnCodes;
use App\Models\Masters\PackagingMaterial;
use App\Models\Masters\Segments;
use App\Models\Masters\Uom;
use App\Models\Product;
use App\Models\ProductVendorMap;
use App\Models\User;
use App\Models\Vendor;
use App\Services\Products\ProductBulkSheet;
use App\Services\Products\RoundTrip;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Support\RelatedIn;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class ProductController extends Controller
{
    private function applyScope($query, Request $request, bool $applyBranchFilter = false)
    {
        $branchFilter = $applyBranchFilter ? ($request->integer('branch_id') ?: null) : null;
        $user = $request->user();

        if ($user && ($user->user_type ?? null) === 'employee') {
            MasterVisibility::applyBranchScope($query, $user);
            return $query;
        }

        MasterVisibility::applyReadScope($query, $user, $branchFilter);
        return $query;
    }

    private function applyListFilters($query, Request $request)
    {
        if ($q = trim((string) $request->query('q', ''))) {
            $like = '%' . str_replace(['%', '_'], ['\%', '\_'], $q) . '%';
            $query->where(function ($w) use ($like, $q) {
                $w->where('name', 'ilike', $like)
                    ->orWhere('product_code', 'ilike', $like)
                    ->orWhere('brand', 'ilike', $like)
                    ->orWhere('generic_name', 'ilike', $like);
                // Related names as `IN (select …)`: matched once, not once per product (see RelatedIn).
                RelatedIn::orWhereHas($w, 'hsn', fn($h) => $h->where('hsn_code', 'ilike', $like));
                // List-view columns: Segment, UOM, Condition, Packaging Material.
                RelatedIn::orWhereHas($w, 'segment', fn($s) => $s->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'uom', fn($u) => $u->where('title', 'ilike', $like)->orWhere('short_code', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'condition', fn($c) => $c->where('title', 'ilike', $like));
                RelatedIn::orWhereHas($w, 'packagingMaterial', fn($p) => $p->where('title', 'ilike', $like));

                $this->applyColdChainSearch($w, $q);

                if (preg_match('/^[A-Za-z]*[\s\-]*0*(\d{1,6})$/', $q, $m)) {
                    foreach ([1, 2, 3, 4] as $pad) {
                        $w->orWhere('product_code', 'ilike', '%-' . str_pad($m[1], $pad, '0', STR_PAD_LEFT));
                    }
                }
            });
        }

        if ($status = $request->query('status')) {
            $status = strtolower((string) $status);
            if ($status === 'inactive') {
                $query->whereIn('status', ['inactive', 'draft']);
            } elseif (in_array($status, ['active', 'draft'], true)) {
                $query->where('status', $status);
            }
        }

        if ($vendorId = $request->query('vendor_id')) {
            $query->whereHas('vendorMaps', fn($w) => $w->where('vendor_id', $vendorId));
        }

        $inRelation = function (string $relation, array $columns, ?array $values) use ($query) {
            if (!$values) {
                return;
            }
            $query->whereHas($relation, function ($w) use ($columns, $values) {
                $w->where(function ($inner) use ($columns, $values) {
                    foreach ($columns as $i => $column) {
                        $i === 0
                            ? $inner->whereIn($column, $values)
                            : $inner->orWhereIn($column, $values);
                    }
                });
            });
        };

        $list = fn(string $key) => array_values(array_filter(
            (array) $request->query($key, []),
            fn($v) => $v !== null && $v !== ''
        ));

        $inRelation('segment',   ['name'],                 $list('segment'));
        if ($segmentEq = $request->query('segment_eq')) {
            $query->whereHas('segment', fn($w) => $w->where('name', $segmentEq));
        }
        $inRelation('hsn',       ['hsn_code'],             $list('hsn'));
        $inRelation('uom',       ['short_code', 'title'],  $list('uom'));
        $inRelation('condition', ['title'],                $list('condition'));
        $inRelation('hazClass',  ['name'],                 $list('haz_class'));
        $inRelation('packagingMaterial', ['title'],        $list('packaging'));

        if ($gst = $list('gst_rate')) {
            $rates = array_values(array_filter(array_map(
                fn($v) => is_numeric($n = preg_replace('/[^\d.]/', '', (string) $v)) ? (float) $n : null,
                $gst
            ), fn($v) => $v !== null));

            if ($rates) {
                $query->whereHas('gstPercentage', fn($w) => $w->whereIn('percentage', $rates));
            }
        }

        if ($vendors = $list('vendor')) {
            $query->whereHas('vendorMaps', fn($w) => $w->whereIn('vendor_name', $vendors));
        }

        $isHaz = fn($w) => $w
            ->where('haz_type', 'ilike', 'haz%')
            ->where('haz_type', 'not ilike', '%non%');

        $hazTypes = array_map(fn($v) => str_replace('-', ' ', strtoupper((string) $v)), $list('haz_type'));
        $wantsHaz = in_array('HAZ', $hazTypes, true) || $request->boolean('hazardous_only');
        $wantsNon = in_array('NON HAZ', $hazTypes, true) && !$request->boolean('hazardous_only');

        if ($wantsHaz !== $wantsNon) {
            if ($wantsHaz) {
                $query->where($isHaz);
            } else {
                $query->where(fn($w) => $w->whereNull('haz_type')->orWhereNot($isHaz));
            }
        }

        if ($owners = $list('owner')) {
            $query->whereIn('created_by', array_map('intval', $owners));
        }

        // "Added this month" quick filter — the current calendar month.
        if ($request->boolean('added_this_month')) {
            $query->where('created_at', '>=', now()->startOfMonth());
        }

        if ($request->filled('cold_chain')) {
            // 1/0, true/false, yes/no
            $query->where('cold_chain', filter_var($request->query('cold_chain'), FILTER_VALIDATE_BOOLEAN));
        }

        if ($from = $request->query('created_from')) {
            $query->whereDate('created_at', '>=', $from);
        }
        if ($to = $request->query('created_to')) {
            $query->whereDate('created_at', '<=', $to);
        }

        if ($buckets = $list('created_bucket')) {
            $cut = fn(int $days) => now()->subDays($days - 1)->toDateString();

            $query->where(function ($outer) use ($buckets, $cut) {
                foreach ($buckets as $bucket) {
                    $outer->orWhere(function ($w) use ($bucket, $cut) {
                        if (preg_match('/^last:(\d{1,4})$/', (string) $bucket, $m) && (int) $m[1] > 0) {
                            $w->whereDate('created_at', '>=', $cut((int) $m[1]));
                            return;
                        }

                        match ($bucket) {
                            'this_month' => $w->where('created_at', '>=', now()->startOfMonth()),
                            'last_7'  => $w->whereDate('created_at', '>=', $cut(7)),
                            'last_30' => $w->whereDate('created_at', '>=', $cut(30)),
                            'last_90' => $w->whereDate('created_at', '>=', $cut(90)),
                            'older'   => $w->whereDate('created_at', '<',  $cut(90)),
                            default   => $w->whereRaw('1 = 0'),
                        };
                    });
                }
            });
        }

        return $query;
    }

    /**
     * Search on the Cold Chain column's label: "Not Required", "Custom",
     * a preset (Chilled / Cool / Frozen / Deep Frozen) or "Required" / "Cold".
     * Presets mirror resources/js/.../product-management/coldChain.ts.
     */
    private function applyColdChainSearch($w, string $q): void
    {
        $term = strtolower(trim($q));
        if (strlen($term) < 3) {
            return;
        }
        $hits = fn(string $label) => str_contains(strtolower($label), $term);

        $presets = [
            'Chilled'     => [2, 8],
            'Cool'        => [8, 15],
            'Frozen'      => [-25, -18],
            'Deep Frozen' => [-40, -25],
        ];

        if ($hits('not required')) {
            $w->orWhere(fn($x) => $x->where('cold_chain', false)->orWhereNull('cold_chain'));
        }

        if ($hits('cold chain') || ($hits('required') && !$hits('not required'))) {
            $w->orWhere('cold_chain', true);
            return;
        }

        foreach ($presets as $label => [$min, $max]) {
            if ($hits($label)) {
                $w->orWhere(fn($x) => $x->where('cold_chain', true)
                    ->where('cold_chain_temp_min', $min)
                    ->where('cold_chain_temp_max', $max));
            }
        }

        if ($hits('custom')) {
            $w->orWhere(function ($x) use ($presets) {
                $x->where('cold_chain', true)
                    ->whereNotNull('cold_chain_temp_min')
                    ->whereNotNull('cold_chain_temp_max');
                foreach ($presets as [$min, $max]) {
                    $x->whereNot(fn($y) => $y->where('cold_chain_temp_min', $min)->where('cold_chain_temp_max', $max));
                }
            });
        }
    }

    private function applySupplierTab($query, Request $request)
    {
        return match (strtolower((string) $request->query('supplier', ''))) {
            'mapped' => $query->has('vendorMaps'),
            'zero'   => $query->doesntHave('vendorMaps'),
            default  => $query,
        };
    }

    private function ownershipFor(Request $request): array
    {
        $user = $request->user();
        return [
            'client_id'  => $user->client_id,
            'branch_id'  => $user->branch_id,
            'created_by' => $user->id,
        ];
    }

    private function editDenial($user, $product, string $action = 'edit'): ?string
    {
        if ($this->isBranchMember($user, $product)) {
            return null;
        }
        return MasterVisibility::hierarchicalDenial($user, $product, $action);
    }

    private function isBranchMember($user, $product): bool
    {
        if (!$user || ($user->user_type ?? null) !== 'employee') {
            return false;
        }
        if ((int) $user->client_id !== (int) $product->client_id) {
            return false;
        }
        if (!$product->branch_id || !$user->branch_id) {
            return false;
        }
        return (int) $user->branch_id === (int) $product->branch_id;
    }

    /** PO / PI codes the product was issued on, newest first — as queries, so they can share a RoundTrip. */
    private function issuedDocumentQueries(int $productId, ?int $clientId): array
    {
        $codes = function ($query, string $table, string $idColumn, bool $softDeletes) use ($clientId) {
            return $query
                ->join($table, "{$table}.id", '=', $idColumn)
                ->where("{$table}.client_id", $clientId)
                ->when($softDeletes, fn($q) => $q->whereNull("{$table}.deleted_at"))
                ->distinct()
                ->orderByDesc("{$table}.id")
                ->select(["{$table}.id", "{$table}.code"])
                ->toBase();
        };

        return [
            'po' => $codes(
                \App\Models\P2p\PurchaseOrderItem::query()->where('p2p_purchase_order_items.product_id', $productId),
                'p2p_purchase_orders',
                'p2p_purchase_order_items.purchase_order_id',
                true,
            ),
            'pi' => $codes(
                ProformaInvoiceItem::query()->where('proforma_invoice_items.product_id', $productId),
                'proforma_invoices',
                'proforma_invoice_items.proforma_invoice_id',
                false,
            ),
        ];
    }

    /** $rows: the results of issuedDocumentQueries() when already read in a RoundTrip. */
    private function issuedDocumentCodes(int $productId, ?int $clientId, ?array $rows = null): array
    {
        $rows ??= RoundTrip::get($this->issuedDocumentQueries($productId, $clientId));

        return [
            'po'  => $rows['po']->pluck('code'),
            'pi'  => $rows['pi']->pluck('code'),
            'spi' => collect(),
        ];
    }

    /** Domestic supplier names mapped to the product (they lock its GST %), in map order. */
    private function gstLockSuppliersQuery(int $productId)
    {
        return ProductVendorMap::where('product_id', $productId)
            ->where(fn ($q) => $q->whereNull('origin')->orWhere('origin', '!=', \App\Support\SupplierPricing::INTERNATIONAL))
            ->orderBy('id')
            ->select('vendor_name')
            ->toBase();
    }

    /** The product as visible to the user, as a one-column query (existence check that can share a RoundTrip). */
    private function visibleProductQuery(Request $request, int $id)
    {
        return $this->applyScope(Product::query(), $request)->whereKey($id)->select('products.id')->limit(1)->toBase();
    }

    /** Same exception findOrFail() throws (404 with the same message). */
    private function productNotFound(int $id): \Illuminate\Database\Eloquent\ModelNotFoundException
    {
        return (new \Illuminate\Database\Eloquent\ModelNotFoundException)->setModel(Product::class, $id);
    }

    private function gstLockDocuments(int $productId, ?int $clientId, ?array $documents = null): array
    {
        $docs = $documents ?? $this->issuedDocumentCodes($productId, $clientId);

        return array_values(array_filter([
            $docs['po']->first(),
            $docs['pi']->first(),
            $docs['spi']->first(),
        ]));
    }

    private function gstChangeDenial(Product $product, array $data, ?int $clientId): ?string
    {
        if (!array_key_exists('gst_id', $data)) {
            return null;
        }
        $incoming = ($data['gst_id'] === null || $data['gst_id'] === '') ? null : (int) $data['gst_id'];
        $current  = $product->gst_id === null ? null : (int) $product->gst_id;
        if ($incoming === $current) {
            return null;
        }

        $docs = $this->gstLockDocuments($product->id, $clientId);
        if (!empty($docs)) {
            return 'GST % cannot be changed — this product is already used in '
                . implode(' and ', $docs)
                . '. The tax on that document was calculated from the current rate.';
        }

        $suppliers = $this->gstLockSuppliersQuery($product->id)
            ->pluck('vendor_name')
            ->filter()
            ->values();
        if ($suppliers->isNotEmpty()) {
            $named = $suppliers->take(2)->implode(', ')
                . ($suppliers->count() > 2 ? ' and ' . ($suppliers->count() - 2) . ' more' : '');

            return "GST % cannot be changed — {$named} " . ($suppliers->count() === 1 ? 'is' : 'are')
                . ' mapped to this product at the current rate. Unmap '
                . ($suppliers->count() === 1 ? 'it' : 'them') . ' first.';
        }

        return null;
    }

    // Price fields hidden from Purchase. gst_id / gst_percentage are NOT here:
    // Purchase maps the GST and must see it round-trip (it drives the supplier
    // GST calc) — only the money (price, amount, total, markup) stays hidden.
    private const SELLING_FIELDS = ['base_price', 'gst_amount', 'total_price', 'mark_bottom'];

    /**
     * $prefetched: the results of departmentQueries() when they were read in a RoundTrip.
     */
    private function departmentHiddenGroups(Request $request, ?array $prefetched = null): array
    {
        $hide = ['selling' => false, 'vendor' => false];
        $query = $this->departmentQueries($request);
        if (!$query) {
            return $hide;
        }

        $rows = $prefetched['department'] ?? RoundTrip::get($query)['department'];
        $deptName = strtolower(trim((string) ($rows->first()->name ?? null)));
        if ($deptName === 'purchase') {
            $hide['selling'] = true;
        } elseif ($deptName === 'sales') {
            $hide['vendor'] = true;
        }
        return $hide;
    }

    /**
     * The employee's department name as ONE query (was: the employee's department_id,
     * then that department's name). No employee row / no department → no row → nothing hidden.
     */
    private function departmentQueries(Request $request): array
    {
        $user = $request->user();
        if (!$user || ($user->user_type ?? null) !== 'employee') {
            return [];
        }

        $deptId = \App\Models\Employee::where('user_id', $user->id)->select('department_id')->limit(1)->toBase();

        return [
            'department' => \App\Models\Masters\Departments::query()
                ->where('id', '=', $deptId)
                ->select('name')
                ->limit(1)
                ->toBase(),
        ];
    }

    private function maskProductArray(array $payload, array $hide): array
    {
        if ($hide['selling']) {
            foreach (self::SELLING_FIELDS as $field) {
                if (\array_key_exists($field, $payload)) {
                    $payload[$field] = null;
                }
            }
            // gst_percentage stays: Purchase maps the GST and needs the rate back.
        }
        if ($hide['vendor']) {
            if (\array_key_exists('vendor_maps', $payload)) {
                $payload['vendor_count'] = \count($payload['vendor_maps']);
                $payload['vendor_maps'] = [];
            }
        }
        return $payload;
    }

    private function maxProductCodeNumber(?int $clientId, ?int $branchId): int
    {
        $q = Product::withTrashed();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        $max = 0;
        foreach ($q->pluck('product_code') as $code) {
            if ($code && preg_match('/(\d+)$/', (string) $code, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }
        return $max;
    }

    private function nextProductCode(?int $clientId, ?int $branchId): string
    {
        return 'P-' . str_pad((string) ($this->maxProductCodeNumber($clientId, $branchId) + 1), 3, '0', STR_PAD_LEFT);
    }

    public function index(Request $request)
    {
        $lite = $request->boolean('lite');

        $query = Product::query()->with(
            $lite
                ? [
                    'hsn',
                    'segment',
                    'gstPercentage',
                ]
                : [
                    'segment',
                    'hazClass',
                    'uom',
                    'hsn',
                    'condition',
                    'packagingMaterial',
                    'gstPercentage',
                    'vendorMaps:id,product_id,vendor_name',
                    'qcRecords:id,product_id',
                    'creator:id,name',
                ]
        );

        $query = $this->applyScope($query, $request, true);

        $query = $this->applyListFilters($query, $request);

        // Both tab counts in one query; the tab's own count is also the paginator total
        // (same filters + the tab's has / doesntHave), so no separate count(*) for paginate.
        $counts = $lite ? null : $this->supplierCounts($query);
        $mappedCount = $counts['mapped'] ?? 0;
        $zeroCount   = $counts['zero'] ?? 0;

        $total = $counts === null ? null : match (strtolower((string) $request->query('supplier', ''))) {
            'mapped' => $mappedCount,
            'zero'   => $zeroCount,
            default  => $mappedCount + $zeroCount,
        };

        $query = $this->applySupplierTab($query, $request);

        match ($request->query('sort')) {
            'price-asc'  => $query->orderBy('total_price'),
            'price-desc' => $query->orderByDesc('total_price'),
            default      => $query->orderByDesc('id'),
        };

        $perPage = max(1, min((int) $request->query('per_page', 24), 200));

        // Relations (and the department lookup) are read afterwards in one round trip.
        $eagerLoads = $query->getEagerLoads();
        $products = $query->setEagerLoads([])->paginate($perPage, ['*'], 'page', null, $total);

        $extra = RoundTrip::load($products->items(), $eagerLoads, $this->departmentQueries($request));
        $hide = $this->departmentHiddenGroups($request, $extra);
        if ($hide['selling'] || $hide['vendor']) {
            $products->setCollection(
                $products->getCollection()->map(fn($p) => $this->maskProductArray($p->toArray(), $hide))
            );
        }

        return response()->json($products->toArray() + [
            'counts' => ['active' => $mappedCount, 'inactive' => $zeroCount],
        ]);
    }

    /**
     * Products with / without a supplier map under the query's scope and filters — the
     * same rows as ->has('vendorMaps')->count() / ->doesntHave('vendorMaps')->count().
     */
    private function supplierCounts($query): array
    {
        // The mapped product ids once, hash-joined (an EXISTS per product, twice, was ~150 ms at 20,000).
        $row = (clone $query)->toBase()->reorder()
            ->leftJoinSub(DB::table('product_vendor_maps')->select('product_id')->distinct(), '__pm', '__pm.product_id', '=', 'products.id')
            ->selectRaw('count(__pm.product_id) as mapped, count(*) - count(__pm.product_id) as zero')
            ->first();

        return ['mapped' => (int) $row->mapped, 'zero' => (int) $row->zero];
    }

    public function show(Request $request, int $id)
    {
        $query = $this->applyScope(Product::query(), $request)
            ->with([
                'segment',
                'hazClass',
                'uom',
                'hsn',
                'condition',
                'packagingMaterial',
                'gstPercentage',
                'qcRecords',
                'vendorMaps',
                'vendorMaps.vendor:id,vendor_code,supplier_category',
            ]);
        $eagerLoads = $query->getEagerLoads();
        $product = $query->setEagerLoads([])->findOrFail($id);

        // All relations (+ the department lookup) in one round trip, vendorMaps.vendor in a second.
        $extra = RoundTrip::load([$product], $eagerLoads, $this->departmentQueries($request));

        $segmentUploads = $this->safeDelegate(function () use ($request, $id) {
            $request->query->set('category', 'qc');
            return (new SegmentDocUploadController())->index($request, 'product', $id);
        });

        $payload = $this->maskProductArray($product->toArray(), $this->departmentHiddenGroups($request, $extra));
        $payload['segment_uploads'] = $segmentUploads ?: ['data' => [], 'by_category' => [], 'count' => 0];

        return response()->json($payload);
    }

    private function safeDelegate(\Closure $call): ?array
    {
        try {
            $res = $call();
            $decoded = json_decode($res->getContent(), true);
            return is_array($decoded) ? $decoded : null;
        } catch (\Throwable $e) {
            \Log::warning('ProductController::show safeDelegate failed: ' . $e->getMessage());
            return null;
        }
    }

    public function storeCore(Request $request)
    {
        foreach (['description', 'confidential_info'] as $textField) {
            $value = $request->input($textField);
            if (is_string($value)) {
                $request->merge([$textField => str_replace(["\r\n", "\r"], "\n", $value)]);
            }
        }

        $data = $request->validate([
            'id'                    => 'nullable|integer|exists:products,id',
            'name'                  => 'required|string|max:100',
            'generic_name'          => 'nullable|string|max:255',
            'description'           => 'nullable|string|max:10000',
            'brand'                 => 'nullable|string|max:255',
            'segment_id'            => 'nullable|integer',
            'haz_type'              => 'nullable|string|max:20',
            'haz_class_id'          => 'nullable|integer',
            'uom_id'                => 'nullable|integer',
            'hsn_id'                => 'nullable|integer',
            'condition_id'          => 'nullable|integer',
            'packaging_material_id' => 'nullable|integer',
            'confidential_info'     => 'nullable|string|max:2000',
            'cold_chain'            => 'nullable|boolean',
            'cold_chain_temp_min'   => 'nullable|required_if_accepted:cold_chain|numeric|between:-100,100',
            'cold_chain_temp_max'   => 'nullable|required_if_accepted:cold_chain|numeric|between:-100,100|gte:cold_chain_temp_min',
            'gst_id'                => 'nullable|integer',

            // Product Inventory Details (shelf life) — all optional, in days.
            'expires_after_days'    => 'nullable|integer|min:1|max:36500',
            'best_before_days'      => 'nullable|integer|min:0|max:36500',
            'scrap_alert_days'      => 'nullable|integer|min:0|max:36500',
            'send_alert_days'       => 'nullable|integer|min:0|max:36500',

            // Product Images — ONE list. Each item is either an image the product
            // already has (path) or a new upload (file); exactly one may be flagged
            // is_primary (none flagged → the first one is primary). Order is kept.
            'images'                => [$request->filled('id') ? 'sometimes' : 'required', 'array', 'min:1', 'max:' . Product::MAX_IMAGES],
            'images.*'              => 'array',
            'images.*.path'         => 'nullable|string|max:500|required_without:images.*.file',
            'images.*.file'         => 'nullable|file|mimes:jpg,jpeg,png,webp|max:2048|required_without:images.*.path',
            'images.*.is_primary'   => 'nullable|in:0,1,true,false',

            'product_attachment'      => 'nullable|string|max:500',
            'product_attachment_file' => 'nullable|file|mimes:pdf,doc,docx,xls,xlsx,jpg,jpeg,png,gif,webp|max:10240',
        ], [
            'images.required' => 'Add at least one product image.',
            'images.min'      => 'Add at least one product image.',
            'images.max'      => 'You can add up to ' . Product::MAX_IMAGES . ' product images.',
            'images.*.file.mimes' => 'Product images must be PNG, JPG or WEBP.',
            'images.*.file.max'   => 'Each product image must be 2 MB or smaller.',
        ]);

        if (!isset($data['id']) && empty($data['gst_id'])) {
            $msg = 'GST is mandatory. Select a GST rate from the GST Master before saving the product.';
            return response()->json(['message' => $msg, 'errors' => ['gst_id' => [$msg]]], 422);
        }

        $product = isset($data['id'])
            ? $this->applyScope(Product::query(), $request)->findOrFail($data['id'])
            : new Product();

        // Shelf-life rule runs on the final values: a field not sent keeps its saved value.
        $shelf = [];
        foreach (['expires_after_days', 'best_before_days', 'scrap_alert_days', 'send_alert_days'] as $f) {
            $shelf[$f] = array_key_exists($f, $data) ? $data[$f] : $product->{$f};
        }
        if ($shelfErrors = Product::shelfLifeErrors($shelf)) {
            return response()->json([
                'message' => reset($shelfErrors),
                'errors'  => array_map(fn ($m) => [$m], $shelfErrors),
            ], 422);
        }

        $imagePlan = null;
        if (array_key_exists('images', $data)) {
            $imagePlan = $this->planImages($product, $data['images']);
            if (is_string($imagePlan)) {
                return response()->json(['message' => $imagePlan, 'errors' => ['images' => [$imagePlan]]], 422);
            }
        }
        if ($product->exists) {
            $denial = $this->editDenial($request->user(), $product, 'edit');
            if ($denial) return response()->json(['message' => $denial], 403);

            if ($gstDenial = $this->gstChangeDenial($product, $data, $request->user()?->client_id)) {
                return response()->json([
                    'message' => $gstDenial,
                    'errors'  => ['gst_id' => [$gstDenial]],
                ], 422);
            }
        }
        $ownership = $this->ownershipFor($request);

        if (!$product->exists) {
            $product->fill($ownership);
            $product->product_code = $this->nextProductCode($ownership['client_id'], $ownership['branch_id']);
            $product->status = 'draft';
        }

        if (array_key_exists('cold_chain', $data) && !$data['cold_chain']) {
            $data['cold_chain'] = false;
            $data['cold_chain_temp_min'] = null;
            $data['cold_chain_temp_max'] = null;
        }

        $product->fill(
            collect($data)
                ->except(['id', 'images', 'product_attachment', 'product_attachment_file'])
                ->toArray()
        );

        $removedImages = [];
        if ($imagePlan !== null) {
            $stored = [];
            foreach ($imagePlan['items'] as $item) {
                $stored[] = $item['file']
                    ? $this->storeFileWithName($item['file'], 'products/images')
                    : $item['path'];
            }
            $product->primary_image    = $stored[$imagePlan['primary']];
            $product->secondary_images = array_values(array_diff_key($stored, [$imagePlan['primary'] => true]));
            $removedImages             = array_values(array_diff($imagePlan['previous'], $stored));
        }

        if ($request->hasFile('product_attachment_file')) {
            if ($product->product_attachment && !str_starts_with((string) $product->product_attachment, 'blob:')) {
                Storage::disk('public')->delete($this->relativePath($product->product_attachment));
            }
            $product->product_attachment = $this->storeFileWithName($request->file('product_attachment_file'), 'products/attachments');
        } elseif ($request->has('product_attachment')) {
            $newPath = $data['product_attachment'] ?: null;
            if ($newPath !== null && str_starts_with($newPath, 'blob:')) {
                $newPath = null;
            }
            if (
                $product->product_attachment && $product->product_attachment !== $newPath
                && !str_starts_with((string) $product->product_attachment, 'blob:')
            ) {
                Storage::disk('public')->delete($this->relativePath($product->product_attachment));
            }
            $product->product_attachment = $newPath;
        }

        $product->step_completed = max((int)($product->step_completed ?? 0), 1);

        $product->save();

        // Files dropped from Product Images are removed only once the save went through.
        foreach ($removedImages as $old) {
            Storage::disk('public')->delete($this->relativePath($old));
        }

        return response()->json(
            $this->maskProductArray($product->fresh()->toArray(), $this->departmentHiddenGroups($request))
        );
    }

    /**
     * Resolve the submitted Product Images list against what the product has now.
     * Returns ['items' => [['path'|'file']], 'primary' => index, 'previous' => [paths]]
     * or an error message. A kept "path" must be one of the product's own images —
     * a client can't point the product at (or later delete) any other stored file.
     */
    private function planImages(Product $product, array $images): array|string
    {
        $previous = array_column($product->exists ? $product->images : [], 'path');

        $items   = [];
        $primary = [];
        foreach (array_values($images) as $i => $img) {
            $file = $img['file'] ?? null;
            $path = $file ? null : trim((string) ($img['path'] ?? ''));

            if (!$file) {
                if (!in_array($path, $previous, true)) {
                    return 'Image ' . ($i + 1) . ' is not one of this product\'s images — upload it as a new file.';
                }
                if (in_array($path, array_column($items, 'path'), true)) {
                    return 'Image ' . ($i + 1) . ' is listed twice.';
                }
            }
            if (filter_var($img['is_primary'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
                $primary[] = $i;
            }
            $items[] = ['file' => $file, 'path' => $path];
        }

        if (count($primary) > 1) {
            return 'Only one product image can be the primary image.';
        }

        return ['items' => $items, 'primary' => $primary[0] ?? 0, 'previous' => $previous];
    }

    private function relativePath(string $stored): string
    {
        if (preg_match('#^https?://#i', $stored)) {
            $path = parse_url($stored, PHP_URL_PATH) ?: '';
            $stored = ltrim($path, '/');
        }
        $stored = ltrim($stored, '/');
        if (str_starts_with($stored, 'storage/')) {
            $stored = substr($stored, strlen('storage/'));
        }
        return $stored;
    }

    private function storeFileWithName($file, string $dir): string
    {
        $ext = $file->getClientOriginalExtension() ?: 'bin';
        $original = pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME);
        $safe = preg_replace('/[^A-Za-z0-9 ._-]/', '_', (string) $original);
        $safe = trim((string) $safe);
        if ($safe === '') {
            $safe = 'file';
        }
        $name = bin2hex(random_bytes(4)) . '__' . $safe . '.' . $ext;
        return $file->storeAs($dir, $name, 'public');
    }

    public function storeSales(Request $request, int $id)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'base_price'  => 'nullable|numeric|min:0',
            'gst_id'      => 'nullable|integer',
            'gst_amount'  => 'nullable|numeric|min:0',
            'total_price' => 'nullable|numeric|min:0',
            'mark_bottom' => 'nullable|string|max:30',
        ]);

        if ($denial = $this->gstChangeDenial($product, $data, $request->user()?->client_id)) {
            return response()->json([
                'message' => $denial,
                'errors'  => ['gst_id' => [$denial]],
            ], 422);
        }

        $product->fill($data);
        $product->step_completed = max((int)$product->step_completed, 2);
        if ($product->status === 'draft') {
            $product->status = 'inactive';
        }
        $product->save();

        $gstPct = (float) (optional(GstPercentage::find($product->gst_id))->percentage ?? 0);
        DB::transaction(function () use ($product, $gstPct) {
            foreach ($product->vendorMaps()->get() as $map) {
                $price  = (float) ($map->purchase_price ?? 0);
                $gstAmt = round($price * $gstPct / 100, 2);
                $total  = round($price + $gstAmt, 2);
                $map->gst_percentage = $gstPct;
                $map->gst_amount     = $gstAmt;
                $map->total_amount   = $total;
                $map->save();

                if ($map->vendor_id) {
                    \App\Models\VendorProductMapping::where('vendor_id', $map->vendor_id)
                        ->where('product_id', $map->product_id)
                        ->update([
                            'gst_percentage' => $gstPct,
                            'gst_amount'     => $gstAmt,
                            'total_amount'   => $total,
                        ]);
                }
            }
        });

        return response()->json(
            $this->maskProductArray(
                $product->fresh(['vendorMaps', 'vendorMaps.vendor:id,vendor_code,supplier_category'])->toArray(),
                $this->departmentHiddenGroups($request)
            )
        );
    }

    public function storeQuality(Request $request, int $id)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'net_weight'                  => 'nullable|numeric|min:0',
            'gross_weight'                => 'nullable|numeric|min:0',
            'length_cm'                   => 'nullable|numeric|min:0',
            'width_cm'                    => 'nullable|numeric|min:0',
            'height_cm'                   => 'nullable|numeric|min:0',
            'batch_no'                    => 'nullable|string|max:100',
            'serial_no'                   => 'nullable|string|max:100',
            'cat_no'                      => 'nullable|string|max:100',
            'lot_no'                      => 'nullable|string|max:100',
            'qc_records'                  => 'nullable|array',
            'qc_records.*.qc_name'        => 'required_with:qc_records|string|max:100',
            'qc_records.*.qc_purpose'     => 'nullable|string|max:255',
            'qc_records.*.issued_by'      => 'nullable|string|max:255',
            'qc_records.*.qa_testing_parameter' => 'nullable|string',
            'qc_records.*.min_acceptance_criteria' => 'nullable|string',
            'qc_records.*.attachment_path' => 'nullable|string|max:500',
            'qc_records.*.attachment_file' => 'nullable|file|mimes:jpg,jpeg,png,pdf|max:10240',
        ]);

        DB::transaction(function () use ($product, $data, $request) {
            $product->fill(collect($data)->except('qc_records')->toArray());

            $product->step_completed = max((int)$product->step_completed, 3);
            if ($product->status === 'draft') {
                $product->status = 'inactive';
            }
            $product->save();

            $product->qcRecords()->delete();
            foreach ($data['qc_records'] ?? [] as $idx => $qc) {
                $row = collect($qc)->except(['attachment_file'])->toArray();

                $clientPath = $row['attachment_path'] ?? null;
                if ($clientPath !== null && $clientPath !== '' && !str_starts_with((string) $clientPath, 'products/qc/')) {
                    $row['attachment_path'] = null;
                }

                $uploaded = $request->file("qc_records.{$idx}.attachment_file");
                if ($uploaded) {
                    $row['attachment_path'] = $this->storeFileWithName($uploaded, 'products/qc');
                }
                $product->qcRecords()->create($row);
            }
        });

        return response()->json(
            $this->maskProductArray($product->fresh(['qcRecords'])->toArray(), $this->departmentHiddenGroups($request))
        );
    }

    public function usage(Request $request, int $id)
    {
        $clientId = $request->user()->client_id;

        // The visibility check and every list below in one round trip; all of them only
        // need the product id, and nothing is returned unless the product is visible.
        $read = RoundTrip::get([
            'product' => $this->visibleProductQuery($request, $id),
            'leads'   => LeadProduct::query()
                ->where('lead_products.product_id', $id)
                ->where('lead_products.client_id', $clientId)
                ->join('leads', 'leads.id', '=', 'lead_products.lead_id')
                ->whereNull('leads.deleted_at')
                ->leftJoin('customers', 'customers.id', '=', 'leads.customer_id')
                ->distinct()
                ->orderBy('leads.opp_code')
                ->select([
                    'leads.id as lead_id',
                    'leads.opp_code',
                    'leads.sender_company',
                    'leads.customer_id',
                    'customers.company_name as customer_name',
                ])
                ->toBase(),
            'suppliers' => $this->gstLockSuppliersQuery($id),
        ] + $this->issuedDocumentQueries($id, $clientId));

        if ($read['product']->isEmpty()) {
            throw $this->productNotFound($id);
        }
        $rows = $read['leads'];

        $leads = $rows->map(fn($r) => [
            'lead_id'       => (int) $r->lead_id,
            'opp_code'      => $r->opp_code,
            'has_customer'  => $r->customer_id !== null,
            'customer_name' => $r->customer_name ?: $r->sender_company,
        ])->values();

        $docs         = $this->issuedDocumentCodes($id, $clientId, $read);
        $poCodes      = $docs['po'];
        $piCodes      = $docs['pi'];
        $spiCodes     = $docs['spi'];
        $gstLockCodes = $this->gstLockDocuments($id, $clientId, $docs);

        $gstLockSuppliers = $read['suppliers']->pluck('vendor_name')->filter()->values();

        return response()->json([
            'status' => true,
            'data'   => [
                'leads'          => $leads,
                'lead_count'     => $leads->count(),
                'blocking_leads' => $leads->where('has_customer', true)->values(),
                'po_codes'         => $poCodes,
                'pi_codes'         => $piCodes,
                'spi_codes'        => $spiCodes,
                'latest_po_code'   => $poCodes->first(),
                'latest_pi_code'   => $piCodes->first(),
                'latest_spi_code'  => $spiCodes->first(),
                'in_po_or_spi'   => $poCodes->isNotEmpty() || $spiCodes->isNotEmpty(),
                'segment_locked' => $leads->contains('has_customer', true)
                    || $poCodes->isNotEmpty() || $spiCodes->isNotEmpty(),

                'gst_lock_codes' => $gstLockCodes,
                'gst_lock_suppliers' => $gstLockSuppliers,
                'gst_locked'     => !empty($gstLockCodes) || $gstLockSuppliers->isNotEmpty(),
            ],
        ]);
    }

    public function vendorMaps(Request $request, int $id)
    {
        // Visibility check, maps and department lookup in one round trip.
        $read = RoundTrip::get([
            'product' => $this->visibleProductQuery($request, $id),
            'maps'    => ProductVendorMap::where('product_id', $id)->orderBy('id'),
        ] + $this->departmentQueries($request));

        if ($read['product']->isEmpty()) {
            throw $this->productNotFound($id);
        }

        if ($this->departmentHiddenGroups($request, $read)['vendor']) {
            return response()->json(['status' => true, 'data' => [], 'count' => 0]);
        }

        $maps = $read['maps'];
        return response()->json([
            'status' => true,
            'data'   => $maps,
            'count'  => $maps->count(),
        ]);
    }

    public function updateVendorMapPrice(Request $request, int $id, int $mapId)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $map = ProductVendorMap::where('product_id', $product->id)->findOrFail($mapId);

        $data = $request->validate([
            'purchase_price' => 'required|numeric|min:0',
        ]);

        $price = round((float) $data['purchase_price'], 2);
        $intl  = $map->origin === \App\Support\SupplierPricing::INTERNATIONAL;

        $gstPct = $intl ? 0.0 : (float) ($map->gst_percentage ?? 0);
        $gstAmt = $intl ? 0.0 : round($price * $gstPct / 100, 2);
        $total  = round($price + $gstAmt, 2);
        $rate   = (float) ($map->exchange_rate ?? 0);
        $inr    = $intl && $rate > 0 ? round($price * $rate, 2) : null;

        DB::transaction(function () use ($map, $price, $gstAmt, $total, $inr) {
            $map->purchase_price = $price;
            $map->gst_amount     = $gstAmt;
            $map->total_amount   = $total;
            $map->inr_amount     = $inr;
            $map->save();

            if ($map->vendor_id) {
                \App\Models\VendorProductMapping::where('vendor_id', $map->vendor_id)
                    ->where('product_id', $map->product_id)
                    ->update([
                        'purchase_price' => $price,
                        'gst_amount'     => $gstAmt,
                        'total_amount'   => $total,
                        'inr_amount'     => $inr,
                    ]);
            }
        });

        return response()->json(
            $this->maskProductArray(
                $product->fresh(['vendorMaps', 'vendorMaps.vendor:id,vendor_code,supplier_category', 'qcRecords'])->toArray(),
                $this->departmentHiddenGroups($request)
            )
        );
    }

    public function destroyVendorMap(Request $request, int $id, int $mapId)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $map = ProductVendorMap::where('product_id', $product->id)->findOrFail($mapId);

        DB::transaction(function () use ($map) {
            if ($map->vendor_id) {
                \App\Models\VendorProductMapping::where('vendor_id', $map->vendor_id)
                    ->where('product_id', $map->product_id)
                    ->delete();
            }
            $map->delete();
        });

        return response()->json(
            $this->maskProductArray(
                $product->fresh(['vendorMaps', 'vendorMaps.vendor:id,vendor_code,supplier_category', 'qcRecords'])->toArray(),
                $this->departmentHiddenGroups($request)
            )
        );
    }

    public function storeVendors(Request $request, int $id)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'vendors'                    => 'present|array',
            'vendors.*.vendor_id'        => 'nullable|integer|exists:vendors,id',
            'vendors.*.vendor_code'      => 'nullable|string|max:50',
            'vendors.*.vendor_name'      => 'required|string|max:255',
            'vendors.*.vendor_website'   => 'nullable|string|max:255',
            'vendors.*.contact_person'   => 'nullable|string|max:255',
            'vendors.*.contact_no'       => 'nullable|string|max:50',
            'vendors.*.email'            => 'nullable|email|max:255',
            'vendors.*.designation'      => 'nullable|string|max:100',
            'vendors.*.attachment_path'  => 'nullable|string|max:500',
            'vendors.*.origin'           => ['nullable', \Illuminate\Validation\Rule::in(\App\Support\SupplierPricing::ORIGINS)],
            'vendors.*.currency'         => 'nullable|string|size:3|alpha',
            'vendors.*.exchange_rate'    => 'nullable|numeric|gt:0|max:'.\App\Support\SupplierPricing::MAX_RATE,
            'vendors.*.purchase_price'   => 'nullable|numeric|min:0',
            'vendors.*.gst_percentage'   => 'nullable|numeric|min:0',
            'vendors.*.gst_amount'       => 'nullable|numeric|min:0',
            'vendors.*.total_amount'     => 'nullable|numeric|min:0',
            'vendors.*.map_date'         => 'nullable|date',
            'vendors.*.remarks'          => 'nullable|string',
        ]);

        if ($product->segment_id) {
            $prodSeg   = (int) $product->segment_id;
            $vendorIds = array_values(array_filter(array_map(fn($v) => $v['vendor_id'] ?? null, $data['vendors'])));
            if ($vendorIds) {
                $mismatches = [];
                foreach (Vendor::with('segments:id')->whereIn('id', $vendorIds)->get(['id', 'company_name', 'segment_id']) as $ven) {
                    $segs = array_values(array_unique(array_filter(array_merge(
                        [$ven->segment_id ? (int) $ven->segment_id : null],
                        $ven->segments->pluck('id')->map(fn($x) => (int) $x)->all(),
                    ))));
                    if (!in_array($prodSeg, $segs, true)) {
                        $mismatches[] = $ven->company_name ?: ('Vendor #' . $ven->id);
                    }
                }
                if (!empty($mismatches)) {
                    $segName = optional(Segments::find($prodSeg))->name;
                    return response()->json([
                        'status'  => false,
                        'message' => 'Segment mismatch: ' . implode(', ', $mismatches)
                            . ' ' . (count($mismatches) > 1 ? 'do' : 'does') . ' not deal in the product\'s segment'
                            . ($segName ? ' "' . $segName . '"' : '') . '. Only a supplier in the same segment can be mapped.',
                    ], 422);
                }
            }
        }

        $gstPct = (float) (optional(GstPercentage::find($product->gst_id))->percentage ?? 0);

        DB::transaction(function () use ($product, $data, $request, $gstPct) {
            $userId = $request->user()?->id;

            $product->vendorMaps()->delete();

            $nowMappedVendorIds = [];

            foreach ($data['vendors'] as $v) {
                $price = (float) ($v['purchase_price'] ?? 0);

                if (($v['origin'] ?? null) === \App\Support\SupplierPricing::INTERNATIONAL) {
                    $amounts = \App\Support\SupplierPricing::international(
                        $price,
                        (string) ($v['currency'] ?? 'USD'),
                        (float) ($v['exchange_rate'] ?? 0),
                    );
                    \App\Support\SupplierPricing::assertFits($amounts, 'vendors.');
                    $v['origin']         = $amounts['origin'];
                    $v['currency_code']  = $amounts['currency_code'];
                    $v['exchange_rate']  = $amounts['exchange_rate'];
                    $v['inr_amount']     = $amounts['inr_amount'];
                    $v['gst_percentage'] = 0;
                    $v['gst_amount']     = 0;
                    $v['total_amount']   = $amounts['total_amount'];
                } else {
                    $v['origin']         = \App\Support\SupplierPricing::DOMESTIC;
                    $v['currency_code']  = null;
                    $v['exchange_rate']  = null;
                    $v['inr_amount']     = null;
                    $v['gst_percentage'] = $gstPct;
                    $v['gst_amount']     = round($price * $gstPct / 100, 2);
                    $v['total_amount']   = round($price + $v['gst_amount'], 2);
                }
                unset($v['currency']);

                $product->vendorMaps()->create($v);

                $vendorId = $v['vendor_id'] ?? null;
                if (!$vendorId) continue;
                $nowMappedVendorIds[] = (int) $vendorId;

                \App\Models\VendorProductMapping::updateOrCreate(
                    ['vendor_id' => $vendorId, 'product_id' => $product->id],
                    [
                        'origin'         => $v['origin']         ?? null,
                        'currency_code'  => $v['currency_code']  ?? null,
                        'exchange_rate'  => $v['exchange_rate']  ?? null,
                        'inr_amount'     => $v['inr_amount']     ?? null,
                        'purchase_price' => $v['purchase_price'] ?? 0,
                        'gst_percentage' => $v['gst_percentage'] ?? 0,
                        'gst_amount'     => $v['gst_amount']     ?? 0,
                        'total_amount'   => $v['total_amount']   ?? ($v['purchase_price'] ?? 0),
                        'created_by'     => $userId,
                    ]
                );

                $vendor = \App\Models\Vendor::find($vendorId);
                if ($vendor) {
                    $vendor->step_completed = max((int) $vendor->step_completed, 4);
                    if ($vendor->status !== 'active') {
                        $vendor->status = 'active';
                    }
                    $vendor->save();
                }
            }

            \App\Models\VendorProductMapping::where('product_id', $product->id)
                ->when(!empty($nowMappedVendorIds), fn($q) => $q->whereNotIn('vendor_id', $nowMappedVendorIds))
                ->delete();

            if (empty($data['vendors'])) {
                $product->status = 'inactive';
            } else {
                $product->step_completed = 4;
                $product->status = 'active';
            }
            $product->save();
        });

        return response()->json(
            $this->maskProductArray($product->fresh(['vendorMaps', 'qcRecords'])->toArray(), $this->departmentHiddenGroups($request))
        );
    }

    public function destroy(Request $request, int $id)
    {
        $product = $this->applyScope(Product::query(), $request)->findOrFail($id);
        if ($denial = $this->editDenial($request->user(), $product, 'delete')) {
            return response()->json(['message' => $denial], 403);
        }
        $product->delete();
        return response()->json(['deleted' => true]);
    }

    public function stats(Request $request)
    {
        $query = $this->applyScope(Product::query(), $request, true);
        $query = $this->applyListFilters($query, $request);

        ['mapped' => $mapped, 'zero' => $zero] = $this->supplierCounts($query);

        return response()->json([
            'active'   => $mapped,
            'inactive' => $zero,
            'total'    => $mapped + $zero,
        ]);
    }

    /**
     * Product Owner filter options — the users who created the products this user
     * can see (same scope as the list), with how many products each one owns.
     * Pass the ids back to GET /products as owner[]=<id>.
     */
    public function owners(Request $request)
    {
        $counts = $this->applyScope(Product::query(), $request, true)
            ->whereNotNull('created_by')
            ->selectRaw('created_by, COUNT(*) AS product_count')
            ->groupBy('created_by')
            ->pluck('product_count', 'created_by');

        if ($counts->isEmpty()) {
            return response()->json(['data' => []]);
        }

        $rows = User::query()
            ->whereIn('id', $counts->keys())
            ->with('branch:id,name')
            ->orderBy('name')
            ->get(['id', 'name', 'branch_id'])
            ->map(fn($u) => [
                'id'            => $u->id,
                'name'          => $u->name,
                'branch_id'     => $u->branch_id,
                'branch_name'   => $u->branch->name ?? null,
                'product_count' => (int) ($counts[$u->id] ?? 0),
            ])->values();

        return response()->json(['data' => $rows]);
    }

    /**
     * Everything the product filter drawer needs in one call: each facet's values
     * (in the exact form GET /products expects them) with product counts, plus the
     * quick-filter counts. Counts are over the products this user can see.
     */
    public function filterOptions(Request $request)
    {
        $base = fn() => $this->applyScope(Product::query(), $request, true);

        $facets = [
            // query param => [products column, master model, master column]
            'segment'   => ['segment_id', Segments::class, 'name'],
            'hsn'       => ['hsn_id', HsnCodes::class, 'hsn_code'],
            'haz_class' => ['haz_class_id', HazClass::class, 'name'],
            'condition' => ['condition_id', Conditions::class, 'title'],
            'uom'       => ['uom_id', Uom::class, 'title'],
            'packaging' => ['packaging_material_id', PackagingMaterial::class, 'title'],
            'gst_rate'  => ['gst_id', GstPercentage::class, 'percentage'],
        ];

        $cut = fn(int $days) => now()->subDays($days - 1)->toDateString();
        $monthStart = now()->startOfMonth();

        // Everything in ONE round trip: every count as COUNT(*) FILTER over the same scoped
        // products, and per facet the grouped counts plus the master rows they point to
        // (the masters are read for the ids used by these products — the same rows the
        // former whereIn(id, <grouped keys>) read).
        $queries = [
            'totals' => $base()->toBase()->selectRaw(
                'count(*) as total,'
                . ' count(*) filter (where "haz_type"::text ilike ? and "haz_type"::text not ilike ?) as haz,'
                . ' count(*) filter (where "created_at" >= ?) as this_month,'
                . ' count(*) filter (where "created_at"::date >= ?) as last_7,'
                . ' count(*) filter (where "created_at"::date >= ?) as last_30,'
                . ' count(*) filter (where "created_at"::date >= ?) as last_90,'
                . ' count(*) filter (where "created_at"::date < ?) as older,'
                . ' count(*) filter (where "cold_chain" = ?) as cold_chain',
                ['haz%', '%non%', $monthStart, $cut(7), $cut(30), $cut(90), $cut(90), true]
            ),
        ];
        foreach ($facets as $param => [$fk, $model, $col]) {
            $queries["{$param}:counts"] = $base()->whereNotNull($fk)
                ->selectRaw("{$fk} AS k, COUNT(*) AS c")->groupBy($fk)->toBase();
            // Joined to the products' distinct ids (read once): an IN (sub-select) could be planned
            // as one scan of the products per master row (~150 ms for segments at 20,000 products).
            $mt = (new $model)->getTable();
            $queries["{$param}:masters"] = $model::query()
                ->joinSub($base()->whereNotNull($fk)->distinct()->select($fk)->toBase(), '__used', "__used.{$fk}", '=', "{$mt}.id")
                ->select(["{$mt}.id", "{$mt}.{$col}"]);
        }
        $read = RoundTrip::get($queries);

        $facet = function (string $param, string $col) use ($read) {
            $counts = $read["{$param}:counts"]->pluck('c', 'k');
            if ($counts->isEmpty()) return [];

            $out = [];
            foreach ($read["{$param}:masters"] as $m) {
                $value = $col === 'percentage'
                    ? rtrim(rtrim(number_format((float) $m->{$col}, 2, '.', ''), '0'), '.') ?: '0'
                    : trim((string) $m->{$col});
                if ($value === '') continue;
                $out[$value] = ($out[$value] ?? 0) + (int) $counts[$m->id];
            }
            ksort($out, SORT_NATURAL | SORT_FLAG_CASE);
            return collect($out)->map(fn($c, $v) => ['value' => (string) $v, 'count' => $c])->values();
        };

        $t = $read['totals']->first();
        $total = (int) $t->total;
        $haz   = (int) $t->haz;

        return response()->json(['data' => [
            // query param => options
            'segment'   => $facet('segment', 'name'),
            'hsn'       => $facet('hsn', 'hsn_code'),
            'haz_class' => $facet('haz_class', 'name'),
            'condition' => $facet('condition', 'title'),
            'uom'       => $facet('uom', 'title'),
            'packaging' => $facet('packaging', 'title'),
            'gst_rate'  => $facet('gst_rate', 'percentage'),
            'haz_type'  => [
                ['value' => 'HAZ',     'label' => 'Hazardous',     'count' => $haz],
                ['value' => 'NON HAZ', 'label' => 'Non Hazardous', 'count' => $total - $haz],
            ],
            'created_bucket' => [
                ['value' => 'this_month', 'label' => 'This month',   'count' => (int) $t->this_month],
                ['value' => 'last_7',     'label' => 'Last 7 days',  'count' => (int) $t->last_7],
                ['value' => 'last_30',    'label' => 'Last 30 days', 'count' => (int) $t->last_30],
                ['value' => 'last_90',    'label' => 'Last 90 days', 'count' => (int) $t->last_90],
                ['value' => 'older',      'label' => 'Older',        'count' => (int) $t->older],
            ],
            // quick filters (boolean query params)
            'quick' => [
                ['param' => 'hazardous_only',   'label' => 'Hazardous only',   'count' => $haz],
                ['param' => 'added_this_month', 'label' => 'Added this month', 'count' => (int) $t->this_month],
                ['param' => 'cold_chain',       'label' => 'Cold chain',       'count' => (int) $t->cold_chain],
            ],
            'total' => $total,
        ]]);
    }

    /* ───────────── Bulk import / export ───────────── */

    public function importTemplate(Request $request)
    {
        $body = (new ProductBulkSheet($request->user()))->template();

        return $this->xlsxDownload($body, 'Product_Import_Template.xlsx');
    }

    /**
     * POST /products/import  (multipart: file, dry_run?, skip_invalid?)
     *  - dry_run=1      → validate only; returns the per-row errors and a preview, saves nothing.
     *  - default        → all-or-nothing: any invalid row → 422 with the errors, nothing saved.
     *  - skip_invalid=1 → saves the valid rows and reports the invalid ones.
     */
    public function import(Request $request)
    {
        $request->validate([
            'file'         => 'required|file|max:' . ProductBulkSheet::MAX_KB . '|extensions:xlsx,csv',
            'dry_run'      => 'nullable|boolean',
            'skip_invalid' => 'nullable|boolean',
        ], [
            'file.extensions' => 'Upload the Excel (.xlsx) template or a .csv file.',
            'file.max'        => 'The file must be ' . (ProductBulkSheet::MAX_KB / 1024) . ' MB or smaller.',
        ]);

        $sheet = new ProductBulkSheet($request->user());
        $file  = $request->file('file');

        try {
            $rows = $sheet->readFile($file->getRealPath(), strtolower($file->getClientOriginalExtension()));
        } catch (\RuntimeException $e) {
            return response()->json(['message' => $e->getMessage(), 'errors' => ['file' => [$e->getMessage()]]], 422);
        }

        if (!$rows) {
            $msg = 'The file has no product rows. Fill the "Products" sheet from row 2.';
            return response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        }
        if (count($rows) > ProductBulkSheet::MAX_ROWS) {
            $msg = 'The file has ' . count($rows) . ' rows. Import up to ' . ProductBulkSheet::MAX_ROWS . ' products at a time.';
            return response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        }
        if ($missing = $sheet->missingColumns($rows)) {
            $msg = 'Required column(s) missing: ' . implode(', ', $missing) . '. Use the downloaded template.';
            return response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        }

        $own = $this->ownershipFor($request);
        $existing = Product::query()
            ->when($own['client_id'] === null, fn($q) => $q->whereNull('client_id'), fn($q) => $q->where('client_id', $own['client_id']))
            ->when($own['branch_id'] === null, fn($q) => $q->whereNull('branch_id'), fn($q) => $q->where('branch_id', $own['branch_id']))
            ->pluck('name')
            ->mapWithKeys(fn($n) => [mb_strtolower(preg_replace('/\s+/', ' ', trim((string) $n))) => true])
            ->all();

        $result = $sheet->validate($rows, $existing);
        $summary = [
            'total'   => count($rows),
            'valid'   => count($result['valid']),
            'invalid' => count($result['errors']),
        ];

        if ($request->boolean('dry_run')) {
            return response()->json([
                'message' => $summary['invalid'] ? "{$summary['invalid']} of {$summary['total']} rows have errors." : "All {$summary['total']} rows are valid.",
                'summary' => $summary,
                'errors'  => $result['errors'],
                'preview' => array_slice(array_map(
                    fn($row, $a) => ['row' => $row, 'name' => $a['name']],
                    array_keys($result['valid']), $result['valid']
                ), 0, 50),
            ]);
        }

        if ($result['errors'] && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => "{$summary['invalid']} of {$summary['total']} rows have errors — nothing was imported. Fix them or import with skip_invalid=1.",
                'summary' => $summary,
                'errors'  => $result['errors'],
            ], 422);
        }

        $gstPct  = [];
        $created = [];
        DB::transaction(function () use ($result, $own, $sheet, &$gstPct, &$created) {
            $next = $this->maxProductCodeNumber($own['client_id'], $own['branch_id']);

            foreach ($result['valid'] as $rowNo => $a) {
                $pct = $gstPct[$a['gst_id']] ??= $sheet->gstPercentFor((int) $a['gst_id']);
                $priced = $a['base_price'] !== null;

                $product = new Product();
                $product->fill($own);
                $product->fill($a + [
                    'gst_amount'  => $priced ? round($a['base_price'] * $pct / 100, 2) : null,
                    'total_price' => $priced ? round($a['base_price'] * (1 + $pct / 100), 2) : null,
                ]);
                $product->product_code   = 'P-' . str_pad((string) ++$next, 3, '0', STR_PAD_LEFT);
                $product->step_completed = $priced ? 2 : 1;
                $product->status         = $priced ? 'inactive' : 'draft';
                $product->save();

                $created[] = ['row' => $rowNo, 'id' => $product->id, 'product_code' => $product->product_code, 'name' => $product->name];
            }
        });

        return response()->json([
            'message'  => count($created) . ' product(s) imported' . ($result['errors'] ? ', ' . count($result['errors']) . ' row(s) skipped.' : '.'),
            'summary'  => $summary + ['imported' => count($created)],
            'imported' => $created,
            'errors'   => $result['errors'],
        ], 201);
    }

    /**
     * GET /products/export?format=xlsx|csv — exports the list exactly as filtered
     * (same query params as GET /products, incl. supplier tab and sort). ids[] limits
     * it to selected rows. Selling prices are blank for departments that can't see them.
     */
    public function export(Request $request)
    {
        $format = $request->query('format', 'xlsx') === 'csv' ? 'csv' : 'xlsx';

        $query = Product::query()
            ->with(['segment', 'hazClass', 'uom', 'hsn', 'condition', 'packagingMaterial', 'gstPercentage', 'creator:id,name'])
            ->withCount('vendorMaps');
        $query = $this->applyScope($query, $request, true);
        $query = $this->applyListFilters($query, $request);
        $query = $this->applySupplierTab($query, $request);

        $ids = array_filter(array_map('intval', (array) $request->query('ids', [])));
        if ($ids) {
            $query->whereIn('id', $ids);
        }

        match ($request->query('sort')) {
            'price-asc'  => $query->orderBy('total_price'),
            'price-desc' => $query->orderByDesc('total_price'),
            default      => $query->orderByDesc('id'),
        };

        $hideSelling = $this->departmentHiddenGroups($request)['selling'];
        $body = (new ProductBulkSheet($request->user()))->exportBody($query->lazy(500), $format, $hideSelling);
        $name = 'Products_' . now()->format('Y-m-d_His') . '.' . $format;

        return $format === 'csv'
            ? response($body, 200, $this->downloadHeaders($name, 'text/csv; charset=UTF-8', $body))
            : $this->xlsxDownload($body, $name);
    }

    private function xlsxDownload(string $body, string $name)
    {
        return response($body, 200, $this->downloadHeaders(
            $name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $body
        ));
    }

    private function downloadHeaders(string $name, string $mime, string $body): array
    {
        return [
            'Content-Type'                  => $mime,
            'Content-Disposition'           => 'attachment; filename="' . $name . '"',
            'Content-Length'                => strlen($body),
            'Cache-Control'                 => 'no-store',
            'Access-Control-Expose-Headers' => 'Content-Disposition',
        ];
    }

    public function masterBundle(Request $request)
    {
        $user = $request->user();

        $cacheKey = MasterBundleCache::key('product:master-bundle:all', $user?->id);

        $bundle = MasterBundleCache::remember($cacheKey, now()->addMinutes(5), function () use ($user) {
            // Every row, active and inactive, with its status: the form lists inactive ones greyed out (not selectable).
            $active = function (string $modelClass, array $cols) use ($user) {
                return $modelClass::query()
                    ->tap(fn($q) => MasterVisibility::applyReadScope($q, $user))
                    ->orderBy('id')
                    ->select([...$cols, 'status']);
            };

            // The seven masters in one round trip. Suppliers are not here: the Map Supplier list
            // searches them (vendorOptions), so the bundle stays small whatever the supplier count.
            $read = RoundTrip::get([
                'segments'           => $active(Segments::class,          ['id', 'name', 'regulatory_status']),
                'haz_class'          => $active(HazClass::class,          ['id', 'name']),
                'uom'                => $active(Uom::class,               ['id', 'title', 'short_code', 'unit_type']),
                'hsn_codes'          => $active(HsnCodes::class,          ['id', 'hsn_code', 'description']),
                'conditions'         => $active(Conditions::class,        ['id', 'title']),
                'packaging_material' => $active(PackagingMaterial::class, ['id', 'title']),
                'gst_percentage'     => $active(GstPercentage::class,     ['id', 'percentage']),
            ]);

            return [
                'segments'           => $read['segments'],
                'haz_class'          => $read['haz_class'],
                'uom'                => $read['uom'],
                'hsn_codes'          => $read['hsn_codes'],
                'conditions'         => $read['conditions'],
                'packaging_material' => $read['packaging_material'],
                'gst_percentage'     => $read['gst_percentage'],
            ];
        });

        return response()->json($bundle);
    }

    /**
     * Map Supplier list of the product form: the user's suppliers matching the filters, first page only.
     * `ids` = these suppliers only (mapped rows, no other filter); otherwise `origin` (domestic /
     * international by the main address country, as SupplierPricing::originOf), `segment_id`, material
     * suppliers only, `exclude` (already mapped) and `q` (code or name). Rows as the old bundle `vendors`.
     */
    public function vendorOptions(Request $request)
    {
        $user = $request->user();
        $csv = fn (string $k) => array_values(array_filter(array_map('intval', explode(',', (string) $request->query($k, '')))));
        $ids = $csv('ids');

        $q = Vendor::query()->forUser($user);
        if ($ids) {
            $q->whereIn('vendors.id', $ids);
        } else {
            // International = primary address in a named country other than India; domestic = not that.
            // The set is read once (hash semi / anti join): as (NOT) EXISTS the planner probed the
            // address and country of every supplier one at a time.
            $intl = DB::table('vendor_addresses as va')->join('master_countries as mc', 'mc.id', '=', 'va.country_id')
                ->where('va.is_primary', true)->whereNotNull('va.vendor_id')
                ->whereRaw("btrim(mc.name) <> '' and lower(btrim(mc.name)) <> 'india'")
                ->distinct()->select('va.vendor_id');
            match ($request->query('origin')) {
                'international' => $q->joinSub($intl, '__intl', '__intl.vendor_id', '=', 'vendors.id'),
                'domestic'      => $q->leftJoinSub($intl, '__intl', '__intl.vendor_id', '=', 'vendors.id')->whereNull('__intl.vendor_id'),
                default         => null,
            };
            \App\Support\RelatedIn::whereHas($q, 'vendorType', fn ($t) => $t->where('kind', 'material'));
            if ($seg = $request->integer('segment_id')) {
                $q->where(fn ($w) => $w->where('vendors.segment_id', $seg)
                    ->orWhereExists(fn ($e) => $e->selectRaw('1')->from('vendor_segments')
                        ->whereColumn('vendor_segments.vendor_id', 'vendors.id')->where('vendor_segments.segment_id', $seg)));
            }
            if ($ex = $csv('exclude')) $q->whereNotIn('vendors.id', $ex);
            if ($s = trim((string) $request->query('q', ''))) {
                $like = '%' . addcslashes(mb_strtolower($s), '%_\\') . '%';
                $q->where(fn ($w) => $w->whereRaw('lower(vendors.company_name) like ?', [$like])
                    ->orWhereRaw('lower(vendors.vendor_code) like ?', [$like]));
            }
        }

        // One query: the relations as JSON columns (JsonEagerLoad) and the match count as a
        // window over the whole result, taken before LIMIT (was a count + 5 eager loads).
        $perPage = $ids ? 200 : max(1, min((int) $request->query('per_page', 50), 100));
        $q->select(['vendors.id', 'vendor_code', 'company_name', 'website', 'primary_email', 'status', 'supplier_category', 'vendor_type_id', 'vendors.segment_id'])
            ->selectRaw('count(*) over () as __total')
            ->orderByRaw('lower(vendors.company_name)')->orderBy('vendors.id')
            ->limit($perPage);
        \App\Support\JsonEagerLoad::select($q, self::VENDOR_OPTION_TREE);
        $models = $q->get();
        \App\Support\JsonEagerLoad::hydrate($models, self::VENDOR_OPTION_TREE);
        $total = (int) ($models->first()?->__total ?? 0);
        $rows = $models
            ->map(fn ($v) => self::vendorOptionRow($v))
            ->values();

        return response()->json(['count' => $total, 'data' => $rows]);
    }

    private const VENDOR_OPTION_TREE = [
        'primaryAddress' => [
            'cols' => ['id', 'vendor_id', 'country_id', 'state_id', 'state_code', 'city', 'contact_name', 'contact_no', 'email', 'designation'],
            'with' => ['state' => ['id', 'name'], 'country' => ['id', 'name']],
        ],
        'vendorType' => ['id', 'name', 'kind'],
        'segments' => ['id'],
    ];

    private static function vendorOptionRow(Vendor $v): array
    {
        $pa = $v->primaryAddress;
        $country = optional(optional($pa)->country)->name;
        return [
            'id'                => $v->id,
            'vendor_code'       => $v->vendor_code,
            'company_name'      => $v->company_name,
            'website'           => $v->website,
            'primary_email'     => $v->primary_email,
            'status'            => $v->status,
            'supplier_category' => $v->supplier_category,
            'vendor_type_name'  => optional($v->vendorType)->name,
            'vendor_type_kind'  => optional($v->vendorType)->kind,
            'segment_ids'       => array_values(array_unique(array_filter(array_merge(
                [$v->segment_id ? (int) $v->segment_id : null],
                $v->segments->pluck('id')->map(fn ($x) => (int) $x)->all(),
            )))),
            'state'             => optional(optional($pa)->state)->name ?? (optional($pa)->state_code ?: null),
            'country'           => $country,
            'city'              => optional($pa)->city,
            'origin'            => \App\Support\SupplierPricing::originOf($country),
            'currency'          => \App\Support\SupplierPricing::currencyFor($country),
            'primary_address'   => $pa ? [
                'contact_name' => $pa->contact_name,
                'contact_no'   => $pa->contact_no,
                'email'        => $pa->email,
                'designation'  => $pa->designation,
            ] : null,
        ];
    }
}
