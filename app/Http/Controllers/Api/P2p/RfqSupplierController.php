<?php

namespace App\Http\Controllers\Api\P2p;

use App\Http\Controllers\Api\P2p\Concerns\RfqConcerns;
use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\ProductVendorMap;
use App\Models\P2p\Rfq;
use App\Models\P2p\RfqItem;
use App\Models\P2p\RfqItemSupplier;
use App\Models\Vendor;
use App\Support\SupplierPricing;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class RfqSupplierController extends Controller
{
    use RfqConcerns;

    /** Mapped suppliers of every item of the RFQ, in one call. */
    public function index(Request $request, int $id)
    {
        $rfq = $this->findRfq($request, $id);
        $items = RfqItem::where('rfq_id', $rfq->id)->orderBy('sort_order')->orderBy('id')->get();
        $this->importProductSuppliers($request, $rfq, $items);

        return $this->ok($this->rowsFor($request, $items, RfqItemSupplier::whereIn('rfq_item_id', $items->pluck('id'))));
    }

    /** Mapped suppliers of one item. */
    public function itemIndex(Request $request, int $id, int $item)
    {
        $rfq = $this->findRfq($request, $id);
        $row = $this->itemOf($rfq, $item);
        $this->importProductSuppliers($request, $rfq, collect([$row]));

        return $this->ok($this->rowsFor($request, collect([$row]), RfqItemSupplier::where('rfq_item_id', $row->id)));
    }

    public function store(Request $request, int $id, int $item)
    {
        $user = $request->user();
        $rfq = $this->findRfq($request, $id);
        $this->assertCanEdit($rfq, $user);
        $row = $this->itemOf($rfq, $item);

        $data = $request->validate([
            'supplier_id' => 'required|integer',
            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_percentage' => 'nullable|numeric|min:0|max:100',
            'gst_type' => ['nullable', Rule::in([SupplierPricing::GST_INTRA, SupplierPricing::GST_INTER])],
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'valid_till' => 'nullable|date|after_or_equal:today',
        ]);

        $vendor = $this->vendorFor($request, (int) $data['supplier_id']);
        $existing = RfqItemSupplier::withTrashed()->where('rfq_item_id', $row->id)->where('vendor_id', $vendor->id)->first();
        if ($existing && ! $existing->trashed()) {
            throw ValidationException::withMessages(['supplier_id' => ['This supplier is already mapped to this item.']]);
        }

        $addr = $vendor->addresses->first();
        $fields = $this->priceFields($request, $user, $addr?->country?->name, $addr?->state?->name, $addr?->state_code);

        $map = $existing ?: new RfqItemSupplier(['client_id' => $user->client_id, 'rfq_item_id' => $row->id, 'vendor_id' => $vendor->id]);
        $map->fill($fields + ['mapped_by' => $user->id]);
        if ($existing) {
            $map->restore();
        }
        $map->save();
        $this->syncProductMap($row, $vendor, $map);

        if ($rfq->opportunity_id) {
            $itemName = $row->product_id ? \App\Models\Product::whereKey($row->product_id)->value('name') : null;
            \App\Support\SalesActivity::log($user, 'srcq', ['lead' => (int) $rfq->opportunity_id,
                'detail' => 'Supplier quote from ' . ($vendor->company_name ?? $vendor->name ?? 'a supplier')
                    . ($itemName ? " for {$itemName}" : '') . ": " . trim(($map->currency_code ?? "") . " {$map->price}") . " (RFQ {$rfq->code})"]);
        }

        return $this->ok($this->mappedRow($map->fresh(), $vendor, $this->targetInr($row, $user)) + ['itemId' => $row->id]);
    }

    public function updatePrice(Request $request, int $id, int $item, int $map)
    {
        $user = $request->user();
        $rfq = $this->findRfq($request, $id);
        $this->assertCanEdit($rfq, $user);
        $row = $this->itemOf($rfq, $item);
        $mapping = RfqItemSupplier::where('rfq_item_id', $row->id)->whereKey($map)->first() ?? abort(404, 'Mapped supplier not found.');

        $request->validate([
            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_percentage' => 'nullable|numeric|min:0|max:100',
            'gst_type' => ['nullable', Rule::in([SupplierPricing::GST_INTRA, SupplierPricing::GST_INTER])],
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'valid_till' => 'nullable|date|after_or_equal:today',
        ]);

        $vendor = $this->vendorFor($request, (int) $mapping->vendor_id);
        $addr = $vendor->addresses->first();
        $origin = $mapping->origin ?: SupplierPricing::originOf($addr?->country?->name);
        $request->merge(['origin' => $origin]);
        $fields = $this->priceFields($request, $user, $addr?->country?->name, $addr?->state?->name, $addr?->state_code);
        $mapping->update($fields + ['mapped_by' => $user->id]);
        $this->syncProductMap($row, $vendor, $mapping->fresh());

        return $this->ok($this->mappedRow($mapping->fresh(), $vendor, $this->targetInr($row, $user)) + ['itemId' => $row->id]);
    }

    public function destroy(Request $request, int $id, int $item, int $map)
    {
        $rfq = $this->findRfq($request, $id);
        $this->assertCanEdit($rfq, $request->user());
        $row = $this->itemOf($rfq, $item);
        $mapping = RfqItemSupplier::where('rfq_item_id', $row->id)->whereKey($map)->first() ?? abort(404, 'Mapped supplier not found.');
        $mapping->delete();

        return $this->ok(['id' => $map, 'removed' => true]);
    }

    /* ---------- helpers ---------- */

    private function assertCanEdit(Rfq $rfq, $user): void
    {
        if (! $this->canEditRfq($rfq, $user)) {
            abort(response()->json(['status' => false, 'message' => 'Only the creator, the assignee or a super admin can change suppliers of this RFQ.'], 403));
        }
    }

    private function itemOf(Rfq $rfq, int $item): RfqItem
    {
        return RfqItem::where('rfq_id', $rfq->id)->whereKey($item)->first() ?? abort(404, 'Item not found in this RFQ.');
    }

    /**
     * Mirror a product item's RFQ supplier price into the product's supplier list
     * (product_vendor_maps), which the Product page reads. Service items are skipped.
     */
    private function syncProductMap(RfqItem $row, Vendor $vendor, RfqItemSupplier $map): void
    {
        if (! $row->product_id) {
            return;
        }

        $addr = $vendor->addresses->first();
        ProductVendorMap::updateOrCreate(
            ['product_id' => $row->product_id, 'vendor_id' => $vendor->id],
            [
                'vendor_code' => $vendor->vendor_code,
                'vendor_name' => $vendor->company_name,
                'vendor_website' => $vendor->website,
                'contact_person' => $addr?->contact_name,
                'contact_no' => $addr?->contact_no,
                'email' => $addr?->email ?: $vendor->primary_email,
                'designation' => $addr?->designation,
                'origin' => $map->origin,
                'currency_code' => $map->currency_code,
                'exchange_rate' => $map->exchange_rate,
                'inr_amount' => $map->inr_amount,
                'purchase_price' => $map->price,
                'gst_percentage' => $map->gst_percentage,
                'gst_amount' => $map->gst_amount,
                'total_amount' => $map->total_amount,
                'map_date' => now()->toDateString(),
            ]
        );

        // Same as mapping in the product module: a product with a supplier is active.
        \App\Models\Product::whereKey($row->product_id)->update(['status' => 'active']);
        \App\Models\Product::whereKey($row->product_id)->where('step_completed', '<', 4)->update(['step_completed' => 4]);
    }

    private function vendorFor(Request $request, int $vendorId): Vendor
    {
        $vendor = Vendor::query()->forUser($request->user(), $this->branchFilter($request))
            ->with(['segment:id,name', 'addresses', 'addresses.country:id,name', 'addresses.state:id,name'])
            ->whereKey($vendorId)->first();
        if (! $vendor) {
            throw ValidationException::withMessages(['supplier_id' => ['Pick a supplier from the Supplier Master.']]);
        }

        return $vendor;
    }

    /** Rows for a set of mappings, with vendors and item targets loaded in one query each. */
    private function rowsFor(Request $request, $items, $mappingQuery): array
    {
        $user = $request->user();
        $itemById = $items->keyBy('id');
        $maps = $mappingQuery->orderBy('id')->get();
        if ($maps->isEmpty()) {
            return [];
        }

        $vendors = Vendor::query()->forUser($user, $this->branchFilter($request))
            ->with(['segment:id,name', 'addresses', 'addresses.country:id,name', 'addresses.state:id,name'])
            ->whereIn('id', $maps->pluck('vendor_id')->unique())->get()->keyBy('id');

        return $maps->map(function ($m) use ($vendors, $itemById, $user) {
            $item = $itemById->get($m->rfq_item_id);

            return $this->mappedRow($m, $vendors->get($m->vendor_id), $item ? $this->targetInr($item, $user) : null) + ['itemId' => (int) $m->rfq_item_id];
        })->values()->all();
    }

    /** Target price in ₹, from the Currency Master rate. Null when there is no target or no rate. */
    private function targetInr(RfqItem $item, $user): ?float
    {
        if ($item->target_price === null || (float) $item->target_price <= 0) {
            return null;
        }
        if ($item->currency === 'INR') {
            return (float) $item->target_price;
        }
        $rate = SupplierPricing::defaultRate((string) $item->currency, $user);

        return $rate ? round((float) $item->target_price * $rate, 2) : null;
    }

    private function mappedRow(RfqItemSupplier $s, ?Vendor $v, ?float $targetInr): array
    {
        $addr = $v?->addresses->first();
        $unitInr = $s->origin === SupplierPricing::INTERNATIONAL ? (float) $s->inr_amount : (float) $s->price;

        return [
            'id' => (string) $s->id,
            'code' => $v?->vendor_code ?? '',
            'converted' => false,
            'canConvert' => false,
            'supplier_id' => (int) $s->vendor_id,
            'name' => $v?->company_name ?? '',
            'segment' => $v?->segment?->name ?? '',
            'contact' => $addr?->contact_name ?? '',
            'mobile' => $addr?->contact_no ?? '',
            'email' => ($addr?->email ?? '') ?: ($v?->primary_email ?? ''),
            'card' => '',
            'gmaps' => $addr?->google_location ?? '',
            'address' => $addr?->address_line ?? '',
            'country' => $addr?->country?->name ?? '',
            'state' => $addr?->state?->name ?? '',
            'state_code' => $addr?->state_code ?? '',
            'city' => $addr?->city ?? '',
            'source' => 'Master',
            'origin' => $s->origin,
            'currency' => $s->currency_code,
            'price' => $s->price !== null ? (float) $s->price : null,
            'gstPercentage' => $s->gst_percentage !== null ? (float) $s->gst_percentage : null,
            'gstType' => $s->gst_type,
            'cgst' => $s->cgst_amount !== null ? (float) $s->cgst_amount : null,
            'sgst' => $s->sgst_amount !== null ? (float) $s->sgst_amount : null,
            'igst' => $s->igst_amount !== null ? (float) $s->igst_amount : null,
            'gstAmount' => $s->gst_amount !== null ? (float) $s->gst_amount : null,
            'total' => $s->total_amount !== null ? (float) $s->total_amount : null,
            'exchangeRate' => $s->exchange_rate !== null ? (float) $s->exchange_rate : null,
            'inrAmount' => $s->inr_amount !== null ? (float) $s->inr_amount : null,
            'validTill' => optional($s->price_valid_till)->format('Y-m-d'),
            'vsTarget' => $s->price === null ? null : SupplierPricing::vsTarget($unitInr, $targetInr),
            'mappedOn' => optional($s->created_at)->toIso8601String(),
        ];
    }

    /** Same pricing rules as Sourcing Target: origin follows the supplier's country, GST from the branch state. */
    private function priceFields(Request $request, $user, ?string $country, ?string $state, ?string $stateCode): array
    {
        $origin = $request->input('origin') ?: SupplierPricing::originOf($country);
        if ($origin !== SupplierPricing::originOf($country)) {
            throw ValidationException::withMessages(['origin' => [
                $origin === SupplierPricing::INTERNATIONAL
                    ? 'This supplier is based in India — map it as a Domestic supplier.'
                    : 'This supplier is based in '.($country ?: 'another country').' — map it as an International supplier.',
            ]]);
        }

        if ($origin === SupplierPricing::INTERNATIONAL) {
            $currency = strtoupper((string) $request->input('currency')) ?: SupplierPricing::currencyFor($country);
            if ($currency === 'INR') {
                throw ValidationException::withMessages(['currency' => ["Pick the supplier's currency — an International price is not in ₹."]]);
            }
            $rate = (float) $request->input('exchange_rate') ?: SupplierPricing::defaultRate($currency, $user);
            if (! $rate) {
                throw ValidationException::withMessages(['exchange_rate' => ["Please enter the exchange rate (₹ per {$currency})."]]);
            }
            $price = SupplierPricing::international((float) $request->input('price'), $currency, $rate);
        } else {
            $home = $user->branch_id ? Branch::find($user->branch_id, ['id', 'state', 'gst_state_code']) : null;
            $type = $request->input('gst_type')
                ?: SupplierPricing::gstTypeFor($state, $stateCode, $home?->state, $home?->gst_state_code);
            $gst = $request->filled('gst_percentage') ? (float) $request->input('gst_percentage') : 18.0;
            $price = SupplierPricing::domestic((float) $request->input('price'), $gst, $type);
        }

        SupplierPricing::assertFits($price);

        return $price + ['price_valid_till' => $request->input('valid_till') ?: null];
    }
}
