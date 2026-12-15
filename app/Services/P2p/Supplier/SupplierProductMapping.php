<?php

namespace App\Services\P2p\Supplier;

use App\Models\Masters\GstPercentage;
use App\Models\Product;
use App\Models\ProductVendorMap;
use App\Models\Vendor;
use App\Models\VendorProductMapping;
use App\Support\Gst;
use App\Support\ProductPriceVisibility;
use App\Support\SupplierPricing;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Supplier ⇄ Product mapping ("Map Product" on Supplier Management).
 *
 * - Only a supplier with the Material/ Goods type supplies products.
 *   FFD / Transporter suppliers carry freight — nothing is mapped to them.
 * - The product must be in one of the supplier's segments.
 * - A product is mapped once per supplier.
 * - Domestic: price in ₹, GST % comes from the product (never from the client).
 * - International: price in the supplier currency + exchange rate (₹ per unit), no GST.
 * Both sides are kept in sync: vendor_product_mappings (supplier side) and
 * product_vendor_maps (product side "Map Product Suppliers").
 */
final class SupplierProductMapping
{
    /** Eager loads behind row(): every product detail the mapped-products table shows. */
    public const ROW_WITH = [
        'product:id,product_code,name,generic_name,primary_image,haz_type,haz_class_id,uom_id,hsn_id,segment_id,status',
        'product.hsn:id,hsn_code',
        'product.segment:id,code,name,regulatory_status',
        'product.hazClass:id,name',
        'product.uom:id,title,short_code',
    ];

    public function __construct(private $user)
    {
    }

    public static function origin(Vendor $vendor): string
    {
        $vendor->loadMissing('primaryAddress.country:id,name');
        $country = $vendor->primaryAddress?->country?->name;
        return SupplierPricing::originOf($country ?: 'India');
    }

    public static function currency(Vendor $vendor): string
    {
        $vendor->loadMissing('primaryAddress.country:id,name');
        return SupplierPricing::currencyFor($vendor->primaryAddress?->country?->name ?: 'India');
    }

    public function assertSuppliesProducts(Vendor $vendor, string $field = 'product_id'): void
    {
        $kinds = $vendor->typeList()->pluck('kind')->filter()->unique()->values()->all();
        if (in_array('material', $kinds, true)) return;

        $msg = match (true) {
            $kinds === []                      => 'Set the Supplier Type first — only a Material/ Goods supplier can be mapped to products.',
            $kinds === ['logistics']           => 'FFD / Transporter suppliers carry freight — no products or services are mapped to them.',
            default                            => 'Only a Material/ Goods supplier can be mapped to products. Add the Material/ Goods type to this supplier, or use Map Service.',
        };
        throw ValidationException::withMessages([$field => [$msg]]);
    }

    /** Products this supplier may be mapped to (not yet mapped, in the supplier's segments). */
    public function mappableProducts(Vendor $vendor, ?string $search = null, int $limit = 50)
    {
        $segIds = $this->segmentIds($vendor);
        $mapped = VendorProductMapping::where('vendor_id', $vendor->id)->pluck('product_id')->all();

        $q = Product::query()
            ->where('client_id', $vendor->client_id)
            ->when($segIds, fn ($w) => $w->whereIn('segment_id', $segIds), fn ($w) => $w->whereRaw('1 = 0'))
            ->when($mapped, fn ($w) => $w->whereNotIn('id', $mapped))
            // GST % as an eager load (one query for the page) instead of a separate id read first.
            ->with(['hsn:id,hsn_code', 'segment:id,name,regulatory_status', 'gstPercentage:id,percentage'])
            ->orderBy('name');
        if ($term = trim((string) $search)) {
            $q->where(fn ($w) => $w->where('name', 'ilike', "%{$term}%")->orWhere('product_code', 'ilike', "%{$term}%"));
        }

        // The picker shows image, generic name, segment regulation and base price: they
        // come with the rows so it no longer needs /products?lite=1 alongside. The selling
        // price stays hidden from the Purchase department, as on /products.
        $hidePrice = ProductPriceVisibility::hidesSellingPrice($this->user);
        // A domestic mapping needs the product's GST rate (price() refuses it otherwise);
        // such products stay in the list, flagged, so the picker can say why.
        $intl = self::origin($vendor) === SupplierPricing::INTERNATIONAL;

        return $q->limit($limit)->get(['id', 'product_code', 'name', 'generic_name', 'primary_image', 'base_price', 'hsn_id', 'segment_id', 'gst_id', 'status'])
            ->map(fn (Product $p) => [
                'product_id'                => $p->id,
                'product_code'              => $p->product_code,
                'product_name'              => $p->name,
                'generic_name'              => $p->generic_name,
                'primary_image'             => $p->primary_image,
                'primary_image_url'         => $p->primary_image_url,
                'hsn_sac_code'              => $p->hsn?->hsn_code,
                'segment_id'                => $p->segment_id,
                'segment'                   => $p->segment?->name,
                'segment_regulatory_status' => $p->segment?->regulatory_status,
                'base_price'                => $hidePrice || $p->base_price === null ? null : (float) $p->base_price,
                'gst_id'                    => $p->gst_id,
                'gst_percentage'            => $p->gst_id ? (float) ($p->gstPercentage?->percentage ?? 0) : null,
                'status'                    => $p->status,
                'can_map'                   => $intl || (bool) $p->gst_id,
                'cannot_map_reason'         => $intl || $p->gst_id ? null : 'No GST rate on this product — set a GST % on the product first.',
            ])->values();
    }

