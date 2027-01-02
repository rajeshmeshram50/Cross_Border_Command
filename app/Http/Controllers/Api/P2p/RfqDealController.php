<?php

namespace App\Http\Controllers\Api\P2p;

use App\Http\Controllers\Api\P2p\Concerns\RfqConcerns;
use App\Http\Controllers\Controller;
use App\Models\Lead;
use App\Models\LeadProduct;
use App\Models\Product;
use App\Models\ShipmentOrder;
use App\Support\RfqRules;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class RfqDealController extends Controller
{
    use RfqConcerns;

    /** Shipments (won) or opportunities (not yet won) that an international / domestic RFQ can link to. */
    public function deals(Request $request)
    {
        $request->validate([
            'category' => ['required', Rule::in([RfqRules::INTERNATIONAL, RfqRules::DOMESTIC])],
            'sub' => ['required', Rule::in([RfqRules::SUB_SHIPMENT, RfqRules::SUB_OPPORTUNITY])],
            'q' => 'nullable|string|max:100',
            'page' => 'nullable|integer|min:1',
            'per_page' => 'nullable|integer|min:1|max:100',
        ]);

        $user = $request->user();
        $clientId = (int) $user->client_id;
        $branch = $this->branchFilter($request);
        $category = $request->query('category');
        $sub = $request->query('sub');

        $inner = $sub === RfqRules::SUB_SHIPMENT
            ? $this->shipmentDeals($clientId, $branch)
            : $this->opportunityDeals($clientId, $branch);

        $outer = DB::query()->fromSub($inner, 'd');
        $india = "LOWER(TRIM(COALESCE(d.country, ''))) = 'india'";
        $outer->whereRaw($category === RfqRules::DOMESTIC ? $india : "NOT ({$india})");

        if (($q = trim((string) $request->query('q', ''))) !== '') {
            $like = '%'.addcslashes(mb_strtolower($q), '%_\\').'%';
            $outer->where(function ($w) use ($like) {
                foreach (['d.code', 'd.opportunity_code', 'd.customer', 'd.country', 'd.currency', 'd.pi_number'] as $col) {
                    $w->orWhereRaw("LOWER(COALESCE({$col}, '')) LIKE ?", [$like]);
                }
                // Search by ID and by date in the formats the dropdown shows (2026-03-15, 15/03/2026, 15 Mar 2026).
                $w->orWhereRaw('CAST(d.id AS TEXT) LIKE ?', [$like])
                    ->orWhereRaw("LOWER(CONCAT_WS(' ', TO_CHAR(d.deal_date, 'YYYY-MM-DD'), TO_CHAR(d.deal_date, 'DD/MM/YYYY'), TO_CHAR(d.deal_date, 'DD Mon YYYY'))) LIKE ?", [$like]);
            });
        }

        $perPage = (int) ($request->integer('per_page') ?: 10);
        $page = max(1, (int) $request->integer('page') ?: 1);
        $total = (clone $outer)->count();

        $rows = $outer->orderByDesc('d.deal_date')->orderByDesc('d.id')->forPage($page, $perPage)->get();

        return $this->ok([
            'rows' => $rows->map(fn ($r) => [
                'id' => (int) $r->id,
                'code' => $r->code,
                'date' => substr((string) $r->deal_date, 0, 10),
                'opportunityCode' => $r->opportunity_code,
                'customer' => $r->customer,
                'country' => $r->country,
                'currency' => RfqRules::dealCurrency($r->currency, $category),
                'piNumber' => $r->pi_number,
            ])->values(),
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    /**
     * PI product lines of one deal, for a linked material RFQ. The PI rate is not a target price.
     * A shipment whose PI lists no products gives its lead's Sourcing Required products instead.
     */
    public function dealItems(Request $request, string $sub, int $dealId)
    {
        abort_unless(in_array($sub, [RfqRules::SUB_SHIPMENT, RfqRules::SUB_OPPORTUNITY], true), 404);

        $user = $request->user();
        $clientId = (int) $user->client_id;
        $branch = $this->branchFilter($request);
        $this->assertDealInScope($clientId, $branch, $sub, $dealId);

        $pi = $this->dealPi($clientId, $branch, $sub, $dealId);
        $piItems = $pi ? $this->dealPiItems($pi) : collect();
        $leadId = $sub === RfqRules::SUB_OPPORTUNITY
            ? $dealId
            : (int) ShipmentOrder::where('client_id', $clientId)->whereKey($dealId)->value('lead_id');
        if ($piItems->isEmpty() && $sub === RfqRules::SUB_SHIPMENT && $leadId) {
            $piItems = $this->requiredLeadProducts($clientId, $branch, $leadId);
        }
        $products = $piItems->isEmpty() ? collect() : Product::with(['segment:id,name,code,regulatory_status', 'hsn:id,hsn_code', 'gstPercentage:id,percentage', 'uom:id,title'])
            ->whereIn('id', $piItems->pluck('product_id')->unique())->get()->keyBy('id');

        // Products already in an RFQ on this opportunity stay listed, marked unavailable (not removed).
        $taken = $leadId ? $this->productsInOtherRfqs($clientId, $leadId, $piItems->pluck('product_id')->map(fn ($v) => (int) $v)->values()->all()) : [];

        return $this->ok([
            'currency' => $pi?->currency ?: 'USD',
            'items' => $piItems->map(function ($line) use ($products, $taken) {
                $p = $products->get($line->product_id);
                $rfq = $taken[(int) $line->product_id] ?? null;

                return ['itemId' => (int) $line->product_id] + $this->productFields($p)
                    + ['uom' => $line->unit ?: ($p?->uom?->title), 'quantity' => (float) $line->quantity]
                    + ['rfq' => $rfq ? ['id' => $rfq['rfq_id'], 'code' => $rfq['code']] : null, 'available' => $rfq === null];
            })->values(),
        ]);
    }

    /**
     * Sourcing-required products of a shipment's or opportunity's lead that are not in an RFQ yet.
     * Feeds the RFQ form's product dropdown when the deal has no PI products.
     */
    public function sourcingProducts(Request $request, string $sub, int $dealId)
    {
        abort_unless(in_array($sub, [RfqRules::SUB_SHIPMENT, RfqRules::SUB_OPPORTUNITY], true), 404);

        $user = $request->user();
        $clientId = (int) $user->client_id;
        $branch = $this->branchFilter($request);
        $this->assertDealInScope($clientId, $branch, $sub, $dealId);

        $leadId = $sub === RfqRules::SUB_OPPORTUNITY
            ? $dealId
            : (int) ShipmentOrder::where('client_id', $clientId)->whereKey($dealId)->value('lead_id');
        if (! $leadId) {
            return $this->ok(['items' => []]);
        }

        $lines = LeadProduct::where('client_id', $clientId)->where('lead_id', $leadId)
            ->where('sourcing_status', 'required')->orderBy('id')->get();
        $productIds = $lines->pluck('product_id')->filter()->map(fn ($v) => (int) $v)->unique()->values()->all();
        $taken = $this->productsInOtherRfqs($clientId, $leadId, $productIds);

        $products = Product::with(['segment:id,name,code,regulatory_status', 'hsn:id,hsn_code', 'gstPercentage:id,percentage', 'uom:id,title'])
            ->where('client_id', $clientId)
            ->when($branch, fn ($q) => $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branch)))
            ->whereIn('id', $productIds)->get()->keyBy('id');

        $items = $lines->filter(fn ($lp) => $lp->product_id && isset($products[$lp->product_id]) && ! isset($taken[(int) $lp->product_id]))
            ->map(function ($lp) use ($products) {
                $p = $products[$lp->product_id];

                return ['itemId' => (int) $p->id] + $this->productFields($p)
                    + ['uom' => $p->uom?->title, 'quantity' => $lp->quantity !== null ? (float) $lp->quantity : null];
            })->values();

        return $this->ok(['items' => $items]);
    }

    /**
     * Lead products of one opportunity, for the RFQ form. Each row says whether the product is already
     * in an RFQ on this opportunity (rfq: {id, code}), so the form can disable it.
     */
    public function opportunityProducts(Request $request, int $leadId)
    {
        $user = $request->user();
        $clientId = (int) $user->client_id;
        $branch = $this->branchFilter($request);
        $this->assertDealInScope($clientId, $branch, RfqRules::SUB_OPPORTUNITY, $leadId);

        $rows = LeadProduct::with(['product:id,product_code,name,uom_id,segment_id', 'product.segment:id,name', 'product.uom:id,title'])
            ->where('client_id', $clientId)
            ->where('lead_id', $leadId)
            ->orderBy('id')
            ->get();

        $taken = $this->productsInOtherRfqs($clientId, $leadId, $rows->pluck('product_id')->filter()->map(fn ($v) => (int) $v)->values()->all());

        return $this->ok($rows->map(function ($lp) use ($taken) {
            $rfq = $taken[(int) $lp->product_id] ?? null;

            return [
                'leadProductId' => $lp->id,
                'productId' => (int) $lp->product_id,
                'code' => $lp->product?->product_code,
                'name' => $lp->product?->name,
                'segment' => $lp->product?->segment?->name,
                'uom' => $lp->product?->uom?->title,
                'quantity' => $lp->quantity !== null ? (float) $lp->quantity : null,
                'targetPrice' => $lp->target_price !== null ? (float) $lp->target_price : null,
                'currency' => $lp->currency,
                'rfq' => $rfq ? ['id' => $rfq['rfq_id'], 'code' => $rfq['code']] : null,
                'available' => $rfq === null,
            ];
        })->values());
    }

    private function assertDealInScope(int $clientId, ?int $branch, string $sub, int $dealId): void
    {
        $found = $sub === RfqRules::SUB_SHIPMENT
            ? ShipmentOrder::where('client_id', $clientId)->when($branch, fn ($q) => $q->where('branch_id', $branch))->whereKey($dealId)->exists()
            : Lead::where('client_id', $clientId)->when($branch, fn ($q) => $q->where('branch_id', $branch))->whereKey($dealId)->exists();
        abort_unless($found, 404, 'Deal not found.');
    }

    /** Won deals: each shipment with its lead, customer, PI. */
    private function shipmentDeals(int $clientId, ?int $branch)
    {
        $q = DB::table('shipment_orders as so')
            ->join('leads as ld', 'ld.id', '=', 'so.lead_id')
            ->leftJoin('customers as cs', 'cs.id', '=', 'ld.customer_id')
            ->leftJoin('customer_addresses as ca', fn ($j) => $j->on('ca.customer_id', '=', 'cs.id')->where('ca.is_primary', true))
            ->leftJoin('proforma_invoices as pi', 'pi.id', '=', 'so.proforma_invoice_id')
            ->where('so.client_id', $clientId);
        if ($branch) {
            $q->where('so.branch_id', $branch);
        }

        return $q->select([
            'so.id as id', 'so.shipment_code as code', 'so.created_at as deal_date',
            'ld.opp_code as opportunity_code', 'cs.company_name as customer', 'ca.country as country',
            'pi.currency as currency', 'pi.code as pi_number',
        ]);
    }

    /** Deals not yet won: each opportunity with its customer and newest PI. */
    private function opportunityDeals(int $clientId, ?int $branch)
    {
        $q = DB::table('leads as ld')
            ->leftJoin('customers as cs', 'cs.id', '=', 'ld.customer_id')
            ->leftJoin('customer_addresses as ca', fn ($j) => $j->on('ca.customer_id', '=', 'cs.id')->where('ca.is_primary', true))
            ->where('ld.client_id', $clientId)
            ->whereNull('ld.deleted_at')
            ->whereNull('ld.won_at')
            // Only opportunities whose Product Directory has a product marked Sourcing Required.
            ->whereExists(fn ($s) => $s->selectRaw('1')->from('lead_products as sp')
                ->whereColumn('sp.lead_id', 'ld.id')->where('sp.sourcing_status', 'required'));
        if ($branch) {
            $q->where('ld.branch_id', $branch);
        }

        $latestPi = fn (string $col) => "(SELECT {$col} FROM proforma_invoices pi WHERE pi.opp_id = ld.id ORDER BY pi.id DESC LIMIT 1)";

        return $q->select([
            'ld.id as id', 'ld.opp_code as code', 'ld.created_at as deal_date',
            'ld.opp_code as opportunity_code', 'cs.company_name as customer', 'ca.country as country',
            // Without a PI, the currency of the opportunity's own products.
            DB::raw("COALESCE(NULLIF({$latestPi('pi.currency')}, ''), (SELECT lp.currency FROM lead_products lp WHERE lp.lead_id = ld.id AND lp.currency <> '' ORDER BY lp.id LIMIT 1)) as currency"),
            DB::raw($latestPi('pi.code').' as pi_number'),
        ]);
    }
}
