<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\ConsigneeAddress;
use App\Models\Customer;
use App\Models\CustomerAddress;
use App\Services\Sales\PartyContacts;
use App\Support\MasterVisibility;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Business Card attachment on an Address & Contact Person row (optional).
 *   POST   /{customers|consignees}/{id}/contacts/{contact}/business-card   (multipart: file)
 *   DELETE /{customers|consignees}/{id}/contacts/{contact}/business-card
 * The contact rows themselves are saved with the customer / consignee (contacts[]).
 */
class PartyContactCardController extends Controller
{
    private const PARTIES = [
        'customer'  => ['model' => Customer::class,  'address' => CustomerAddress::class,  'fk' => 'customer_id',  'dir' => 'customer_contacts/'],
        'consignee' => ['model' => Consignee::class, 'address' => ConsigneeAddress::class, 'fk' => 'consignee_id', 'dir' => 'consignee_contacts/'],
    ];

    private function resolve(Request $request, int $id, int $contact): array
    {
        $cfg = self::PARTIES[$request->route('party')] ?? abort(404);
        $party = $cfg['model']::query()->forUser($request->user())->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($request->user(), $party, 'edit')) {
            abort(response()->json(['message' => $denial], 403));
        }
        $row = $cfg['address']::query()->where($cfg['fk'], $party->id)->findOrFail($contact);
        return [$cfg, $party, $row];
    }

    /** Same-as-Customer consignees copy the customer's contact rows — keep their card link in step. */
    private function resyncMirrors($party, Request $request): void
    {
        if ($party instanceof Customer) {
            app(\App\Services\ConsigneeKycMirror::class)->syncCoreFromCustomer($party->fresh(), $request->user()?->id);
        }
    }

    /** A Same-as-Customer consignee's contacts are copies of the customer's — cards are managed on the customer. */
    private function refuseMirror($party): void
    {
        if ($party instanceof Consignee && $party->same_as_customer) {
            abort(response()->json([
                'message' => "This consignee's contacts come from its customer (Same as Customer). Upload or remove the business card on the customer.",
                'errors'  => ['file' => ["Manage this business card on the customer — this consignee is Same as Customer."]],
            ], 422));
        }
    }

    public function store(Request $request, int $id, int $contact): JsonResponse
    {
        [$cfg, $party, $row] = $this->resolve($request, $id, $contact);
        $this->refuseMirror($party);
        $request->validate(['file' => 'required|file|mimes:pdf,jpg,jpeg,png,webp|max:2048'], [
            'file.mimes' => 'Business card must be a PDF, JPG, PNG or WEBP file.',
            'file.max'   => 'Business card must be 2 MB or smaller.',
        ]);

        $file = $request->file('file');
        $path = $file->store($cfg['dir'] . $party->id, 'public');
        PartyContacts::deleteCard($row, $cfg['dir']);
        $row->update(['business_card_path' => $path, 'business_card_name' => $file->getClientOriginalName()]);
        $this->resyncMirrors($party, $request);

        return response()->json(['message' => 'Business card uploaded.', 'data' => PartyContacts::shape($row->fresh())]);
    }

    public function destroy(Request $request, int $id, int $contact): JsonResponse
    {
        [$cfg, $party, $row] = $this->resolve($request, $id, $contact);
        $this->refuseMirror($party);
        PartyContacts::deleteCard($row, $cfg['dir']);
        $row->update(['business_card_path' => null, 'business_card_name' => null]);
        $this->resyncMirrors($party, $request);

        return response()->json(['message' => 'Business card removed.', 'data' => PartyContacts::shape($row->fresh())]);
    }
}
