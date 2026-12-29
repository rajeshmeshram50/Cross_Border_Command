<?php

namespace App\Http\Controllers\Api\P2p\Concerns;

use App\Models\P2p\Rfq;
use App\Models\ProformaInvoice;
use App\Models\ProformaInvoiceItem;
use App\Models\User;
use App\Support\RfqRules;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;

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
