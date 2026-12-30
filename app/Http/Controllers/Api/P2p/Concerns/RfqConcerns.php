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

        return ($user->branch_id ?: null) ?: ($request->integer('branch_id') ?: null);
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
    protected function productFields($p): array
    {
        return [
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
