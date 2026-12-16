<?php

namespace App\Services\P2p;

use App\Models\P2p\Service;
use App\Models\P2p\ServiceSupplier;
use App\Models\Vendor;
use App\Support\Gst;
use App\Support\MasterVisibility;
use App\Support\SupplierPricing;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ServiceSupplierMapping
{
    public const VENDOR_WITH = [
        'primaryAddress:id,vendor_id,country_id,state_id,state_code,city,contact_name,contact_no,email,designation',
        'primaryAddress.state:id,name',
        'primaryAddress.country:id,name',
        'vendorType:id,name,kind,service_type,classification',
        'vendorTypes:id,name,kind,service_type,classification',
    ];

    /** VENDOR_WITH as a JsonEagerLoad tree (same relations and columns, read in one query). Keep the two in step. */
    public const VENDOR_TREE = [
        'primaryAddress' => [
            'cols' => ['id', 'vendor_id', 'country_id', 'state_id', 'state_code', 'city', 'contact_name', 'contact_no', 'email', 'designation'],
            'with' => ['state' => ['id', 'name'], 'country' => ['id', 'name']],
        ],
        'vendorType' => ['id', 'name', 'kind', 'service_type', 'classification'],
        'vendorTypes' => ['id', 'name', 'kind', 'service_type', 'classification'],
    ];

    public const VENDOR_TYPE_BY_NAME = [
        'soft service provider' => ['soft_digital', null],
        'trackable services'    => ['self_consumable', 'trackable'],
        'consumable services'   => ['self_consumable', 'consumable'],
        'professional services' => ['other_operational', 'professional'],
        'utility services'      => ['other_operational', 'utility'],
        'facility services'     => ['other_operational', 'facility'],
        'maintenance services'  => ['other_operational', 'maintenance'],
        'outsourcing services'  => ['other_operational', 'outsourcing'],
    ];

    public function services($user, ?int $branchFilter = null, bool $withTrashed = false): Builder
    {
        $query = $withTrashed ? Service::withTrashed() : Service::query();

        if ($user && ($user->user_type ?? null) === 'employee') {
            MasterVisibility::applyBranchScope($query, $user);

            return $query;
        }

        MasterVisibility::applyReadScope($query, $user, $branchFilter);

        return $query;
    }

    public function serviceEditDenial($user, Service $service, string $action = 'edit'): ?string
    {
        if ($user && ($user->user_type ?? null) === 'employee'
            && (int) $user->client_id === (int) $service->client_id
            && $service->branch_id && (int) $user->branch_id === (int) $service->branch_id) {
            return null;
        }

        return MasterVisibility::hierarchicalDenial($user, $service, $action);
    }

    public function vendorServiceType($type): array
    {
        if (! $type) {
            return [null, null];
        }
        if ($type->service_type) {
            return [$type->service_type, $type->classification];
        }

        return self::VENDOR_TYPE_BY_NAME[mb_strtolower(trim((string) $type->name))] ?? [null, null];
    }

    public function assertServes(Vendor $vendor, Service $service, string $field = 'service_id'): void
    {
        $vendor->loadMissing(['vendorType:id,name,kind,service_type,classification', 'vendorTypes:id,name,kind,service_type,classification']);
        // A supplier can carry several Supplier Types — any one that serves the service is enough.
        $types = $vendor->typeList();
        $st = null;
        foreach ($types as $t) {
            [$tSt, $tCls] = $this->vendorServiceType($t);
            if ($tSt === $service->service_type && ($tCls ?: null) === ($service->classification ?: null)) {
                $this->assertSegment($vendor, $service, $field);
                return;
            }
            $st = $st ?? $tSt;
        }
        $type = $types->first();

        $typeName = $types->isNotEmpty() ? $types->pluck('name')->implode(', ') : 'no supplier type';
        $wanted = $service->classification_label ?: $service->service_type_label ?: $service->service_type;

        $message = match (true) {
            $type === null => 'Set this supplier\'s Supplier Type first — only a supplier whose type serves '.$wanted.' can be mapped to '.$service->code.'.',
            $st === null => 'A '.$typeName.' supplier cannot supply a service. Only a supplier whose type serves '.$wanted.' can be mapped to '.$service->code.'.',
            default => 'This supplier\'s type ('.$typeName.') does not serve '.$wanted.' — '.$service->code.' needs a '.$wanted.' supplier.',
        };

        throw ValidationException::withMessages([$field => [$message]]);
    }

    /**
     * Supplier Types that serve one of the supplier's active mapped services:
     * type id => ['name' => type name, 'services' => [service codes]]. Such a type
     * cannot be removed from the supplier until those services are unmapped.
     */
    public function typesServingMapped(Vendor $vendor, iterable $types): array
    {
        $serviceIds = ServiceSupplier::where('vendor_id', $vendor->id)->where('status', 'active')->pluck('service_id');
        if ($serviceIds->isEmpty()) return [];
        $services = Service::query()->withoutGlobalScopes()->whereIn('id', $serviceIds)->whereNull('deleted_at')
            ->orderBy('code')->get(['id', 'code', 'service_type', 'classification']);

        $out = [];
        foreach ($types as $t) {
            [$st, $cls] = $this->vendorServiceType($t);
            if (!$st) continue;
            $codes = $services->filter(fn ($s) => $s->service_type === $st && ($cls ?: null) === ($s->classification ?: null))
                ->pluck('code')->values()->all();
            if ($codes) $out[(int) $t->id] = ['name' => $t->name, 'services' => $codes];
        }
        return $out;
    }

    /** The supplier's segments: its primary segment plus every segment on vendor_segments (same rule as products). */
    public function vendorSegmentIds(Vendor $vendor): array
    {
        return array_values(array_unique(array_filter(array_merge(
            [$vendor->segment_id ? (int) $vendor->segment_id : null],
            DB::table('vendor_segments')->where('vendor_id', $vendor->id)->pluck('segment_id')->map(fn ($x) => (int) $x)->all(),
        ))));
    }

    /** A service with a segment can only go to a supplier that carries that segment (as products do). */
    public function assertSegment(Vendor $vendor, Service $service, string $field = 'service_id'): void
    {
        if (!$service->segment_id) return;
        if (in_array((int) $service->segment_id, $this->vendorSegmentIds($vendor), true)) return;

        $seg = $service->segment()->value('name') ?: 'its segment';
        throw ValidationException::withMessages([$field => [
            "{$service->code} is in the segment \"{$seg}\", which is not one of this supplier's segments. Add the segment to the supplier first.",
        ]]);
    }

    public function vendorCard(Vendor $v): array
    {
        $addr = $v->primaryAddress;
        $country = $addr?->country?->name;
        $types = $v->typeList();
        // The first service-providing type decides the card's service type.
        [$st, $cls] = [null, null];
        foreach ($types as $t) {
            [$st, $cls] = $this->vendorServiceType($t);
            if ($st !== null) break;
        }

        return [
            'id' => $v->id,
            'vendor_code' => $v->vendor_code,
            'company_name' => $v->company_name,
            'status' => $v->status,
            'supplier_type' => $types->first()?->name,   // primary type (screens compare on one name)
            'supplier_types' => $types->pluck('name')->values()->all(),
            'supplier_service_type' => $st,
            'supplier_classification' => $cls,
            'origin' => SupplierPricing::originOf($country),
            'country' => $country ?: 'India',
            'state' => $addr?->state?->name ?? ($addr?->state_code ?: null),
            'gst_state_code' => $addr?->state_code ?: null,
            'city' => $addr?->city,
            'currency' => SupplierPricing::currencyFor($country),
            'contact_person' => $addr?->contact_name,
            'contact_no' => $addr?->contact_no,
        ];
    }

    public function priceFields($user, array $in, Service $service, string $prefix = ''): array
    {
        // The vendor with its card relations in one query (VENDOR_WITH took 6: one per relation).
        $vendor = \App\Support\JsonEagerLoad::select(Vendor::query()->whereKey($in['vendor_id']), self::VENDOR_TREE)->first();
        if ($vendor) \App\Support\JsonEagerLoad::hydrate($vendor, self::VENDOR_TREE);
        $card = $vendor ? $this->vendorCard($vendor) : ['origin' => SupplierPricing::DOMESTIC, 'country' => null, 'currency' => 'INR'];
        $origin = $in['origin'] ?? $card['origin'];

        if ($origin !== $card['origin']) {
            throw ValidationException::withMessages([$prefix.'origin' => [
                $origin === SupplierPricing::INTERNATIONAL
                    ? 'This supplier is based in India — map it as a Domestic supplier.'
                    : 'This supplier is based in '.($card['country'] ?: 'another country').' — map it as an International supplier.',
            ]]);
        }

        if ($origin === SupplierPricing::INTERNATIONAL) {
            $currency = strtoupper((string) ($in['currency'] ?? '')) ?: $card['currency'];
            if ($currency === 'INR') {
                throw ValidationException::withMessages([$prefix.'currency' => ["Pick the supplier's currency — an International price is not in ₹."]]);
            }
            $rate = isset($in['exchange_rate']) && (float) $in['exchange_rate'] > 0
                ? (float) $in['exchange_rate']
                : SupplierPricing::defaultRate($currency, $user);
            if (! $rate) {
                throw ValidationException::withMessages([$prefix.'exchange_rate' => ["Enter the exchange rate (₹ per {$currency})."]]);
            }

            $amounts = SupplierPricing::international((float) $in['price'], $currency, $rate) + ['gst_id' => null];
            SupplierPricing::assertFits($amounts, $prefix);

            return $amounts;
        }

        if (! $service->gst_id) {
            throw ValidationException::withMessages([$prefix.'gst_id' => ['Map a GST % to this service first (Stage 1) — domestic suppliers use the service GST.']]);
        }
        if (! empty($in['gst_id']) && (int) $in['gst_id'] !== (int) $service->gst_id) {
            throw ValidationException::withMessages([$prefix.'gst_id' => [
                'The supplier GST must be the service GST ('.(float) $service->gst_percentage.'%, gst_id '.$service->gst_id.').',
            ]]);
        }

        $amounts = $this->domesticAmounts((float) $in['price'], $service);
        SupplierPricing::assertFits($amounts, $prefix);

        return $amounts;
    }

    public function domesticAmounts(float $price, Service $service): array
    {
        return array_intersect_key(
            SupplierPricing::domestic($price, (float) $service->gst_percentage),
            array_flip(['origin', 'currency_code', 'exchange_rate', 'price', 'gst_percentage', 'gst_amount', 'total_amount', 'inr_amount'])
        ) + ['gst_id' => $service->gst_id];
    }

    public function gstSplit(ServiceSupplier $m, ?array $card, $user): array
    {
        if (($m->origin ?: SupplierPricing::DOMESTIC) === SupplierPricing::INTERNATIONAL) {
            return ['gst_type' => SupplierPricing::GST_NONE, 'cgst_amount' => 0.0, 'sgst_amount' => 0.0, 'igst_amount' => 0.0];
        }

        // Same rule as Gst::homeStateCode(), from the branch auth already loaded (was one branches read per row).
        $home = \App\Services\P2p\Supplier\SupplierProductMapping::homeStateCode($user);
        $type = SupplierPricing::gstTypeFor($card['state'] ?? null, $card['gst_state_code'] ?? null, null, $home);
        $s = SupplierPricing::domestic((float) $m->price, (float) $m->gst_percentage, $type);

        return [
            'gst_type' => $s['gst_type'],
            'cgst_amount' => (float) $s['cgst_amount'],
            'sgst_amount' => (float) $s['sgst_amount'],
            'igst_amount' => (float) $s['igst_amount'],
        ];
    }

    public function upsert(Service $service, int $vendorId, array $fields, ?int $userId): ServiceSupplier
    {
        $map = ServiceSupplier::firstOrNew(['service_id' => $service->id, 'vendor_id' => $vendorId]);
        if (! $map->exists) {
            $map->created_by = $userId;
        }
        $map->fill($fields + ['status' => 'active', 'updated_by' => $userId])->save();

        return $map;
    }

    public function completeStageTwo(Service $service, ?int $userId): void
    {
        if ((int) $service->step_completed >= 2 && $service->status !== 'draft') {
            return;
        }
        $service->step_completed = max((int) $service->step_completed, 2);
        if ($service->status === 'draft') {
            $service->status = 'active';
        }
        $service->updated_by = $userId;
        $service->save();
    }
}
