<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\P2p\ServiceSupplier;
use App\Models\Product;
use App\Models\Vendor;
use App\Models\VendorProductMapping;
use App\Services\P2p\ServiceSupplierMapping;
use App\Services\P2p\Supplier\EmbeddedRelations;
use App\Services\P2p\Supplier\SupplierBulkSheet;
use App\Services\P2p\Supplier\SupplierListQuery;
use App\Services\P2p\Supplier\SupplierMapEmbeds;
use App\Services\P2p\Supplier\SupplierProductMapping;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Support\SupplierCompliance;
use App\Support\SupplierPricing;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * P2P › Supplier Management — list filters, bulk import / export and the
 * "Mapped Products & Services" tab (map / edit / delete one row).
 * Supplier create / edit steps, contacts, banks and GST scrutiny stay in
 * VendorController. The Evidence Vault is not touched here.
 */
class SupplierManagementController extends Controller
{
    private function baseQuery(Request $request)
    {
        $q = Vendor::query()->forUser($request->user(), $request->integer('branch_id') ?: null);
        SupplierListQuery::search($q, $request->query('q'));
        SupplierListQuery::scope($q, $request->query('scope'));
        SupplierListQuery::kind($q, $request->query('kind'));
        if ($status = $request->query('status')) $q->where('vendors.status', $status);
        return $q;
    }

