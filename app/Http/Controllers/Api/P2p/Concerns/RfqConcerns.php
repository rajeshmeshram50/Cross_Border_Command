<?php

namespace App\Http\Controllers\Api\P2p\Concerns;

use App\Models\P2p\Rfq;
use App\Models\Product;
use App\Models\ProformaInvoice;
use App\Models\ProformaInvoiceItem;
use App\Models\User;
use App\Support\RfqRules;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Illuminate\Support\Facades\DB;

trait RfqConcerns
{
    protected function ok($data)
    {
        return response()->json(['status' => true, 'data' => $data]);
    }

    /** Branch the caller works in: their own branch, else an optional branch_id from the request. */
    protected function branchFilter(Request $request): ?int
    {
        $user = $request->user();

        return \App\Support\BranchScope::forRequest($user, $request);
    }

    protected function scopeBranch(Builder $query, ?int $branch): Builder
    {
        return $branch ? $query->where('branch_id', $branch) : $query;
    }

    protected function findRfq(Request $request, int $id): Rfq
    {
        $q = Rfq::where('client_id', $request->user()->client_id)->whereKey($id);

        return $this->scopeBranch($q, $this->branchFilter($request))->first()
            ?? abort(404, 'RFQ not found.');
    }

    /** Creator, assignee, or super admin may change an RFQ and its suppliers (same rule as Sourcing Target). */
    protected function canEditRfq(Rfq $rfq, $user): bool
    {
        return (int) $rfq->assignee_id === (int) $user->id
            || (int) $rfq->created_by === (int) $user->id
            || $user->user_type === 'super_admin';
    }

    protected function assigneeAllowed($clientId, $assigneeId): bool
    {
        return $assigneeId && User::where('client_id', $clientId)->whereKey($assigneeId)
            ->where('user_type', '!=', 'super_admin')->whereRaw('LOWER(status) = ?', ['active'])->exists();
    }

    /**
     * The proforma invoice behind a deal: the shipment's PI, or the newest PI of an opportunity.
     * Null when the deal has no PI yet.
     */
    protected function dealPi(int $clientId, ?int $branch, string $sub, int $dealId): ?ProformaInvoice
    {
        $pi = ProformaInvoice::query()->where('client_id', $clientId);
        if ($sub === RfqRules::SUB_SHIPMENT) {
            $piId = \App\Models\ShipmentOrder::where('client_id', $clientId)
                ->when($branch, fn ($q) => $q->where('branch_id', $branch))
                ->whereKey($dealId)->value('proforma_invoice_id');

            return $piId ? $pi->whereKey($piId)->first() : null;
        }

        return $this->scopeBranch($pi, $branch)->where('opp_id', $dealId)->orderByDesc('id')->first();
    }

    /** PI product lines of a deal (product_id set), in PI order. */
    protected function dealPiItems(ProformaInvoice $pi): \Illuminate\Support\Collection
    {
        return ProformaInvoiceItem::where('proforma_invoice_id', $pi->id)
            ->whereNotNull('product_id')->orderBy('line_no')->orderBy('id')->get();
    }

