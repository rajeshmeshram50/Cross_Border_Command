<?php

namespace Database\Seeders;

use App\Models\Branch;
use App\Models\P2p\Rfq;
use App\Models\P2p\RfqItem;
use App\Models\P2p\RfqItemSupplier;
use App\Models\P2p\Service;
use App\Models\Product;
use App\Models\User;
use App\Models\Vendor;
use App\Support\RfqRules;
use App\Support\SupplierPricing;
use Illuminate\Database\Seeder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Test RFQs for every tab of the RFQ list, built from the branch's own products, services, suppliers and deals.
 * Run by hand: php artisan db:seed --class=RfqDemoSeeder
 * Does nothing in production, or when the company already has a full set of RFQs. RFQs already there are kept.
 */
class RfqDemoSeeder extends Seeder
{
    /** category, sub, type, how many RFQs. The second has more than one page. */
    private const PLAN = [
        ['international', 'shipment', 'material', 3],
        ['international', 'shipment', 'other_operational', 12],
        ['international', 'opportunity', 'material', 5],
        ['international', 'opportunity', 'other_operational', 3],
        ['domestic', 'shipment', 'material', 3],
        ['domestic', 'shipment', 'other_operational', 2],
        ['domestic', 'opportunity', 'material', 2],
        ['domestic', 'opportunity', 'other_operational', 2],
        ['inventory', 'resale', 'material', 5],
        ['inventory', 'self_consumable', 'trackable', 2],
        ['inventory', 'self_consumable', 'consumable', 2],
        ['inventory', 'soft_digital', 'soft_digital', 2],
        ['other', null, 'other_operational', 4],
    ];

    /** Rough ₹ rates, used when the Currency Master has none. */
    private const RATES = ['USD' => 83.25, 'EUR' => 90.1, 'GBP' => 105.4, 'AED' => 22.67, 'CNY' => 11.5];

    /** With this many RFQs the company has been seeded before. */
    private const ENOUGH = 20;

    private User $creator;

    private ?Branch $branch;

    private Collection $vendors;

    public function run(): void
    {
        if (app()->environment('production')) {
            $this->command?->warn('RfqDemoSeeder: not run in production.');

            return;
        }

        // The branch login of a branch that has shipments, so the linked tabs get rows too.
        $creator = User::where('user_type', 'branch_user')
            ->whereIn('branch_id', DB::table('shipment_orders')->select('branch_id'))->orderBy('id')->first();
        if (! $creator) {
            $this->command?->warn('RfqDemoSeeder: no branch login with shipments found.');

            return;
        }
        if (Rfq::where('client_id', $creator->client_id)->count() >= self::ENOUGH) {
            $this->command?->warn('RfqDemoSeeder: this company already has its test RFQs, nothing added.');

            return;
        }

        $this->creator = $creator;
        $this->branch = Branch::find($creator->branch_id);
        $this->vendors = Vendor::query()->forUser($creator, $creator->branch_id)
            ->with(['addresses', 'addresses.country:id,name', 'addresses.state:id,name'])->orderBy('id')->get()->values();

        $made = DB::transaction(fn () => $this->seed());
        $this->command?->info("RfqDemoSeeder: {$made} RFQs added for {$creator->name}.");
    }