    /** $embed: relations to read with the supplier, in the same query (EmbeddedRelations spec). */
    private function vendor(Request $request, int $id, bool $edit = false, array $embed = []): Vendor
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->tap(fn ($q) => $embed ? EmbeddedRelations::select($q, $embed) : $q)->findOrFail($id);
        if ($embed) EmbeddedRelations::hydrate([$vendor], $embed);
        if ($edit && ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit'))) {
            abort(response()->json(['message' => $denial], 403));
        }
        return $vendor;
    }

    private function download(string $body, string $name, string $format)
    {
        return response($body, 200, [
            'Content-Type'                  => $format === 'csv' ? 'text/csv; charset=UTF-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition'           => 'attachment; filename="' . $name . '"',
            'Content-Length'                => strlen($body),
            'Cache-Control'                 => 'no-store',
            'Access-Control-Expose-Headers' => 'Content-Disposition',
        ]);
    }

    /* ───────────── Filter drawer ───────────── */

    /** GET /vendors/filter-options — option lists + counts for the Filter Suppliers drawer. */
    public function filterOptions(Request $request): JsonResponse
    {
        return response()->json(['data' => SupplierListQuery::facets($this->baseQuery($request), $request, $request->user())]);
    }

    /* ───────────── Export ───────────── */

    /** GET /vendors/export?format=xlsx|csv — the list with the same search / tabs / filters (ids= for selected rows). */
    public function export(Request $request)
    {
        $format = $request->query('format', 'xlsx') === 'csv' ? 'csv' : 'xlsx';
        $user = $request->user();

        $q = $this->baseQuery($request);
        SupplierListQuery::ids($q, $request);
        $ids = SupplierListQuery::bare($q)->toBase()->pluck('vendors.id')->map(fn ($x) => (int) $x)->all();
        $compliance = SupplierListQuery::compliance($ids, $user);
        SupplierListQuery::filters($q, $request, $compliance);

        $q->with(SupplierBulkSheet::EXPORT_WITH)
            ->withCount(['productMappings', 'serviceMappings' => fn ($s) => $s->where('status', 'active')])
            ->orderBy('vendors.vendor_code');

        $body = (new SupplierBulkSheet($request->query('scope', 'domestic'), $user))->exportBody($q->lazy(500), $format, $compliance);
        return $this->download($body, 'Suppliers_' . now()->format('Y-m-d_His') . '.' . $format, $format);
    }

    /** GET /vendors/{id}/export — one supplier (details, contacts, banks, GST scrutiny, mapped products & services). */
    public function exportOne(Request $request, int $id)
    {
        $user = $request->user();
        $vendor = $this->vendor($request, $id);
        $vendor->load(array_merge(SupplierBulkSheet::EXPORT_WITH, ['addresses', 'gstScrutiny']));

        $products = $this->productRows($request, $vendor);
        $services = $this->serviceRows($request, $vendor, true);
        $compliance = SupplierCompliance::status((int) $vendor->id, (int) $vendor->client_id);

        $body = (new SupplierBulkSheet('domestic', $user))->exportOne($vendor, $products, $services, $compliance);
        $name = 'Supplier_' . preg_replace('/[^A-Za-z0-9_-]+/', '_', $vendor->vendor_code . '_' . $vendor->company_name) . '.xlsx';
        return $this->download($body, $name, 'xlsx');
    }

    /* ───────────── Import ───────────── */

    /** GET /vendors/import/template?scope=domestic|international */
    public function importTemplate(Request $request)
    {
        $scope = $request->query('scope') === 'international' ? 'international' : 'domestic';
        $body = (new SupplierBulkSheet($scope, $request->user()))->template();
        return $this->download($body, 'Supplier_Bulk_Import_' . ucfirst($scope) . '.xlsx', 'xlsx');
    }

    /**
     * POST /vendors/import  multipart: file (.xlsx|.csv), scope, dry_run?, skip_invalid?
     *   dry_run=1      → validate only (errors + preview), nothing saved
     *   default        → all-or-nothing: any invalid row → 422, nothing saved
     *   skip_invalid=1 → saves the valid rows, reports the invalid ones
     */
    public function import(Request $request): JsonResponse
    {
        $request->validate([
            'file'         => 'required|file|max:' . SupplierBulkSheet::MAX_KB . '|extensions:xlsx,csv',
            'scope'        => ['required', Rule::in(['domestic', 'international'])],
            'dry_run'      => 'nullable|boolean',
            'skip_invalid' => 'nullable|boolean',
        ], [
            'file.extensions' => 'Upload the Excel (.xlsx) template or a .csv file.',
            'file.max'        => 'The file must be ' . (SupplierBulkSheet::MAX_KB / 1024) . ' MB or smaller.',
        ]);

        $user = $request->user();
        if (!$user->client_id) {
            return response()->json(['message' => 'Suppliers are imported into a client — log in as a client / branch user.'], 422);
        }
        $scope = $request->input('scope');
        $sheet = new SupplierBulkSheet($scope, $user);
        $file = $request->file('file');

        try {
            $rows = $sheet->readFile($file->getRealPath(), strtolower($file->getClientOriginalExtension()));
        } catch (\RuntimeException $e) {
            return response()->json(['message' => $e->getMessage(), 'errors' => ['file' => [$e->getMessage()]]], 422);
        }

        $fail = fn (string $msg) => response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        if (!$rows) return $fail('No supplier rows found below the header row.');
        if (count($rows) > SupplierBulkSheet::MAX_ROWS) return $fail('The file has ' . count($rows) . ' rows. Import up to ' . SupplierBulkSheet::MAX_ROWS . ' suppliers at a time.');
        [$missing, $otherTemplate] = $sheet->missingColumns($rows);
        if ($otherTemplate) {
            $other = $scope === 'international' ? 'Domestic' : 'International';
            return $fail("This looks like the {$other} template. Switch to the {$other} Supplier tab, or download the " . ucfirst($scope) . ' template.');
        }
        if ($missing) return $fail('Missing required column(s): ' . implode(', ', $missing) . '. Download the latest template and copy your data into it.');

        $result = $sheet->validate($rows, (int) $user->client_id);
        if (!$result['valid'] && !$result['errors']) return $fail('No supplier rows found below the header row.');
        $summary = [
            'scope'        => $scope,
            'rows'         => count($result['valid']) + count($result['errors']),
            'valid_rows'   => count($result['valid']),
            'invalid_rows' => count($result['errors']),
        ];

        if ($request->boolean('dry_run')) {
            return response()->json([
                'message' => $summary['invalid_rows'] ? "{$summary['invalid_rows']} of {$summary['rows']} rows have errors." : "All {$summary['rows']} rows are valid.",
                'summary' => $summary,
                'errors'  => $result['errors'],
                'preview' => array_slice(array_map(fn ($v) => [
                    'row'          => $v['row'],
                    'company_name' => $v['data']['company_name'],
                    'legal_name'   => $v['data']['legal_name'],
                    'gst_number'   => $v['data']['gst_number'],
                    'contact'      => $v['data']['address']['contact_name'],
                    'bank'         => (bool) $v['data']['bank'],
                ], $result['valid']), 0, 50),
            ]);
        }

        if ($result['errors'] && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => "{$summary['invalid_rows']} of {$summary['rows']} rows have errors — nothing was imported. Fix them or import with skip_invalid=1.",
                'summary' => $summary,
                'errors'  => $result['errors'],
            ], 422);
        }
        if (!$result['valid']) {
            return response()->json(['message' => 'No valid rows to import.', 'summary' => $summary + ['imported' => 0], 'errors' => $result['errors']], 422);
        }

        $created = [];
        DB::transaction(function () use ($result, $sheet, &$created) {
            foreach ($result['valid'] as $v) {
                $vendor = $sheet->create($v['data']);
                $created[] = ['row' => $v['row'], 'id' => $vendor->id, 'vendor_code' => $vendor->vendor_code, 'company_name' => $vendor->company_name];
            }
        });
        MasterBundleCache::bump();

        return response()->json([
            'message'  => count($created) . ' supplier(s) imported' . ($result['errors'] ? ', ' . count($result['errors']) . ' row(s) skipped.' : '.') . ' They start as Non Compliant until KYC is completed.',
            'summary'  => $summary + ['imported' => count($created)],
            'imported' => $created,
            'errors'   => $result['errors'],
        ], 201);
    }

    /* ───────────── Purchase History ───────────── */

    /**
     * GET /vendors/{id}/purchase-orders — Purchase History tab inside View Supplier Details.
     * Submitted / cancelled POs of the supplier (drafts are not history).
     *   po_type        material_goods | services | ffd_transporter   (sub-tabs)
     *   payment_status fully_paid | partially_paid | unpaid | cancelled
     *   q              PO number / shipment id / procurement case id
     *   page, per_page (default 10)
     */
    public function purchaseHistory(Request $request, int $id): JsonResponse
    {
        $vendor = $this->vendor($request, $id);

        $base = \App\Models\P2p\PurchaseOrder::withoutGlobalScope('tenant')
            ->where('client_id', $vendor->client_id)
            ->where('vendor_id', $vendor->id)
            ->where('status', '!=', \App\Models\P2p\PurchaseOrder::STATUS_DRAFT);
        if ($term = trim((string) $request->query('q'))) {
            $base->where(fn ($w) => $w->where('code', 'ilike', "%{$term}%")
                ->orWhere('procurement_request_code', 'ilike', "%{$term}%")
                ->orWhereHas('shipmentOrder', fn ($s) => $s->where('shipment_code', 'ilike', "%{$term}%")));
        }

        $paymentStatus = fn ($po) => match (true) {
            $po->status === \App\Models\P2p\PurchaseOrder::STATUS_CANCELLED                  => 'cancelled',
            (float) $po->grand_total > 0 && (float) $po->paid_amount >= (float) $po->grand_total - 0.005 => 'fully_paid',
            (float) $po->paid_amount > 0                                                    => 'partially_paid',
            default                                                                         => 'unpaid',
        };
        $labels = ['fully_paid' => 'Fully Paid', 'partially_paid' => 'Partially Paid', 'unpaid' => 'Unpaid', 'cancelled' => 'Cancelled'];
        $inr = fn ($po, $v) => round((float) $v * ($po->document_type === 'international' && (float) $po->exchange_rate > 0 ? (float) $po->exchange_rate : 1), 2);

        $all = (clone $base)->get(['id', 'po_type', 'status', 'grand_total', 'paid_amount', 'balance_amount', 'document_type', 'exchange_rate']);
        $tabs = ['all' => $all->count()];
        foreach (\App\Models\P2p\PurchaseOrder::PO_TYPES as $t) $tabs[$t] = $all->where('po_type', $t)->count();

        $type = $request->query('po_type');
        $rows = in_array($type, \App\Models\P2p\PurchaseOrder::PO_TYPES, true) ? $all->where('po_type', $type) : $all;
        $active = $rows->where('status', '!=', \App\Models\P2p\PurchaseOrder::STATUS_CANCELLED);
        $summary = [
            'purchase_orders' => $rows->count(),
            'total_po_value'  => round($active->sum(fn ($po) => $inr($po, $po->grand_total)), 2),
            'total_paid'      => round($active->sum(fn ($po) => $inr($po, $po->paid_amount)), 2),
            'balance'         => round($active->sum(fn ($po) => $inr($po, $po->balance_amount ?? ((float) $po->grand_total - (float) $po->paid_amount))), 2),
            'currency'        => 'INR',
        ];

        $q = (clone $base)->with('shipmentOrder:id,shipment_code')->orderByDesc('po_date')->orderByDesc('id');
        if (in_array($type, \App\Models\P2p\PurchaseOrder::PO_TYPES, true)) $q->where('po_type', $type);
        $wanted = $request->query('payment_status');
        // The page's total is the number of $rows it narrows to (read above): no count query.
        $total = $rows->count();
        if (isset($labels[$wanted])) {
            $ids = $rows->filter(fn ($po) => $paymentStatus($po) === $wanted)->pluck('id')->all();
            $q->whereIn('id', $ids ?: [0]);
            $total = count($ids);
        }

        $page = $q->paginate(min(100, max(1, (int) $request->query('per_page', 10))), ['*'], 'page', null, $total);
        $page->getCollection()->transform(function ($po) use ($paymentStatus, $labels) {
            $st = $paymentStatus($po);
            $total = (float) $po->grand_total;
            $paid = (float) $po->paid_amount;
            return [
                'id'                    => $po->id,
                'po_number'             => $po->code,
                'po_date'               => optional($po->po_date)->toDateString(),
                'po_type'               => $po->po_type,
                'po_type_label'         => \App\Models\P2p\PurchaseOrder::PO_TYPE_LABELS[$po->po_type] ?? $po->po_type,
                'document_type'         => $po->document_type,
                'shipment_id'           => $po->shipmentOrder?->shipment_code,
                'procurement_case_id'   => $po->procurement_request_code,
                'expected_delivery'     => optional($po->expected_delivery_date)->toDateString(),
                'currency'              => $po->currency_code ?: 'INR',
                'exchange_rate'         => $po->exchange_rate !== null ? (float) $po->exchange_rate : null,
                'total_po_amount'       => round($total, 2),
                'total_paid'            => round($paid, 2),
                'balance'               => round($po->balance_amount !== null ? (float) $po->balance_amount : $total - $paid, 2),
                'po_status'             => $po->status,
                'payment_status'        => $st,
                'payment_status_label'  => $labels[$st],
            ];
        });

        return response()->json(array_merge($page->toArray(), [
            'summary' => $summary,
            'tabs'    => $tabs,
            'meta'    => ['vendor_id' => $vendor->id, 'vendor_code' => $vendor->vendor_code, 'vendor_name' => $vendor->company_name],
        ]));
    }

    /* ───────────── Mapped Products & Services ───────────── */

    private function mapping(): ServiceSupplierMapping
    {
        return app(ServiceSupplierMapping::class);
    }

    private function products(Request $request): SupplierProductMapping
    {
        return new SupplierProductMapping($request->user());
    }

    private function productRows(Request $request, Vendor $vendor): array
    {
        $vendor->loadMissing('primaryAddress');
        $home = SupplierProductMapping::homeStateCode($request->user());
        $svc = $this->products($request);
        // Read with the supplier already (SupplierMapEmbeds::PRODUCT_ROWS), else here.
        $maps = $vendor->relationLoaded('productMappings') ? $vendor->productMappings
            : VendorProductMapping::query()->where('vendor_id', $vendor->id)->with(SupplierProductMapping::ROW_WITH)->orderBy('id')->get();
        return $maps
            ->map(fn ($m) => $svc->row($m, $home, $vendor->primaryAddress?->state_code))
            ->all();
    }

    /** $maps: the rows read below, when the caller read them with the supplier (SupplierMapEmbeds::services()). */
    private function serviceRows(Request $request, Vendor $vendor, bool $activeOnly = false, ?\Illuminate\Support\Collection $maps = null): array
    {
        $map = $this->mapping();
        $vendor->loadMissing(ServiceSupplierMapping::VENDOR_WITH);
        $card = $map->vendorCard($vendor);
        $visible = $map->services($request->user())->select('id');

        return ($maps ?? ServiceSupplier::query()->where('vendor_id', $vendor->id)->whereIn('service_id', $visible)
            ->when($activeOnly, fn ($q) => $q->where('status', 'active'))
            ->with(['service', 'service.category:id,name'])->orderBy('id')->get())
            ->map(function (ServiceSupplier $m) use ($vendor, $card, $map, $request) {
                $s = $m->service;
                return [
                    'id'                 => $m->id,
                    'type'               => 'service',
                    'service_id'         => $m->service_id,
                    'service_code'       => $s?->code,
                    'service_name'       => $s?->name,
                    'service_type'       => $s?->service_type,
                    'service_type_label' => $s?->service_type_label,
                    'classification'     => $s?->classification,
                    'classification_label' => $s?->classification_label,
                    'category'           => $s?->category?->name,
                    'origin'             => $m->origin ?: SupplierPricing::DOMESTIC,
                    'currency'           => $m->currency_code ?: 'INR',
                    'price'              => (float) $m->price,
                    'exchange_rate'      => $m->exchange_rate !== null ? (float) $m->exchange_rate : null,
                    'gst_id'             => $m->gst_id,
                    'gst_percentage'     => (float) $m->gst_percentage,
                    'gst_amount'         => (float) $m->gst_amount,
                    'total_amount'       => (float) $m->total_amount,
                    'inr_amount'         => (float) ($m->inr_amount ?? $m->total_amount),
                    'remarks'            => $m->remarks,
                    'status'             => $m->status ?? 'active',
                    'mapped_at'          => optional($m->created_at)->toDateTimeString(),
                ] + $map->gstSplit($m, $card, $request->user());
            })->all();
    }

    private function mapMeta(Vendor $vendor): array
    {
        $vendor->loadMissing(['vendorType:id,name,kind', 'vendorTypes:id,name,kind,service_type,classification', 'primaryAddress.country:id,name']);
        $kinds = $vendor->typeList()->pluck('kind')->filter()->unique()->values()->all();
        $country = $vendor->primaryAddress?->country?->name;

        return [
            'vendor_id'           => $vendor->id,
            'vendor_code'         => $vendor->vendor_code,
            'vendor_name'         => $vendor->company_name,
            'supplier_types'      => $vendor->typeList()->pluck('name')->values()->all(),
            'origin'              => SupplierPricing::originOf($country ?: 'India'),
            'country'             => $country ?: 'India',
            'currency'            => SupplierPricing::currencyFor($country ?: 'India'),
            'can_map_products'    => in_array('material', $kinds, true),
            'can_map_services'    => in_array('services', $kinds, true),
            'is_ffd_only'         => $kinds === ['logistics'],
        ];
    }

    /** GET /vendors/{id}/mapped-items — the "Mapped Products & Services" tab (products + active services). */
    public function mappedItems(Request $request, int $id): JsonResponse
    {
        // The supplier, its card relations, mapped products and services in one query.
        $activeOnly = !$request->boolean('include_inactive');
        $vendor = $this->vendor($request, $id, false,
            SupplierMapEmbeds::VENDOR + SupplierMapEmbeds::PRODUCT_ROWS + SupplierMapEmbeds::services($request->user(), $activeOnly, false));
        $products = $this->productRows($request, $vendor);
        $services = $this->serviceRows($request, $vendor, $activeOnly, $vendor->serviceMappings);

        $inr = fn ($rows) => round(array_sum(array_map(fn ($r) => (float) $r['inr_amount'], $rows)), 2);
        return response()->json([
            'products' => $products,
            'services' => $services,
            'summary'  => [
                'products'      => count($products),
                'services'      => count(array_filter($services, fn ($s) => $s['status'] === 'active')),
                'total'         => count($products) + count(array_filter($services, fn ($s) => $s['status'] === 'active')),
                'products_inr'  => $inr($products),
                'services_inr'  => $inr(array_filter($services, fn ($s) => $s['status'] === 'active')),
            ],
            'meta'     => $this->mapMeta($vendor),
        ]);
    }

    /** GET /vendors/{id}/mappable-products?q= — products for the Map Product popup (AUTO fields filled). */
    public function mappableProducts(Request $request, int $id): JsonResponse
    {
        $vendor = $this->vendor($request, $id);
        $vendor->loadMissing(['vendorType', 'vendorTypes']);
        $meta = $this->mapMeta($vendor);
        $rows = $meta['can_map_products']
            ? $this->products($request)->mappableProducts($vendor, $request->query('q'), min(200, max(1, (int) $request->query('limit', 50))))
            : collect();

        return response()->json(['data' => $rows, 'meta' => $meta + [
            'default_exchange_rate' => $meta['origin'] === SupplierPricing::INTERNATIONAL ? SupplierPricing::defaultRate($meta['currency'], $request->user()) : null,
        ]]);
    }

    /** GET /vendors/{id}/mappable-services?q= — services this supplier's types serve and not yet mapped. */
    public function mappableServices(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = $this->vendor($request, $id);
        $map = $this->mapping();
        $vendor->loadMissing(ServiceSupplierMapping::VENDOR_WITH);
        $meta = $this->mapMeta($vendor);

        $pairs = [];
        foreach ($vendor->typeList() as $t) {
            [$st, $cls] = $map->vendorServiceType($t);
            if ($st) $pairs[] = [$st, $cls];
        }
        $rows = collect();
        if ($pairs) {
            $mapped = ServiceSupplier::where('vendor_id', $vendor->id)->where('status', 'active')->pluck('service_id')->all();
            $segIds = $map->vendorSegmentIds($vendor);
            $q = $map->services($user)
                // Same segment rule as assertServes(): a service without a segment, or one in the supplier's segments.
                ->where(fn ($w) => $w->whereNull('segment_id')->when($segIds, fn ($x) => $x->orWhereIn('segment_id', $segIds)))
                ->where(function ($w) use ($pairs) {
                    foreach ($pairs as [$st, $cls]) {
                        $w->orWhere(fn ($x) => $x->where('service_type', $st)
                            ->when($cls, fn ($y) => $y->where('classification', $cls), fn ($y) => $y->whereNull('classification')));
                    }
                })
                ->when($mapped, fn ($w) => $w->whereNotIn('id', $mapped))
                ->with(['hsn:id,hsn_code', 'category:id,name', 'segment:id,code,name,regulatory_status', 'uom:id,title,short_code'])
                ->orderBy('name');
            if ($term = trim((string) $request->query('q'))) {
                $q->where(fn ($w) => $w->where('name', 'ilike', "%{$term}%")->orWhere('code', 'ilike', "%{$term}%"));
            }
            $rows = $q->limit(min(200, max(1, (int) $request->query('limit', 50))))->get()->map(fn ($s) => [
                'service_id'           => $s->id,
                'service_code'         => $s->code,
                'service_name'         => $s->name,
                'hsn_sac_code'         => $s->hsn?->hsn_code,
                'service_type'         => $s->service_type,
                'service_type_label'   => $s->service_type_label,
                'classification'       => $s->classification,
                'classification_label' => $s->classification_label,
                'category'             => $s->category?->name,
                // Same names and values as the service-mappings rows, so the Map Service
                // dropdown needs no catalogue call to fill them in (any service type).
                'segment'                   => $s->segment?->name,
                'segment_code'              => $s->segment?->code,
                'segment_regulatory_status' => $s->segment?->regulatory_status,
                'uom'                       => $s->uom?->short_code ?: $s->uom?->title,
                'tds_percentage'            => null,   // services have no TDS column yet
                'gst_id'               => $s->gst_id,
                'gst_percentage'       => $s->gst_id ? (float) $s->gst_percentage : null,
                'status'               => $s->status,
            ])->values();
        }

        return response()->json(['data' => $rows, 'meta' => $meta + [
            'default_exchange_rate' => $meta['origin'] === SupplierPricing::INTERNATIONAL ? SupplierPricing::defaultRate($meta['currency'], $user) : null,
        ]]);
    }

    private function productRules(bool $partial = false): array
    {
        return [
            'purchase_price'   => ($partial ? 'sometimes|' : '') . 'required|numeric|gt:0|max:' . SupplierPricing::MAX_PRICE,
            'currency'         => 'nullable|string|size:3|alpha',
            'exchange_rate'    => 'nullable|numeric|gt:0|max:' . SupplierPricing::MAX_RATE,
            'batch_serial_lot' => 'nullable|string|max:128',
        ];
    }

    /** POST /vendors/{id}/product-mappings — map one product (or `mappings[]` for several) without touching the others. */
    public function storeProductMapping(Request $request, int $id): JsonResponse
    {
        $vendor = $this->vendor($request, $id, true);
        $svc = $this->products($request);
        $svc->assertSuppliesProducts($vendor);

        $many = is_array($request->input('mappings'));
        $data = $many
            ? $request->validate(['mappings' => 'required|array|min:1', 'mappings.*.product_id' => 'required|integer|distinct'] + collect($this->productRules())->mapWithKeys(fn ($r, $k) => ["mappings.*.{$k}" => $r])->all())
            : ['mappings' => [$request->validate(['product_id' => 'required|integer'] + $this->productRules())]];

        $prefix = fn ($i) => $many ? "mappings.$i." : '';
        $products = Product::query()->whereIn('id', array_column($data['mappings'], 'product_id'))->with('segment:id,name')->get()->keyBy('id');
        $priced = [];
        foreach ($data['mappings'] as $i => $row) {
            $product = $products->get((int) $row['product_id']);
            if (!$product) abort(response()->json(['message' => 'Product not found.', 'errors' => [$prefix($i) . 'product_id' => ['Unknown product id: ' . $row['product_id'] . '.']]], 422));
            if (VendorProductMapping::where('vendor_id', $vendor->id)->where('product_id', $product->id)->exists()) {
                abort(response()->json(['message' => "{$product->name} is already mapped to this supplier — edit its price instead.",
                    'errors' => [$prefix($i) . 'product_id' => ['A product can only be mapped once per supplier.']]], 422));
            }
            $priced[$i] = [$product, $svc->price($vendor, $product, $row, $prefix($i))];
        }

        $saved = DB::transaction(fn () => array_map(fn ($p) => $svc->save($vendor, $p[0], $p[1])->id, $priced));

        return response()->json([
            'message' => count($saved) . ' product(s) mapped.',
            'data'    => array_values(array_filter($this->productRows($request, $vendor), fn ($r) => in_array($r['id'], $saved, true))),
        ], 201);
    }

    /** PATCH /vendors/{id}/product-mappings/{map} — edit price / currency / exchange rate / batch. */
    public function updateProductMapping(Request $request, int $id, int $mapId): JsonResponse
    {
        $vendor = $this->vendor($request, $id, true);
        $map = VendorProductMapping::where('vendor_id', $vendor->id)->with('product.segment:id,name')->findOrFail($mapId);
        $data = $request->validate($this->productRules(true));

        $priced = $this->products($request)->price($vendor, $map->product, [
            'purchase_price'   => $data['purchase_price'] ?? $map->purchase_price,
            'currency'         => $data['currency'] ?? $map->currency_code,
            'exchange_rate'    => $data['exchange_rate'] ?? $map->exchange_rate,
            'batch_serial_lot' => array_key_exists('batch_serial_lot', $data) ? $data['batch_serial_lot'] : $map->batch_serial_lot,
        ]);
        DB::transaction(fn () => $this->products($request)->save($vendor, $map->product, $priced));

        $row = collect($this->productRows($request, $vendor))->firstWhere('id', $map->id);
        return response()->json(['message' => 'Product mapping updated.', 'data' => $row]);
    }

    /** DELETE /vendors/{id}/product-mappings/{map} */
    public function destroyProductMapping(Request $request, int $id, int $mapId): JsonResponse
    {
        $vendor = $this->vendor($request, $id, true);
        $map = VendorProductMapping::where('vendor_id', $vendor->id)->findOrFail($mapId);
        $this->products($request)->delete($vendor, $map);

        return response()->json(['message' => 'Product removed from this supplier.', 'id' => $mapId, 'deleted' => true]);
    }

    /** POST /vendors/{id}/service-mappings — map one service (price / currency / exchange rate) without touching the others. */
    public function storeServiceMapping(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = $this->vendor($request, $id, true);
        $vendor->load(ServiceSupplierMapping::VENDOR_WITH);
        $map = $this->mapping();

        $data = $request->validate([
            'service_id'    => 'required|integer',
            'origin'        => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'price'         => 'required|numeric|gt:0|max:' . SupplierPricing::MAX_PRICE,
            'gst_id'        => 'nullable|integer',
            'currency'      => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:' . SupplierPricing::MAX_RATE,
            'remarks'       => 'nullable|string|max:1000',
        ]);

        $service = $map->services($user)->find($data['service_id'])
            ?? abort(response()->json(['message' => 'Service not found.', 'errors' => ['service_id' => ['Unknown service id.']]], 422));
        if ($denial = $map->serviceEditDenial($user, $service, 'edit')) {
            return response()->json(['message' => $service->code . ': ' . $denial], 403);
        }
        if (ServiceSupplier::where('vendor_id', $vendor->id)->where('service_id', $service->id)->where('status', 'active')->exists()) {
            return response()->json(['message' => "{$service->code} is already mapped to this supplier — edit its price instead.",
                'errors' => ['service_id' => ['A service can only be mapped once per supplier.']]], 422);
        }
        $map->assertServes($vendor, $service);
        $priced = $map->priceFields($user, ['vendor_id' => $vendor->id] + $data, $service);

        $row = DB::transaction(function () use ($map, $service, $vendor, $priced, $data, $user) {
            $m = $map->upsert($service, $vendor->id, $priced + ['remarks' => $data['remarks'] ?? null], $user?->id);
            $map->completeStageTwo($service, $user?->id);
            return $m;
        });

        $out = collect($this->serviceRows($request, $vendor))->firstWhere('id', $row->id);
        return response()->json(['message' => 'Service mapped.', 'data' => $out], 201);
    }
}