    /** Products of a lead marked Sourcing Required, in the caller's branch scope: a shipment's RFQ items when its PI lists no products. */
    protected function requiredLeadProducts(int $clientId, ?int $branch, int $leadId): \Illuminate\Support\Collection
    {
        return \App\Models\LeadProduct::where('client_id', $clientId)->where('lead_id', $leadId)->where('sourcing_status', 'required')
            ->whereHas('product', fn ($p) => $p->when($branch, fn ($q) => $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branch))))
            ->orderBy('id')->get();
    }

    /** Country of the customer behind a deal (primary address), or null. */
    protected function dealCountry(int $clientId, string $sub, int $dealId): ?string
    {
        $q = DB::table($sub === RfqRules::SUB_SHIPMENT ? 'shipment_orders as so' : 'leads as ld');
        $leadCol = $sub === RfqRules::SUB_SHIPMENT ? 'so.lead_id' : 'ld.id';
        $q->join('leads as dl', 'dl.id', '=', $sub === RfqRules::SUB_SHIPMENT ? 'so.lead_id' : 'ld.id')
            ->leftJoin('customer_addresses as ca', fn ($j) => $j->on('ca.customer_id', '=', 'dl.customer_id')->where('ca.is_primary', true))
            ->where($sub === RfqRules::SUB_SHIPMENT ? 'so.id' : 'ld.id', $dealId);

        return $q->value('ca.country');
    }

    /** A domestic RFQ needs an Indian customer; an international RFQ needs a customer outside India. */
    protected function assertCategoryMatchesCountry(string $category, int $clientId, string $sub, int $dealId): void
    {
        if (! RfqRules::isDealCategory($category)) {
            return;
        }
        $country = $this->dealCountry($clientId, $sub, $dealId);
        $india = strcasecmp(trim((string) $country), 'India') === 0;
        if ($category === RfqRules::DOMESTIC && ! $india) {
            throw ValidationException::withMessages(['category' => ['A domestic RFQ needs an Indian customer. This deal\'s customer is in '.($country ?: 'no country').'.']]);
        }
        if ($category === RfqRules::INTERNATIONAL && $india) {
            throw ValidationException::withMessages(['category' => ['An international RFQ needs a customer outside India. This deal\'s customer is in India.']]);
        }
    }

    /**
     * One product can be in one RFQ per opportunity. Returns [product_id => [rfq_id, code]] for the
     * products that already have a live RFQ on this lead, ignoring $exceptRfqId (the RFQ being edited).
     */
    protected function productsInOtherRfqs(int $clientId, int $leadId, array $productIds, ?int $exceptRfqId = null): array
    {
        if (! $productIds) {
            return [];
        }
        $q = DB::table('p2p_rfq_items as i')
            ->join('p2p_rfqs as r', 'r.id', '=', 'i.rfq_id')
            ->where('r.client_id', $clientId)
            ->where('r.opportunity_id', $leadId)
            ->whereNull('r.deleted_at')
            ->whereNull('i.deleted_at')
            ->whereIn('i.product_id', $productIds);
        if ($exceptRfqId) {
            $q->where('r.id', '!=', $exceptRfqId);
        }

        $out = [];
        foreach ($q->orderBy('r.id')->get(['i.product_id', 'r.id as rfq_id', 'r.code']) as $row) {
            $out[(int) $row->product_id] ??= ['rfq_id' => (int) $row->rfq_id, 'code' => $row->code];
        }

        return $out;
    }

    /** 422 when any of these products already has an RFQ on the same opportunity. */
    protected function assertProductsFree(int $clientId, ?int $leadId, array $productIds, ?int $exceptRfqId = null): void
    {
        if (! $leadId) {
            return;
        }
        $taken = $this->productsInOtherRfqs($clientId, $leadId, array_values(array_unique(array_map('intval', $productIds))), $exceptRfqId);
        if (! $taken) {
            return;
        }
        $names = Product::whereIn('id', array_keys($taken))->pluck('product_code', 'id');
        $parts = [];
        foreach ($taken as $pid => $rfq) {
            $parts[] = ($names[$pid] ?? "product {$pid}")." is already in {$rfq['code']} for this opportunity";
        }
        throw \Illuminate\Validation\ValidationException::withMessages(['items' => [implode('; ', $parts).'. One product can be in one RFQ per opportunity.']]);
    }

    /** Product fields shared by RFQ detail and deal items. */
    /**
     * Adds the product's mapped suppliers to its RFQ items at the product-master price,
     * skipping suppliers already in the item (including removed ones). Only editors trigger it.
     */
    protected function importProductSuppliers(Request $request, Rfq $rfq, $items): void
    {
        $user = $request->user();
        $material = $items->filter(fn ($i) => $i->product_id);
        if ($material->isEmpty() || ! $this->canEditRfq($rfq, $user)) {
            return;
        }

        $productIds = $material->pluck('product_id')->unique()->all();
        $visible = \App\Models\Vendor::query()->forUser($user, $this->branchFilter($request))
            ->whereIn('id', \App\Models\ProductVendorMap::whereIn('product_id', $productIds)->select('vendor_id'))
            ->pluck('id')->all();
        if (! $visible) {
            return;
        }

        $productMaps = \App\Models\ProductVendorMap::whereIn('product_id', $productIds)->whereIn('vendor_id', $visible)->get()->groupBy('product_id');
        foreach ($material as $item) {
            $already = \App\Models\P2p\RfqItemSupplier::withTrashed()->where('rfq_item_id', $item->id)->pluck('vendor_id')->map(fn ($v) => (int) $v)->all();
            foreach ($productMaps->get($item->product_id, collect()) as $pm) {
                if (in_array((int) $pm->vendor_id, $already, true)) {
                    continue;
                }
                \App\Models\P2p\RfqItemSupplier::create([
                    'client_id' => $item->client_id, 'rfq_item_id' => $item->id, 'vendor_id' => $pm->vendor_id,
                    'origin' => $pm->origin ?: \App\Support\SupplierPricing::DOMESTIC, 'currency_code' => $pm->currency_code,
                    'exchange_rate' => $pm->exchange_rate, 'inr_amount' => $pm->inr_amount,
                    'price' => $pm->purchase_price, 'gst_percentage' => $pm->gst_percentage,
                    'gst_amount' => $pm->gst_amount, 'total_amount' => $pm->total_amount,
                    'mapped_by' => $user->id,
                ]);
            }
        }
    }

    protected function productFields($p): array
    {
        return [
            'classificationLabel' => null,
            'code' => $p?->product_code,
            'name' => $p?->name,
            'generic' => $p?->generic_name,
            'category' => null,
            'segment' => $p?->segment?->name,
            'segmentCode' => $p?->segment?->code,
            'segmentReg' => $this->regLabel($p?->segment?->regulatory_status),
            'hsn' => $p?->hsn?->hsn_code,
            'gst' => $p?->gstPercentage?->percentage !== null ? (float) $p->gstPercentage->percentage : null,
            'uom' => $p?->uom?->title,
            'image' => $p?->primary_image,
        ];
    }

    protected function regLabel(?string $status): ?string
    {
        return match (strtolower((string) $status)) {
            'highly' => 'High',
            'less' => 'Low',
            default => null,
        };
    }
}