    private function seed(): int
    {
        $clientId = $this->creator->client_id;
        $branchId = $this->creator->branch_id;
        $products = Product::where('client_id', $clientId)->where('branch_id', $branchId)->with('uom:id,title')->orderBy('id')->get();
        $services = Service::where('client_id', $clientId)->where('branch_id', $branchId)
            ->where('status', '!=', 'draft')->with(['uom', 'activeSuppliers'])->orderBy('id')->get();
        $people = User::where('client_id', $clientId)->where('branch_id', $branchId)->where('user_type', 'employee')
            ->where('status', 'active')->orderBy('id')->pluck('id')->push($this->creator->id)->values();

        // One of each tab in turn, so their dates and codes are mixed.
        $queue = collect(range(0, max(array_column(self::PLAN, 3)) - 1))
            ->flatMap(fn ($round) => collect(self::PLAN)->filter(fn ($p) => $round < $p[3])->map(fn ($p) => [...$p, $round]))
            ->values();

        // Codes go on from the last one, under the same lock as RfqController::store.
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        $last = (int) Rfq::withTrashed()->where('client_id', $clientId)->whereRaw("code ~ '^RFQ-[0-9]+$'")
            ->selectRaw('COALESCE(MAX(CAST(SUBSTRING(code FROM 5) AS INTEGER)), 0) AS m')->value('m');

        $made = 0;
        foreach ($queue as $n => [$category, $sub, $type, , $round]) {
            $deal = null;
            if (RfqRules::isDealCategory($category)) {
                $deals = $this->deals($category, $sub);
                if ($deals->isEmpty()) {
                    continue;
                }
                $deal = $deals[$round % $deals->count()];
            }

            // A product goes in one RFQ per opportunity.
            $free = $products;
            if ($deal && RfqRules::isMaterial($type)) {
                $free = $products->whereNotIn('id', RfqItem::whereNotNull('product_id')
                    ->whereIn('rfq_id', Rfq::where('opportunity_id', $deal->lead_id)->select('id'))->pluck('product_id'))->values();
            }
            $lines = $this->lines($type, $deal, $free, $services, $n);
            if ($lines->isEmpty()) {
                continue;
            }

            $created = now()->subHours(($queue->count() - $n) * 9);
            $rfq = new Rfq([
                'client_id' => $clientId,
                'branch_id' => $branchId,
                'code' => sprintf('RFQ-%03d', $last + ++$made),
                'category' => $category,
                'sub' => $sub,
                'type' => $type,
                'shipment_id' => $deal->shipment_id ?? null,
                'opportunity_id' => $deal->lead_id ?? null,
                'due_date' => now()->addDays([-3, 4, 12, 20][$n % 4])->toDateString(),   // overdue, due soon, on track
                'assignee_id' => $people[$n % $people->count()],
                'created_by' => $this->creator->id,
            ]);
            $rfq->forceFill(['created_at' => $created, 'updated_at' => $created])->save();

            // Not started, partly done or completed.
            $withSuppliers = [0, (int) ceil($lines->count() / 2), $lines->count()][$round % 3];
            foreach ($lines as $i => $line) {
                $this->item($rfq, $line, $i, $i < $withSuppliers, $n, $deal->currency ?? null);
            }
        }

        return $made;
    }

    /** Shipments (won) or opportunities (not won) of the category, with the PI they use. */
    private function deals(string $category, string $sub): Collection
    {
        $q = DB::table('leads as ld')
            ->join('customers as cs', 'cs.id', '=', 'ld.customer_id')
            ->join('customer_addresses as ca', fn ($j) => $j->on('ca.customer_id', '=', 'cs.id')->where('ca.is_primary', true))
            ->where('ld.client_id', $this->creator->client_id)->where('ld.branch_id', $this->creator->branch_id)->whereNull('ld.deleted_at');
        if ($sub === RfqRules::SUB_SHIPMENT) {
            $q->join('shipment_orders as so', 'so.lead_id', '=', 'ld.id')
                ->select('so.id as shipment_id', 'ld.id as lead_id', 'so.proforma_invoice_id as pi_id');
        } else {
            $q->whereNull('ld.won_at')->selectRaw('NULL as shipment_id, ld.id as lead_id,'
                .' (SELECT MAX(p.id) FROM proforma_invoices p WHERE p.opp_id = ld.id) as pi_id');
        }
        $india = "LOWER(TRIM(COALESCE(ca.country, ''))) = 'india'";

        return $q->whereRaw($category === RfqRules::DOMESTIC ? $india : "NOT ({$india})")->orderBy('ld.id')->get()
            ->each(fn ($d) => $d->currency = $d->pi_id ? DB::table('proforma_invoices')->where('id', $d->pi_id)->value('currency') : null)
            ->values();
    }

