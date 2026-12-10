<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\CustomerAddress;
use App\Models\CustomerGstScrutiny;
use App\Models\Masters\AddressTypes;
use App\Models\Masters\Countries;
use App\Models\Masters\CustomerClassifications;
use App\Models\Masters\CustomerTypes;
use App\Models\Masters\Designations;
use App\Models\Masters\DocumentType;
use App\Models\Masters\RiskLevels;
use App\Models\Masters\Segments;
use App\Models\Masters\StateCodes;
use App\Models\Masters\States;
use App\Support\Gst;
use App\Support\MasterBundleCache;
use App\Support\MasterVisibility;
use App\Services\Sales\ConsigneeLinks;
use App\Services\Sales\CustomerForm;
use App\Services\Sales\PartyContacts;
use App\Services\Sales\PartyListQuery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class CustomerController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        if ($request->boolean('light')) {
            $user = $request->user();
            $rows = Customer::query()
                ->forUser($user, $request->integer('branch_id') ?: null)
                ->with(['primaryAddress:id,customer_id,is_primary,country,cp_contact,cp_email'])
                ->orderByDesc('id')
                ->get(['id', 'customer_code', 'company_name'])
                ->map(fn(Customer $c) => [
                    'id'      => $c->customer_code ?: ('C-' . str_pad((string) $c->id, 3, '0', STR_PAD_LEFT)),
                    'db_id'   => $c->id,
                    'company' => $c->company_name,
                    'country' => $c->primaryAddress?->country,
                    'phone'   => $c->primaryAddress?->cp_contact,
                    'email'   => $c->primaryAddress?->cp_email,
                ])
                ->all();

            return response()->json(['count' => count($rows), 'data' => $rows]);
        }

        $user = $request->user();

        $q = Customer::query()
            ->forUser($user, $request->integer('branch_id') ?: null)
            ->with(['addresses'])
            ->withCount(['consignees', 'bankAccounts', 'gstScrutiny', 'consignees as same_as_customer_consignees_count' => function ($q) {
                // Only the Same-as-Customer consignee copied from THIS customer (its source). A mirror
                // consignee also linked to other customers is a normal link for them, not their copy.
                $q->where('same_as_customer', true)->whereColumn('consignees.customer_id', 'customers.id');
            }])
            ->addSelect(['is_recurring' => \DB::table('leads')
                ->selectRaw('1')
                ->whereColumn('leads.customer_id', 'customers.id')
                ->whereNull('leads.deleted_at')
                ->limit(1)]);

        // Search + filters (see PartyListQuery), then the Domestic / International tab.
        PartyListQuery::customers($q, $request);
        $originCounts = PartyListQuery::originCounts($q);
        $origin = $request->query('origin');
        PartyListQuery::origin($q, $origin);
        PartyListQuery::sort($q, $request->query('sort'), 'customer_code');

        $hasLead = function ($w) {
            $w->select(\DB::raw(1))
                ->from('leads')
                ->whereColumn('leads.customer_id', 'customers.id')
                ->whereNull('leads.deleted_at');
        };

        $allCount       = (clone $q)->count();
        $recurringCount = (clone $q)->whereExists($hasLead)->count();
        $tabCounts = [
            'all'       => $allCount,
            'recurring' => $recurringCount,
            'fresh'     => $allCount - $recurringCount,
        ];

        $tab = $request->query('tab', 'fresh');
        if ($tab === 'recurring') {
            $q->whereExists($hasLead);
        } elseif ($tab === 'fresh') {
            $q->whereNotExists($hasLead);
        }

        $meta = [
            'tab'           => $tab,
            'origin'        => in_array($origin, ['domestic', 'international'], true) ? $origin : 'all',
            'tab_counts'    => $tabCounts,
            'origin_counts' => $originCounts,
        ];

        $page    = (int) $request->query('page', 0);
        $perPage = min((int) $request->query('per_page', 0), 200);

        if ($page > 0 || $perPage > 0) {
            $perPage = $perPage > 0 ? $perPage : 50;
            $page    = $page > 0 ? $page : 1;
            $total   = (clone $q)->count();
            $rows    = $q->forPage($page, $perPage)
                ->get()
                ->map(fn($c) => $this->shape($c))
                ->all();
            return response()->json($meta + [
                'count'     => $total,
                'page'      => $page,
                'per_page'  => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
                'data'      => $rows,
            ]);
        }

        $rows = $q->get()->map(fn($c) => $this->shape($c))->all();

        return response()->json($meta + [
            'count' => count($rows),
            'data'  => $rows,
        ]);
    }

    /** GET /customers/filter-options — values + counts for the list filter drawer. */
    public function filterOptions(Request $request): JsonResponse
    {
        return response()->json(['data' => PartyListQuery::customerOptions($request->user(), $request)]);
    }

    public function show(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $row = Customer::query()
            ->forUser($user)
            ->with(['primaryAddress', 'addresses', 'gstScrutiny', 'bankAccounts'])
            ->withCount(['consignees', 'bankAccounts', 'gstScrutiny'])
            ->findOrFail($id);

        $documents = $this->safeDelegate(
            fn() => (new CustomerDocumentController())->index($request, $id)
        );
        $owners = $this->safeDelegate(
            fn() => (new CustomerOwnerController())->index($request, $id)
        );
        $segmentUploads = $this->safeDelegate(
            fn() => (new SegmentDocUploadController())->index($request, 'customer', $id)
        );

        $data = $this->shape($row);
        $piLocked = \App\Support\SegmentGuard::lockedSegmentNames(
            \App\Models\Customer::class,
            (int) $row->id,
            (int) $row->client_id,
        );
        $productLocked = \App\Support\SegmentGuard::productMappingSegmentNames(
            \App\Models\Customer::class,
            (int) $row->id,
            (int) $row->client_id,
        );
        $data['locked_segments'] = array_values(array_unique(array_merge($piLocked, $productLocked)));
        $reasons = [];
        foreach ($productLocked as $n) $reasons[mb_strtolower(trim((string) $n))] = 'product';
        foreach ($piLocked      as $n) $reasons[mb_strtolower(trim((string) $n))] = 'pi';
        $data['locked_segment_reasons'] = $reasons;
        $segReq = [];
        foreach (\App\Support\SegmentGuard::names($row->segment) as $segName) {
            $segReq[$segName] = \App\Support\SegmentGuard::docKeys((int) $row->client_id, $segName, \App\Support\SegmentGuard::idsOf($row));
        }
        $data['segment_required_doc_keys'] = $segReq;
        $data['uploaded_doc_keys'] = \App\Support\SegmentGuard::uploadedDocKeys(
            \App\Models\Customer::class,
            (int) $row->id,
            (int) $row->client_id,
        );

        return response()->json([
            'data'            => $data,
            'documents'       => $documents['data'] ?? [],
            'owners'          => $owners['data'] ?? [],
            'segment_uploads' => $segmentUploads ?: ['data' => [], 'by_category' => [], 'count' => 0],
            'gst_scrutiny'    => $row->gstScrutiny->map(fn($g) => $this->shapeGst($g))->all(),
            'bank_accounts'   => $row->bankAccounts->map(fn($b) => PartyBankAccountController::shapeRow($b))->all(),
        ]);
    }

    private function safeDelegate(\Closure $call): ?array
    {
        try {
            $res = $call();
            $decoded = json_decode($res->getContent(), true);
            return is_array($decoded) ? $decoded : null;
        } catch (\Throwable $e) {
            \Log::warning('CustomerController::show safeDelegate failed: ' . $e->getMessage());
            return null;
        }
    }

    public function store(Request $request): JsonResponse
    {
        $user = $request->user();
        [$clientId, $branchId] = $this->resolveOwnership($user);

        $data = CustomerForm::validate($request->all(), null, $clientId, $branchId);
        $data = $this->withSegmentIds($data, $clientId, $branchId, []);

        $row = CustomerForm::create($data, $user, $clientId, $branchId);

        return response()->json(['data' => $this->shape($row)], 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $customer, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = CustomerForm::validate($request->all(), (int) $customer->id, $customer->client_id, $customer->branch_id);
        $data = $this->withSegmentIds($data, $customer->client_id, $customer->branch_id, \App\Support\SegmentGuard::ids($customer->segment_ids ?? []));

        $removedSegs = \App\Support\SegmentGuard::removedNames($customer->segment, $data['segment'] ?? null);

        $pdBlocked = \App\Support\SegmentGuard::blockedByProductMapping(
            \App\Models\Customer::class,
            (int) $customer->id,
            (int) $customer->client_id,
            $removedSegs,
        );
        if (!empty($pdBlocked)) {
            return response()->json([
                'message' => 'This Segment cannot be removed because it is currently associated with one or more Product Directory records. Please remove the Product Directory dependency before removing this Segment.',
                'errors'  => ['segment' => ['Segment(s) referenced in the Product Directory cannot be removed: ' . implode(', ', $pdBlocked) . '.']],
            ], 422);
        }

        $usedSegments = \App\Support\SegmentGuard::blockedByCompletedDocs(
            \App\Models\Customer::class,
            (int) $customer->id,
            (int) $customer->client_id,
            $removedSegs,
        );
        if (!empty($usedSegments)) {
            return response()->json([
                'message' => 'Cannot remove ' . implode(', ', $usedSegments) . ' — a product on a Quotation, Proforma Invoice or Shipment belongs to it.',
                'errors'  => ['segment' => ['Segment(s) used by a Quotation / PI / Shipment product cannot be removed: ' . implode(', ', $usedSegments) . '.']],
            ], 422);
        }

        $orphanUploads = \App\Support\SegmentGuard::orphanUploads(
            \App\Models\Customer::class,
            (int) $customer->id,
            (int) $customer->client_id,
            $removedSegs,
            \App\Support\SegmentGuard::names($data['segment'] ?? null),
        );
        $confirmDocRemoval = $request->boolean('confirm_segment_doc_removal');
        if ($orphanUploads->isNotEmpty() && !$confirmDocRemoval) {
            return response()->json([
                'requires_doc_confirmation' => true,
                'message' => 'Removing this segment will delete ' . $orphanUploads->count() . ' document(s) used only by it. Shared documents are kept. Confirm to proceed.',
                'orphan_documents' => $orphanUploads->map(fn($d) => [
                    'id'       => $d->id,
                    'name'     => $d->attachment_name ?: ($d->doc_name ?: ('Document #' . $d->id)),
                    'category' => $d->category,
                ])->values(),
            ], 409);
        }

        if ($denial = $this->consigneeCountryDenial($customer, $data['primary_address']['country'] ?? null)) {
            return $denial;
        }

        if ($denial = $this->mappedLeadCountryDenial($customer, $data['primary_address']['country'] ?? null)) {
            return $denial;
        }

        $row = DB::transaction(function () use ($customer, $data, $orphanUploads, $confirmDocRemoval) {
            if ($confirmDocRemoval && $orphanUploads->isNotEmpty()) {
                foreach ($orphanUploads as $u) {
                    if ($u->attachment_path) {
                        try {
                            \Illuminate\Support\Facades\Storage::disk('public')->delete($u->attachment_path);
                        } catch (\Throwable $e) {
                        }
                    }
                    $u->delete();
                }
            }

            $customer->update(CustomerForm::columns($data) + [
                'status' => $data['status'] ?? $customer->status,
            ]);

            $this->syncMappedConsigneeSegments($customer->fresh());

            $newGst = $data['gst_number'] ?? null;
            if ($newGst) {
                CustomerGstScrutiny::where('customer_id', $customer->id)
                    ->where('gst_number', '!=', $newGst)
                    ->update(['gst_number' => $newGst]);
            }

            // Contacts: update by id, add new, remove the rest (creation order is kept).
            PartyContacts::sync($customer, CustomerAddress::class, 'customer_id', $data['contacts'], 'customer_contacts/');

            return $customer->load(['primaryAddress', 'addresses']);
        });

        try {
            app(\App\Services\ConsigneeKycMirror::class)->syncCoreFromCustomer($row, $user?->id);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Consignee core mirror failed: ' . $e->getMessage());
        }

        // Same-as-Customer consignees carry the customer's GST number / TIN.
        \App\Models\Consignee::query()
            ->where('customer_id', $row->id)
            ->where('same_as_customer', true)
            ->update(['gst_applicable' => $row->gst_applicable, 'gst_number' => $row->gst_number, 'tin' => $row->tin]);

        return response()->json(['data' => $this->shape($row->load(['primaryAddress', 'addresses'])->loadCount(['consignees', 'bankAccounts', 'gstScrutiny']))]);
    }

    public function destroy(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $customer, 'delete')) {
            return response()->json(['message' => $denial], 403);
        }

        \Illuminate\Support\Facades\DB::transaction(function () use ($customer) {
            foreach ($customer->consignees()->get() as $consignee) {
                $consignee->customers()->detach($customer->id);
                $remaining = $consignee->customers()->pluck('customers.id')->all();
                if (empty($remaining)) {
                    $consignee->delete();
                } elseif ((int) $consignee->customer_id === (int) $customer->id) {
                    $consignee->update(['customer_id' => $remaining[0]]);
                }
            }

            $customer->delete();
        });

        return response()->json(['id' => $customer->id, 'deleted' => true]);
    }

    private function withSegmentIds(array $data, ?int $clientId, ?int $branchId, array $currentIds): array
    {
        if (array_key_exists('segment_ids', $data) && $data['segment_ids'] !== null) {
            $ids = \App\Support\SegmentGuard::ids($data['segment_ids']);
            $ids = $ids ? array_values(array_intersect($ids, \App\Models\ClmSegment::withoutGlobalScopes()
                ->whereIn('id', $ids)
                ->where(fn ($q) => $q->where('client_id', $clientId)->orWhereNull('client_id'))
                ->pluck('id')->map(fn ($i) => (int) $i)->all())) : [];
            $data['segment_ids'] = $ids ?: null;
            $names = \App\Support\SegmentGuard::namesFor($ids);
            $data['segment'] = $names !== '' ? $names : null;
            return $data;
        }
        $ids = \App\Support\SegmentGuard::resolveIds($clientId, $branchId, \App\Support\SegmentGuard::names($data['segment'] ?? null), $currentIds);
        $data['segment_ids'] = $ids ?: null;
        return $data;
    }

    private function syncMappedConsigneeSegments(Customer $customer): void
    {
        foreach ($customer->consignees()->get() as $consignee) {
            ConsigneeLinks::resyncSegments($consignee);
        }
    }

    /* ───────────── Customer ⇄ Consignee mapping ───────────── */

    /** POST /customers/{id}/map-consignees  { consignee_ids: [..] } — map one or more existing consignees. */
    public function mapConsignees(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->with('primaryAddress')->findOrFail($id);
        $data = $request->validate([
            'consignee_ids'   => 'required|array|min:1|max:100',
            'consignee_ids.*' => 'integer|distinct',
        ]);

        $consignees = \App\Models\Consignee::query()->forUser($user)->with('primaryAddress')
            ->whereIn('id', $data['consignee_ids'])->get();
        if ($consignees->count() !== count($data['consignee_ids'])) abort(404, 'Consignee not found');

        foreach ($consignees as $cn) {
            if ($denial = MasterVisibility::hierarchicalDenial($user, $cn, 'edit')) {
                return response()->json(['message' => $denial], 403);
            }
        }

        DB::transaction(function () use ($consignees, $customer) {
            foreach ($consignees as $cn) ConsigneeLinks::map($cn, $customer);
        });

        return $this->mappedConsignees($request, $customer, $consignees->count() . ' consignee(s) mapped to ' . $customer->company_name . '.');
    }

    /** DELETE /customers/{id}/consignees/{consignee} — unmap a consignee from this customer. */
    public function unmapConsignee(Request $request, int $id, int $consigneeId): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);
        $consignee = \App\Models\Consignee::query()->forUser($user)->findOrFail($consigneeId);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $consignee, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        ConsigneeLinks::unmap($consignee, $customer);

        return $this->mappedConsignees($request, $customer, $consignee->company_name . ' unmapped from ' . $customer->company_name . '.');
    }

    private function mappedConsignees(Request $request, Customer $customer, string $message): JsonResponse
    {
        $rows = $customer->consignees()->forUser($request->user())->with(['primaryAddress', 'addresses', 'customers.primaryAddress'])->get();

        return response()->json([
            'message' => $message,
            'count'   => $rows->count(),
            'data'    => $rows->map(fn ($c) => ConsigneeController::shapeRow($c))->all(),
        ]);
    }

    public function gstAvailable(Request $request): JsonResponse
    {
        $user = $request->user();
        [$clientId, $branchId] = $this->resolveOwnership($user);

        $gst = strtoupper(trim((string) $request->query('gst_number', '')));
        if ($gst === '') {
            return response()->json(['data' => ['available' => true, 'taken_by' => null]]);
        }

        $ignoreId = (int) $request->query('ignore_id', 0);

        $row = Customer::query()
            ->whereNull('deleted_at')
            ->where('gst_number', $gst)
            ->where(function ($q) use ($clientId) {
                $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
            })
            ->where(function ($q) use ($branchId) {
                $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
            })
            ->when($ignoreId > 0, fn($q) => $q->where('id', '!=', $ignoreId))
            ->first(['id', 'company_name', 'legal_name']);

        return response()->json(['data' => [
            'available' => $row === null,
            'taken_by'  => $row ? ($row->legal_name ?: $row->company_name) : null,
        ]]);
    }

    public function indexGstScrutiny(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->with('gstScrutiny')->findOrFail($id);
        return response()->json(['data' => $customer->gstScrutiny->map(fn($g) => $this->shapeGst($g))->all()]);
    }

    public function storeGstScrutiny(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $customer, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = $this->validateGst($request, $customer);
        $row = CustomerGstScrutiny::create([
            'customer_id'             => $customer->id,
            'gst_number'              => strtoupper($data['gst_number']),
            'status'                  => $data['status'] ?? 'Active',
            'last_filing_date'        => $data['last_filing_date'] ?? null,
            'prev_non_gst_2a_invoice' => $data['prev_non_gst_2a_invoice'] ?? null,
            'red_flags'               => $data['red_flags'] ?? null,
            'created_by'              => $user->id,
        ]);

        return response()->json(['data' => $this->shapeGst($row)], 201);
    }

    public function updateGstScrutiny(Request $request, int $id, int $gstId): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $customer, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $row = CustomerGstScrutiny::where('customer_id', $customer->id)->findOrFail($gstId);
        $data = $this->validateGst($request, $customer, $row->id);
        $row->update([
            'gst_number'              => strtoupper($data['gst_number']),
            'status'                  => $data['status'] ?? 'Active',
            'last_filing_date'        => $data['last_filing_date'] ?? null,
            'prev_non_gst_2a_invoice' => $data['prev_non_gst_2a_invoice'] ?? null,
            'red_flags'               => $data['red_flags'] ?? null,
        ]);

        return response()->json(['data' => $this->shapeGst($row->fresh())]);
    }

    public function destroyGstScrutiny(Request $request, int $id, int $gstId): JsonResponse
    {
        $user = $request->user();
        $customer = Customer::query()->forUser($user)->findOrFail($id);
        if ($denial = MasterVisibility::hierarchicalDenial($user, $customer, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        CustomerGstScrutiny::where('customer_id', $customer->id)->findOrFail($gstId)->forceDelete();
        return response()->json(['message' => 'GST scrutiny deleted']);
    }

    private function validateGst(Request $request, $customerOrId, ?int $ignoreId = null): array
    {
        $customer = $customerOrId instanceof Customer ? $customerOrId : Customer::findOrFail((int) $customerOrId);
        $request->merge(['gst_number' => strtoupper(trim((string) ($request->input('gst_number') ?: $customer->gst_number)))]);

        return $request->validate([
            'gst_number'              => [
                'required',
                'string',
                'regex:' . CustomerForm::GSTIN_RE,
                // Branch-wise: the same GST number can't sit on another customer of this branch.
                function ($attribute, $value, $fail) use ($customer) {
                    $taken = CustomerGstScrutiny::query()
                        ->whereNull('customer_gst_scrutiny.deleted_at')
                        ->where('customer_gst_scrutiny.gst_number', $value)
                        ->where('customer_gst_scrutiny.customer_id', '!=', $customer->id)
                        ->whereHas('customer', function ($q) use ($customer) {
                            $customer->client_id === null ? $q->whereNull('client_id') : $q->where('client_id', $customer->client_id);
                            $customer->branch_id === null ? $q->whereNull('branch_id') : $q->where('branch_id', $customer->branch_id);
                        })
                        ->exists();
                    if ($taken) $fail('This GST number is already registered to another customer in this branch.');
                },
            ],
            'status'                  => ['required', Rule::in(['Active', 'Inactive'])],
            'last_filing_date'        => 'nullable|date|before_or_equal:today',
            'prev_non_gst_2a_invoice' => 'nullable|string|max:255',
            'red_flags'               => 'nullable|string|max:2000',
        ], [
            'gst_number.regex' => CustomerForm::GSTIN_MSG,
            'status.required'  => 'Select the GST status (Active or Inactive).',
            'status.in'        => 'GST status must be Active or Inactive.',
        ]);
    }

    private function shapeGst(CustomerGstScrutiny $g): array
    {
        return [
            'id'                       => $g->id,
            'gst_number'               => $g->gst_number,
            'status'                   => $g->status,
            'last_filing_date'         => optional($g->last_filing_date)->toDateString(),
            'prev_non_gst_2a_invoice'  => $g->prev_non_gst_2a_invoice,
            'red_flags'                => $g->red_flags,
            'created_at'               => optional($g->created_at)->toIso8601String(),
        ];
    }

    private function consigneeCountryDenial(Customer $customer, ?string $newCountry): ?JsonResponse
    {
        $wasDomestic = Gst::isDomestic(optional($customer->primaryAddress)->country);
        $nowDomestic = Gst::isDomestic($newCountry);

        if ($wasDomestic === $nowDomestic) return null;

        $stranded = [];
        foreach ($customer->consignees()->with('primaryAddress:id,consignee_id,country')->get() as $cn) {
            $cnCountry = optional($cn->primaryAddress)->country;
            if (Gst::isDomestic($cnCountry) !== $nowDomestic) {
                $stranded[] = $cn->company_name . ' (' . (trim((string) $cnCountry) ?: 'no country') . ')';
            }
        }

        if (empty($stranded)) return null;

        $to = $nowDomestic ? 'India' : (trim((string) $newCountry) ?: 'no country');
        return response()->json([
            'message' => 'Cannot change this customer\'s country to ' . $to . ' — it is mapped to consignee(s) on the other side of the India border: '
                . implode(', ', $stranded) . '. Unmap them first, or change their country to match.',
            'errors'  => ['primary_address.country' => ['Customer and consignee must both be in India, or both outside it.']],
        ], 422);
    }

    private function mappedLeadCountryDenial(Customer $customer, ?string $newCountry): ?JsonResponse
    {
        if (($customer->is_map_lead ?? 'No') !== 'Yes') {
            return null;
        }

        $current = trim((string) optional($customer->primaryAddress)->country);
        $next    = trim((string) $newCountry);

        if (strcasecmp($current, $next) === 0) {
            return null;
        }

        return response()->json([
            'message' => 'Country cannot be changed — this customer is already mapped to one or more leads'
                . ($current !== '' ? ' with the country "' . $current . '"' : '')
                . '. Existing opportunities, quotations and proforma invoices were raised against it.',
            'errors'  => ['primary_address.country' => ['Locked: the customer is mapped to a lead.']],
        ], 422);
    }

    private function shape(Customer $c): array
    {
        $primary = $c->relationLoaded('addresses')
            ? ($c->addresses->firstWhere('is_primary', true) ?? $c->addresses->sortBy('id')->first())
            : $c->primaryAddress;
        $contacts = $c->relationLoaded('addresses') ? PartyContacts::list($c->addresses) : [];
        return [
            'id'              => $c->customer_code ?: ('C-' . str_pad((string) $c->id, 3, '0', STR_PAD_LEFT)),
            'db_id'           => $c->id,
            'company'         => $c->company_name,
            'legalName'       => $c->legal_name,
            'type'            => $c->type,
            'segment'         => $c->segment,
            'segment_ids'     => \App\Support\SegmentGuard::idsOf($c),
            'segments'        => \App\Support\SegmentGuard::rowsFor(\App\Support\SegmentGuard::idsOf($c)),
            'classification'  => $c->classification,
            'riskLevel'       => $c->risk_level,
            'gstApplicable'   => $c->gst_applicable,
            'gstNumber'       => $c->gst_number,
            'tin'             => $c->tin,
            'website'         => $c->website,
            'status'          => $c->status,
            'isMapLead'       => $c->is_map_lead ?: 'No',
            'country'         => $primary?->country,
            'country_name'    => $primary?->country,
            'country_iso'     => \App\Models\Masters\Countries::isoFor($primary?->country),
            'origin'          => Gst::isDomestic($primary?->country) ? 'domestic' : 'international',
            'state'           => $primary?->state,
            'stateCode'       => $primary?->state_code,
            'city'            => $primary?->city,
            'pin'             => $primary?->pin,
            'addr'            => $primary?->address_line,
            'addrType'        => $primary?->type,
            'contact'         => $primary?->cp_name,
            'cpDesig'         => $primary?->cp_designation,
            'phone'           => $primary?->cp_contact,
            'email'           => $primary?->cp_email,
            'whatsapp'        => $primary?->cp_whatsapp === 'yes' ? 'Yes' : ($primary?->cp_whatsapp === 'no' ? 'No' : null),
            'consignees'      => (int) ($c->consignees_count ?? 0),
            'recurring'       => (bool) ($c->is_recurring ?? false),
            'hasSameAsCustomerConsignees' => ((int) ($c->same_as_customer_consignees_count ?? 0)) > 0,
            'sameAsCustomerConsigneeCount' => (int) ($c->same_as_customer_consignees_count ?? 0),
            'bank_accounts_count' => (int) ($c->bank_accounts_count ?? 0),
            'gst_scrutiny_count'  => (int) ($c->gst_scrutiny_count ?? 0),
            'created_at'      => optional($c->created_at)->toIso8601String(),
            // All address & contact persons, oldest first (no primary / secondary).
            'contacts'        => $contacts,
            'contacts_count'  => count($contacts),
            // Legacy keys kept for the current screens.
            'locations'       => $c->addresses
                ->where('is_primary', false)
                ->values()
                ->map(fn($a) => $this->shapeAddress($a))
                ->all(),
            'primary_address' => $primary ? $this->shapeAddress($primary) : null,
        ];
    }

    private function shapeAddress(CustomerAddress $a): array
    {
        return [
            'id'             => $a->id,
            'type'           => $a->type,
            'address_line'   => $a->address_line,
            'country'        => $a->country,
            'state'          => $a->state,
            'state_code'     => $a->state_code,
            'city'           => $a->city,
            'pin'            => $a->pin,
            'cp_name'        => $a->cp_name,
            'cp_designation' => $a->cp_designation,
            'cp_contact'     => $a->cp_contact,
            'cp_email'       => $a->cp_email,
            'cp_whatsapp'    => $a->cp_whatsapp,
        ];
    }

    private function resolveOwnership($user): array
    {
        if (!$user) return [null, null];
        if ($user->user_type === 'super_admin') return [null, null];
        $clientId = $user->client_id ?? ($user->branch?->client_id);
        $branchId = $user->branch_id;
        return [$clientId, $branchId];
    }

    public function masterBundle(Request $request): JsonResponse
    {
        $user = $request->user();
        $cacheKey = MasterBundleCache::key('customer:master-bundle', $user?->id);

        $build = function () use ($user) {
            $scope = fn($q) => MasterVisibility::applyReadScope($q, $user);

            $active = function (string $modelClass, array $cols) use ($scope) {
                return $modelClass::query()
                    ->whereRaw('LOWER(status) = ?', ['active'])
                    ->tap($scope)
                    ->orderBy('id')
                    ->get($cols);
            };

            $ruleQuery = \App\Models\ClmSegmentRule::query()
                ->whereRaw('(COALESCE(mandatory_count, 0) + COALESCE(optional_count, 0)) > 0');
            $scope($ruleQuery);
            $segmentCodesWithDocs = $ruleQuery->distinct()->pluck('segment_code')->filter()->all();
            $segments = Segments::query()
                ->whereRaw('LOWER(status) = ?', ['active'])
                ->tap($scope)
                ->whereIn('code', $segmentCodesWithDocs ?: [''])
                ->orderBy('id')
                ->get(['id', 'name', 'code', 'regulatory_status']);

            return [
                'customer_types'           => $active(CustomerTypes::class,           ['id', 'name']),
                'segments'                 => $segments,
                'customer_classifications' => $active(CustomerClassifications::class, ['id', 'name']),
                'risk_levels'              => $active(RiskLevels::class,              ['id', 'name']),
                'address_types'            => $active(AddressTypes::class,            ['id', 'name']),
                'countries'                => $active(Countries::class,               ['id', 'name']),
                'states'                   => $active(States::class,                  ['id', 'name', 'country_id']),
                'state_codes'              => StateCodes::query()
                    ->whereRaw('LOWER(status) = ?', ['active'])
                    ->tap($scope)
                    ->with('state:id,name,country_id')
                    ->statutoryFirst()
                    ->get(['id', 'state_id', 'state_code', 'status']),
                'designations'             => $active(Designations::class,            ['id', 'name']),
                'document_type'            => $active(DocumentType::class,            ['id', 'title']),
            ];
        };
        // Cached as plain arrays (same JSON): unserializing ~5,000 state models on every hit was most of this call's time.
        $bundle = Cache::remember($cacheKey, now()->addMinutes(5), fn () => json_decode(json_encode($build()), true));

        return response()->json($bundle);
    }
}
