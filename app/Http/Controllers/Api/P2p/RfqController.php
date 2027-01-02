<?php

namespace App\Http\Controllers\Api\P2p;

use App\Http\Controllers\Api\P2p\Concerns\RfqConcerns;
use App\Http\Controllers\Controller;
use App\Models\Lead;
use App\Models\LeadProduct;
use App\Models\P2p\Rfq;
use App\Models\P2p\RfqItem;
use App\Models\P2p\Service;
use App\Models\Product;
use App\Models\ProformaInvoice;
use App\Models\ShipmentOrder;
use App\Models\User;
use App\Notifications\RfqAssignedNotification;
use App\Support\RfqRules;
use App\Support\SupplierPricing;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class RfqController extends Controller
{
    use RfqConcerns;

    /** Lookup sub-query per row: total / completed / mapped-supplier counts and first-item details. */
    private const ITEM_COUNTS = [
        'total_items' => 'SELECT COUNT(*) FROM p2p_rfq_items i WHERE i.rfq_id = r.id AND i.deleted_at IS NULL',
        'completed_items' => 'SELECT COUNT(*) FROM p2p_rfq_items i WHERE i.rfq_id = r.id AND i.deleted_at IS NULL'
            .' AND EXISTS (SELECT 1 FROM p2p_rfq_item_suppliers s WHERE s.rfq_item_id = i.id AND s.deleted_at IS NULL)',
        'mapped_suppliers' => 'SELECT COUNT(DISTINCT s.vendor_id) FROM p2p_rfq_item_suppliers s'
            .' JOIN p2p_rfq_items i ON i.id = s.rfq_item_id WHERE i.rfq_id = r.id AND i.deleted_at IS NULL AND s.deleted_at IS NULL',
        'first_item' => 'SELECT COALESCE(p.name, sv.name) FROM p2p_rfq_items i'
            .' LEFT JOIN products p ON p.id = i.product_id LEFT JOIN p2p_services sv ON sv.id = i.service_id'
            .' WHERE i.rfq_id = r.id AND i.deleted_at IS NULL ORDER BY i.sort_order, i.id LIMIT 1',
        'item_category' => 'SELECT CASE WHEN i.product_id IS NULL THEN mc.name END FROM p2p_rfq_items i'
            .' LEFT JOIN p2p_services sv ON sv.id = i.service_id'
            .' LEFT JOIN master_service_categories mc ON mc.id = sv.category_id'
            .' WHERE i.rfq_id = r.id AND i.deleted_at IS NULL ORDER BY i.sort_order, i.id LIMIT 1',
    ];

    public function index(Request $request)
    {
        $request->validate([
            'category' => ['nullable', Rule::in(RfqRules::CATEGORIES)],
            'sub' => 'nullable|string|max:24',
            'type' => 'nullable|string|max:24',
            'q' => 'nullable|string|max:100',
            'page' => 'nullable|integer|min:1',
            'per_page' => 'nullable|integer|min:1|max:100',
        ]);

        $user = $request->user();
        $branch = $this->branchFilter($request);
        $base = $this->baseQuery((int) $user->client_id, $branch);

        $category = $request->query('category');
        $sub = $request->query('sub');
        $type = $request->query('type');

        $filtered = clone $base;
        if ($category) {
            $filtered->where('r.category', $category);
        }
        if ($sub) {
            $filtered->where('r.sub', $sub);
        }
        if ($type) {
            $filtered->where('r.type', $type);
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $this->applySearch($filtered, $q);
        }

        $total = (clone $filtered)->count();
        // Tab counts follow the search box and the filters in force (q applies to every count).
        $searched = clone $base;
        if ($q !== '') {
            $this->applySearch($searched, $q);
        }
        $perPage = (int) ($request->integer('per_page') ?: 10);
        $page = max(1, (int) $request->integer('page') ?: 1);

        // Product suppliers join the page's RFQs before the counts are read.
        $pageIds = (clone $filtered)->orderByDesc('r.created_at')->orderByDesc('r.id')->forPage($page, $perPage)->pluck('r.id');
        foreach (Rfq::whereIn('id', $pageIds)->get() as $pageRfq) {
            $this->importProductSuppliers($request, $pageRfq, RfqItem::where('rfq_id', $pageRfq->id)->get());
        }

        $rows = $this->selectList($filtered)
            ->orderByDesc('r.created_at')->orderByDesc('r.id')
            ->forPage($page, $perPage)->get();

        return $this->ok([
            'rows' => $rows->map(fn ($r) => $this->rowShape($r, $user))->values(),
            'counts' => $this->counts($searched, $category, $sub),
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    public function nextCode(Request $request)
    {
        return $this->ok(['code' => $this->formatCode($this->lastSequence((int) $request->user()->client_id) + 1)]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        $branch = $this->branchFilter($request);
        $data = $this->validatePayload($request);
        if ($data['due_date'] < now()->toDateString()) {
            throw \Illuminate\Validation\ValidationException::withMessages(['due_date' => ['The due date cannot be in the past.']]);
        }
        $prep = $this->prepare($data, (int) $user->client_id, $branch, null);

        $rfq = DB::transaction(function () use ($user, $data, $prep, $branch) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            if ($prep['opportunity_id']) {
                // Lock the lead so two RFQs on one opportunity cannot both take the same product.
                DB::table('leads')->where('id', $prep['opportunity_id'])->lockForUpdate()->first();
                $this->assertProductsFree((int) $user->client_id, (int) $prep['opportunity_id'], array_column($prep['items'], 'product_id'), null);
            }

            $rfq = Rfq::create([
                'client_id' => $user->client_id,
                'branch_id' => $branch,
                'code' => $this->formatCode($this->lastSequence((int) $user->client_id) + 1),
                'category' => $data['category'],
                'sub' => $data['sub'] ?? null,
                'type' => $data['type'],
                'shipment_id' => $prep['shipment_id'],
                'opportunity_id' => $prep['opportunity_id'],
                'due_date' => $data['due_date'],
                'assignee_id' => $data['assignee_id'],
                'created_by' => $user->id,
            ]);

            foreach ($prep['items'] as $i => $line) {
                RfqItem::create($this->itemAttributes($user->client_id, $rfq->id, $line, $i));
            }

            return $rfq;
        });

        $this->notifyAssignee($rfq);

        // Sales Matrix Activity Logs (Sourcing Summary Tracker): an RFQ raised for an opportunity.
        if ($rfq->opportunity_id) {
            \App\Support\SalesActivity::log($user, 'src', ['lead' => (int) $rfq->opportunity_id,
                'detail' => "RFQ {$rfq->code} raised for " . count($prep['items']) . ' item(s)']);
        }

        return $this->ok(['id' => $rfq->id, 'code' => $rfq->code]);
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        $branch = $this->branchFilter($request);
        $this->importProductSuppliers($request, $this->findRfq($request, $id), RfqItem::where('rfq_id', $id)->get());
        $row = $this->selectList($this->baseQuery((int) $user->client_id, $branch)->where('r.id', $id))->first()
            ?? abort(404, 'RFQ not found.');

        $rfq = $this->findRfq($request, $id);
        $pi = $this->dealPiFor($rfq, $user->client_id, $branch);
        $piItems = $pi ? $this->dealPiItems($pi) : collect();
        $linked = $this->isLinked($rfq, $piItems);

        $items = RfqItem::where('rfq_id', $rfq->id)->withCount('suppliers')
            ->orderBy('sort_order')->orderBy('id')->get();
        $details = $this->itemDetails($items);

        return $this->ok(array_merge($this->rowShape($row, $user), [
            'customer' => $row->customer_name,
            'currency' => RfqRules::dealCurrency($pi?->currency, $rfq->category),
            'linkedItems' => $linked,
            'items' => $items->map(fn ($item) => $this->itemShape($item, $details, true))->values(),
        ]));
    }

    public function update(Request $request, int $id)
    {
        $user = $request->user();
        $rfq = $this->findRfq($request, $id);
        if (! $this->canEditRfq($rfq, $user)) {
            return response()->json(['status' => false, 'message' => 'Only the creator, the assignee or a super admin can change this RFQ.'], 403);
        }

        $data = $this->validatePayload($request);
        $prep = $this->prepare($data, (int) $user->client_id, $this->branchFilter($request), $rfq);
        $oldAssignee = $rfq->assignee_id;

        DB::transaction(function () use ($rfq, $data, $prep, $user) {
            if ($rfq->opportunity_id) {
                DB::table('leads')->where('id', $rfq->opportunity_id)->lockForUpdate()->first();
                $this->assertProductsFree((int) $user->client_id, (int) $rfq->opportunity_id, array_column($prep['items'], 'product_id'), (int) $rfq->id);
            }
            $rfq->update([
                'due_date' => $data['due_date'],
                'assignee_id' => $data['assignee_id'],
            ]);

            $keep = [];
            foreach ($prep['items'] as $i => $line) {
                if (! empty($line['id'])) {
                    $item = RfqItem::where('rfq_id', $rfq->id)->whereKey($line['id'])->first();
                    $item->update($this->itemAttributes($rfq->client_id, $rfq->id, $line, $i));
                    $keep[] = $item->id;
                } else {
                    $keep[] = RfqItem::create($this->itemAttributes($rfq->client_id, $rfq->id, $line, $i))->id;
                }
            }

            RfqItem::where('rfq_id', $rfq->id)->whereNotIn('id', $keep)->get()->each->delete();
        });

        if ((int) $oldAssignee !== (int) $rfq->assignee_id) {
            $this->notifyAssignee($rfq->fresh());
        }

        return $this->ok(['id' => $rfq->id, 'code' => $rfq->code]);
    }

    /* ---------- list & detail helpers ---------- */

    private function baseQuery(int $clientId, ?int $branch)
    {
        $q = DB::table('p2p_rfqs as r')
            ->leftJoin('shipment_orders as so', 'so.id', '=', 'r.shipment_id')
            ->leftJoin('leads as ld', 'ld.id', '=', 'r.opportunity_id')
            ->leftJoin('customers as cs', 'cs.id', '=', 'ld.customer_id')
            ->leftJoin('users as cu', 'cu.id', '=', 'r.created_by')
            ->leftJoin('users as au', 'au.id', '=', 'r.assignee_id')
            ->whereNull('r.deleted_at')
            ->where('r.client_id', $clientId);

        return $branch ? $q->where('r.branch_id', $branch) : $q;
    }

    private function selectList($query)
    {
        $query->select([
            'r.id', 'r.code', 'r.category', 'r.sub', 'r.type', 'r.shipment_id', 'r.opportunity_id',
            'r.due_date', 'r.assignee_id', 'r.created_by', 'r.created_at',
            'so.shipment_code', 'so.created_at as shipment_date',
            'ld.opp_code', 'ld.created_at as opportunity_date',
            'cs.company_name as customer_name',
            'cu.name as created_by_name', 'au.name as assigned_to',
        ]);
        foreach (self::ITEM_COUNTS as $alias => $sql) {
            $query->selectRaw('('.$sql.') as '.$alias);
        }

        return $query;
    }

    /**
     * One search box for every visible column: RFQ ID, shipment and opportunity codes and dates,
     * creator, assignee, product and service names and their categories, supplier names,
     * total products, mapped suppliers, TAT and created dates, and the progress label.
     * SR NO and the action buttons are positional or controls, so they are not searchable.
     */
    private function applySearch($query, string $q): void
    {
        $like = '%'.addcslashes(mb_strtolower($q), '%_\\').'%';
        $dates = fn (string $col) => "CONCAT_WS(' ', TO_CHAR({$col}, 'YYYY-MM-DD'), TO_CHAR({$col}, 'DD/MM/YYYY'), TO_CHAR({$col}, 'DD Mon YYYY'))";
        $completed = '((SELECT COUNT(*) FROM p2p_rfq_items i WHERE i.rfq_id = r.id AND i.deleted_at IS NULL) > 0'
            .' AND NOT EXISTS (SELECT 1 FROM p2p_rfq_items i WHERE i.rfq_id = r.id AND i.deleted_at IS NULL'
            .' AND NOT EXISTS (SELECT 1 FROM p2p_rfq_item_suppliers s WHERE s.rfq_item_id = i.id AND s.deleted_at IS NULL)))';
        $progress = "CONCAT(CASE WHEN {$completed} THEN 'completed' ELSE 'in progress' END,"
            ." CASE WHEN NOT {$completed} AND r.due_date < CURRENT_DATE THEN ' overdue' ELSE '' END)";

        $query->where(function ($w) use ($like, $dates, $progress) {
            $w->whereRaw('LOWER(r.code) LIKE ?', [$like])
                ->orWhereRaw('LOWER(so.shipment_code) LIKE ?', [$like])
                ->orWhereRaw('LOWER(ld.opp_code) LIKE ?', [$like])
                ->orWhereRaw('LOWER(cu.name) LIKE ?', [$like])
                ->orWhereRaw('LOWER(au.name) LIKE ?', [$like])
                ->orWhereRaw('LOWER('.$dates('r.created_at').') LIKE ?', [$like])
                ->orWhereRaw('LOWER('.$dates('r.due_date').') LIKE ?', [$like])
                ->orWhereRaw('LOWER('.$dates('so.created_at').') LIKE ?', [$like])
                ->orWhereRaw('LOWER('.$dates('ld.created_at').') LIKE ?', [$like])
                ->orWhereRaw('LOWER('.$progress.') LIKE ?', [$like])
                ->orWhereRaw('LOWER(CAST(('.self::ITEM_COUNTS['total_items'].') AS TEXT)) LIKE ?', [$like])
                ->orWhereRaw('LOWER(CAST(('.self::ITEM_COUNTS['mapped_suppliers'].') AS TEXT)) LIKE ?', [$like])
                ->orWhereExists(function ($e) use ($like) {
                    $e->select(DB::raw(1))->from('p2p_rfq_items as i')
                        ->leftJoin('products as p', 'p.id', '=', 'i.product_id')
                        ->leftJoin('p2p_services as sv', 'sv.id', '=', 'i.service_id')
                        ->leftJoin('master_service_categories as mc', 'mc.id', '=', 'sv.category_id')
                        ->whereColumn('i.rfq_id', 'r.id')->whereNull('i.deleted_at')
                        ->where(function ($x) use ($like) {
                            $x->whereRaw('LOWER(COALESCE(p.name, sv.name)) LIKE ?', [$like])
                                ->orWhereRaw('LOWER(COALESCE(mc.name, \'\')) LIKE ?', [$like]);
                        });
                })
                ->orWhereExists(function ($e) use ($like) {
                    $e->select(DB::raw(1))->from('p2p_rfq_items as i')
                        ->join('p2p_rfq_item_suppliers as s', 's.rfq_item_id', '=', 'i.id')
                        ->join('vendors as v', 'v.id', '=', 's.vendor_id')
                        ->whereColumn('i.rfq_id', 'r.id')->whereNull('i.deleted_at')->whereNull('s.deleted_at')
                        ->whereRaw('LOWER(v.company_name) LIKE ?', [$like]);
                });
        });
    }

    /** Counts for the tabs: category ignores everything but branch; sub uses the category; type uses both. */
    private function counts($base, ?string $category, ?string $sub): array
    {
        $cats = array_fill_keys(RfqRules::CATEGORIES, 0);
        foreach ((clone $base)->selectRaw('r.category, COUNT(*) AS c')->groupBy('r.category')->get() as $row) {
            $cats[$row->category] = (int) $row->c;
        }

        $subKeys = $this->subKeys($category);
        $subQ = (clone $base);
        if ($category) {
            $subQ->where('r.category', $category);
        }
        $subs = array_fill_keys($subKeys, 0);
        foreach ($subQ->selectRaw('r.sub, COUNT(*) AS c')->groupBy('r.sub')->get() as $row) {
            if ($row->sub !== null) {
                $subs[$row->sub] = (int) $row->c;
            }
        }

        $typeQ = (clone $base);
        if ($category) {
            $typeQ->where('r.category', $category);
        }
        if ($sub) {
            $typeQ->where('r.sub', $sub);
        }
        $types = array_fill_keys($this->typeKeys($category, $sub), 0);
        foreach ($typeQ->selectRaw('r.type, COUNT(*) AS c')->groupBy('r.type')->get() as $row) {
            if ($row->type !== null) {
                $types[$row->type] = (int) $row->c;
            }
        }

        return ['category' => $cats, 'sub' => $subs, 'type' => $types];
    }

    private function subKeys(?string $category): array
    {
        if (! $category) {
            return [];
        }

        return RfqRules::SUBS[$category];
    }

    private function typeKeys(?string $category, ?string $sub): array
    {
        if (! $category) {
            return [];
        }
        if (RfqRules::isDealCategory($category)) {
            return RfqRules::TYPES[$category];
        }
        if ($category === RfqRules::INVENTORY) {
            return $sub ? RfqRules::TYPES[$sub] : [];
        }

        return RfqRules::TYPES[RfqRules::OTHER];
    }

    /** One list row. Dates are yyyy-mm-dd; overdue and completed are computed here, from SQL counts. */
    private function rowShape(object $r, $user = null): array
    {
        $total = (int) $r->total_items;
        $done = (int) $r->completed_items;
        $completed = $total > 0 && $done === $total;
        $dueDate = substr((string) $r->due_date, 0, 10);

        return [
            'id' => (int) $r->id,
            'code' => $r->code,
            'createdDate' => substr((string) $r->created_at, 0, 10),
            'dueDate' => $dueDate,
            'overdue' => $dueDate < now()->toDateString() && ! $completed,
            'completed' => $completed,
            'canEdit' => $user !== null && ($user->user_type === 'super_admin'
                || (int) $r->assignee_id === (int) $user->id || (int) $r->created_by === (int) $user->id),
            'category' => $r->category,
            'sub' => $r->sub,
            'type' => $r->type,
            'shipment' => $r->shipment_id ? [
                'id' => (int) $r->shipment_id,
                'code' => $r->shipment_code,
                'date' => substr((string) $r->shipment_date, 0, 10),
            ] : null,
            'opportunity' => $r->opportunity_id ? [
                'id' => (int) $r->opportunity_id,
                'code' => $r->opp_code,
                'date' => substr((string) $r->opportunity_date, 0, 10),
            ] : null,
            'createdBy' => $r->created_by_name,
            'assigneeId' => $r->assignee_id !== null ? (string) $r->assignee_id : null,
            'assignedTo' => $r->assigned_to,
            'firstItem' => $r->first_item,
            'itemCategory' => $r->item_category,
            'totalItems' => $total,
            'completedItems' => $done,
            'mappedSuppliers' => (int) $r->mapped_suppliers,
        ];
    }

    /** Lookup of product and service details for detail items, loaded once for all lines. */
    private function itemDetails($items): array
    {
        $productIds = $items->whereNotNull('product_id')->pluck('product_id')->unique()->all();
        $serviceIds = $items->whereNotNull('service_id')->pluck('service_id')->unique()->all();

        $products = $productIds
            ? Product::with(['segment:id,name,code,regulatory_status', 'hsn:id,hsn_code', 'gstPercentage:id,percentage', 'uom:id,title'])
                ->whereIn('id', $productIds)->get()->keyBy('id')
            : collect();
        $services = $serviceIds
            ? Service::with(['segment:id,name,code,regulatory_status', 'hsn:id,hsn_code', 'gst:id,percentage', 'category:id,name'])
                ->whereIn('id', $serviceIds)->get()->keyBy('id')
            : collect();

        return ['products' => $products, 'services' => $services];
    }

    /** Item row for detail (full) or PI-only item (no id, target, attachment, supplier count). */
    private function itemShape(RfqItem $item, array $details, bool $full): array
    {
        $shape = $item->product_id
            ? $this->productFields($details['products']->get($item->product_id))
            : $this->serviceFields($details['services']->get($item->service_id));

        $row = array_merge(['itemId' => (int) ($item->product_id ?: $item->service_id)], $shape, [
            'uom' => $item->uom ?: ($shape['uom'] ?? null),
            'quantity' => (float) $item->quantity,
            'currency' => $item->currency,
        ]);
        if ($full) {
            return ['id' => $item->id] + $row + [
                'targetPrice' => $item->target_price !== null ? (float) $item->target_price : null,
                'attachment' => $item->attachment,
                'supplierCount' => (int) $item->suppliers_count,
            ];
        }

        return $row;
    }

    private function serviceFields($s): array
    {
        $label = $s?->classification ? (\App\Models\P2p\Service::TYPES[$s->service_type]['classifications'][$s->classification]['label'] ?? null) : null;

        return [
            'classificationLabel' => $label,
            'code' => $s?->code,
            'name' => $s?->name,
            'generic' => null,
            'category' => $s?->category?->name,
            'segment' => $s?->segment?->name,
            'segmentCode' => $s?->segment?->code,
            'segmentReg' => $this->regLabel($s?->segment?->regulatory_status),
            'hsn' => $s?->hsn?->hsn_code,
            'gst' => $s?->gst?->percentage !== null ? (float) $s->gst->percentage : null,
            'uom' => null,
            'image' => null,
        ];
    }


    private function dealPiFor(Rfq $rfq, $clientId, ?int $branch)
    {
        if (! RfqRules::isDealCategory($rfq->category) || ! $rfq->sub) {
            return null;
        }
        $dealId = $rfq->sub === RfqRules::SUB_SHIPMENT ? $rfq->shipment_id : $rfq->opportunity_id;

        return $dealId ? $this->dealPi((int) $clientId, $branch, $rfq->sub, (int) $dealId) : null;
    }

    /** Items came from the deal: a material RFQ on a shipment, or on an opportunity whose PI has product lines. */
    private function isLinked(Rfq $rfq, $piItems): bool
    {
        return RfqRules::isMaterial($rfq->type) && RfqRules::isDealCategory($rfq->category)
            && ($rfq->sub === RfqRules::SUB_SHIPMENT || $piItems->isNotEmpty());
    }

    /* ---------- create / update helpers ---------- */

    private function validatePayload(Request $request): array
    {
        return $request->validate([
            'category' => ['required', Rule::in(RfqRules::CATEGORIES)],
            'sub' => 'nullable|string|max:24',
            'type' => 'required|string|max:24',
            'deal_id' => 'nullable|integer',
            'due_date' => 'required|date_format:Y-m-d',
            'assignee_id' => 'required|integer',
            'items' => 'required|array|min:1',
            'items.*.id' => 'nullable|integer',
            'items.*.item_id' => 'required|integer',
            'items.*.quantity' => 'required|numeric|gt:0|max:99999999999',
            'items.*.uom' => 'nullable|string|max:32',
            'items.*.target_price' => 'nullable|numeric|min:0|max:'.SupplierPricing::MAX_PRICE,
            'items.*.currency' => 'nullable|string|size:3|alpha',
            'items.*.attachment' => 'nullable|string|max:512',
        ]);
    }

    /**
     * Checks every business rule and returns the normalized header and item lines.
     * Throws a 422 keyed by field on the first failure.
     */
    private function prepare(array $data, int $clientId, ?int $branch, ?Rfq $existing): array
    {
        $category = $data['category'];
        $sub = $data['sub'] ?? null;
        $type = $data['type'];

        if ($existing) {
            if ($existing->category !== $category || $existing->sub !== $sub || $existing->type !== $type) {
                throw ValidationException::withMessages(['category' => ['Category, sub and type cannot be changed after the RFQ is created.']]);
            }
        }
        if ($msg = RfqRules::comboError($category, $sub, $type)) {
            throw ValidationException::withMessages(['type' => [$msg]]);
        }

        if (! $this->assigneeAllowed($clientId, $data['assignee_id'])) {
            throw ValidationException::withMessages(['assignee_id' => ['Pick an active team member of your company.']]);
        }

        $shipmentId = null;
        $opportunityId = null;
        $pi = null;
        if (RfqRules::isDealCategory($category)) {
            $dealId = (int) ($data['deal_id'] ?? 0);
            if ($dealId <= 0) {
                throw ValidationException::withMessages(['deal_id' => ['Pick the shipment or opportunity to link.']]);
            }
            if ($existing && (int) ($existing->{RfqRules::dealColumn($sub)} ?? 0) !== $dealId) {
                throw ValidationException::withMessages(['deal_id' => ['The linked deal cannot be changed after the RFQ is created.']]);
            }
            [$shipmentId, $opportunityId] = $this->resolveDeal($clientId, $branch, $sub, $dealId);
            // The dropdown lists only these opportunities. A saved RFQ stays editable.
            if (! $existing && $sub === RfqRules::SUB_OPPORTUNITY
                && ! LeadProduct::where('client_id', $clientId)->where('lead_id', $dealId)->where('sourcing_status', 'required')->exists()) {
                throw ValidationException::withMessages(['deal_id' => ['Mark at least one product of this opportunity as Sourcing Required first.']]);
            }
            $this->assertCategoryMatchesCountry($category, $clientId, $sub, $dealId);
            $pi = $this->dealPi($clientId, $branch, $sub, $dealId);
        } elseif (! empty($data['deal_id'])) {
            throw ValidationException::withMessages(['deal_id' => ['Only international and domestic RFQs link to a deal.']]);
        }

        $lines = $this->resolveLines($data['items'], $clientId, $category, $type, $existing, $branch);
        // One currency per RFQ: target prices in different currencies cannot be compared or totalled.
        if (count(array_unique(array_column($lines, 'currency'))) > 1) {
            throw ValidationException::withMessages(['items' => ['All items of an RFQ must use the same currency.']]);
        }
        $allowed = $this->allowedCurrencies($clientId, $category, $sub, $opportunityId, $pi, $existing);
        if (! in_array($lines[0]['currency'], $allowed, true)) {
            $names = implode(' or ', $allowed);
            throw ValidationException::withMessages(['items' => ["This RFQ is in {$names}, so the target prices must be in {$names}."]]);
        }

        if ($existing) {
            $this->assertExistingItems($existing, $lines, $pi, $type, $category);
        }
        if (RfqRules::isMaterial($type)) {
            $piProducts = $pi ? $this->dealPiItems($pi)->pluck('product_id')->map(fn ($v) => (int) $v)->unique()->all() : [];
            if ($piProducts) {
                $bad = array_filter($lines, fn ($l) => ! in_array((int) $l['product_id'], $piProducts, true));
                if ($bad) {
                    throw ValidationException::withMessages(['items' => ["Items must come from the deal's proforma invoice."]]);
                }
            } elseif (! $existing && $shipmentId) {
                // No products on the PI: the lead's Sourcing Required ones, as the form loads them.
                $needed = $this->requiredLeadProducts($clientId, $branch, (int) $opportunityId)->pluck('product_id')->map(fn ($v) => (int) $v)->all();
                if (array_diff(array_column($lines, 'product_id'), $needed)) {
                    throw ValidationException::withMessages(['items' => ["Items must be this shipment's products marked Sourcing Required."]]);
                }
            }
        }

        return [
            'shipment_id' => $shipmentId,
            'opportunity_id' => $opportunityId,
            'items' => $lines,
        ];
    }

    /**
     * The currency is never the user's choice: a shipment's RFQ is in the shipment's, a saved RFQ keeps its own,
     * a new one on an opportunity takes the opportunity's, and any other RFQ the category's default.
     */
    private function allowedCurrencies(int $clientId, string $category, ?string $sub, ?int $opportunityId, ?ProformaInvoice $pi, ?Rfq $existing): array
    {
        $deal = RfqRules::dealCurrency($pi?->currency, $category);
        if ($sub === RfqRules::SUB_SHIPMENT) {
            return [$deal];
        }
        if ($existing) {
            $saved = RfqItem::where('rfq_id', $existing->id)->orderBy('sort_order')->orderBy('id')->value('currency');

            return [$saved ? strtoupper($saved) : $deal];
        }
        if (! $opportunityId) {
            return [$deal];
        }

        // Products picked in the Sales Matrix bring their own currency, so each of the opportunity's is accepted.
        return LeadProduct::where('client_id', $clientId)->where('lead_id', $opportunityId)->orderBy('id')->pluck('currency')
            ->prepend($pi?->currency)->filter()->map(fn ($c) => RfqRules::dealCurrency($c, $category))->unique()->values()->all() ?: [$deal];
    }

    /** [shipment_id, opportunity_id] for a deal, after checking it exists in the caller's scope. */
    private function resolveDeal(int $clientId, ?int $branch, string $sub, int $dealId): array
    {
        if ($sub === RfqRules::SUB_SHIPMENT) {
            $so = ShipmentOrder::where('client_id', $clientId)->when($branch, fn ($q) => $q->where('branch_id', $branch))
                ->whereKey($dealId)->first(['id', 'lead_id']);
            if (! $so) {
                throw ValidationException::withMessages(['deal_id' => ['That shipment was not found.']]);
            }

            return [$so->id, $so->lead_id];
        }

        $lead = Lead::where('client_id', $clientId)->when($branch, fn ($q) => $q->where('branch_id', $branch))
            ->whereKey($dealId)->first(['id', 'won_at']);
        if (! $lead) {
            throw ValidationException::withMessages(['deal_id' => ['That opportunity was not found.']]);
        }
        if ($lead->won_at !== null) {
            throw ValidationException::withMessages(['deal_id' => ['This opportunity is already won. Link the shipment instead.']]);
        }

        return [null, $lead->id];
    }

    /**
     * Normalizes item lines and checks each item against the Product Master (material) or Service Master.
     */
    private function resolveLines(array $items, int $clientId, string $category, string $type, ?Rfq $existing, ?int $branch = null): array
    {
        $ids = array_map(fn ($i) => (int) $i['item_id'], $items);
        if (count($ids) !== count(array_unique($ids))) {
            throw ValidationException::withMessages(['items' => ['The same item cannot appear twice in an RFQ.']]);
        }

        $isMaterial = RfqRules::isMaterial($type);
        // Products follow the product module's branch scope: this branch's products plus client-wide ones.
        $master = $isMaterial
            ? Product::where('client_id', $clientId)
                ->when($branch, fn ($q) => $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branch)))
                ->whereIn('id', $ids)->with('uom:id,title')->get()->keyBy('id')
            : Service::where('client_id', $clientId)->whereIn('id', $ids)->get()->keyBy('id');

        $existingIds = $existing ? RfqItem::where('rfq_id', $existing->id)->pluck('id')->all() : [];
        $lines = [];
        foreach ($items as $i => $row) {
            $itemId = (int) $row['item_id'];
            $masterItem = $master->get($itemId);
            if (! $isMaterial && $masterItem && $masterItem->service_type !== RfqRules::serviceTypeFor($type)) {
                throw ValidationException::withMessages(["items.$i.item_id" => ["This service is a ".($masterItem->service_type ?? 'unknown')." service; a ".$type." RFQ needs a ".RfqRules::serviceTypeFor($type)." service."]]);
            }
            if (! $masterItem) {
                $elsewhere = $isMaterial && $branch && Product::where('client_id', $clientId)->whereKey($itemId)->exists();
                $msg = $elsewhere
                    ? 'This product belongs to another branch. Pick a product of this branch.'
                    : ($isMaterial ? 'Product not found in the Product Master.' : 'Service not found in the Service Master.');
                throw ValidationException::withMessages(["items.$i.item_id" => [$msg]]);
            }
            if (! empty($row['id']) && ! in_array((int) $row['id'], $existingIds, true)) {
                throw ValidationException::withMessages(["items.$i.id" => ['This item does not belong to this RFQ.']]);
            }
            if (empty($existing) && ! empty($row['id'])) {
                throw ValidationException::withMessages(["items.$i.id" => ['Items are new on create; do not send an id.']]);
            }

            $lines[] = [
                'id' => $row['id'] ?? null,
                'product_id' => $isMaterial ? $itemId : null,
                'service_id' => $isMaterial ? null : $itemId,
                'quantity' => (float) $row['quantity'],
                'uom' => $row['uom'] ?? ($isMaterial ? $masterItem->uom?->title : null),
                'target_price' => isset($row['target_price']) ? (float) $row['target_price'] : null,
                'currency' => strtoupper((string) ($row['currency'] ?? RfqRules::defaultCurrency($category))),
                'attachment' => $row['attachment'] ?? null,
            ];
        }

        return $lines;
    }

    /** On update: no item may be added or removed when linked to a PI or a shipment; removed items must have no suppliers. */
    private function assertExistingItems(Rfq $existing, array $lines, $pi, string $type, string $category): void
    {
        $current = RfqItem::where('rfq_id', $existing->id)->withCount('suppliers')->get();
        $keptIds = array_filter(array_map(fn ($l) => $l['id'], $lines));
        $removed = $current->whereNotIn('id', $keptIds);

        $linked = RfqRules::isMaterial($type) && RfqRules::isDealCategory($category)
            && ($existing->sub === RfqRules::SUB_SHIPMENT || ($pi && $this->dealPiItems($pi)->isNotEmpty()));
        if ($linked && (count($lines) !== $current->count() || $removed->isNotEmpty() || collect($lines)->contains(fn ($l) => empty($l['id'])))) {
            throw ValidationException::withMessages(['items' => ['Items come from the linked deal and cannot be added or removed.']]);
        }

        $blocked = $removed->first(fn ($item) => $item->suppliers_count > 0);
        if ($blocked) {
            throw ValidationException::withMessages(['items' => ['An item with mapped suppliers cannot be removed. Remove its suppliers first.']]);
        }
    }

    private function itemAttributes(int $clientId, int $rfqId, array $line, int $sortOrder): array
    {
        return [
            'client_id' => $clientId,
            'rfq_id' => $rfqId,
            'product_id' => $line['product_id'],
            'service_id' => $line['service_id'],
            'quantity' => $line['quantity'],
            'uom' => $line['uom'],
            'target_price' => $line['target_price'],
            'currency' => $line['currency'],
            'attachment' => $line['attachment'],
            'sort_order' => $sortOrder,
        ];
    }

    private function lastSequence(int $clientId): int
    {
        return (int) (Rfq::withTrashed()->where('client_id', $clientId)
            ->whereRaw("code ~ '^RFQ-[0-9]+$'")
            ->selectRaw('COALESCE(MAX(CAST(SUBSTRING(code FROM 5) AS INTEGER)), 0) AS m')
            ->value('m') ?? 0);
    }

    private function formatCode(int $seq): string
    {
        return sprintf('RFQ-%03d', $seq);
    }

    private function notifyAssignee(Rfq $rfq): void
    {
        $assignee = User::where('client_id', $rfq->client_id)->find($rfq->assignee_id);
        if ($assignee) {
            $assignee->notify(new RfqAssignedNotification($rfq));
        }
    }
}