    /** What the RFQ asks for: the deal's PI products, else a few items of the right kind. */
    private function lines(string $type, ?object $deal, Collection $products, Collection $services, int $n): Collection
    {
        if (! RfqRules::isMaterial($type)) {
            $kind = in_array($type, [RfqRules::TYPE_TRACKABLE, RfqRules::TYPE_CONSUMABLE], true)
                ? $services->where('service_type', 'self_consumable')->where('classification', $type)
                : $services->where('service_type', $type);

            return $kind->values()->take(1 + $n % 3)->map(fn ($s) => (object) [
                'service' => $s, 'product' => null, 'quantity' => 1 + $n % 5, 'uom' => $s->uom?->short_code ?: $s->uom?->title,
            ]);
        }

        $byId = $products->keyBy('id');
        $pi = $deal?->pi_id
            ? DB::table('proforma_invoice_items')->where('proforma_invoice_id', $deal->pi_id)->whereNotNull('product_id')
                ->orderBy('line_no')->orderBy('id')->get()->unique('product_id')
            : collect();
        if ($pi->isNotEmpty()) {
            return $pi->filter(fn ($l) => $byId->has($l->product_id))->values()->map(fn ($l) => (object) [
                'service' => null, 'product' => $byId[$l->product_id], 'quantity' => (float) $l->quantity, 'uom' => $l->unit ?: $byId[$l->product_id]->uom?->title,
            ]);
        }
        if ($products->isEmpty()) {
            return collect();
        }

        // Up to 7 items, so some RFQs need a second page in the popups.
        return collect(range(0, $n % 7))->map(fn ($i) => $products[($n + $i) % $products->count()])->unique('id')->values()
            ->map(fn ($p, $i) => (object) ['service' => null, 'product' => $p, 'quantity' => 50 * (1 + ($n + $i) % 8), 'uom' => $p->uom?->title]);
    }

    private function item(Rfq $rfq, object $line, int $i, bool $withSuppliers, int $n, ?string $currency): void
    {
        $currency = strtoupper($currency ?: RfqRules::defaultCurrency($rfq->category));
        $costInr = 450 + (($n + $i) % 7) * 180;
        if (preg_match('/tonne|^mt$/i', (string) $line->uom)) {
            $costInr *= 60;
        }
        $target = round($costInr / ($currency === 'INR' ? 1 : $this->rate($currency)), 2);

        $item = RfqItem::create([
            'client_id' => $rfq->client_id,
            'rfq_id' => $rfq->id,
            'product_id' => $line->product?->id,
            'service_id' => $line->service?->id,
            'quantity' => $line->quantity,
            'uom' => $line->uom,
            'target_price' => ($n + $i) % 6 === 5 ? null : $target,   // a few without a target price
            'currency' => $currency,
            'sort_order' => $i,
        ]);
        if (! $withSuppliers) {
            return;
        }

        // A service takes its own suppliers; a product takes any, the overseas ones first now and then.
        $pool = $line->service
            ? $this->vendors->whereIn('id', $line->service->activeSuppliers->pluck('vendor_id'))->values()
            : $this->vendors;
        if ($pool->isEmpty()) {
            $pool = $this->vendors;
        }
        $picked = collect(range(0, ($n + $i) % 3))->map(fn ($k) => $pool[($n + $i + $k) % max(1, $pool->count())] ?? null);
        if (! $line->service && ($n + $i) % 2 === 0) {
            $picked->prepend($this->vendors->first(fn ($v) => $this->isOverseas($v)));
        }
        foreach ($picked->filter()->unique('id')->values() as $k => $vendor) {
            $this->quote($item, $vendor, $costInr * (0.9 + $k * 0.08), $rfq->created_at);
        }
    }

    private function quote(RfqItem $item, Vendor $vendor, float $costInr, $at): void
    {
        $addr = $vendor->addresses->first();
        $country = $addr?->country?->name;
        if ($this->isOverseas($vendor)) {
            $currency = SupplierPricing::currencyFor($country);
            $rate = $this->rate($currency);
            $price = SupplierPricing::international(round($costInr / $rate, 2), $currency, $rate);
        } else {
            $price = SupplierPricing::domestic(round($costInr), 18, SupplierPricing::gstTypeFor(
                $addr?->state?->name, $addr?->state_code, $this->branch?->state, $this->branch?->gst_state_code
            ));
        }

        $map = new RfqItemSupplier($price + [
            'client_id' => $item->client_id, 'rfq_item_id' => $item->id, 'vendor_id' => $vendor->id, 'mapped_by' => $this->creator->id,
        ]);
        $map->forceFill(['created_at' => $at, 'updated_at' => $at])->save();
    }

    private function isOverseas(Vendor $vendor): bool
    {
        return SupplierPricing::originOf($vendor->addresses->first()?->country?->name) === SupplierPricing::INTERNATIONAL;
    }

    private function rate(string $currency): float
    {
        return SupplierPricing::defaultRate($currency, $this->creator) ?: (self::RATES[$currency] ?? 83.25);
    }
}
