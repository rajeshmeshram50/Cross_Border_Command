<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Masters\AddressTypes;
use App\Models\Masters\ComplianceBehaviours;
use App\Models\Masters\Countries;
use App\Models\Masters\CustomerClassifications;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\LicenseName;
use App\Models\Masters\RiskLevels;
use App\Models\Masters\Segments;
use App\Models\Masters\StateCodes;
use App\Models\Masters\States;
use App\Models\Masters\VendorBehaviour;
use App\Models\Masters\VendorTypes;
use App\Models\Vendor;
use App\Models\VendorAddress;
use App\Models\VendorBankAccount;
use App\Models\VendorDocument;
use App\Models\VendorGstScrutiny;
use App\Models\VendorOwner;
use App\Models\VendorProductMapping;
use App\Models\P2p\ServiceSupplier;
use App\Services\P2p\ServiceSupplierMapping;
use App\Services\P2p\Supplier\EmbeddedRelations;
use App\Services\P2p\Supplier\JsonBatch;
use App\Services\P2p\Supplier\SupplierMapEmbeds;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Support\SupplierCompliance;
use App\Support\SupplierContactEmail;
use App\Support\SupplierPricing;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class VendorController extends Controller
{
    private const MAX_UPLOAD_KB = 2048;

    private const FIELD_LABELS = [
        'vendor_id'                => 'supplier',
        'vendor_code'              => 'supplier code',
        'vendor_name'              => 'supplier name',
        'vendor_type_id'           => 'supplier type',
        'vendor_type'              => 'supplier type',
        'vendor_behaviour_id'      => 'supplier behaviour',
        'vendor_behaviour'         => 'supplier behaviour',
        'gst_number'               => 'GST Number',
        'gst_applicable'           => 'GST Applicable',
        'address.country_id'       => 'country',
        'address.state_id'         => 'state',
        'address.state_code'       => 'state code',
        'address.address_line'     => 'registered office address',
        'address.contact_name'     => 'contact name',
        'address.contact_no'       => 'contact number',
        'address.email'            => 'email',
        'primary_address.country_id' => 'country',
        'primary_address.state_id'   => 'state',
    ];

    private const SHOW_WITH = [
        'addresses',
        'documents.licenseType:id,name',
        'owners',
        'bankAccounts',
        'gstScrutiny',
        'productMappings.product:id,product_code,name',
        'vendorType:id,name',
        'vendorTypes:id,name,kind,service_type,classification',
        'riskLevel:id,name',
        'vendorBehaviour:id,name',
        'segment:id,code,name,regulatory_status',
        'segments:id,code,name,regulatory_status',
        'complianceBehaviour:id,name',
        'classification:id,name',
        'client:id,org_name',
        'branch:id,name',
        'creator:id,name,user_type',
    ];

    /** The list's relations, read inside the page query (EmbeddedRelations): same columns as its with() had. */
    private const LIST_EMBED = [
        'primaryAddress'      => ['cols' => ['id', 'vendor_id', 'city', 'pincode', 'country_id', 'state_id', 'state_code', 'contact_name', 'email', 'contact_no', 'designation', 'whatsapp_enabled'],
                                  'with' => ['state' => ['cols' => ['id', 'name']], 'country' => ['cols' => ['id', 'name']]]],
        'addresses'           => ['cols' => ['id', 'vendor_id', 'is_primary', 'contact_name', 'designation', 'contact_no', 'email', 'whatsapp_enabled']],
        'vendorType'          => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
        'vendorTypes'         => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
        'segment'             => ['cols' => ['id', 'code', 'name', 'regulatory_status']],
        // Still its own eager load (index() keeps with('segments')): that query has no order, so only it returns them in the same order.
        'segments'            => ['eager' => true],
        'riskLevel'           => ['cols' => ['id', 'name']],
        'vendorBehaviour'     => ['cols' => ['id', 'name']],
        'complianceBehaviour' => ['cols' => ['id', 'name']],
    ];

    /** GET /vendors/{id}: the relations shape() reads, with the columns it reads (segments: own eager load). */
    private const SHOW_EMBED = [
        'addresses'           => ['cols' => self::ADDRESS_COLS],
        'documents'           => ['cols' => ['id', 'vendor_id', 'kind', 'code', 'document_name', 'license_type_id', 'license_number', 'issuing_authority', 'expiry', 'issue_date', 'expiry_date', 'mandatory', 'attachment_path'],
                                  'with' => ['licenseType' => ['cols' => ['id', 'name']]]],
        'owners'              => ['cols' => ['id', 'vendor_id', 'code', 'document_name', 'issuing_authority', 'document_number', 'issue_date', 'expiry', 'status', 'attachment_path']],
        'bankAccounts'        => ['cols' => ['id', 'vendor_id', 'bank_name', 'branch_name', 'account_number', 'ifsc', 'branch_address', 'cheque_path']],
        'gstScrutiny'         => ['cols' => self::GST_COLS],
        'productMappings'     => ['cols' => ['id', 'vendor_id', 'product_id', 'batch_serial_lot', 'origin', 'currency_code', 'purchase_price:text', 'exchange_rate:text', 'gst_percentage:text', 'gst_amount:text', 'total_amount:text', 'inr_amount:text'],
                                  'with' => ['product' => ['cols' => ['id', 'product_code', 'name']]]],
        'vendorType'          => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
        'vendorTypes'         => ['cols' => ['id', 'name', 'kind', 'service_type', 'classification']],
        'riskLevel'           => ['cols' => ['id', 'name']],
        'vendorBehaviour'     => ['cols' => ['id', 'name']],
        'segment'             => ['cols' => ['id', 'code', 'name', 'regulatory_status']],
        'segments'            => ['eager' => true],
        'complianceBehaviour' => ['cols' => ['id', 'name']],
        'classification'      => ['cols' => ['id', 'name']],
        'primaryAddress'      => ['cols' => self::ADDRESS_COLS, 'with' => ['country' => ['cols' => ['id', 'name']], 'state' => ['cols' => ['id', 'name']]]],
    ];

    /** GET /vendors/{id}?lite=1: what shapeLite() reads. */
    private const SHOW_EMBED_LITE = [
        'primaryAddress'  => ['cols' => self::ADDRESS_COLS, 'with' => ['country' => ['cols' => ['id', 'name']], 'state' => ['cols' => ['id', 'name']]]],
        'gstScrutiny'     => ['cols' => self::GST_COLS],
        'productMappings' => ['cols' => ['id', 'vendor_id', 'product_id', 'purchase_price:text']],
        'vendorType'      => ['cols' => ['id', 'name']],
        'vendorTypes'     => ['cols' => ['id', 'name', 'kind']],
        'riskLevel'       => ['cols' => ['id', 'name']],
        'segments'        => ['eager' => true],
        'segment'         => ['cols' => ['id', 'code', 'name', 'regulatory_status']],
    ];

    private const ADDRESS_COLS = ['id', 'vendor_id', 'address_type', 'address_line', 'country_id', 'state_id', 'state_code', 'city', 'pincode', 'google_location',
        'contact_name', 'designation', 'contact_no', 'email', 'whatsapp_enabled', 'attachment_path', 'is_primary'];

    private const GST_COLS = ['id', 'vendor_id', 'gst_number', 'status', 'last_filing_date', 'prev_non_gst_2a_invoice', 'red_flags', 'created_at:text'];

    /** What vendorIsIndian() reads. */
    private const ORIGIN_EMBED = [
        'primaryAddress' => ['cols' => ['id', 'vendor_id', 'country_id'], 'with' => ['country' => ['cols' => ['id', 'name']]]],
    ];

    private const LIGHT_EMBED = [
        'primaryAddress' => ['cols' => ['id', 'vendor_id', 'country_id', 'state_id', 'contact_no', 'email', 'contact_name'], 'with' => [
            'country' => ['cols' => ['id', 'name']],
            'state'   => ['cols' => ['id', 'name']],
        ]],
        'vendorType' => ['cols' => ['id', 'name']],
    ];

    /**
     * The supplier-list type tab a supplier type falls in - the same rule as typeKind() /
     * matchesKind() on the list page: movement-of-goods names are FFD / Transporter, "service"
     * names are Service, any other named type is Material / Goods; no type (or "Pending") is
     * counted under All only.
     */
    private static function supplierKind(?string $typeName): ?string
    {
        if ($typeName === null || $typeName === '' || $typeName === 'Pending') return null;
        $t = mb_strtolower($typeName);
        foreach (['logist', 'transport', 'ffd', 'freight'] as $needle) {
            if (str_contains($t, $needle)) return 'logistics';
        }
        return str_contains($t, 'service') ? 'services' : 'material';
    }

    public function index(Request $request): JsonResponse
    {
        $user = $request->user();

        if ($request->boolean('light')) {
            $q = Vendor::query()
                ->forUser($user, $request->integer('branch_id') ?: null)
                ->select(['id', 'vendor_code', 'company_name', 'primary_email', 'vendor_type_id'])
                ->orderBy('company_name');
            $rows = $this->getEmbedded($q, self::LIGHT_EMBED)
                ->map(fn(Vendor $v) => [
                    'id'            => $v->id,
                    'db_id'         => $v->id,
                    'vendor_code'   => $v->vendor_code,
                    'company_name'  => $v->company_name,
                    'country'       => $v->primaryAddress?->country?->name,
                    'mobile'        => $v->primaryAddress?->contact_no,
                    'primary_email' => $v->primary_email ?: $v->primaryAddress?->email,
                    // For the CTC counterparty picker: Supplier Type, state and main contact.
                    'type'           => $v->vendorType?->name,
                    'state'          => $v->primaryAddress?->state?->name,
                    'contact_person' => $v->primaryAddress?->contact_name,
                ])
                ->all();

            return response()->json(['count' => count($rows), 'data' => $rows]);
        }

        // List + tabs + Filter drawer — see SupplierListQuery for every query param.
        $L = \App\Services\P2p\Supplier\SupplierListQuery::class;
        $q = Vendor::query()
            ->forUser($user, $request->integer('branch_id') ?: null)
            ->with('segments:id,code,name,regulatory_status')
            ->withCount(['productMappings', 'serviceMappings' => fn ($s) => $s->where('status', 'active')])
            ->addSelect(DB::raw('0 as opportunity_count'));

        $L::search($q, $request->query('q'));
        if ($status = $request->query('status')) {
            $q->where('vendors.status', $status);
        }

        // Every supplier of the search (before the scope tab) in one read, with flags for the
        // scope tabs, this tab's list, the drawer filters and the type tabs - each flag is
        // "vendors.id in (<the query that count() ran before>)" - so all counts below are
        // counted from these rows. The compliance filter needs the statuses, so it is applied
        // from them (as the page query applies it).
        $base = $L::bare($q);
        $L::scope($q, $request->query('scope'));
        if ($request->query('tab') === 'recurring') {
            $q->whereRaw('1 = 0');
        }
        $active = $L::activeFilters($request);
        $variants = [
            'domestic'      => tap($L::bare($base), fn ($b) => $L::scope($b, 'domestic')),
            'international' => tap($L::bare($base), fn ($b) => $L::scope($b, 'international')),
            'scoped'        => $L::bare($q),
        ];
        if (array_diff($active, ['compliance'])) {
            $variants['filtered'] = tap($L::bare($q), fn ($b) => $L::filters($b, $request, [], 'compliance'));
        }
        foreach (array_keys($L::KINDS) as $k) {
            $variants[$k] = tap($L::bare($base), fn ($b) => $L::kind($b, $k));
        }
        $rows = $this->flagsOf($base, $variants);

        $scopeCounts = ['domestic' => 0, 'international' => 0];
        $scopedRows = [];
        foreach ($rows as $r) {
            $scopeCounts['domestic'] += (int) $r->domestic;
            $scopeCounts['international'] += (int) $r->international;
            if ($r->scoped) $scopedRows[] = $r;
        }
        $scopedIds = array_map(fn ($r) => (int) $r->id, $scopedRows);
        $grandTotal = count($scopedIds);
        $complianceById = $L::compliance($scopedIds, $user);

        // Category / compliance chip counts: over the scoped list, before the drawer filters (as before).
        $catCounts = [];
        $compliantCount = 0;
        foreach ($scopedRows as $r) {
            $catCounts[(string) $r->supplier_category] = ($catCounts[(string) $r->supplier_category] ?? 0) + 1;
            if (($complianceById[(int) $r->id] ?? SupplierCompliance::COMPLIANT) === SupplierCompliance::COMPLIANT) $compliantCount++;
        }

        // Filter drawer (type, segment, regulatory, category, risk, behaviour, country, state, compliance, mapped, since)
        $L::filters($q, $request, $complianceById);
        $wantCompliance = in_array('compliance', $active, true) ? $L::list($request, 'compliance') : null;
        $filteredRows = array_filter($scopedRows, function ($r) use ($complianceById, $wantCompliance) {
            if (isset($r->filtered) && !$r->filtered) return false;
            if ($wantCompliance === null) return true;
            $isC = ($complianceById[(int) $r->id] ?? null) === SupplierCompliance::COMPLIANT;
            return ($isC && in_array('compliant', $wantCompliance, true)) || (!$isC && in_array('non_compliant', $wantCompliance, true));
        });

        // Type sub-tabs (All / Material / FFD / Service). A supplier with several types counts in each of its tabs.
        $kindCounts = ['all' => count($filteredRows), 'material' => 0, 'logistics' => 0, 'services' => 0];
        foreach ($filteredRows as $r) {
            foreach (array_keys($L::KINDS) as $k) $kindCounts[$k] += (int) $r->{$k};
        }
        $kind = (string) $request->query('kind', '');
        $L::kind($q, $kind);

        $q->orderByDesc('vendors.id');
        EmbeddedRelations::select($q, self::LIST_EMBED);
        // The page query is the filtered list narrowed by its type tab, so its total is that tab's count.
        $page = $q->paginate(min(200, max(1, (int) $request->query('per_page', 24))), ['*'], 'page', null,
            isset($L::KINDS[$kind]) ? $kindCounts[$kind] : count($filteredRows));
        EmbeddedRelations::hydrate($page->getCollection(), self::LIST_EMBED);

        $page->getCollection()->transform(function ($v) use ($complianceById, $L) {
            $mapped = (int) $v->product_mappings_count + (int) $v->service_mappings_count;
            $v->setAttribute('compliance_status', $complianceById[(int) $v->id] ?? SupplierCompliance::COMPLIANT);
            $v->setAttribute('mapped_count', $mapped);
            $v->setAttribute('vendor_types_list', $v->typeList()->map(fn ($t) => ['id' => $t->id, 'name' => $t->name, 'kind' => $t->kind])->values()->all());
            $v->setAttribute('origin', \App\Support\SupplierPricing::originOf($v->primaryAddress?->country?->name ?: 'India'));
            $regs = $v->segments->map(fn ($s) => $L::regKey($s->regulatory_status))->filter()->unique()->values()->all();
            $v->setAttribute('regulatory_levels', $regs);
            $v->setAttribute('contacts_count', $v->addresses->count());
            // Leaner rows: what the list does not read. vendor_types repeats
            // vendor_types_list, pivots repeat the ids, and these ids are not shown.
            $v->segments->each->makeHidden('pivot');
            $v->vendorTypes->each->makeHidden('pivot');
            $v->makeHidden(['vendorTypes', 'client_id', 'branch_id', 'created_by', 'zoho_contact_id', 'risk_level_id', 'vendor_behaviour_id']);
            return $v;
        });

        return response()->json(array_merge($page->toArray(), [
            'facets' => [
                'grand_total' => $grandTotal,
                'scope'       => $scopeCounts,
                'category' => [
                    'star'        => (int) ($catCounts['star'] ?? 0),
                    'general'     => (int) ($catCounts['general'] ?? 0) + (int) ($catCounts[''] ?? 0),
                    'high_risk'   => (int) ($catCounts['high_risk'] ?? 0),
                    'blacklisted' => (int) ($catCounts['blacklisted'] ?? 0),
                ],
                'compliance' => [
                    'compliant'     => $compliantCount,
                    'non_compliant' => count($scopedIds) - $compliantCount,
                ],
                'kind' => $kindCounts,
            ],
        ]));
    }

    /**
     * One row per supplier of $outer: id, supplier_category and a boolean per variant
     * (a complete query, a subset of $outer): vendors.id in (<variant>), i.e. whether
     * that variant's query returns this supplier.
     */
    private function flagsOf(\Illuminate\Database\Eloquent\Builder $outer, array $variants): array
    {
        $parts = ['vendors.id', 'vendors.supplier_category']; $bindings = [];
        $base = $outer->getQuery();
        $grammar = $base->getGrammar();
        foreach ($variants as $name => $variant) {
            $vq = $variant->toBase();
            // A variant is the outer query plus conditions: for a row of the outer query the flag is
            // just those conditions (no second scan of the suppliers per variant). Anything else
            // (other joins, a different start) keeps the sub-select.
            $extra = self::extraWheres($base, $vq);
            if ($extra === []) {
                $parts[] = "true as \"{$name}\"";
            } elseif ($extra !== null) {
                $w = $base->newQuery()->from('vendors');
                $w->wheres = $extra;
                // Where bindings are kept in the order the wheres were added: the extra ones are the tail.
                $w->bindings['where'] = array_slice($vq->bindings['where'], count($base->bindings['where']));
                $parts[] = 'coalesce((' . substr($grammar->compileWheres($w), 6) . "), false) as \"{$name}\"";
                array_push($bindings, ...$w->getBindings());
            } else {
                $sub = $variant->select('vendors.id')->toBase();
                $parts[] = "vendors.id in ({$sub->toSql()}) as \"{$name}\"";
                array_push($bindings, ...$sub->getBindings());
            }
        }
        return (clone $outer)->selectRaw(implode(', ', $parts), $bindings)->toBase()->get()->all();
    }

    /** The wheres $variant adds after the ones of $base (null when it is not $base plus wheres). */
    private static function extraWheres(\Illuminate\Database\Query\Builder $base, \Illuminate\Database\Query\Builder $variant): ?array
    {
        if ($variant->from !== $base->from || $variant->joins || $base->joins || $variant->unions || $variant->groups || $variant->havings) return null;
        $n = count($base->wheres);
        if (count($variant->wheres) < $n) return null;
        $grammar = $base->getGrammar();
        $head = $base->newQuery()->from($base->from);
        $head->wheres = array_slice($variant->wheres, 0, $n);
        $head->bindings['where'] = array_slice($variant->bindings['where'], 0, count($base->bindings['where']));
        if ($grammar->compileWheres($head) !== $grammar->compileWheres($base) || $head->bindings['where'] !== $base->bindings['where']) return null;
        return array_slice($variant->wheres, $n);
    }

    /** get() with the relations of $spec read inside the same query (see EmbeddedRelations). */
    private function getEmbedded(\Illuminate\Database\Eloquent\Builder $q, array $spec)
    {
        $rows = EmbeddedRelations::select($q, $spec)->get();
        EmbeddedRelations::hydrate($rows, $spec);
        return $rows;
    }

    public function productMappings(Request $request, int $id): JsonResponse
    {
        // The supplier with its primary address and mapped products (ROW_WITH) in one query.
        $spec = SupplierMapEmbeds::VENDOR + SupplierMapEmbeds::PRODUCT_ROWS;
        $vendor = Vendor::query()->forUser($request->user())->tap(fn ($q) => EmbeddedRelations::select($q, $spec))->findOrFail($id);
        EmbeddedRelations::hydrate([$vendor], $spec);
        $svc = new \App\Services\P2p\Supplier\SupplierProductMapping($request->user());
        $home = \App\Services\P2p\Supplier\SupplierProductMapping::homeStateCode($request->user());

        $rows = $vendor->productMappings
            ->map(fn (VendorProductMapping $m) => $svc->row($m, $home, $vendor->primaryAddress?->state_code));

        return response()->json([
            'data' => $rows,
            'meta' => [
                'vendor_id'   => $vendor->id,
                'vendor_code' => $vendor->vendor_code,
                'vendor_name' => $vendor->company_name,
                'origin'      => \App\Services\P2p\Supplier\SupplierProductMapping::origin($vendor),
                'currency'    => \App\Services\P2p\Supplier\SupplierProductMapping::currency($vendor),
                'count'       => $rows->count(),
            ],
        ]);
    }

    /** GET /vendors/{id}/bank-accounts — Bank Details table. */
    public function bankAccounts(Request $request, int $id): JsonResponse
    {
        // The supplier, its primary address country (domestic / international) and its banks in one query.
        $spec = self::ORIGIN_EMBED + ['bankAccounts' => ['cols' => ['id', 'vendor_id', 'bank_name', 'branch_name', 'account_number', 'ifsc', 'branch_address', 'cheque_path']]];
        $vendor = Vendor::query()->forUser($request->user())->tap(fn ($q) => EmbeddedRelations::select($q, $spec))->findOrFail($id);
        EmbeddedRelations::hydrate([$vendor], $spec);
        $intl = !$this->vendorIsIndian($vendor);
        $rows = $vendor->bankAccounts->map(fn ($b) => $this->shapeBank($b, $intl))->values();
        return response()->json(['data' => $rows, 'meta' => [
            'origin'        => $intl ? 'international' : 'domestic',
            'routing_label' => $intl ? 'SWIFT / BIC Code' : 'IFSC Code',
            'account_label' => $intl ? 'Account No / IBAN' : 'Account Number',
            'count'         => $rows->count(),
        ]]);
    }

    /** GET /vendors/{id}/gst-scrutiny — GST Scrutiny table (domestic suppliers). */
    public function gstScrutinyList(Request $request, int $id): JsonResponse
    {
        // The supplier, its primary address country and its GST scrutiny rows in one query. The rows keep
        // the order they had: the relation's id asc, then the orderByDesc('id') added to it.
        $spec = self::ORIGIN_EMBED + ['gstScrutiny' => ['cols' => self::GST_COLS, 'order' => ['"id" asc', '"id" desc']]];
        $vendor = Vendor::query()->forUser($request->user())->tap(fn ($q) => EmbeddedRelations::select($q, $spec))->findOrFail($id);
        EmbeddedRelations::hydrate([$vendor], $spec);
        $rows = $vendor->gstScrutiny->map(fn ($g) => $this->shapeGst($g))->values();
        $latest = $rows->first();
        $fresh = $latest && $latest['scrutiny_date'] && now()->diffInMonths(\Illuminate\Support\Carbon::parse($latest['scrutiny_date'])->startOfDay(), true) < 3;
        return response()->json(['data' => $rows, 'meta' => [
            'applicable'     => $this->vendorIsIndian($vendor),
            'gst_number'     => $vendor->gst_number,
            'latest_status'  => $latest['status'] ?? null,
            'is_fresh'       => (bool) $fresh,
            'freshness_note' => $latest && !$fresh ? 'GST scrutiny is older than the 3-month window — refresh before the next PO.' : null,
            'count'          => $rows->count(),
        ]]);
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $lite = $request->boolean('lite');
        // The supplier with its relations in one query (EmbeddedRelations); segments keep their own eager load.
        $spec = $lite ? self::SHOW_EMBED_LITE : self::SHOW_EMBED;
        $q = Vendor::query()->forUser($user)->with($lite ? 'segments:id,code,name' : 'segments:id,code,name,regulatory_status');
        EmbeddedRelations::select($q, $spec);
        if (!$lite) {
            // state_locked: the supplier has a PO of its client (read with the supplier, see below).
            $po = \App\Models\P2p\PurchaseOrder::withoutGlobalScope('tenant')->selectRaw('1')
                ->whereRaw('p2p_purchase_orders.client_id is not distinct from vendors.client_id')
                ->whereColumn('p2p_purchase_orders.vendor_id', 'vendors.id')->toBase();
            $q->selectRaw("exists({$po->toSql()}) as __has_po", $po->getBindings());
        }
        $vendor = $q->findOrFail($id);
        EmbeddedRelations::hydrate([$vendor], $spec);
        $hasPo = (bool) $vendor->getAttribute('__has_po');
        $vendor->offsetUnset('__has_po');
        $vendor->syncOriginal();

        if ($lite) {
            $data = $this->shapeLite($vendor);
            // Opt-in extras for View Supplier (?include=po_count,vault_summary), so it needs
            // no /p2p/orders or vault call of its own. Other ?lite=1 callers (Supplier Invoice)
            // do not ask for them and keep the same, quick response.
            $include = array_filter(array_map('trim', explode(',', (string) $request->query('include', ''))));
            if (in_array('po_count', $include, true)) {
                // What /p2p/orders?vendor_id= totals on its "All" tab (same tenant scope).
                $data['po_count'] = \App\Models\P2p\PurchaseOrder::query()->where('vendor_id', $vendor->id)->count();
            }
            if (in_array('vault_summary', $include, true)) {
                $data['vault_summary'] = $this->vaultSummary($request, (int) $vendor->id);
            }

            return response()->json([
                'data'            => $data,
                'segment_uploads' => ['data' => [], 'by_category' => [], 'count' => 0],
            ]);
        }

        $segmentUploads = $this->safeDelegate(
            fn() => (new \App\Http\Controllers\Api\SegmentDocUploadController())->indexForLoaded($request, 'supplier', $vendor)
        );

        $data = $this->shape($vendor);
        // Lock sources, product-mapping names, committed document, the segments' required doc keys and
        // the uploaded doc keys in one round trip (SegmentGuard::vendorShowLocks, same answers).
        $lockSrc  = \App\Support\SegmentGuard::vendorShowLocks((int) $vendor->id, (int) $vendor->client_id);
        $poNames  = $lockSrc['po'];
        $spiNames = $lockSrc['spi'];
        $prodNames = $lockSrc['product'];

        $allNames = array_values(array_unique(array_merge($poNames, $spiNames, $prodNames)));
        $rows = empty($allNames) ? collect() : DB::table('clm_segments')
            ->whereIn('name', $allNames)
            ->where(fn($q) => $q->where('client_id', $vendor->client_id)->orWhereNull('client_id'))
            ->get(['id', 'name']);
        $idsFor = function (array $names) use ($rows) {
            $want = array_map(fn($n) => mb_strtolower(trim((string) $n)), $names);
            return $rows->filter(fn($r) => in_array(mb_strtolower(trim((string) $r->name)), $want, true))
                ->pluck('id')->map(fn($i) => (string) $i)->values()->all();
        };
        $poIds   = $idsFor($poNames);
        $spiIds  = $idsFor($spiNames);
        $prodIds = $idsFor($prodNames);

        $data['locked_segments'] = array_values(array_unique(array_merge($poIds, $spiIds, $prodIds)));
        $reasons = [];
        foreach ($prodIds as $i) {
            $reasons[$i] = 'product';
        }
        foreach ($spiIds  as $i) {
            $reasons[$i] = 'spi';
        }
        foreach ($poIds   as $i) {
            $reasons[$i] = 'po';
        }
        $data['locked_segment_reasons'] = $reasons;

        $data['state_locked'] = $hasPo;

        // Supplier Types the form must not untick: they serve a mapped service (type id => name + service codes).
        $data['locked_type_ids'] = (object) (new ServiceSupplierMapping())->typesServingMapped(
            $vendor,
            $vendor->typeList(),   // id order, with the columns typesServingMapped() reads (SHOW_EMBED)
        );

        $data['vendor_type_lock'] = $lockSrc['committed'];
        $data['segment_required_doc_keys'] = $lockSrc['segment_doc_keys'];
        $data['uploaded_doc_keys'] = $lockSrc['uploaded'];

        return response()->json([
            'data'            => $data,
            'segment_uploads' => $segmentUploads ?: ['data' => [], 'by_category' => [], 'count' => 0],
        ]);
    }

    /**
     * The Evidence Vault's document counts, worked out as the Supplier View does
     * (vaultCounts.ts vaultLegalCounts): Standard = KYC + DD + licences, done once a
     * file is attached; Case to Case = every deal's documents and agreements, done
     * once signed. Read from the vault endpoint itself; null if it cannot be read.
     */
    private function vaultSummary(Request $request, int $vendorId): ?array
    {
        $vault = $this->safeDelegate(fn () => (new \App\Http\Controllers\Api\SegmentDocUploadController())->vault($request, 'supplier', $vendorId));
        $d = $vault['data'] ?? null;
        if (!is_array($d)) return null;

        $set = fn ($x) => $x !== null && $x !== '' && $x !== false && $x !== 0;   // JS truthiness
        $uploaded = fn ($doc) => $set($doc['attachment_url'] ?? null) || ($set($doc['attachment'] ?? null) && ($doc['attachment'] ?? null) !== '—');
        $signed = fn ($doc) => ($doc['status'] ?? null) === 'Signed' || mb_strtolower((string) ($doc['sig_state'] ?? '')) === 'completed';

        $standard = array_merge($d['company_dd'] ?? [], $d['owner_kyc'] ?? [], $d['trade_licenses'] ?? []);
        $caseDocs = [];
        foreach (array_merge($d['vendor_with_shipment'] ?? [], $d['vendor_without_shipment'] ?? []) as $deal) {
            $caseDocs = array_merge($caseDocs, $deal['docs'] ?? [], $deal['agreements'] ?? []);
        }

        return [
            'standard'     => ['done' => count(array_filter($standard, $uploaded)), 'total' => count($standard)],
            'case_to_case' => ['done' => count(array_filter($caseDocs, $signed)), 'total' => count($caseDocs)],
        ];
    }

    private function safeDelegate(\Closure $call): ?array
    {
        try {
            $res = $call();
            $decoded = json_decode($res->getContent(), true);
            return is_array($decoded) ? $decoded : null;
        } catch (\Throwable $e) {
            \Log::warning('VendorController::show safeDelegate failed: ' . $e->getMessage());
            return null;
        }
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'delete')) {
            return response()->json(['message' => $denial], 403);
        }

        $this->deleteAllVendorFiles($vendor);

        $vendor->delete();
        MasterBundleCache::bump();
        return response()->json(['id' => $vendor->id, 'deleted' => true]);
    }

    public function storeIdentity(Request $request): JsonResponse
    {
        $user = $request->user();

        $data = $request->validate([
            'id'                       => 'nullable|integer|exists:vendors,id',
            'company_name'             => 'required|string|max:255',
            'legal_name'               => 'required|string|max:255',
            'website'                  => 'nullable|string|max:500',
            'gst_applicable'           => 'nullable|string|in:Yes,No',
            'gst_number'               => 'nullable|string|max:30',
            'vendor_type_id'           => 'nullable|integer|exists:master_vendor_types,id',
            'vendor_type_ids'          => 'nullable',
            'vendor_type'              => 'nullable|string|max:255',
            'risk_level_id'            => 'nullable|integer|exists:master_risk_levels,id',
            'vendor_behaviour_id'      => 'nullable|integer|exists:master_vendor_behaviour,id',
            'vendor_behaviour'         => 'nullable|string|max:255',
            'segment_id'               => 'nullable|integer|exists:clm_segments,id',
            'segment_ids'              => 'nullable',
            'classification_id'        => 'nullable|integer|exists:master_customer_classifications,id',
            'compliance_behaviour_id'  => 'nullable|integer|exists:master_compliance_behaviours,id',
            'supplier_category'        => 'nullable|string|in:star,general,high_risk,blacklisted',
            'address'                  => 'nullable|array',
            'address.address_line'     => 'nullable|string|max:1000',
            'address.country_id'       => 'nullable|integer|exists:master_countries,id',
            'address.state_id'         => 'nullable|integer|exists:master_states,id',
            'address.state_code'       => 'nullable|string|max:32',
            'address.city'             => 'nullable|string|max:128',
            'address.pincode'          => 'nullable|string|max:16',
            'address.google_location'  => [
                'nullable',
                'string',
                'max:1000',
                'regex:/^https?:\/\/[^\s]+$/i',
            ],
        ], [], self::FIELD_LABELS);

        $address = $data['address'] ?? null;
        unset($data['address']);

        if (!empty($data['vendor_type'])) {
            $vt = VendorTypes::firstOrCreate(
                ['client_id' => $user->client_id, 'name' => trim($data['vendor_type'])],
                ['status' => 'Active', 'created_by' => $user->id],
            );
            $data['vendor_type_id'] = $vt->id;
        }
        unset($data['vendor_type']);

        // Supplier Type is multi-select: vendor_type_ids[] (or "1,2"); vendor_type_id alone still works.
        // vendors.vendor_type_id keeps the first (primary) type.
        $typeIds = $this->normalizeTypeIds($request->input('vendor_type_ids'), $data['vendor_type_id'] ?? null, $user);
        $typesGiven = $request->has('vendor_type_ids') || array_key_exists('vendor_type_id', $data);
        unset($data['vendor_type_ids']);
        if ($typesGiven) {
            $data['vendor_type_id'] = $typeIds[0] ?? null;
        }

        if (!empty($data['id']) && $typesGiven) {
            $existing = Vendor::query()->forUser($user)
                ->with(['vendorType:id,name,kind,service_type,classification', 'vendorTypes:id,name,kind,service_type,classification'])
                ->find($data['id']);
            $oldTypeIds = $existing ? $existing->typeList()->pluck('id')->map(fn ($x) => (int) $x)->all() : [];
            $removed = array_diff($oldTypeIds, $typeIds);
            if ($existing && $removed) {
                // A type that serves a mapped service stays until those services are unmapped.
                $held = (new ServiceSupplierMapping())->typesServingMapped(
                    $existing,
                    $existing->typeList()->filter(fn ($t) => in_array((int) $t->id, $removed, true)),
                );
                if ($held) {
                    $parts = array_map(fn ($h) => $h['name'] . ' (' . implode(', ', $h['services']) . ')', $held);
                    throw ValidationException::withMessages([
                        'vendor_type' => ['Supplier Type ' . implode(', ', $parts) . ' has services mapped to this supplier. Unmap those services first, then remove the type.'],
                    ]);
                }
            }
            if ($existing && $removed) {
                $held = \App\Support\SegmentGuard::vendorCommittedDocument(
                    (int) $existing->id,
                    (int) $existing->client_id,
                );
                if ($held) {
                    $doc = $held === 'po' ? 'a Purchase Order' : 'a Supplier Invoice';
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'vendor_type' => ["This supplier is already on {$doc}, so its existing Supplier Type(s) can no longer be removed (new types can still be added)."],
                    ]);
                }
            }
        }

        if (!empty($data['vendor_behaviour'])) {
            $vb = \App\Models\Masters\VendorBehaviour::firstOrCreate(
                ['client_id' => $user->client_id, 'name' => trim($data['vendor_behaviour'])],
                ['branch_id' => $user->branch_id, 'status' => 'Active', 'created_by' => $user->id],
            );
            $data['vendor_behaviour_id'] = $vb->id;
        }
        unset($data['vendor_behaviour']);

        $segIds = $this->normalizeSegmentIds($request->input('segment_ids'), $data['segment_id'] ?? null, (int) $user->client_id);
        $data['segment_id'] = $segIds[0] ?? null;
        unset($data['segment_ids']);

        $countryId = $address['country_id'] ?? null;

        if (!$countryId && !empty($data['id'])) {
            $countryId = DB::table('vendor_addresses')
                ->where('vendor_id', (int) $data['id'])
                ->where('is_primary', true)
                ->value('country_id');
        }
        $isIndia = $countryId && DB::table('master_countries')
            ->where('id', $countryId)->whereRaw('LOWER(name) = ?', ['india'])->exists();
        $isIntl  = $countryId && !$isIndia;

        if (!$isIntl && ($data['gst_applicable'] ?? null) === 'No') {
            $data['gst_number'] = null;
        }

        if ($isIntl) {
            $tin = trim((string) ($data['gst_number'] ?? ''));
            if ($tin === '') {
                return response()->json([
                    'message' => 'Tax Identification Number (TIN) is required for an international supplier.',
                    'errors'  => ['gst_number' => ['Tax Identification Number (TIN) is required.']],
                ], 422);
            }
            if (!preg_match('#^[A-Za-z0-9-/. ]{3,30}$#', $tin)) {
                return response()->json([
                    'message' => 'Tax Identification Number (TIN) is invalid.',
                    'errors'  => ['gst_number' => ['TIN must be 3–30 characters: letters, digits, hyphen, slash, period and spaces only.']],
                ], 422);
            }
            $data['gst_number'] = strtoupper($tin);
        }

        if ($isIndia && ($data['gst_applicable'] ?? null) !== 'Yes') {
            return response()->json([
                'message' => 'GST is mandatory for an Indian supplier — set GST Applicable to Yes.',
                'errors'  => ['gst_applicable' => ['GST is mandatory for an Indian supplier.']],
            ], 422);
        }

        if ($isIndia && trim((string) ($data['gst_number'] ?? '')) === '') {
            return response()->json([
                'message' => 'GST Number is required for a domestic supplier.',
                'errors'  => ['gst_number' => ['GST Number is required for a domestic supplier.']],
            ], 422);
        }

        if ($isIntl) {
            // International: GST does not apply (stored as "No"), and no GST state code.
            $data['gst_applicable'] = 'No';
            if (is_array($address)) $address['state_code'] = null;
        } elseif (($data['gst_applicable'] ?? null) === 'Yes' && !empty($data['gst_number'])) {
            $gst = strtoupper(trim((string) $data['gst_number']));
            if (!preg_match('/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $gst)) {
                return response()->json([
                    'message' => 'GST Number must be a valid 15-character GSTIN, e.g. 27AAAAA0000A1Z5.',
                    'errors'  => ['gst_number' => ['GST Number must be a valid 15-character GSTIN.']],
                ], 422);
            }
            $data['gst_number'] = $gst;

            // Domestic: State Code is required, comes from the State when not sent,
            // and must equal the first 2 digits of the GSTIN.
            if (!is_array($address) && !empty($data['id'])) {
                // No address in this call: check against the saved one.
                $saved = DB::table('vendor_addresses')->where('vendor_id', (int) $data['id'])->where('is_primary', true)->first(['state_id', 'state_code']);
                $savedCode = $saved ? $this->domesticStateCode($saved->state_id, $saved->state_code) : null;
                if ($savedCode && ($err = $this->stateCodeError($savedCode, null, $gst))) {
                    return response()->json(['message' => $err, 'errors' => ['gst_number' => [$err]]], 422);
                }
            } elseif (is_array($address)) {
                $stateCode = $this->domesticStateCode($address['state_id'] ?? null, $address['state_code'] ?? null);
                if ($stateCode === null) {
                    return response()->json([
                        'message' => 'State Code is required for a domestic supplier.',
                        'errors'  => ['address.state_code' => ['State Code is required for a domestic supplier.']],
                    ], 422);
                }
                if ($err = $this->stateCodeError($stateCode, $address['state_id'] ?? null, $gst)) {
                    return response()->json(['message' => $err, 'errors' => ['address.state_code' => [$err]]], 422);
                }
                $address['state_code'] = $stateCode;
            }
        }

        $isEdit = isset($data['id']);
        $vendor = null;
        if ($isEdit) {
            $vendor = Vendor::query()->forUser($user)->findOrFail($data['id']);
            if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
                return response()->json(['message' => $denial], 403);
            }
        }

        if (($data['gst_applicable'] ?? null) === 'Yes' && !empty($data['gst_number'])) {
            $this->assertGstUniqueForClient(
                (int) $user->client_id,
                $data['gst_number'],
                $isEdit ? (int) $data['id'] : null,
            );
        }

        $oldSegIds = ($isEdit && $vendor)
            ? DB::table('vendor_segments')->where('vendor_id', $vendor->id)->pluck('segment_id')->all()
            : [];
        $orphanUploads     = collect();
        $confirmDocRemoval = $request->boolean('confirm_segment_doc_removal');
        if ($isEdit && $vendor) {
            $removedIds = array_values(array_diff(
                array_map('intval', $oldSegIds),
                array_map('intval', $segIds),
            ));
            if (!empty($removedIds)) {
                $removedNames   = DB::table('clm_segments')->whereIn('id', $removedIds)->pluck('name')->all();
                $remainingNames = DB::table('clm_segments')->whereIn('id', array_map('intval', $segIds))->pluck('name')->all();
                $mapBlocked = \App\Support\SegmentGuard::blockedByProductMapping(\App\Models\Vendor::class, (int) $vendor->id, (int) $vendor->client_id, $removedNames);
                if (!empty($mapBlocked)) {
                    return response()->json([
                        'message' => 'This Segment cannot be removed because the Supplier is currently associated with one or more Products under this Segment. Please remove the Product dependency before removing this Segment.',
                        'errors'  => ['segment_ids' => ['Segment(s) mapped to a supplier product cannot be removed: ' . implode(', ', $mapBlocked) . '.']],
                    ], 422);
                }
                $blocked = \App\Support\SegmentGuard::blockedByCompletedDocs(\App\Models\Vendor::class, (int) $vendor->id, (int) $vendor->client_id, $removedNames);
                if (!empty($blocked)) {
                    return response()->json([
                        'message' => 'Cannot remove ' . implode(', ', $blocked) . ' — a product on a Purchase Order or Supplier Invoice belongs to it.',
                        'errors'  => ['segment_ids' => ['Segment(s) used by a PO / Supplier Invoice product cannot be removed: ' . implode(', ', $blocked) . '.']],
                    ], 422);
                }
                $orphanUploads = \App\Support\SegmentGuard::orphanUploads(\App\Models\Vendor::class, (int) $vendor->id, (int) $vendor->client_id, $removedNames, $remainingNames);
                if ($orphanUploads->isNotEmpty() && !$confirmDocRemoval) {
                    return response()->json([
                        'requires_doc_confirmation' => true,
                        'message' => 'Removing this segment will delete ' . $orphanUploads->count() . ' document(s) used only by it. Shared documents are kept. Confirm to proceed.',
                        'orphan_documents' => $orphanUploads->map(fn($d) => [
                            'id'       => $d->id,
                            'name'     => $d->attachment_name ?: ($d->doc_name ?: ('Document #' . $d->id)),
                            'category' => $d->category,
                        ])->values(),
                    ], 409);
                }
            }
        }

        DB::transaction(function () use (&$vendor, $isEdit, $user, $data, $segIds, $address, $oldSegIds, $orphanUploads, $confirmDocRemoval, $typeIds, $typesGiven) {
            if ($isEdit) {
                $vendor->fill($data);
                $vendor->step_completed = max((int) $vendor->step_completed, 1);
                $vendor->save();
            } else {
                $vendor = new Vendor($data);
                $vendor->client_id  = $user->client_id;
                $vendor->branch_id  = $user->branch_id;
                $vendor->created_by = $user->id;
                $vendor->status     = 'draft';
                $vendor->step_completed = 1;
                $vendor->save();
                if ($user->client_id !== null) {
                    DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
                }
                $vendor->vendor_code = $this->nextVendorCode($user->client_id, $user->branch_id);
                $vendor->save();
            }

            $vendor->segments()->sync($segIds);
            if ($typesGiven) {
                $vendor->vendorTypes()->sync($typeIds);
            }

            if ($confirmDocRemoval && $orphanUploads->isNotEmpty()) {
                foreach ($orphanUploads as $u) {
                    if ($u->attachment_path) {
                        try {
                            \Illuminate\Support\Facades\Storage::disk('public')->delete($u->attachment_path);
                        } catch (\Throwable $e) {
                        }
                    }
                    $u->delete();
                }
            }

            if (is_array($address) && array_filter($address, fn($v) => $v !== null && $v !== '')) {
                $addrFields = [
                    'address_line' => $address['address_line'] ?? null,
                    'country_id'   => $address['country_id']   ?? null,
                    'state_id'     => $address['state_id']     ?? null,
                    'state_code'   => $address['state_code']   ?? null,
                    'city'         => $address['city']         ?? null,
                    'pincode'      => $address['pincode']      ?? null,
                    'google_location' => $address['google_location'] ?? null,
                ];
                $primary = $vendor->addresses()->where('is_primary', true)->first();
                if ($primary) {
                    $primary->fill($addrFields);
                    if (!$primary->address_type) $primary->address_type = 'Registered Office';
                    $primary->save();
                } else {
                    $vendor->addresses()->create(array_merge($addrFields, [
                        'address_type' => 'Registered Office',
                        'is_primary'   => true,
                        'contact_name' => '',
                    ]));
                }
            }
        });

        MasterBundleCache::bump();

        $vendor->load(self::SHOW_WITH);
        return response()->json(['data' => $this->shape($vendor)]);
    }

    private function normalizeSegmentIds($raw, $fallbackId = null, ?int $clientId = null): array
    {
        $ids = collect(is_array($raw) ? $raw : (is_string($raw) ? explode(',', $raw) : []))
            ->map(fn($v) => (int) trim((string) $v))
            ->filter(fn($v) => $v > 0);

        if ($ids->isEmpty() && $fallbackId) {
            $ids = collect([(int) $fallbackId]);
        }

        $ids = $ids->unique()->values();
        if ($ids->isEmpty()) return [];

        $existing = DB::table('clm_segments')
            ->whereIn('id', $ids->all())
            ->when($clientId, fn($q) => $q->where('client_id', $clientId))
            ->pluck('id')->flip();
        return $ids->filter(fn($id) => $existing->has($id))->values()->all();
    }

    /** Supplier Type ids from vendor_type_ids (array or "1,2") with vendor_type_id as fallback; only visible, existing types. */
    private function normalizeTypeIds($raw, $fallbackId, $user): array
    {
        $ids = collect(is_array($raw) ? $raw : (is_string($raw) || is_int($raw) ? explode(',', (string) $raw) : []))
            ->map(fn ($v) => (int) trim((string) $v))->filter(fn ($v) => $v > 0);
        if ($ids->isEmpty() && $fallbackId) $ids = collect([(int) $fallbackId]);
        $ids = $ids->unique()->values();
        if ($ids->isEmpty()) return [];

        $found = VendorTypes::query()->whereIn('id', $ids->all())
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $user))
            ->pluck('id')->map(fn ($x) => (int) $x)->flip();
        $missing = $ids->reject(fn ($id) => $found->has($id))->values()->all();
        if ($missing) {
            throw ValidationException::withMessages(['vendor_type_ids' => ['Unknown Supplier Type id(s): ' . implode(', ', $missing) . '.']]);
        }
        return $ids->all();
    }

    /** Domestic GST state code: the one sent, else the State's code from the State Code master. */
    private function domesticStateCode($stateId, $stateCode): ?string
    {
        $code = trim((string) $stateCode);
        if ($code === '' && $stateId) {
            $code = (string) DB::table('master_state_codes')->where('state_id', (string) $stateId)
                ->orderByRaw('client_id IS NULL DESC')->value('state_code');
        }
        if ($code === '') return null;
        return ctype_digit($code) ? str_pad($code, 2, '0', STR_PAD_LEFT) : $code;
    }

    private function stateCodeError(string $code, $stateId, ?string $gst): ?string
    {
        if (!preg_match('/^\d{2}$/', $code)) return 'State Code must be 2 digits, e.g. 27.';
        if ($stateId) {
            $expected = DB::table('master_state_codes')->where('state_id', (string) $stateId)->pluck('state_code')
                ->map(fn ($c) => str_pad((string) $c, 2, '0', STR_PAD_LEFT))->all();
            if ($expected && !in_array($code, $expected, true)) {
                return "State Code {$code} does not belong to the selected State (its code is " . implode(' / ', $expected) . ').';
            }
        }
        if ($gst && substr(strtoupper($gst), 0, 2) !== $code) {
            $stateName = $stateId ? DB::table('master_states')->where('id', $stateId)->value('name') : null;
            return $stateName
                ? "GST Number must start with {$code}, the state code of {$stateName}."
                : "GST Number must start with the state code {$code}.";
        }
        return null;
    }

    public function storeContacts(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'primary_address'                          => 'required|array',
            'primary_address.address_type'             => 'nullable|string|max:64',
            'primary_address.address_line'             => 'nullable|string|max:1000',
            'primary_address.country_id'               => 'nullable|integer|exists:master_countries,id',
            'primary_address.state_id'                 => 'nullable|integer|exists:master_states,id',
            'primary_address.state_code'               => 'nullable|string|max:32',
            'primary_address.city'                     => 'nullable|string|max:128',
            'primary_address.pincode'                  => 'nullable|string|max:16',
            'primary_address.google_location'          => [
                'nullable',
                'string',
                'max:1000',
                'regex:/^https?:\/\/[^\s]+$/i',
            ],
            'primary_address.contact_name'             => 'required|string|max:255',
            'primary_address.designation'              => 'nullable|string|max:128',
            'primary_address.contact_no'               => 'nullable|string|max:32',
            'primary_address.email'                    => 'nullable|email|max:255',
            'primary_address.whatsapp_enabled'         => 'nullable|boolean',
            'primary_address.attachment_path'          => 'nullable|string|max:500',
            'primary_attachment'                       => 'nullable|file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,
            'convert_supplier_id'                      => 'nullable|integer',
        ], [], self::FIELD_LABELS);

        // Same address rule as Stage 1: domestic keeps a 2-digit GST State Code that
        // matches the GSTIN; an international address has no State Code.
        $pa = $data['primary_address'];
        $paCountry = $pa['country_id'] ?? DB::table('vendor_addresses')->where('vendor_id', $vendor->id)->where('is_primary', true)->value('country_id');
        $paIndia = !$paCountry || DB::table('master_countries')->where('id', $paCountry)->whereRaw('LOWER(name) = ?', ['india'])->exists();
        if (!$paIndia) {
            $data['primary_address']['state_code'] = null;
        } elseif (!empty($pa['state_id']) || !empty($pa['state_code'])) {
            $code = $this->domesticStateCode($pa['state_id'] ?? null, $pa['state_code'] ?? null);
            if ($code && ($err = $this->stateCodeError($code, $pa['state_id'] ?? null, $vendor->gst_applicable === 'Yes' ? $vendor->gst_number : null))) {
                return response()->json(['message' => $err, 'errors' => ['primary_address.state_code' => [$err]]], 422);
            }
            $data['primary_address']['state_code'] = $code;
        }

        $convertSource = null;
        if (! empty($data['convert_supplier_id'])) {
            $convertSource = \App\Models\P2p\Supplier::where('client_id', $user->client_id)->find($data['convert_supplier_id']);
            if (! $convertSource || ($convertSource->converted_vendor_id && (int) $convertSource->converted_vendor_id !== (int) $vendor->id)) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'convert_supplier_id' => ['This New Supplier cannot be converted into this supplier.'],
                ]);
            }
            Vendor::$convertingSupplierId = (int) $convertSource->id;
        }

        $oldPrimaryAttachment = optional($vendor->addresses()->where('is_primary', true)->first())->attachment_path;

        try {
            $this->assertContactEmailFree($vendor, $data['primary_address']['email'] ?? null, 'primary_address.email', null, true);

            DB::transaction(function () use ($request, $vendor, $data, $oldPrimaryAttachment) {
                // Lock the supplier so parallel saves cannot both pass the email check.
                Vendor::whereKey($vendor->id)->lockForUpdate()->first();
                $this->assertContactEmailFree($vendor, $data['primary_address']['email'] ?? null, 'primary_address.email', null, true);

                $vendor->addresses()->where('is_primary', true)->delete();

                $primaryAttachment = $this->absorbFile(
                    $request,
                    'primary_attachment',
                    $vendor->id,
                    'contact',
                    $data['primary_address']['attachment_path'] ?? null,
                );

                $primary = new VendorAddress(array_merge($data['primary_address'], [
                    'vendor_id'       => $vendor->id,
                    'is_primary'      => true,
                    'attachment_path' => $primaryAttachment,
                ]));
                $primary->save();

                $primaryEmail = $data['primary_address']['email'] ?? null;
                $primaryEmail = $primaryEmail === null ? null : Str::lower(trim($primaryEmail));
                $data['primary_address']['email'] = $primaryEmail;
                $vendor->primary_email  = $primaryEmail;
                $vendor->step_completed = max((int) $vendor->step_completed, 1);
                $vendor->save();

                if ($oldPrimaryAttachment && $oldPrimaryAttachment !== $primaryAttachment) {
                    try {
                        Storage::disk('public')->delete($oldPrimaryAttachment);
                    } catch (\Throwable $e) {
                    }
                }
            });
        } finally {
            Vendor::$convertingSupplierId = null;
        }

        // Register the conversion here, not only at the end of the form: the
        // link lived solely in the final /convert POST, so abandoning the form
        // mid-way left an orphaned vendor, the New Supplier unlinked, and the
        // Convert button still showing — and each retry made another vendor.
        if ($convertSource && (int) $convertSource->converted_vendor_id !== (int) $vendor->id) {
            DB::transaction(function () use ($convertSource, $vendor, $user) {
                \App\Models\P2p\SourcingProductSupplier::where('source', 'new')
                    ->where('supplier_id', $convertSource->id)->get()
                    ->each(function ($row) use ($vendor) {
                        $dup = \App\Models\P2p\SourcingProductSupplier::where('sourcing_product_id', $row->sourcing_product_id)
                            ->where('source', 'master')->where('supplier_id', $vendor->id)->exists();
                        if ($dup) { $row->delete(); return; }
                        $row->update(['source' => 'master', 'supplier_id' => $vendor->id, 'name' => $vendor->company_name]);
                    });
                $convertSource->update([
                    'converted_vendor_id' => $vendor->id,
                    'converted_at'        => now(),
                    'converted_by'        => $user->id,
                ]);
            });
        }

        $vendor->load(self::SHOW_WITH);
        return response()->json(['data' => $this->shape($vendor)]);
    }

    public function storeContact(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $this->validateContact($request);
        $this->assertContactEmailFree($vendor, $data['email'] ?? null, 'email');
        $path = $this->absorbFile($request, 'attachment', $vendor->id, 'contact', $data['attachment_path'] ?? null);

        try {
            $row = DB::transaction(function () use ($vendor, $data, $path) {
                // Lock the supplier so a double-click / parallel request cannot add the same email twice.
                Vendor::whereKey($vendor->id)->lockForUpdate()->first();
                $this->assertContactEmailFree($vendor, $data['email'] ?? null, 'email');

                return VendorAddress::create([
                    'vendor_id'        => $vendor->id,
                    'is_primary'       => false,
                    'contact_name'     => $data['contact_name'],
                    'designation'      => $data['designation'] ?? null,
                    'contact_no'       => $data['contact_no'] ?? null,
                    'email'            => $data['email'] ?? null,
                    'whatsapp_enabled' => $data['whatsapp_enabled'] ?? false,
                    'attachment_path'  => $path,
                ]);
            });
        } catch (ValidationException $e) {
            if ($path && $path !== ($data['attachment_path'] ?? null)) {
                try { Storage::disk('public')->delete($path); } catch (\Throwable $ignored) {}
            }
            throw $e;
        }

        return response()->json(['data' => $this->shapeContact($row)], 201);
    }

    public function updateContact(Request $request, int $id, int $contactId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = VendorAddress::where('vendor_id', $vendor->id)
            ->where('is_primary', false)
            ->findOrFail($contactId);

        $data = $this->validateContact($request);
        $this->assertContactEmailFree($vendor, $data['email'] ?? null, 'email', $row->id);
        $old = $row->attachment_path;
        $removeAttachment = filter_var($request->input('remove_attachment', false), FILTER_VALIDATE_BOOLEAN);
        $fallback = $removeAttachment ? null : ($data['attachment_path'] ?? $old);
        $path = $this->absorbFile($request, 'attachment', $vendor->id, 'contact', $fallback);

        try {
            DB::transaction(function () use ($vendor, $row, $data, $path) {
                Vendor::whereKey($vendor->id)->lockForUpdate()->first();
                $this->assertContactEmailFree($vendor, $data['email'] ?? null, 'email', $row->id);

                $row->update([
                    'contact_name'     => $data['contact_name'],
                    'designation'      => $data['designation'] ?? null,
                    'contact_no'       => $data['contact_no'] ?? null,
                    'email'            => $data['email'] ?? null,
                    'whatsapp_enabled' => $data['whatsapp_enabled'] ?? false,
                    'attachment_path'  => $path,
                ]);
            });
        } catch (ValidationException $e) {
            if ($path && $path !== $fallback) {
                try { Storage::disk('public')->delete($path); } catch (\Throwable $ignored) {}
            }
            throw $e;
        }

        if ($old && $old !== $path) {
            try {
                Storage::disk('public')->delete($old);
            } catch (\Throwable $e) {
            }
        }

        return response()->json(['data' => $this->shapeContact($row->fresh())]);
    }

    public function destroyContact(Request $request, int $id, int $contactId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = VendorAddress::where('vendor_id', $vendor->id)
            ->where('is_primary', false)
            ->findOrFail($contactId);

        $old = $row->attachment_path;
        $row->delete();
        if ($old) {
            try {
                Storage::disk('public')->delete($old);
            } catch (\Throwable $e) {
            }
        }

        return response()->json(['message' => 'Contact deleted']);
    }

    private function validateContact(Request $request): array
    {
        $data = $request->validate([
            'contact_name'     => 'required|string|max:255',
            'designation'      => 'nullable|string|max:128',
            'contact_no'       => 'nullable|string|max:32',
            'email'            => 'nullable|email|max:255',
            'whatsapp_enabled' => 'nullable|boolean',
            'attachment'       => 'nullable|file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,
            'attachment_path'  => 'nullable|string|max:500',
        ], [], self::FIELD_LABELS);

        if (isset($data['email'])) {
            $data['email'] = $data['email'] === null ? null : Str::lower(trim($data['email']));
        }

        return $data;
    }

    /** Supplier / contact-person email must be unique (same supplier and across suppliers). */
    private function assertContactEmailFree(Vendor $vendor, ?string $email, string $field, ?int $exceptAddressId = null, bool $replacingPrimary = false): void
    {
        $msg = SupplierContactEmail::conflict($vendor, $vendor->client_id, $email, $exceptAddressId, $replacingPrimary);
        if ($msg) {
            throw ValidationException::withMessages([$field => [$msg]]);
        }
    }

    private function shapeContact(VendorAddress $a): array
    {
        return [
            'id'               => $a->id,
            'contact_name'     => $a->contact_name,
            'designation'      => $a->designation,
            'contact_no'       => $a->contact_no,
            'email'            => $a->email,
            'whatsapp_enabled' => (bool) $a->whatsapp_enabled,
            'attachment_path'  => $a->attachment_path,
            'attachment_url'   => file_url($a->attachment_path),
        ];
    }

    public function storeBankAccount(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $this->validateBank($request, $vendor);

        if (VendorBankAccount::where('vendor_id', $vendor->id)
            ->where('account_number', $data['account_number'])
            ->exists()
        ) {
            return response()->json([
                'message' => 'This account number is already added for this supplier.',
                'errors'  => ['account_number' => ['This account number is already added for this supplier.']],
            ], 422);
        }

        $path = $this->absorbFile($request, 'cheque', $vendor->id, 'cheque', $data['cheque_path'] ?? null);

        $row = VendorBankAccount::create([
            'vendor_id'      => $vendor->id,
            'bank_name'      => $data['bank_name'],
            'branch_name'    => $data['branch_name'],
            'account_number' => $data['account_number'],
            'ifsc'           => strtoupper($data['ifsc']),
            'branch_address' => $data['branch_address'] ?? null,
            'cheque_path'    => $path,
            'created_by'     => $user->id,
        ]);

        return response()->json(['data' => $this->shapeBank($row)], 201);
    }

    public function updateBankAccount(Request $request, int $id, int $bankId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = VendorBankAccount::where('vendor_id', $vendor->id)->findOrFail($bankId);
        $data = $this->validateBank($request, $vendor);

        if (VendorBankAccount::where('vendor_id', $vendor->id)
            ->where('account_number', $data['account_number'])
            ->where('id', '!=', $row->id)
            ->exists()
        ) {
            return response()->json([
                'message' => 'This account number is already added for this supplier.',
                'errors'  => ['account_number' => ['This account number is already added for this supplier.']],
            ], 422);
        }

        $old = $row->cheque_path;
        $path = $this->absorbFile($request, 'cheque', $vendor->id, 'cheque', $data['cheque_path'] ?? $old);

        $row->update([
            'bank_name'      => $data['bank_name'],
            'branch_name'    => $data['branch_name'],
            'account_number' => $data['account_number'],
            'ifsc'           => strtoupper($data['ifsc']),
            'branch_address' => $data['branch_address'] ?? null,
            'cheque_path'    => $path,
        ]);

        if ($old && $old !== $path) {
            try {
                Storage::disk('public')->delete($old);
            } catch (\Throwable $e) {
            }
        }

        return response()->json(['data' => $this->shapeBank($row->fresh())]);
    }

    public function destroyBankAccount(Request $request, int $id, int $bankId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = VendorBankAccount::where('vendor_id', $vendor->id)->findOrFail($bankId);
        $old = $row->cheque_path;
        $row->forceDelete();
        if ($old) {
            try {
                Storage::disk('public')->delete($old);
            } catch (\Throwable $e) {
            }
        }

        return response()->json(['message' => 'Bank account deleted']);
    }

    private function validateBank(Request $request, ?Vendor $vendor = null): array
    {
        $isIntl = $vendor !== null && !$this->vendorIsIndian($vendor);

        // International form sends "SWIFT / BIC Code" — stored in the same routing column as IFSC.
        if ($request->filled('swift_code') && !$request->filled('ifsc')) {
            $request->merge(['ifsc' => $request->input('swift_code')]);
        }
        $request->merge(array_filter([
            'ifsc'           => $request->filled('ifsc') ? strtoupper(preg_replace('/\s+/', '', (string) $request->input('ifsc'))) : null,
            'account_number' => $request->filled('account_number') ? preg_replace('/\s+/', '', (string) $request->input('account_number')) : null,
        ], fn ($v) => $v !== null));

        $routingRule = $isIntl
            ? 'regex:/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/'
            : 'regex:/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/';
        $routingMsg = $isIntl
            ? 'SWIFT / BIC is invalid (8 or 11 characters: 6 letters then alphanumeric, e.g. HDFCINBB or HDFCINBBXXX).'
            : 'IFSC Code is invalid (format: 4 letters + 0 + 6 characters, e.g. HDFC0001234).';

        $accountRule = $isIntl
            ? 'regex:/^[A-Za-z0-9]{6,34}$/'
            : 'regex:/^[0-9]{9,18}$/';
        $accountMsg = $isIntl
            ? 'Account No / IBAN must be 6–34 letters or digits, with no spaces.'
            : 'Account Number must be 9–18 digits.';

        return $request->validate([
            'bank_name'      => 'required|string|max:255',
            'branch_name'    => 'required|string|max:255',
            'account_number' => ['required', 'string', $accountRule],
            'ifsc'           => ['required', 'string', $routingRule],
            'swift_code'     => 'nullable|string|max:16',
            'branch_address' => 'nullable|string|max:500',
            'cheque'         => 'nullable|file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,
            'cheque_path'    => 'nullable|string|max:500',
        ], [
            'account_number.regex' => $accountMsg,
            'ifsc.regex'           => $routingMsg,
        ], [], self::FIELD_LABELS);
    }

    private function vendorIsIndian(Vendor $vendor): bool
    {
        // Read with the supplier (ORIGIN_EMBED): the same answer without the two reads below.
        if ($vendor->relationLoaded('primaryAddress') && (!$vendor->primaryAddress || $vendor->primaryAddress->relationLoaded('country'))) {
            $p = $vendor->primaryAddress;
            if (!$p?->country_id) return true;
            return $p->country !== null && mb_strtolower((string) $p->country->name) === 'india';
        }
        $countryId = $vendor->primaryAddress?->country_id
            ?? $vendor->addresses()->where('is_primary', true)->value('country_id');
        if (!$countryId) return true;
        return DB::table('master_countries')
            ->where('id', $countryId)
            ->whereRaw('LOWER(name) = ?', ['india'])
            ->exists();
    }

    private function shapeBank(VendorBankAccount $b, ?bool $intl = null): array
    {
        $intl ??= $b->vendor ? !$this->vendorIsIndian($b->vendor) : false;
        return [
            'id'             => $b->id,
            'bank_name'      => $b->bank_name,
            'branch_name'    => $b->branch_name,
            'account_number' => $b->account_number,
            'ifsc'           => $b->ifsc,
            'swift_code'     => $intl ? $b->ifsc : null,
            'ifsc_code'      => $intl ? null : $b->ifsc,
            'routing_label'  => $intl ? 'SWIFT / BIC Code' : 'IFSC Code',
            'branch_address' => $b->branch_address,
            'cheque_path'    => $b->cheque_path,
            'cheque_url'     => file_url($b->cheque_path),
        ];
    }

    public function storeGstScrutiny(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        if ($resp = $this->gstScrutinyDenied($vendor)) return $resp;
        $data = $this->validateGst($request);
        $gst = strtoupper($data['gst_number']);
        if ($vendor->gst_number && strtoupper((string) $vendor->gst_number) !== $gst) {
            return response()->json([
                'message' => "GST Scrutiny must be for the supplier's GST Number {$vendor->gst_number}.",
                'errors'  => ['gst_number' => ["Use the supplier's GST Number {$vendor->gst_number} (change it in Supplier Legal Identity first)."]],
            ], 422);
        }
        $this->assertGstNumberUnique($vendor, $gst);
        $row = VendorGstScrutiny::create([
            'vendor_id'               => $vendor->id,
            'gst_number'              => $gst,
            'status'                  => $data['status'] ?? 'Active',
            'last_filing_date'        => $data['last_filing_date'] ?? null,
            'prev_non_gst_2a_invoice' => $data['prev_non_gst_2a_invoice'] ?? null,
            'red_flags'               => $data['red_flags'] ?? null,
            'created_by'              => $user->id,
        ]);

        VendorGstScrutiny::where('vendor_id', $vendor->id)->update(['gst_number' => $gst]);

        return response()->json(['data' => $this->shapeGst($row)], 201);
    }

    public function updateGstScrutiny(Request $request, int $id, int $gstId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = VendorGstScrutiny::where('vendor_id', $vendor->id)->findOrFail($gstId);
        if ($resp = $this->gstScrutinyDenied($vendor)) return $resp;
        $data = $this->validateGst($request);
        $gst = strtoupper($data['gst_number']);
        if ($vendor->gst_number && strtoupper((string) $vendor->gst_number) !== $gst) {
            return response()->json([
                'message' => "GST Scrutiny must be for the supplier's GST Number {$vendor->gst_number}.",
                'errors'  => ['gst_number' => ["Use the supplier's GST Number {$vendor->gst_number} (change it in Supplier Legal Identity first)."]],
            ], 422);
        }
        $this->assertGstNumberUnique($vendor, $gst);
        $row->update([
            'gst_number'              => $gst,
            'status'                  => $data['status'] ?? 'Active',
            'last_filing_date'        => $data['last_filing_date'] ?? null,
            'prev_non_gst_2a_invoice' => $data['prev_non_gst_2a_invoice'] ?? null,
            'red_flags'               => $data['red_flags'] ?? null,
        ]);

        VendorGstScrutiny::where('vendor_id', $vendor->id)->update(['gst_number' => $gst]);

        return response()->json(['data' => $this->shapeGst($row->fresh())]);
    }

    public function destroyGstScrutiny(Request $request, int $id, int $gstId): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        VendorGstScrutiny::where('vendor_id', $vendor->id)->findOrFail($gstId)->forceDelete();
        return response()->json(['message' => 'GST scrutiny deleted']);
    }

    private function assertGstNumberUnique(Vendor $vendor, string $gstNumber): void
    {
        $this->assertGstUniqueForClient((int) $vendor->client_id, $gstNumber, (int) $vendor->id);
    }

    private function assertGstUniqueForClient(int $clientId, string $gstNumber, ?int $exceptVendorId = null): void
    {
        $gst = strtoupper(trim($gstNumber));
        if ($gst === '') return;

        $onVendor = Vendor::query()
            ->where('client_id', $clientId)
            ->where('gst_number', $gst)
            ->when($exceptVendorId, fn($q) => $q->where('id', '!=', $exceptVendorId))
            ->exists();

        $onScrutiny = VendorGstScrutiny::query()
            ->where('gst_number', $gst)
            ->when($exceptVendorId, fn($q) => $q->where('vendor_id', '!=', $exceptVendorId))
            ->whereHas('vendor', fn($q) => $q->where('client_id', $clientId))
            ->exists();

        if ($onVendor || $onScrutiny) {
            abort(response()->json([
                'message' => "GST number {$gst} is already registered to another supplier.",
                'errors'  => ['gst_number' => ['This GST number is already registered to another supplier.']],
            ], 422));
        }
    }

    /** GST Scrutiny is for domestic (Indian) suppliers only. */
    private function gstScrutinyDenied(Vendor $vendor): ?JsonResponse
    {
        if ($this->vendorIsIndian($vendor)) return null;
        return response()->json([
            'message' => 'GST Scrutiny is only for domestic suppliers — an international supplier has no GST.',
            'errors'  => ['gst_number' => ['GST Scrutiny is only for domestic suppliers.']],
        ], 422);
    }

    private function validateGst(Request $request): array
    {
        if ($request->filled('gst_number')) {
            $request->merge(['gst_number' => strtoupper(preg_replace('/\s+/', '', (string) $request->input('gst_number')))]);
        }
        return $request->validate([
            'gst_number'              => ['required', 'string', 'regex:/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/'],
            'status'                  => ['nullable', Rule::in(['Active', 'Suspended', 'Cancelled', 'Inactive'])],
            'last_filing_date'        => 'nullable|date',
            'prev_non_gst_2a_invoice' => 'nullable|string|max:255',
            'red_flags'               => 'nullable|string|max:2000',
        ], [
            'gst_number.regex' => 'GST Number must be a valid 15-character GSTIN, e.g. 27AAAAA0000A1Z5.',
        ], self::FIELD_LABELS);
    }

    private function shapeGst(VendorGstScrutiny $g): array
    {
        return [
            'id'                       => $g->id,
            'gst_number'               => $g->gst_number,
            'status'                   => $g->status,
            'scrutiny_date'            => optional($g->created_at)->toDateString(),
            'last_filing_date'         => optional($g->last_filing_date)->toDateString(),
            'prev_non_gst_2a_invoice'  => $g->prev_non_gst_2a_invoice,
            'red_flags'                => $g->red_flags,
        ];
    }

    public function storeKyc(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'due_diligence'                     => 'nullable|array',
            'due_diligence.*.code'              => 'nullable|string|max:32',
            'due_diligence.*.document_name'     => 'required|string|max:255',
            'due_diligence.*.issuing_authority' => 'nullable|string|max:255',
            'due_diligence.*.expiry'            => 'nullable|string|max:32',
            'due_diligence.*.mandatory'         => 'nullable|boolean',
            'due_diligence.*.existing_path'     => 'nullable|string|max:500',
            'dd_files'                          => 'nullable|array',
            'dd_files.*'                        => 'file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,

            'owner_kyc'                         => 'nullable|array',
            'owner_kyc.*.code'                  => 'nullable|string|max:32',
            'owner_kyc.*.document_name'         => 'required|string|max:255',
            'owner_kyc.*.issuing_authority'     => 'nullable|string|max:255',
            'owner_kyc.*.document_number'       => 'nullable|string|max:128',
            'owner_kyc.*.issue_date'            => 'nullable|date',
            'owner_kyc.*.expiry'                => 'nullable|string|max:32',
            'owner_kyc.*.status'                => ['nullable', Rule::in(['Active', 'Inactive'])],
            'owner_kyc.*.existing_path'         => 'nullable|string|max:500',
            'owner_files'                       => 'nullable|array',
            'owner_files.*'                     => 'file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,

            'trade_licenses'                          => 'nullable|array',
            'trade_licenses.*.code'                   => 'nullable|string|max:32',
            'trade_licenses.*.license_type_id'        => 'nullable|integer|exists:master_license_name,id',
            'trade_licenses.*.license_number'         => 'nullable|string|max:128',
            'trade_licenses.*.issuing_authority'      => 'nullable|string|max:255',
            'trade_licenses.*.issue_date'             => 'nullable|date',
            'trade_licenses.*.expiry_date'            => 'nullable|date',
            'trade_licenses.*.existing_path'          => 'nullable|string|max:500',
            'tl_files'                                => 'nullable|array',
            'tl_files.*'                              => 'file|mimes:jpg,jpeg,png,webp,pdf|max:' . self::MAX_UPLOAD_KB,
        ], [], self::FIELD_LABELS);

        DB::transaction(function () use ($vendor, $data, $request, $user) {
            $userId = $user?->id;

            $keptPaths = collect();
            foreach (($data['due_diligence'] ?? [])  as $r) $keptPaths->push($r['existing_path'] ?? null);
            foreach (($data['owner_kyc'] ?? [])      as $r) $keptPaths->push($r['existing_path'] ?? null);
            foreach (($data['trade_licenses'] ?? []) as $r) $keptPaths->push($r['existing_path'] ?? null);

            $oldPaths = collect()
                ->merge($vendor->documents()->pluck('attachment_path'))
                ->merge($vendor->owners()->pluck('attachment_path'));
            foreach ($oldPaths as $p) {
                if ($p && !$keptPaths->contains($p)) {
                    Storage::disk('public')->delete($p);
                }
            }

            $vendor->documents()->forceDelete();
            $vendor->owners()->forceDelete();

            foreach (($data['due_diligence'] ?? []) as $i => $row) {
                $path = $this->absorbFile($request, "dd_files.$i", $vendor->id, 'dd', $row['existing_path'] ?? null);
                VendorDocument::create([
                    'vendor_id'         => $vendor->id,
                    'kind'              => 'dd',
                    'code'              => $row['code'] ?? null,
                    'document_name'     => $row['document_name'] ?? null,
                    'issuing_authority' => $row['issuing_authority'] ?? null,
                    'expiry'            => $row['expiry'] ?? null,
                    'mandatory'         => (bool) ($row['mandatory'] ?? false),
                    'attachment_path'   => $path,
                    'created_by'        => $userId,
                ]);
            }

            foreach (($data['owner_kyc'] ?? []) as $i => $row) {
                $path = $this->absorbFile($request, "owner_files.$i", $vendor->id, 'owner', $row['existing_path'] ?? null);
                VendorOwner::create([
                    'vendor_id'         => $vendor->id,
                    'code'              => $row['code'] ?? null,
                    'document_name'     => $row['document_name'] ?? '',
                    'issuing_authority' => $row['issuing_authority'] ?? null,
                    'document_number'   => $row['document_number'] ?? null,
                    'issue_date'        => $row['issue_date'] ?? null,
                    'expiry'            => $row['expiry'] ?? null,
                    'status'            => $row['status'] ?? 'Active',
                    'attachment_path'   => $path,
                    'created_by'        => $userId,
                ]);
            }

            foreach (($data['trade_licenses'] ?? []) as $i => $row) {
                $path = $this->absorbFile($request, "tl_files.$i", $vendor->id, 'tl', $row['existing_path'] ?? null);
                VendorDocument::create([
                    'vendor_id'         => $vendor->id,
                    'kind'              => 'tl',
                    'code'              => $row['code'] ?? null,
                    'license_type_id'   => $row['license_type_id'] ?? null,
                    'license_number'    => $row['license_number'] ?? null,
                    'issuing_authority' => $row['issuing_authority'] ?? null,
                    'issue_date'        => $row['issue_date'] ?? null,
                    'expiry_date'       => $row['expiry_date'] ?? null,
                    'attachment_path'   => $path,
                    'created_by'        => $userId,
                ]);
            }

            $vendor->step_completed = max((int) $vendor->step_completed, 2);
            if ($vendor->status === 'draft') $vendor->status = 'inactive';
            $vendor->save();
        });

        $vendor->load(self::SHOW_WITH);
        return response()->json(['data' => $this->shape($vendor)]);
    }

    /**
     * Stage "Map Product": replaces the supplier's whole product list (rows not
     * sent are removed). For one row at a time use POST / PATCH / DELETE
     * /vendors/{id}/product-mappings. Prices follow SupplierProductMapping:
     * domestic GST comes from the product, international uses currency + rate.
     */
    public function storeProducts(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'mappings'                    => 'present|array',
            'mappings.*.product_id'       => 'required|integer|distinct|exists:products,id',
            'mappings.*.batch_serial_lot' => 'nullable|string|max:128',
            'mappings.*.purchase_price'   => 'required|numeric|gt:0',
            'mappings.*.currency'         => 'nullable|string|size:3|alpha',
            'mappings.*.exchange_rate'    => 'nullable|numeric|gt:0',
            // accepted for backwards compatibility; recomputed on the server
            'mappings.*.gst_percentage'   => 'nullable|numeric|min:0',
            'mappings.*.gst_amount'       => 'nullable|numeric|min:0',
            'mappings.*.total_amount'     => 'nullable|numeric|min:0',
        ], [
            'mappings.*.product_id.distinct' => 'A product can only be mapped once per supplier.',
        ], self::FIELD_LABELS);

        $svc = new \App\Services\P2p\Supplier\SupplierProductMapping($user);
        if ($data['mappings']) {
            $svc->assertSuppliesProducts($vendor, 'mappings');
        }

        $products = \App\Models\Product::query()->whereIn('id', array_column($data['mappings'], 'product_id'))->with('segment:id,name')->get()->keyBy('id');
        $priced = [];
        foreach ($data['mappings'] as $i => $row) {
            $product = $products->get((int) $row['product_id']);
            $priced[] = [$product, $svc->price($vendor, $product, $row, "mappings.$i.")];
        }

        $keep = array_map(fn ($p) => (int) $p[0]->id, $priced);
        $dropped = VendorProductMapping::where('vendor_id', $vendor->id)
            ->when($keep, fn ($q) => $q->whereNotIn('product_id', $keep))->get();

        DB::transaction(function () use ($vendor, $priced, $dropped, $svc) {
            foreach ($dropped as $m) {
                $svc->delete($vendor, $m);
            }
            foreach ($priced as [$product, $fields]) {
                $svc->save($vendor, $product, $fields);
            }
        });

        $vendor->load(self::SHOW_WITH);
        return response()->json(['data' => $this->shape($vendor)]);
    }

    private function serviceMapping(): ServiceSupplierMapping
    {
        return app(ServiceSupplierMapping::class);
    }

    private function editableVendor(Request $request, int $id): Vendor|JsonResponse
    {
        $user = $request->user();
        $vendor = Vendor::query()->forUser($user)->with(ServiceSupplierMapping::VENDOR_WITH)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $vendor, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        return $vendor;
    }

    private function vendorServiceMaps(Request $request, Vendor $vendor)
    {
        $visible = $this->serviceMapping()->services($request->user())->select('id');

        return ServiceSupplier::query()
            ->where('vendor_id', $vendor->id)
            ->whereIn('service_id', $visible);
    }

    private function findServiceMap(Request $request, Vendor $vendor, int $mapId): ServiceSupplier
    {
        return $this->vendorServiceMaps($request, $vendor)->with('service')->find($mapId)
            ?? abort(404, 'Service mapping not found for this supplier.');
    }

    private function serviceMapRow(ServiceSupplier $m, Vendor $vendor, ?array $card, $user): array
    {
        $s = $m->service;

        return [
            'id'                   => $m->id,
            'service_id'           => $m->service_id,
            'service_code'         => $s?->code,
            'service_name'         => $s?->name,
            'service_type'         => $s?->service_type,
            'service_type_label'   => $s?->service_type_label,
            'classification'       => $s?->classification,
            'classification_label' => $s?->classification_label,
            'category'             => $s?->category?->name,
            // The service's catalogue details, as /p2p/services lists them, so the
            // View / Map popups need not load the whole catalogue to fill them in.
            'hsn_code'                  => $s?->hsn?->hsn_code,
            'segment'                   => $s?->segment?->name,
            'segment_code'              => $s?->segment?->code,
            'segment_regulatory_status' => $s?->segment?->regulatory_status,
            'uom'                       => $s?->uom?->short_code ?: $s?->uom?->title,
            'tds_percentage'            => null,   // services have no TDS column yet (see ServiceController::filterOptions)
            'service_status'       => $s?->status,
            'vendor_id'            => $vendor->id,
            'origin'               => $m->origin ?: SupplierPricing::DOMESTIC,
            'currency'             => $m->currency_code ?: 'INR',
            'price'                => (float) $m->price,
            'exchange_rate'        => $m->exchange_rate !== null ? (float) $m->exchange_rate : null,
            'gst_id'               => $m->gst_id,
            'gst_percentage'       => (float) $m->gst_percentage,
            'gst_amount'           => (float) $m->gst_amount,
            'total_amount'         => (float) $m->total_amount,
            'inr_amount'           => (float) ($m->inr_amount ?? $m->total_amount),
            'remarks'              => $m->remarks,
            'status'               => $m->status ?? 'active',
            'mapped_at'            => $m->created_at,
        ] + $this->serviceMapping()->gstSplit($m, $card, $user);
    }

    /** $maps: the rows vendorServiceMaps() reads, when the caller already has them. */
    private function serviceMapsPayload(Request $request, Vendor $vendor, ?\Illuminate\Support\Collection $maps = null): array
    {
        $vendor->loadMissing(ServiceSupplierMapping::VENDOR_WITH);
        $card = $this->serviceMapping()->vendorCard($vendor);
        $maps ??= $this->vendorServiceMaps($request, $vendor)
            ->with(['service', 'service.category:id,name', 'service.hsn:id,hsn_code',
                'service.segment:id,code,name,regulatory_status', 'service.uom:id,title,short_code'])
            ->orderBy('id')
            ->get();
        $active = $maps->where('status', 'active');

        // ?status=active: only live mappings in data (unmapped rows stay out of the
        // payload). Without it every row comes back, as before. The summary below
        // always covers all rows.
        $rows = $request->query('status') === 'active' ? $active : $maps;

        return [
            'data'    => $rows->map(fn (ServiceSupplier $m) => $this->serviceMapRow($m, $vendor, $card, $request->user()))->values(),
            'summary' => [
                'count'               => $active->count(),
                'domestic_count'      => $active->where('origin', '!=', SupplierPricing::INTERNATIONAL)->count(),
                'international_count' => $active->where('origin', SupplierPricing::INTERNATIONAL)->count(),
                'inactive_count'      => $maps->count() - $active->count(),
                'total_amount'        => round((float) $active->sum(fn ($m) => (float) ($m->inr_amount ?? $m->total_amount)), 2),
            ],
            'meta'    => [
                'vendor_id'               => $vendor->id,
                'vendor_code'             => $vendor->vendor_code,
                'vendor_name'             => $vendor->company_name,
                'supplier_type'           => $card['supplier_type'],
                'supplier_service_type'   => $card['supplier_service_type'],
                'supplier_classification' => $card['supplier_classification'],
                'origin'                  => $card['origin'],
                'country'                 => $card['country'],
                'currency'                => $card['currency'],
            ],
        ];
    }

    private function servicePriceRules(string $p = ''): array
    {
        return [
            "{$p}origin"        => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            "{$p}price"         => 'required|numeric|gt:0|max:' . SupplierPricing::MAX_PRICE,
            "{$p}gst_id"        => 'nullable|integer',
            "{$p}currency"      => 'nullable|string|size:3|alpha',
            "{$p}exchange_rate" => 'nullable|numeric|gt:0|max:' . SupplierPricing::MAX_RATE,
            "{$p}remarks"       => 'nullable|string|max:1000',
        ];
    }

    private function servicePriceMessages(string $p = ''): array
    {
        return [
            "{$p}price.required"    => "Enter the supplier's price.",
            "{$p}price.gt"          => 'The price must be more than 0.',
            "{$p}price.max"         => 'The price cannot be more than ' . number_format(SupplierPricing::MAX_PRICE, 2) . '.',
            "{$p}exchange_rate.gt"  => 'The exchange rate must be more than 0.',
            "{$p}exchange_rate.max" => 'The exchange rate cannot be more than ' . SupplierPricing::MAX_RATE . '.',
            "{$p}currency.size"     => 'Pick a currency (3-letter code, e.g. USD).',
        ];
    }

    public function serviceMappings(Request $request, int $id): JsonResponse
    {
        // The supplier, its card relations and its mapped services in one query.
        $spec = SupplierMapEmbeds::VENDOR + SupplierMapEmbeds::services($request->user(), false, true);
        $vendor = Vendor::query()->forUser($request->user())->tap(fn ($q) => EmbeddedRelations::select($q, $spec))->findOrFail($id);
        EmbeddedRelations::hydrate([$vendor], $spec);

        return response()->json($this->serviceMapsPayload($request, $vendor, $vendor->serviceMappings));
    }

    public function storeServices(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $vendor = $this->editableVendor($request, $id);
        if ($vendor instanceof JsonResponse) return $vendor;

        $data = $request->validate([
            'mappings'              => 'present|array',
            'mappings.*.service_id' => 'required|integer|distinct',
        ] + $this->servicePriceRules('mappings.*.'), $this->servicePriceMessages('mappings.*.') + [
            'mappings.*.service_id.distinct' => 'A service can only be mapped once per supplier.',
        ]);

        $mapping = $this->serviceMapping();
        $ids = array_map('intval', array_column($data['mappings'], 'service_id'));
        $services = $ids ? $mapping->services($user)->whereIn('id', $ids)->get()->keyBy('id') : collect();

        $priced = [];
        foreach ($data['mappings'] as $i => $row) {
            $service = $services->get((int) $row['service_id']);
            if (!$service) {
                throw ValidationException::withMessages(["mappings.$i.service_id" => ['Unknown service id: ' . $row['service_id'] . '.']]);
            }
            if ($denial = $mapping->serviceEditDenial($user, $service, 'edit')) {
                return response()->json(['message' => $service->code . ': ' . $denial], 403);
            }
            $mapping->assertServes($vendor, $service, "mappings.$i.service_id");
            $priced[$i] = $mapping->priceFields($user, ['vendor_id' => $vendor->id] + $row, $service, "mappings.$i.");
        }

        $dropped = $this->vendorServiceMaps($request, $vendor)
            ->where('status', 'active')
            ->whereNotIn('service_id', $ids ?: [0])
            ->with('service')
            ->get();
        foreach ($dropped as $m) {
            if ($m->service && ($denial = $mapping->serviceEditDenial($user, $m->service, 'edit'))) {
                return response()->json(['message' => $m->service->code . ': ' . $denial], 403);
            }
        }

        DB::transaction(function () use ($data, $services, $priced, $dropped, $vendor, $mapping, $user) {
            $userId = $user?->id;
            foreach ($data['mappings'] as $i => $row) {
                $service = $services->get((int) $row['service_id']);
                $mapping->upsert($service, $vendor->id, $priced[$i] + ['remarks' => $row['remarks'] ?? null], $userId);
                $mapping->completeStageTwo($service, $userId);
            }
            if ($dropped->isNotEmpty()) {
                ServiceSupplier::whereIn('id', $dropped->pluck('id'))
                    ->update(['status' => 'inactive', 'updated_by' => $userId, 'updated_at' => now()]);
            }
        });

        return response()->json($this->serviceMapsPayload($request, $vendor));
    }

    public function updateServiceMapping(Request $request, int $id, int $mapId): JsonResponse
    {
        $user = $request->user();
        $vendor = $this->editableVendor($request, $id);
        if ($vendor instanceof JsonResponse) return $vendor;

        $map = $this->findServiceMap($request, $vendor, $mapId);
        $mapping = $this->serviceMapping();
        if ($denial = $mapping->serviceEditDenial($user, $map->service, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $request->validate([
            'price'         => 'sometimes|required|numeric|gt:0|max:' . SupplierPricing::MAX_PRICE,
            'gst_id'        => 'sometimes|nullable|integer',
            'currency'      => 'sometimes|required|string|size:3|alpha',
            'exchange_rate' => 'sometimes|required|numeric|gt:0|max:' . SupplierPricing::MAX_RATE,
            'remarks'       => 'sometimes|nullable|string|max:1000',
        ], $this->servicePriceMessages());

        $amounts = $mapping->priceFields($user, [
            'vendor_id'     => $vendor->id,
            'origin'        => $map->origin ?: SupplierPricing::DOMESTIC,
            'price'         => $data['price'] ?? $map->price,
            'gst_id'        => $data['gst_id'] ?? null,
            'currency'      => $data['currency'] ?? $map->currency_code,
            'exchange_rate' => $data['exchange_rate'] ?? $map->exchange_rate,
        ], $map->service);

        $map->fill($amounts + ['updated_by' => $user?->id]);
        if (array_key_exists('remarks', $data)) {
            $map->remarks = $data['remarks'];
        }
        $map->save();

        $map->load('service.category:id,name');

        return response()->json($this->serviceMapRow($map, $vendor, $mapping->vendorCard($vendor), $user));
    }

    public function destroyServiceMapping(Request $request, int $id, int $mapId): JsonResponse
    {
        $user = $request->user();
        $vendor = $this->editableVendor($request, $id);
        if ($vendor instanceof JsonResponse) return $vendor;

        $map = $this->findServiceMap($request, $vendor, $mapId);
        $mapping = $this->serviceMapping();
        if ($denial = $mapping->serviceEditDenial($user, $map->service, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        if ($map->status !== 'inactive') {
            $map->fill(['status' => 'inactive', 'updated_by' => $user?->id])->save();
        }
        $map->load('service.category:id,name');

        return response()->json($this->serviceMapRow($map, $vendor, $mapping->vendorCard($vendor), $user) + [
            'service_suppliers_count' => $map->service->activeSuppliers()->count(),
        ]);
    }

    private function nextVendorCode(?int $clientId, ?int $branchId = null): string
    {
        return \App\Services\P2p\Supplier\SupplierCode::next($clientId, $branchId);
    }

    private function absorbFile(Request $request, string $inputKey, int $vendorId, string $slug, ?string $existingPath): ?string
    {
        if ($request->hasFile($inputKey)) {
            $file = $request->file($inputKey);
            $ext  = $file->getClientOriginalExtension() ?: 'bin';
            $original = pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME);
            $safe = preg_replace('/[^A-Za-z0-9 ._-]/', '_', (string) $original);
            $safe = trim((string) $safe);
            if ($safe === '') {
                $safe = 'file';
            }
            $name = $slug . '-' . bin2hex(random_bytes(4)) . '__' . $safe . '.' . $ext;
            return $file->storeAs("vendor_documents/{$vendorId}", $name, 'public');
        }
        return $existingPath ?: null;
    }

    private function deleteAllVendorFiles(Vendor $vendor): void
    {
        $paths = collect()
            ->merge($vendor->documents()->pluck('attachment_path'))
            ->merge($vendor->owners()->pluck('attachment_path'))
            ->merge($vendor->bankAccounts()->pluck('cheque_path'))
            ->merge($vendor->addresses()->pluck('attachment_path'))
            ->filter()
            ->unique();
        foreach ($paths as $p) {
            try {
                Storage::disk('public')->delete($p);
            } catch (\Throwable $e) {
            }
        }
    }

    private function shapeLite(Vendor $v): array
    {
        $p = $v->primaryAddress;
        return [
            'id'                => $v->id,
            'vendor_code'       => $v->vendor_code,
            'company_name'      => $v->company_name,
            'legal_name'        => $v->legal_name,
            'primary_email'     => $v->primary_email,
            'gst_number'        => $v->gst_number,
            'supplier_category' => $v->supplier_category,
            'vendor_type_name'  => optional($v->vendorType)->name,
            'vendor_types'      => $v->typeList()->map(fn ($t) => ['id' => $t->id, 'name' => $t->name, 'kind' => $t->kind ?? null])->values()->all(),
            'origin'            => $this->originOf($v),
            'risk_level_name'   => optional($v->riskLevel)->name,

            'segments' => $v->segments->isNotEmpty()
                ? $v->segments->map(fn($s) => ['id' => $s->id, 'name' => $s->name, 'code' => $s->code])->all()
                : ($v->segment_id ? [['id' => $v->segment_id, 'name' => optional($v->segment)->title, 'code' => optional($v->segment)->code]] : []),

            'primary_address' => $p ? [
                'address_line' => $p->address_line,
                'country_name' => optional($p->country)->name,
                'state_name'   => optional($p->state)->name,
                'state_code'   => $p->state_code,
                'city'         => $p->city,
                'contact_name' => $p->contact_name,
                'designation'  => $p->designation,
                'contact_no'   => $p->contact_no,
                'email'        => $p->email,
            ] : null,

            'gst_scrutiny' => $v->gstScrutiny->map(fn($g) => [
                'id'                      => $g->id,
                'gst_number'              => $g->gst_number,
                'status'                  => $g->status,
                'scrutiny_date'           => optional($g->created_at)->toDateString(),
                'last_filing_date'        => optional($g->last_filing_date)->toDateString(),
                'prev_non_gst_2a_invoice' => $g->prev_non_gst_2a_invoice,
                'red_flags'               => $g->red_flags,
            ])->all(),

            'product_mappings' => $v->productMappings->map(fn($m) => [
                'product_id'     => $m->product_id,
                'purchase_price' => (float) $m->purchase_price,
            ])->all(),
        ];
    }

    /** domestic | international from the primary address country (no country yet = domestic). */
    private function originOf(Vendor $v): string
    {
        $p = $v->relationLoaded('primaryAddress') ? $v->primaryAddress : $v->primaryAddress()->with('country:id,name')->first();
        $country = $p?->country?->name;
        return \App\Support\SupplierPricing::originOf($country ?: 'India');
    }

    private function shape(Vendor $v): array
    {
        $primary = $v->primaryAddress;
        return [
            'id'             => $v->id,
            'vendor_code'    => $v->vendor_code,
            'company_name'   => $v->company_name,
            'legal_name'     => $v->legal_name,
            'website'        => $v->website,
            'gst_applicable' => $v->gst_applicable,
            'gst_number'     => $v->gst_number,
            'status'         => $v->status,
            'step_completed' => (int) $v->step_completed,
            'client_id'      => $v->client_id,
            'branch_id'      => $v->branch_id,
            'created_by'     => $v->created_by,
            'primary_email'  => $v->primary_email,

            'vendor_type_id'           => $v->vendor_type_id,
            'vendor_type_name'         => optional($v->vendorType)->name,
            'vendor_type_ids'          => $v->typeList()->pluck('id')->map(fn ($x) => (int) $x)->values()->all(),
            'vendor_types'             => $v->typeList()->map(fn ($t) => [
                'id' => $t->id, 'name' => $t->name, 'kind' => $t->kind ?? null,
                'service_type' => $t->service_type ?? null, 'classification' => $t->classification ?? null,
            ])->values()->all(),
            'origin'                   => $this->originOf($v),
            'risk_level_id'            => $v->risk_level_id,
            'risk_level_name'          => optional($v->riskLevel)->name,
            'vendor_behaviour_id'      => $v->vendor_behaviour_id,
            'vendor_behaviour_name'    => optional($v->vendorBehaviour)->name,
            'segment_id'               => $v->segment_id,
            'segment_name'             => optional($v->segment)->title,
            'segment_ids'              => $v->segments->isNotEmpty()
                ? $v->segments->pluck('id')->all()
                : array_values(array_filter([$v->segment_id])),
            'segments'                 => $v->segments->isNotEmpty()
                ? $v->segments->map(fn($s) => ['id' => $s->id, 'name' => $s->name, 'code' => $s->code])->all()
                : ($v->segment_id ? [['id' => $v->segment_id, 'name' => optional($v->segment)->title, 'code' => optional($v->segment)->code]] : []),
            'compliance_behaviour_id'  => $v->compliance_behaviour_id,
            'supplier_category'        => $v->supplier_category,
            'compliance_behaviour_name' => optional($v->complianceBehaviour)->name,
            'classification_id'        => $v->classification_id,
            'classification_name'      => optional($v->classification)->name,

            'primary_address' => $primary ? [
                'id'                => $primary->id,
                'address_type'      => $primary->address_type,
                'address_line'      => $primary->address_line,
                'country_id'        => $primary->country_id,
                'country_name'      => optional($primary->country)->name,
                'state_id'          => $primary->state_id,
                'state_name'        => optional($primary->state)->name,
                'state_code'        => $primary->state_code,
                'city'              => $primary->city,
                'pincode'           => $primary->pincode,
                'google_location'   => $primary->google_location,
                'contact_name'      => $primary->contact_name,
                'designation'       => $primary->designation,
                'contact_no'        => $primary->contact_no,
                'email'             => $primary->email,
                'whatsapp_enabled'  => (bool) $primary->whatsapp_enabled,
                'attachment_path'   => $primary->attachment_path,
                'attachment_url'    => file_url($primary->attachment_path),
            ] : null,

            'extra_contacts' => $v->addresses->reject(fn($a) => $a->is_primary)->values()->map(fn($a) => [
                'id'                => $a->id,
                'contact_name'      => $a->contact_name,
                'designation'       => $a->designation,
                'contact_no'        => $a->contact_no,
                'email'             => $a->email,
                'whatsapp_enabled'  => (bool) $a->whatsapp_enabled,
                'attachment_path'   => $a->attachment_path,
                'attachment_url'    => file_url($a->attachment_path),
            ])->all(),

            'due_diligence' => $v->documents->where('kind', 'dd')->values()->map(fn($d) => [
                'id'                => $d->id,
                'code'              => $d->code,
                'document_name'     => $d->document_name,
                'issuing_authority' => $d->issuing_authority,
                'expiry'            => $d->expiry,
                'mandatory'         => (bool) $d->mandatory,
                'attachment_path'   => $d->attachment_path,
                'attachment_url'    => file_url($d->attachment_path),
            ])->all(),

            'trade_licenses' => $v->documents->where('kind', 'tl')->values()->map(fn($d) => [
                'id'                  => $d->id,
                'code'                => $d->code,
                'license_type_id'     => $d->license_type_id,
                'license_type_name'   => optional($d->licenseType)->name,
                'license_number'      => $d->license_number,
                'issuing_authority'   => $d->issuing_authority,
                'issue_date'          => optional($d->issue_date)->toDateString(),
                'expiry_date'         => optional($d->expiry_date)->toDateString(),
                'attachment_path'     => $d->attachment_path,
                'attachment_url'      => file_url($d->attachment_path),
            ])->all(),

            'owner_kyc' => $v->owners->map(fn($o) => [
                'id'                => $o->id,
                'code'              => $o->code,
                'document_name'     => $o->document_name,
                'issuing_authority' => $o->issuing_authority,
                'document_number'   => $o->document_number,
                'issue_date'        => optional($o->issue_date)->toDateString(),
                'expiry'            => $o->expiry,
                'status'            => $o->status,
                'attachment_path'   => $o->attachment_path,
                'attachment_url'    => file_url($o->attachment_path),
            ])->all(),

            'bank_accounts' => $v->bankAccounts->map(fn($b) => $this->shapeBank($b, $this->originOf($v) === 'international'))->all(),

            'gst_scrutiny' => $v->gstScrutiny->map(fn($g) => [
                'id'                       => $g->id,
                'gst_number'               => $g->gst_number,
                'status'                   => $g->status,
                'scrutiny_date'            => optional($g->created_at)->toDateString(),
                'last_filing_date'         => optional($g->last_filing_date)->toDateString(),
                'prev_non_gst_2a_invoice'  => $g->prev_non_gst_2a_invoice,
                'red_flags'                => $g->red_flags,
            ])->all(),

            'product_mappings' => $v->productMappings->map(fn($m) => [
                'id'                => $m->id,
                'product_id'        => $m->product_id,
                'product_code'      => optional($m->product)->product_code,
                'product_name'      => optional($m->product)->name,
                'batch_serial_lot'  => $m->batch_serial_lot,
                'origin'            => $m->origin ?: 'domestic',
                'currency'          => $m->origin === 'international' ? $m->currency_code : 'INR',
                'purchase_price'    => (float) $m->purchase_price,
                'exchange_rate'     => $m->exchange_rate !== null ? (float) $m->exchange_rate : null,
                'gst_percentage'    => (float) $m->gst_percentage,
                'gst_amount'        => (float) $m->gst_amount,
                'total_amount'      => (float) $m->total_amount,
                'inr_amount'        => (float) ($m->inr_amount ?? $m->total_amount),
            ])->all(),

            'created_at' => optional($v->created_at)->toDateTimeString(),
            'updated_at' => optional($v->updated_at)->toDateTimeString(),
        ];
    }

    public function masterBundle(Request $request): JsonResponse
    {
        $user = $request->user();
        $cacheKey = MasterBundleCache::key('vendor:master-bundle:all', $user?->id);

        // Cached as plain arrays (same JSON): unserializing ~5,000 state models on every hit was most of this call's time.
        $bundle = MasterBundleCache::remember($cacheKey, now()->addMinutes(5), fn () => json_decode(json_encode($this->buildMasterBundle($user)), true));
        return response()->json($bundle);
    }

    /** GET /vendors/master-bundle/states?country_id= — one country's states, same rules as the bundle. */
    public function masterBundleStates(Request $request): JsonResponse
    {
        $countryId = (int) $request->query('country_id');
        if ($countryId <= 0) return response()->json(['states' => []]);
        return response()->json(['states' => $this->activeStates($request->user(), [$countryId])]);
    }

    private function activeStates($user, array $countryIds)
    {
        if (!$countryIds) return collect();
        return $this->activeStatesQuery($user)->whereIn('country_id', array_map('strval', $countryIds))->get();
    }

    /** States for the Supplier form: active and inactive, with status (inactive ones are listed greyed out). */
    private function activeStatesQuery($user)
    {
        return States::query()
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $user))
            ->orderBy('id')
            ->select(['id', 'name', 'country_id', 'status']);
    }

    private function buildMasterBundle($user): array
    {
        $scope = fn($q) => MasterVisibility::applyReadScope($q, $user);

        $active = function (string $modelClass, array $cols) use ($scope) {
            return $modelClass::query()
                ->whereRaw('LOWER(status) = ?', ['active'])
                ->tap($scope)
                ->orderBy('id')
                ->select($cols);
        };
        $models = [
            'vendor_types'          => [VendorTypes::class,             ['id', 'name', 'kind', 'service_type', 'classification']],
            'risk_levels'           => [RiskLevels::class,              ['id', 'name']],
            'vendor_behaviour'      => [VendorBehaviour::class,         ['id', 'name']],
            'segments'              => [Segments::class,                ['id', 'code', 'name', 'regulatory_status']],
            'compliance_behaviours' => [ComplianceBehaviours::class,    ['id', 'name']],
            'classifications'       => [CustomerClassifications::class, ['id', 'name']],
            'address_types'         => [AddressTypes::class,            ['id', 'name']],
            'countries'             => [Countries::class,               ['id', 'name']],
            'license_name'          => [LicenseName::class,             ['id', 'name']],
            // numeric: read as text, the string PDO returns
            'gst_percentage'        => [GstPercentage::class,           ['id', DB::raw('percentage::text as percentage')]],
            'state_codes'           => [StateCodes::class,              ['id', 'state_id', 'state_code', 'status']],
        ];

        // Every master in one round trip; each part the query it was on its own, rows made
        // into the same models (so the same JSON) from it.
        // These lists also carry their inactive rows, with status: the Supplier form lists them greyed out (not selectable).
        $withInactive = ['risk_levels', 'segments', 'countries'];
        $queries = [];
        foreach ($models as $key => [$class, $cols]) {
            $queries[$key] = match (true) {
                $key === 'state_codes' => StateCodes::query()->whereRaw('LOWER(status) = ?', ['active'])->tap($scope)->statutoryFirst()->select($cols),
                in_array($key, $withInactive, true) => $class::query()->tap($scope)->orderBy('id')->select([...$cols, 'status']),
                default => $active($class, $cols),
            };
        }
        $rows = JsonBatch::get($queries);
        $list = [];
        foreach ($models as $key => [$class]) {
            $list[$key] = $class::hydrate($rows[$key]);
        }

        // The state codes' states (as with('state:id,name,country_id')) and the active states of
        // those countries - the GST state-code countries (India): the full world list was ~255 KB of
        // this bundle; any other country's states come from GET /vendors/master-bundle/states?country_id=
        // when picked - in a second round trip. The countries are those of the code states that
        // have one, as pluck('state.country_id')->filter() took them.
        $stateIds = $list['state_codes']->pluck('state_id')->filter(fn ($x) => $x !== null)->unique()->values()->all();
        $codeStates = States::query()->whereIntegerInRaw('id', $stateIds)->select(['id', 'name', 'country_id']);
        $countryIds = States::query()->whereIntegerInRaw('id', $stateIds)
            ->whereNotNull('country_id')->whereNotIn('country_id', ['', '0'])->select('country_id');
        $more = JsonBatch::get([
            'code_states' => $codeStates,
            'states'      => $this->activeStatesQuery($user)->whereIn('country_id', $countryIds),
        ]);
        $byId = States::hydrate($more['code_states'])->keyBy('id');
        foreach ($list['state_codes'] as $sc) {
            $sc->setRelation('state', $sc->state_id !== null ? $byId->get($sc->state_id) : null);
        }

        return [
            'vendor_types'          => $list['vendor_types']->map(fn ($t) => $t->toArray() + ['group' => $t->group])->values(),
            'risk_levels'           => $list['risk_levels'],
            'vendor_behaviour'      => $list['vendor_behaviour'],
            'segments'              => $list['segments'],
            'compliance_behaviours' => $list['compliance_behaviours'],
            'classifications'       => $list['classifications'],
            'address_types'         => $list['address_types'],
            'countries'             => $list['countries'],
            'state_codes'           => $list['state_codes'],
            'states'                => $more['states'] ? States::hydrate($more['states']) : collect(),
            'license_name'          => $list['license_name'],
            'gst_percentage'        => $list['gst_percentage'],
        ];
    }
}
