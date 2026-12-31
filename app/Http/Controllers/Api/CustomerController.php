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
use App\Services\Sales\JsonRelations;
use App\Services\Sales\PartyContacts;
use App\Services\Sales\PartyListQuery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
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
                ->select(['id', 'customer_code', 'company_name', 'type'])
                ->orderByDesc('id')
                // The main contact inside the same query (see JsonRelations).
                ->tap(fn ($q) => JsonRelations::select($q, ['primaryAddress']))
                ->get()
                ->each(fn ($c) => JsonRelations::hydrate($c, ['primaryAddress']))
                ->map(fn(Customer $c) => [
                    'id'      => $c->customer_code ?: ('C-' . str_pad((string) $c->id, 3, '0', STR_PAD_LEFT)),
                    'db_id'   => $c->id,
                    'company' => $c->company_name,
                    'country' => $c->primaryAddress?->country,
                    'phone'   => $c->primaryAddress?->cp_contact,
                    'email'   => $c->primaryAddress?->cp_email,
                    // For the CTC counterparty picker: Customer Type, state and main contact.
                    'type'           => $c->type,
                    'state'          => $c->primaryAddress?->state,
                    'contact_person' => $c->primaryAddress?->cp_name,
                ])
                ->all();

            return response()->json(['count' => count($rows), 'data' => $rows]);
        }

        $user = $request->user();

        $q = Customer::query()
            ->forUser($user, $request->integer('branch_id') ?: null)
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

        // Consignee form pickers (same_as_src=1): the Same-as consignees of each row ([code, name], oldest first),
        // so the "Used for Consignee – CN-…" tag needs no second /consignees call.
        if ($request->boolean('same_as_src') && \DB::connection()->getDriverName() === 'pgsql') {
            $q->addSelect(['same_as_sources' => \DB::table('consignees')
                ->selectRaw("json_agg(json_build_array(coalesce(nullif(consignees.consignee_code, ''), 'CN-' || lpad(consignees.id::text, 3, '0')), coalesce(consignees.company_name, '')) order by consignees.id)")
                ->whereColumn('consignees.customer_id', 'customers.id')
                ->where('consignees.same_as_customer', true)
                ->whereNull('consignees.deleted_at')]);
        }

        // Search + filters (see PartyListQuery), then the Domestic / International tab.
        $searchCte = PartyListQuery::customers($q, $request, true);
        $origin = $request->query('origin');
        $originCond = PartyListQuery::originCondition($origin);

        $hasLead = function ($w) {
            $w->select(\DB::raw(1))
                ->from('leads')
                ->whereColumn('leads.customer_id', 'customers.id')
                ->whereNull('leads.deleted_at');
        };

        // Origin counts (before the origin tab), tab counts (inside it) and the page total in one
        // query, read from the page query itself (see PartyListQuery::countsQuery).
        $counts = PartyListQuery::countsQuery($q, [
            'origin_all' => null,
            'domestic'   => PartyListQuery::domesticCondition(),
            'all'        => $originCond,
            'recurring'  => function ($w) use ($originCond, $hasLead) {
                if ($originCond) $originCond($w);
                $w->whereExists($hasLead);
            },
        ]);

        PartyListQuery::origin($q, $origin);
        PartyListQuery::sort($q, $request->query('sort'), 'customer_code');

        $tab = $request->query('tab', 'fresh');
        if ($tab === 'recurring') {
            $q->whereExists($hasLead);
        } elseif ($tab === 'fresh') {
            $q->whereNotExists($hasLead);
        }

        JsonRelations::select($q, ['addresses']);

        $page    = (int) $request->query('page', 0);
        $perPage = min((int) $request->query('per_page', 0), 200);
        $paged   = $page > 0 || $perPage > 0;
        if ($paged) {
            $perPage = $perPage > 0 ? $perPage : 50;
            $page    = $page > 0 ? $page : 1;
            $q->forPage($page, $perPage);
        }

        // Page rows and counts in one statement (see PartyListQuery::pageAndCounts).
        [$models, $n] = PartyListQuery::pageAndCounts($q, $counts, $searchCte);
        JsonRelations::hydrate($models, ['addresses']);
        // Segment chips of the whole page in one query (rowsFor caches them per id).
        \App\Support\SegmentGuard::rowsFor($models->flatMap(fn ($c) => \App\Support\SegmentGuard::idsOf($c))->all());
        $rows = $models->map(fn($c) => $this->shape($c))->all();

        $recurring = $n['recurring'];
        $meta = [
            'tab'           => $tab,
            'origin'        => in_array($origin, ['domestic', 'international'], true) ? $origin : 'all',
            'tab_counts'    => [
                'all'       => $n['all'],
                'recurring' => $recurring,
                'fresh'     => $n['all'] - $recurring,
            ],
            'origin_counts' => ['all' => $n['origin_all'], 'domestic' => $n['domestic'], 'international' => $n['origin_all'] - $n['domestic']],
        ];

        if ($paged) {
            $total = match ($tab) {
                'recurring' => $recurring,
                'fresh'     => $n['all'] - $recurring,
                default     => $n['all'],
            };
            return response()->json($meta + [
                'count'     => $total,
                'page'      => $page,
                'per_page'  => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
                'data'      => $rows,
            ]);
        }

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
        // The customer and all its child lists in one query (see JsonRelations); documents keep
        // the filters of their own list endpoint.
        $relations = [
            'addresses', 'gstScrutiny', 'bankAccounts', 'owners',
            'documents' => fn ($d) => CustomerDocumentController::filter($d, $request),
        ];
        $q = Customer::query()
            ->forUser($user)
            ->withCount(['consignees', 'bankAccounts', 'gstScrutiny']);
        JsonRelations::select($q, $relations);
        // Same rows as SegmentGuard::uploadedDocKeys().
        $q->selectSub(
            \App\Models\SegmentDocUpload::query()
                ->where('uploadable_type', Customer::class)
                ->whereColumn('uploadable_id', 'customers.id')
                ->whereColumn('segment_doc_uploads.client_id', 'customers.client_id')
                ->selectRaw("coalesce(json_agg(json_build_array(category, doc_code)), '[]')"),
            '__uploaded_doc_keys'
        );
        $row = $q->findOrFail($id);
        JsonRelations::hydrate($row, $relations);
        $uploadedDocKeys = collect(json_decode((string) $row->getAttribute('__uploaded_doc_keys'), true) ?: [])
            ->map(fn ($r) => $r[0] . '|' . $r[1])->unique()->values()->all();
        $row->offsetUnset('__uploaded_doc_keys');

        $documents = ['data' => $row->documents->map(fn ($d) => CustomerDocumentController::shapeRow($d))->all()];
        $owners    = ['data' => $row->owners->map(fn ($o) => CustomerOwnerController::shapeRow($o))->all()];
        $segmentUploads = $this->safeDelegate(
            fn() => (new SegmentDocUploadController())->indexForLoaded($request, 'customer', $row)
        );

        $data = $this->shape($row);
        // lockedSegmentNames() + productMappingSegmentNames() in one round trip.
        $locks = \App\Support\SegmentGuard::partyLocks(\App\Models\Customer::class, (int) $row->id, (int) $row->client_id);
        $piLocked = $locks['locked'];
        $productLocked = $locks['product'];
        $data['locked_segments'] = array_values(array_unique(array_merge($piLocked, $productLocked)));
        $reasons = [];
        foreach ($productLocked as $n) $reasons[mb_strtolower(trim((string) $n))] = 'product';
        foreach ($piLocked      as $n) $reasons[mb_strtolower(trim((string) $n))] = 'pi';
        $data['locked_segment_reasons'] = $reasons;
        $data['segment_required_doc_keys'] = $this->segmentRequiredDocKeys($row);
        $data['uploaded_doc_keys'] = $uploadedDocKeys;

        return response()->json([
            'data'            => $data,
            'documents'       => $documents['data'] ?? [],
            'owners'          => $owners['data'] ?? [],
            'segment_uploads' => $segmentUploads ?: ['data' => [], 'by_category' => [], 'count' => 0],
            'gst_scrutiny'    => $row->gstScrutiny->map(fn($g) => $this->shapeGst($g))->all(),
            'bank_accounts'   => $row->bankAccounts->map(fn($b) => PartyBankAccountController::shapeRow($b))->all(),
        ]);
    }

    /**
     * SegmentGuard::docKeys() for every segment name of the customer, with the segments and
     * rules of all names read in one query instead of two per name. A name that is not one of
     * the customer's own segment ids falls back to SegmentGuard::docKeys() itself.
     */
    private function segmentRequiredDocKeys(Customer $row): array
    {
        $names = \App\Support\SegmentGuard::names($row->segment);
        if (!$names) return [];
        $clientId = (int) $row->client_id;
        $ownerIds = \App\Support\SegmentGuard::idsOf($row);

        $byName = [];
        $rules = [];
        if ($ownerIds) {
            $res = DB::query()
                ->selectSub(\App\Models\ClmSegment::withoutGlobalScopes()->whereIn('id', $ownerIds)
                    ->selectRaw("coalesce(json_agg(json_build_array(id, name)), '[]')"), 'segs')
                ->selectSub(\App\Models\ClmSegmentRule::query()->where('client_id', $clientId)->whereIn('segment_id', $ownerIds)
                    ->selectRaw("coalesce(json_agg(json_build_array(segment_id, doc_selections)), '[]')"), 'rules')
                ->first();
            foreach (json_decode($res->segs, true) as [$sid, $name]) {
                $byName[mb_strtolower(trim((string) $name))][] = (int) $sid;
            }
            $rules = json_decode($res->rules, true);
        }

        $out = [];
        foreach ($names as $segName) {
            $segIds = $byName[mb_strtolower(trim($segName))] ?? null;
            if ($segIds === null) {
                $out[$segName] = \App\Support\SegmentGuard::docKeys($clientId, $segName, $ownerIds);
                continue;
            }
            $keys = [];
            foreach ($rules as [$sid, $sel]) {
                if (!in_array((int) $sid, $segIds, true)) continue;
                foreach (is_array($sel) ? $sel : [] as $cat => $codes) {
                    foreach (array_keys((array) $codes) as $code) {
                        $keys[] = $cat . '|' . (string) $code;
                    }
                }
            }
            $out[$segName] = array_values(array_unique($keys));
        }
        return $out;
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

        \App\Support\SalesActivity::log($user, 'custadd', ['record' => $row, 'detail' => "Customer {$row->company_name} added", 'source_key' => "cust:{$row->id}:created"]);
        if (\App\Support\SalesActivity::isNonCompliant($row)) {
            \App\Support\SalesActivity::log($user, 'noncomp', ['record' => $row,
                'detail' => trim('Non Compliant: ' . implode(', ', array_filter([$row->classification, $row->risk_level ? "{$row->risk_level} risk" : null])))]);
        }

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

        $wasNonCompliant = \App\Support\SalesActivity::isNonCompliant($customer);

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

            // $customer already holds the saved columns (update() above): no need to read it again.
            $this->syncMappedConsigneeSegments($customer);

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

        \App\Support\SalesActivity::log($user, 'custupd', ['record' => $row, 'detail' => "Customer {$row->company_name} updated"]);
        if (!$wasNonCompliant && \App\Support\SalesActivity::isNonCompliant($row)) {
            \App\Support\SalesActivity::log($user, 'noncomp', ['record' => $row,
                'detail' => trim('Non Compliant: ' . implode(', ', array_filter([$row->classification, $row->risk_level ? "{$row->risk_level} risk" : null])))]);
        }

        // primaryAddress / addresses were loaded at the end of the save (inside the transaction).
        return response()->json(['data' => $this->shape($row->loadCount(['consignees', 'bankAccounts', 'gstScrutiny']))]);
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
            // The client's segments among the ids, with their names, in one query (was two).
            $found = $ids ? \App\Models\ClmSegment::withoutGlobalScopes()
                ->whereIn('id', $ids)
                ->where(fn ($q) => $q->where('client_id', $clientId)->orWhereNull('client_id'))
                ->pluck('name', 'id')->all() : [];
            $ids = array_values(array_filter($ids, fn ($id) => array_key_exists($id, $found)));
            $data['segment_ids'] = $ids ?: null;
            $names = implode(', ', array_values(array_filter(array_map(fn ($id) => trim((string) $found[$id]), $ids))));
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
        foreach ($consignees as $cn) {
            \App\Support\SalesActivity::log($user, 'cnmap', ['record' => $cn, 'detail' => "Consignee {$cn->company_name} mapped to {$customer->company_name}"]);
        }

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
        $q = Customer::query()->forUser($user);
        JsonRelations::select($q, ['gstScrutiny']);
        $customer = $q->findOrFail($id);
        JsonRelations::hydrate($customer, ['gstScrutiny']);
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
            ...(array_key_exists('same_as_sources', $c->getAttributes())
                ? ['sameAsSources' => array_map(fn ($p) => ['code' => (string) ($p[0] ?? ''), 'name' => (string) ($p[1] ?? '')],
                    json_decode((string) $c->same_as_sources, true) ?: [])]
                : []),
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
        // `?packed=1` (the Sales screens): `states` packed by packStates(), about 80 KB instead of 270 KB.
        $packed = $request->boolean('packed');
        $cacheKey = MasterBundleCache::key('customer:master-bundle:all' . ($packed ? ':packed' : ''), $user?->id);

        $build = function () use ($user) {
            $scope = fn($q) => MasterVisibility::applyReadScope($q, $user);

            // Every row, active and inactive, with its status: the form lists inactive ones greyed out (not selectable).
            $active = function (string $modelClass, array $cols) use ($scope) {
                return [$modelClass::query()
                    ->tap($scope)
                    ->orderBy('id'), [...$cols, 'status']];
            };

            // Segments with a document rule: codes of the rules (empty / "0" codes ignored),
            // or code '' when there is no such rule.
            $ruleCodes = \App\Models\ClmSegmentRule::query()
                ->whereRaw('(COALESCE(mandatory_count, 0) + COALESCE(optional_count, 0)) > 0')
                ->tap($scope)
                ->whereNotNull('segment_code')
                ->whereNotIn('segment_code', ['', '0'])
                ->select('segment_code');
            // Active segments with a rule, and every inactive segment (listed greyed out by the form).
            $segments = Segments::query()
                ->tap($scope)
                ->where(fn ($s) => $s->whereRaw('LOWER(status) <> ?', ['active'])
                    ->orWhere(fn ($a) => $a->whereRaw('LOWER(status) = ?', ['active'])
                        ->where(fn ($w) => $w->whereIn('code', $ruleCodes)
                            ->orWhere(fn ($e) => $e->where('code', '')->whereNotExists($ruleCodes->toBase())))))
                ->orderBy('id');

            // The state of each state code (as with('state:id,name,country_id') loads it; state_id
            // is text, matched when it is the id written as a plain number).
            $stateCodes = StateCodes::query()
                ->whereRaw('LOWER(status) = ?', ['active'])
                ->tap($scope)
                ->statutoryFirst();
            $state = "(select json_build_object('id', s.id, 'name', s.name, 'country_id', s.country_id) from master_states s where s.id = case when master_state_codes.state_id ~ '^(0|[1-9][0-9]{0,17})$' then master_state_codes.state_id::bigint end)";

            // Every list in one round trip (see readLists).
            $lists = self::readLists([
                'customer_types'           => $active(CustomerTypes::class,           ['id', 'name']),
                'segments'                 => [$segments, ['id', 'name', 'code', 'regulatory_status', 'status']],
                'customer_classifications' => $active(CustomerClassifications::class, ['id', 'name']),
                'risk_levels'              => $active(RiskLevels::class,              ['id', 'name']),
                'address_types'            => $active(AddressTypes::class,            ['id', 'name']),
                'countries'                => $active(Countries::class,               ['id', 'name']),
                // Active states stay in 'states' (packed by packStates); inactive ones come apart, with no status column.
                'states'                   => [States::query()->whereRaw('LOWER(status) = ?', ['active'])->tap($scope)->orderBy('id'), ['id', 'name', 'country_id']],
                'states_inactive'          => [States::query()->whereRaw('LOWER(status) <> ?', ['active'])->tap($scope)->orderBy('id'), ['id', 'name', 'country_id']],
                'state_codes'              => [$stateCodes, ['id', 'state_id', 'state_code', 'status', '__state' => $state]],
                'designations'             => $active(Designations::class,            ['id', 'name']),
                'document_type'            => $active(DocumentType::class,            ['id', 'title']),
            ]);
            foreach ($lists['state_codes'] as $code) {
                $row = $code->getAttributes()['__state'] ?? null;
                $code->offsetUnset('__state');
                $code->setRelation('state', $row ? (new States())->newFromBuilder($row) : null);
            }

            return $lists;
        };
        // Cached as plain arrays (same JSON): unserializing ~5,000 state models on every hit was most of this call's time.
        $bundle = MasterBundleCache::remember($cacheKey, now()->addMinutes(5), function () use ($build, $packed) {
            $bundle = json_decode(json_encode($build()), true);
            return $packed ? self::packStates($bundle) : $bundle;
        });

        // Revalidated, not re-downloaded: an unchanged bundle answers 304 with no body
        // (it was 34–85 KB on every Add / Edit open once the 5-minute browser copy expired).
        $response = response()->json($bundle);
        $response->setEtag(md5($response->getContent()));
        $response->headers->set('Cache-Control', 'private, no-cache');
        $response->isNotModified($request);
        return $response;
    }

    /**
     * Runs several `->get($columns)` list queries in one round trip: each becomes a
     * `json_agg(json_build_object(<columns>) order by <its own order>)` column of a single
     * SELECT, and its rows are hydrated back into models of its own class. Only for plain
     * text / integer columns (they come back from json exactly as PDO returns them).
     * A column may be given as alias => raw SQL expression.
     *
     * @param array<string, array{0: \Illuminate\Database\Eloquent\Builder, 1: array}> $lists
     * @return array<string, \Illuminate\Database\Eloquent\Collection>
     */
    private static function readLists(array $lists): array
    {
        $all = DB::query();
        foreach ($lists as $name => [$query, $columns]) {
            $base = $query->toBase();
            $grammar = $base->getGrammar();
            $pairs = [];
            foreach ($columns as $alias => $col) {
                $pairs[] = is_int($alias) ? "'{$col}', " . $grammar->wrap($col) : "'{$alias}', {$col}";
            }
            $orders = [];
            foreach ((array) $base->orders as $o) {
                $orders[] = isset($o['column']) ? $grammar->wrap($o['column']) . ' ' . $o['direction'] : $o['sql'];
            }
            $orderBindings = $base->bindings['order'];
            $base->orders = null;
            $base->bindings['order'] = [];
            $base->columns = null;
            $base->bindings['select'] = [];
            $base->selectRaw(
                "coalesce(json_agg(json_build_object(" . implode(', ', $pairs) . ')'
                . ($orders ? ' order by ' . implode(', ', $orders) : '') . "), '[]')",
                $orderBindings
            );
            $all->selectSub($base, $name);
        }

        $row = (array) $all->first();
        $out = [];
        foreach ($lists as $name => [$query]) {
            $out[$name] = $query->getModel()->hydrate(json_decode((string) $row[$name], true) ?: []);
        }
        return $out;
    }

    /**
     * Replaces `states` (~5,000 rows of {id, name, country_id}) with `states_packed`: per country
     * the runs of consecutive state ids, [[country_id, [[first_id, [name, ...]], ...]], ...].
     * Unpacked by unpackStates() in customerBundleCache.ts into the same rows, ordered by id.
     * The rows are left as they are if the packed form would not unpack to exactly them.
     */
    private static function packStates(array $bundle): array
    {
        $rows = $bundle['states'] ?? [];
        $packed = [];
        $at = [];
        foreach ($rows as $s) {
            if (array_keys($s) !== ['id', 'name', 'country_id'] || !is_int($s['id'])) return $bundle;
            $key = 'c' . $s['country_id'];
            if (!isset($at[$key])) {
                $at[$key] = count($packed);
                $packed[] = [$s['country_id'], []];
            }
            $runs = &$packed[$at[$key]][1];
            $last = count($runs) - 1;
            if ($last >= 0 && $runs[$last][0] + count($runs[$last][1]) === $s['id']) {
                $runs[$last][1][] = $s['name'];
            } else {
                $runs[] = [$s['id'], [$s['name']]];
            }
            unset($runs);
        }

        $unpacked = [];
        foreach ($packed as [$countryId, $runs]) {
            foreach ($runs as [$first, $names]) {
                foreach ($names as $i => $name) $unpacked[] = ['id' => $first + $i, 'name' => $name, 'country_id' => $countryId];
            }
        }
        usort($unpacked, fn ($a, $b) => $a['id'] <=> $b['id']);
        if ($unpacked !== $rows) return $bundle;

        $out = [];
        foreach ($bundle as $k => $v) $out[$k === 'states' ? 'states_packed' : $k] = $k === 'states' ? $packed : $v;
        return $out;
    }
}