    public function segmentIds(Vendor $vendor): array
    {
        return array_values(array_unique(array_filter(array_merge(
            [$vendor->segment_id ? (int) $vendor->segment_id : null],
            DB::table('vendor_segments')->where('vendor_id', $vendor->id)->pluck('segment_id')->map(fn ($x) => (int) $x)->all(),
        ))));
    }

    /**
     * Validate + price one mapping row.
     * $in: product_id, purchase_price, currency?, exchange_rate?, batch_serial_lot?
     */
    public function price(Vendor $vendor, Product $product, array $in, string $prefix = ''): array
    {
        if ($product->client_id !== null && (int) $product->client_id !== (int) $vendor->client_id) {
            throw ValidationException::withMessages([$prefix . 'product_id' => ['This product does not belong to the supplier\'s organisation.']]);
        }
        $segIds = $this->segmentIds($vendor);
        if ($product->segment_id && !in_array((int) $product->segment_id, $segIds, true)) {
            $seg = optional($product->segment)->name;
            throw ValidationException::withMessages([$prefix . 'product_id' => [
                "{$product->name} is in the segment \"{$seg}\", which is not one of this supplier's segments. Add the segment to the supplier first.",
            ]]);
        }

        $price = (float) ($in['purchase_price'] ?? 0);
        if ($price <= 0) {
            throw ValidationException::withMessages([$prefix . 'purchase_price' => ['Enter the purchase price (more than 0).']]);
        }
        if ($price > SupplierPricing::MAX_PRICE) {
            throw ValidationException::withMessages([$prefix . 'purchase_price' => ['The price cannot be more than ' . number_format(SupplierPricing::MAX_PRICE, 2) . '.']]);
        }

        if (self::origin($vendor) === SupplierPricing::INTERNATIONAL) {
            $currency = strtoupper(trim((string) ($in['currency'] ?? ''))) ?: self::currency($vendor);
            if ($currency === 'INR' || !preg_match('/^[A-Z]{3}$/', $currency)) {
                throw ValidationException::withMessages([$prefix . 'currency' => ["Pick the supplier's currency (3-letter code, e.g. USD) — an international price is not in ₹."]]);
            }
            $rate = isset($in['exchange_rate']) && (float) $in['exchange_rate'] > 0
                ? (float) $in['exchange_rate']
                : SupplierPricing::defaultRate($currency, $this->user);
            if (!$rate) {
                throw ValidationException::withMessages([$prefix . 'exchange_rate' => ["Enter the exchange rate (₹ per {$currency})."]]);
            }
            if ($rate > SupplierPricing::MAX_RATE) {
                throw ValidationException::withMessages([$prefix . 'exchange_rate' => ['The exchange rate cannot be more than ' . SupplierPricing::MAX_RATE . '.']]);
            }
            $a = SupplierPricing::international($price, $currency, $rate);
        } else {
            if (!$product->gst_id) {
                throw ValidationException::withMessages([$prefix . 'product_id' => [
                    "{$product->name} has no GST rate — set a GST % on the product first.",
                ]]);
            }
            $pct = (float) (GstPercentage::find($product->gst_id)?->percentage ?? 0);
            $a = SupplierPricing::domestic($price, $pct);
            $a['currency_code'] = null;
            $a['inr_amount'] = null;
        }
        SupplierPricing::assertFits($a, $prefix);

        return [
            'origin'           => $a['origin'],
            'currency_code'    => $a['currency_code'],
            'exchange_rate'    => $a['exchange_rate'],
            'inr_amount'       => $a['inr_amount'],
            'purchase_price'   => $a['price'],
            'gst_percentage'   => $a['gst_percentage'],
            'gst_amount'       => $a['gst_amount'],
            'total_amount'     => $a['total_amount'],
            'batch_serial_lot' => $in['batch_serial_lot'] ?? null,
        ];
    }

