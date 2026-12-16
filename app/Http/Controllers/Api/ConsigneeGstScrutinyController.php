<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\ConsigneeGstScrutiny;
use App\Services\Sales\CustomerForm;
use App\Support\Gst;
use App\Support\MasterVisibility;
use App\Services\Sales\JsonRelations;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * GST Scrutiny of a domestic Consignee — same form as the Customer one.
 *   GET    /consignees/{id}/gst-scrutiny
 *   POST   /consignees/{id}/gst-scrutiny
 *   PUT    /consignees/{id}/gst-scrutiny/{gst}
 *   DELETE /consignees/{id}/gst-scrutiny/{gst}
 */
class ConsigneeGstScrutinyController extends Controller
{
    private function consignee(Request $request, int $id, bool $forEdit = false): Consignee
    {
        $c = Consignee::query()->forUser($request->user())->with('primaryAddress')->findOrFail($id);
        if ($forEdit && ($denial = MasterVisibility::hierarchicalDenial($request->user(), $c, 'edit'))) {
            abort(response()->json(['message' => $denial], 403));
        }
        if ($forEdit && !Gst::isDomestic($c->primaryAddress?->country)) {
            abort(response()->json([
                'message' => 'GST Scrutiny applies only to domestic (India) consignees.',
                'errors'  => ['gst_number' => ['GST Scrutiny applies only to domestic (India) consignees.']],
            ], 422));
        }
        return $c;
    }

    public function index(Request $request, int $id): JsonResponse
    {
        // The consignee (same scope as consignee()) and its GST rows in one query.
        $q = Consignee::query()->forUser($request->user());
        JsonRelations::select($q, ['gstScrutiny']);
        $c = $q->findOrFail($id);
        JsonRelations::hydrate($c, ['gstScrutiny']);
        $rows = $c->gstScrutiny;
        return response()->json(['count' => $rows->count(), 'data' => $rows->map(fn ($g) => self::shapeRow($g))->all()]);
    }

    public function store(Request $request, int $id): JsonResponse
    {
        $c = $this->consignee($request, $id, true);
        $data = $this->validated($request, $c);
        $row = ConsigneeGstScrutiny::create($data + ['consignee_id' => $c->id, 'created_by' => optional($request->user())->id]);
        return response()->json(['message' => 'GST scrutiny added.', 'data' => self::shapeRow($row)], 201);
    }

    public function update(Request $request, int $id, int $gst): JsonResponse
    {
        $c = $this->consignee($request, $id, true);
        $row = ConsigneeGstScrutiny::where('consignee_id', $c->id)->findOrFail($gst);
        $row->update($this->validated($request, $c));
        return response()->json(['message' => 'GST scrutiny updated.', 'data' => self::shapeRow($row->fresh())]);
    }

    public function destroy(Request $request, int $id, int $gst): JsonResponse
    {
        $c = $this->consignee($request, $id, true);
        ConsigneeGstScrutiny::where('consignee_id', $c->id)->findOrFail($gst)->forceDelete();
        return response()->json(['message' => 'GST scrutiny deleted.']);
    }

    private function validated(Request $request, Consignee $c): array
    {
        $request->merge(['gst_number' => strtoupper(trim((string) ($request->input('gst_number') ?: $c->gst_number)))]);

        return $request->validate([
            'gst_number'              => [
                'required', 'string', 'regex:' . CustomerForm::GSTIN_RE,
                // Branch-wise duplicate check (a Same-as-Customer consignee shares its customer's GST, so it is skipped).
                function ($attribute, $value, $fail) use ($c) {
                    if ($c->same_as_customer) return;
                    $taken = ConsigneeGstScrutiny::query()
                        ->where('gst_number', $value)
                        ->where('consignee_id', '!=', $c->id)
                        ->whereHas('consignee', function ($q) use ($c) {
                            $q->where('same_as_customer', false);
                            $c->client_id === null ? $q->whereNull('client_id') : $q->where('client_id', $c->client_id);
                            $c->branch_id === null ? $q->whereNull('branch_id') : $q->where('branch_id', $c->branch_id);
                        })
                        ->exists();
                    if ($taken) $fail('This GST number is already registered to another consignee in this branch.');
                },
            ],
            'status'                  => ['required', Rule::in(['Active', 'Inactive'])],
            'last_filing_date'        => 'nullable|date|before_or_equal:today',
            'prev_non_gst_2a_invoice' => 'nullable|string|max:255',
            'red_flags'               => 'nullable|string|max:2000',
        ], [
            'gst_number.required' => 'Add the consignee GST Number first.',
            'gst_number.regex'    => CustomerForm::GSTIN_MSG,
            'status.required'     => 'Select the GST status (Active or Inactive).',
            'status.in'           => 'GST status must be Active or Inactive.',
        ]);
    }

    public static function shapeRow(ConsigneeGstScrutiny $g): array
    {
        return [
            'id'                      => $g->id,
            'gst_number'              => $g->gst_number,
            'status'                  => $g->status,
            'last_filing_date'        => optional($g->last_filing_date)->toDateString(),
            'prev_non_gst_2a_invoice' => $g->prev_non_gst_2a_invoice,
            'red_flags'               => $g->red_flags,
            'created_at'              => optional($g->created_at)->toIso8601String(),
        ];
    }
}