    /** Create or update one mapping on both sides. */
    public function save(Vendor $vendor, Product $product, array $priced): VendorProductMapping
    {
        $vendor->loadMissing('primaryAddress');
        $p = $vendor->primaryAddress;

        $map = VendorProductMapping::firstOrNew(['vendor_id' => $vendor->id, 'product_id' => $product->id]);
        if (!$map->exists) $map->created_by = $this->user?->id;
        $map->fill($priced)->save();

        ProductVendorMap::updateOrCreate(
            ['product_id' => $product->id, 'vendor_id' => $vendor->id],
            [
                'vendor_code'    => $vendor->vendor_code,
                'vendor_name'    => $vendor->company_name,
                'vendor_website' => $vendor->website,
                'contact_person' => $p?->contact_name,
                'contact_no'     => $p?->contact_no,
                'email'          => $p?->email ?? $vendor->primary_email,
                'designation'    => $p?->designation,
                'origin'         => $priced['origin'],
                'currency_code'  => $priced['currency_code'],
                'exchange_rate'  => $priced['exchange_rate'],
                'inr_amount'     => $priced['inr_amount'],
                'purchase_price' => $priced['purchase_price'],
                'gst_percentage' => $priced['gst_percentage'],
                'gst_amount'     => $priced['gst_amount'],
                'total_amount'   => $priced['total_amount'],
                'map_date'       => now()->toDateString(),
            ]
        );

        $product->status = 'active';
        $product->step_completed = max((int) $product->step_completed, 4);
        $product->save();

        $vendor->step_completed = max((int) $vendor->step_completed, 4);
        $vendor->status = 'active';
        $vendor->save();

        return $map;
    }

    /**
     * Remove one mapping on both sides. Blocked when the product is on an open
     * Purchase Order of this supplier, or it is the product's last supplier.
     */
    public function delete(Vendor $vendor, VendorProductMapping $map): void
    {
        $onPo = DB::table('p2p_purchase_order_items as i')
            ->join('p2p_purchase_orders as o', 'o.id', '=', 'i.purchase_order_id')
            ->where('o.vendor_id', $vendor->id)->where('i.product_id', $map->product_id)
            ->whereNull('o.deleted_at')
            ->exists();
        if ($onPo) {
            throw ValidationException::withMessages(['mapping' => ['This product is on a Purchase Order of this supplier, so the mapping cannot be removed.']]);
        }

        DB::transaction(function () use ($vendor, $map) {
            ProductVendorMap::where('product_id', $map->product_id)->where('vendor_id', $vendor->id)->delete();
            $map->forceDelete();

            if (!ProductVendorMap::where('product_id', $map->product_id)->exists()) {
                Product::whereKey($map->product_id)->update(['status' => 'inactive']);
            }
        });
    }

    public function row(VendorProductMapping $m, ?string $homeStateCode = null, ?string $supplierStateCode = null): array
    {
        $p = $m->product;
        $intl = ($m->origin ?: SupplierPricing::DOMESTIC) === SupplierPricing::INTERNATIONAL;
        $split = ['gst_type' => SupplierPricing::GST_NONE, 'cgst_amount' => 0.0, 'sgst_amount' => 0.0, 'igst_amount' => 0.0];
        if (!$intl) {
            $type = SupplierPricing::gstTypeFor(null, $supplierStateCode, null, $homeStateCode);
            $s = SupplierPricing::domestic((float) $m->purchase_price, (float) $m->gst_percentage, $type);
            $split = ['gst_type' => $s['gst_type'], 'cgst_amount' => (float) $s['cgst_amount'], 'sgst_amount' => (float) $s['sgst_amount'], 'igst_amount' => (float) $s['igst_amount']];
        }

        return [
            'id'                        => $m->id,
            'type'                      => 'product',
            'product_id'                => $m->product_id,
            'product_code'              => $p?->product_code,
            'product_name'              => $p?->name,
            'generic_name'              => $p?->generic_name,
            'primary_image_url'         => $p?->primary_image_url,
            'hsn_sac_code'              => $p?->hsn?->hsn_code,
            'segment'                   => $p?->segment?->name,
            'segment_code'              => $p?->segment?->code,
            'segment_regulatory_status' => $p?->segment?->regulatory_status,
            'haz_type'                  => $p?->haz_type,
            'hazardous_class'           => $p?->hazClass?->name,
            'uom'                       => $p?->uom?->short_code ?: $p?->uom?->title,
            'product_status'            => $p?->status,
            'batch_serial_lot'          => $m->batch_serial_lot,
            'origin'                    => $m->origin ?: SupplierPricing::DOMESTIC,
            'currency'                  => $intl ? $m->currency_code : 'INR',
            'purchase_price'            => (float) $m->purchase_price,
            'exchange_rate'             => $m->exchange_rate !== null ? (float) $m->exchange_rate : null,
            'gst_percentage'            => (float) $m->gst_percentage,
            'gst_amount'                => (float) $m->gst_amount,
            'total_amount'              => (float) $m->total_amount,
            'inr_amount'                => (float) ($m->inr_amount ?? $m->total_amount),
            'mapped_at'                 => optional($m->created_at)->toDateTimeString(),
        ] + $split;
    }

    public static function homeStateCode($user): ?string
    {
        // The user's branch comes loaded with the user (auth): read it from there, not again.
        // Same rule as Gst::homeStateCode(): the branch's GST state code, else its GSTIN's.
        if ($user?->branch_id && $user->relationLoaded('branch') && (int) $user->branch?->id === (int) $user->branch_id) {
            $code = trim((string) ($user->branch->gst_state_code ?: ''));
            if ($code === '') $code = (string) (Gst::stateCodeFromGstin($user->branch->gst_number) ?? '');
            return $code !== '' ? $code : Gst::DEFAULT_HOME_STATE_CODE;
        }
        return Gst::homeStateCode($user?->branch_id);
    }
}
