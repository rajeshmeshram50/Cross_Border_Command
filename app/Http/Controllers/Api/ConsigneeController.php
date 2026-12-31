<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\ConsigneeAddress;
use App\Models\ConsigneeDocument;
use App\Models\ConsigneeOwner;
use App\Models\Customer;
use App\Support\Gst;
use App\Support\MasterVisibility;
use App\Services\Sales\ConsigneeForm;
use App\Services\Sales\ConsigneeLinks;
use App\Services\Sales\JsonRelations;
use App\Services\Sales\PartyContacts;
use App\Services\Sales\PartyListQuery;
use App\Support\SegmentGuard;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

class ConsigneeController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();

        if ($request->boolean('light')) {
            $rows = Consignee::query()
                ->forUser($user, $request->integer('branch_id') ?: null)
                ->select(['id', 'consignee_code', 'company_name', 'same_as_customer', 'type'])
                // Pickers that need real consignees only (CTC counterparties): leave out "Same as Customer" rows.
                ->when($request->boolean('exclude_same_as_customer'), fn ($q) => $q->where('same_as_customer', false))
                ->orderByDesc('id')
                // The main contact inside the same query (see JsonRelations).
                ->tap(fn ($q) => JsonRelations::select($q, ['primaryAddress']))
                ->get()
                ->each(fn ($c) => JsonRelations::hydrate($c, ['primaryAddress']))
                ->map(fn (Consignee $c) => [
                    'id'               => $c->consignee_code ?: ('CN-' . str_pad((string) $c->id, 3, '0', STR_PAD_LEFT)),
                    'db_id'            => $c->id,
                    'company'          => $c->company_name,
                    'country'          => $c->primaryAddress?->country,
                    'phone'            => $c->primaryAddress?->cp_contact,
                    'email'            => $c->primaryAddress?->cp_email,
                    'same_as_customer' => (bool) $c->same_as_customer,
                    // For the CTC counterparty picker: Customer Type, state and main contact.
                    'type'             => $c->type,
                    'state'            => $c->primaryAddress?->state,
                    'contact_person'   => $c->primaryAddress?->cp_name,
                ])
                ->all();

            return response()->json(['count' => count($rows), 'data' => $rows]);
        }

        $q = Consignee::query()
            ->forUser($user, $request->integer('branch_id') ?: null)
            ->withCount(['customers', 'bankAccounts', 'gstScrutiny']);

        // Search + filters (see PartyListQuery), then the Domestic / International tab.
        $searchCte = PartyListQuery::consignees($q, $request, true);
        $origin = $request->query('origin');
        // Origin counts (before the origin tab) and the page total in one query, read from the
        // page query itself (see PartyListQuery::countsQuery).
        $counts = PartyListQuery::countsQuery($q, [
            'all'      => null,
            'domestic' => PartyListQuery::domesticCondition(),
            'total'    => PartyListQuery::originCondition($origin),
        ]);
        PartyListQuery::origin($q, $origin);
        PartyListQuery::sort($q, $request->query('sort'), 'consignee_code');

        JsonRelations::select($q, self::LIST_RELATIONS);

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
        self::hydrateListRelations($models);
        $rows = $models->map(fn($c) => $this->shape($c))->all();

        $meta = [
            'origin'        => in_array($origin, ['domestic', 'international'], true) ? $origin : 'all',
            'origin_counts' => ['all' => $n['all'], 'domestic' => $n['domestic'], 'international' => $n['all'] - $n['domestic']],
        ];

        if ($paged) {
            return response()->json($meta + [
                'count'     => $n['total'],
                'page'      => $page,
                'per_page'  => $perPage,
                'last_page' => max(1, (int) ceil($n['total'] / $perPage)),
                'data'      => $rows,
            ]);
        }

        return response()->json($meta + [
            'count' => count($rows),
            'data'  => $rows,
        ]);
    }

    /** Relations shape() reads, loaded inside the consignee query (see JsonRelations). */
    private const LIST_RELATIONS = ['addresses', 'customers' => ['primaryAddress']];

    /**
     * Hydrates LIST_RELATIONS, sets `customer` (the consignee's own customer) from the mapped
     * customers it is normally one of (else one query for the rest), and reads the segment chips
     * of every consignee and mapped customer in one query (rowsFor caches them per id).
     */
    private static function hydrateListRelations($models): void
    {
        JsonRelations::hydrate($models, self::LIST_RELATIONS);
        $missing = [];
        foreach ($models as $c) {
            $own = $c->customer_id ? $c->customers->firstWhere('id', (int) $c->customer_id) : null;
            if ($own || !$c->customer_id) $c->setRelation('customer', $own);
            else $missing[] = (int) $c->customer_id;
        }
        if ($missing) {
            $found = Customer::query()->whereIn('id', array_unique($missing))->get()->keyBy('id');
            foreach ($models as $c) {
                if (!$c->relationLoaded('customer')) $c->setRelation('customer', $found->get((int) $c->customer_id));
            }
        }
        SegmentGuard::rowsFor($models->flatMap(fn ($c) => array_merge(
            SegmentGuard::idsOf($c),
            $c->customers->flatMap(fn ($m) => SegmentGuard::idsOf($m))->all(),
        ))->all());
    }

    /** GET /consignees/filter-options — values + counts for the list filter drawer. */
    public function filterOptions(Request $request): JsonResponse
    {
        return response()->json(['data' => PartyListQuery::consigneeOptions($request->user(), $request)]);
    }

    /** GET /consignees/gst-available?gst_number=&ignore_id= — branch-wise duplicate check. */
    public function gstAvailable(Request $request): JsonResponse
    {
        [$clientId, $branchId] = $this->resolveOwnership($request->user());
        $gst = strtoupper(trim((string) $request->query('gst_number', '')));
        if ($gst === '') {
            return response()->json(['data' => ['available' => true, 'taken_by' => null]]);
        }
        $ignoreId = (int) $request->query('ignore_id', 0);

        $row = Consignee::query()
            ->whereNull('deleted_at')
            ->where('gst_number', $gst)
            ->where('same_as_customer', false)
            ->where(fn ($q) => $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId))
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->when($ignoreId > 0, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->first(['id', 'company_name', 'legal_name']);

        return response()->json(['data' => [
            'available' => $row === null,
            'taken_by'  => $row ? ($row->legal_name ?: $row->company_name) : null,
        ]]);
    }

    /**
     * GET /consignees/email-available?email=&ignore_id= — the main contact's email checked while the
     * Address & Contact Person popup saves, with the same two rules the form save applies: unique
     * among this branch's consignees, and the system-wide consignee email guard (EnforcesUniqueEmail).
     */
    public function emailAvailable(Request $request): JsonResponse
    {
        $email = mb_strtolower(trim((string) $request->query('email', '')));
        if ($email === '') {
            return response()->json(['data' => ['available' => true, 'message' => null]]);
        }
        $ignoreId = (int) $request->query('ignore_id', 0);

        // Editing: the consignee's own client / branch (as the save validates it), not the user's.
        $self = $ignoreId > 0 ? Consignee::query()->forUser($request->user())->find($ignoreId) : null;
        [$clientId, $branchId] = $self ? [$self->client_id, $self->branch_id] : $this->resolveOwnership($request->user());

        $inBranch = Consignee::query()
            ->whereNull('deleted_at')
            ->where(fn ($q) => $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId))
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->whereRaw('LOWER(TRIM(primary_email)) = ?', [$email])
            ->when($ignoreId > 0, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->exists();
        if ($inBranch) {
            return response()->json(['data' => ['available' => false, 'message' => 'This email is already used by another consignee in this branch.']]);
        }

        // The save (EnforcesUniqueEmail) asks EmailGuard for the consignee's own branch, and its only
        // source is this same consignees column: the query above already gave that answer. This
        // second check ran without the branch, so it searched the whole organisation and could call
        // an email taken that the save then accepts (and cost a round trip on every keystroke check).
        return response()->json(['data' => ['available' => true, 'message' => null]]);
    }

    public function show(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        // The consignee and all its child lists in one query (see JsonRelations); documents keep
        // the filters of their own list endpoint.
        $detail = [
            'bankAccounts', 'gstScrutiny', 'owners',
            'documents' => fn ($d) => ConsigneeDocumentController::filter($d, $request),
        ];
        $q = Consignee::query()
            ->forUser($user)
            ->withCount(['customers', 'bankAccounts', 'gstScrutiny']);
        JsonRelations::select($q, array_merge(self::LIST_RELATIONS, $detail));
        // The other addresses of the consignee's own customer, when this user can see that customer.
        $q->selectSub(
            \App\Models\CustomerAddress::query()
                ->whereColumn('customer_addresses.customer_id', 'consignees.customer_id')
                ->whereIn('customer_addresses.customer_id', Customer::query()->forUser($user)->select('customers.id'))
                ->whereRaw('customer_addresses.is_primary is not true')
                ->selectRaw("coalesce(json_agg(json_build_array(id, type, address_line, country, state, city, pin, cp_name, cp_designation, cp_contact, cp_email, cp_whatsapp) order by id), '[]')"),
            '__customer_locations'
        );
        $row = $q->findOrFail($id);
        $locations = json_decode((string) $row->getAttribute('__customer_locations'), true) ?: [];
        $row->offsetUnset('__customer_locations');
        self::hydrateListRelations(collect([$row]));
        JsonRelations::hydrate($row, $detail);

        $documents = ['data' => $row->documents->map(fn ($d) => ConsigneeDocumentController::shapeRow($d))->all()];
        $owners    = ['data' => $row->owners->map(fn ($o) => ConsigneeOwnerController::shapeRow($o))->all()];
        $segmentUploads = $this->safeDelegate(
            fn() => (new SegmentDocUploadController())->indexForLoaded($request, 'consignee', $row)
        );

        $customerLocations = array_map(fn ($a) => array_combine(
            ['id', 'type', 'address_line', 'country', 'state', 'city', 'pin', 'cp_name', 'cp_designation', 'cp_contact', 'cp_email', 'cp_whatsapp'],
            $a,
        ), $locations);

        $data = $this->shape($row);
        // lockedSegmentNames() + productMappingSegmentNames() in one round trip.
        $locks = SegmentGuard::partyLocks(\App\Models\Consignee::class, (int) $row->id, (int) $row->client_id);
        $data['locked_segments'] = array_values(array_unique(array_merge($locks['locked'], $locks['product'])));

        return response()->json([
            'data'            => $data,
            'documents'       => $documents['data'] ?? [],
            'owners'          => $owners['data'] ?? [],
            'segment_uploads' => $segmentUploads ?: ['data' => [], 'by_category' => [], 'count' => 0],
            'customer_locations' => $customerLocations,
            'bank_accounts'      => $row->bankAccounts->map(fn($b) => PartyBankAccountController::shapeRow($b))->all(),
            'gst_scrutiny'       => $row->gstScrutiny->map(fn($g) => ConsigneeGstScrutinyController::shapeRow($g))->all(),
        ]);
    }

    private function safeDelegate(\Closure $call): ?array
    {
        try {
            $res = $call();
            $decoded = json_decode($res->getContent(), true);
            return is_array($decoded) ? $decoded : null;
        } catch (\Throwable $e) {
            \Log::warning('ConsigneeController::show safeDelegate failed: ' . $e->getMessage());
            return null;
        }
    }

    public function store(Request $request): JsonResponse
    {
        $user = $request->user();
        [$clientId, $branchId] = $this->resolveOwnership($user);

        $data = ConsigneeForm::validate($request->all(), null, $clientId, $branchId);
        ConsigneeForm::assertLinkage($user, $data);

        $row = ConsigneeForm::create($data, $user, $clientId, $branchId);

        \App\Support\SalesActivity::log($user, 'cnadd', ['record' => $row, 'detail' => "Consignee {$row->company_name} added", 'source_key' => "cons:{$row->id}:created"]);

        return response()->json(['data' => $this->shape($row)], 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $consignee = Consignee::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $consignee, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $data = ConsigneeForm::validate($request->all(), (int) $consignee->id, $consignee->client_id, $consignee->branch_id);

        // A Same-as-Customer consignee stays on its source customer (same rule as the unmap endpoint);
        // reordering customer_ids must not switch which customer it mirrors.
        if ($consignee->same_as_customer && ($data['same_as_customer'] ?? true)) {
            $source = (int) $consignee->customer_id;
            if (!in_array($source, array_map('intval', $data['customer_ids']), true)) {
                $name = Customer::whereKey($source)->value('company_name') ?: ('#' . $source);
                return response()->json([
                    'message' => "This consignee is the Same-as-Customer copy of {$name} and can't be unmapped from it.",
                    'errors'  => ['customer_ids' => ["{$name} is this consignee's Same-as-Customer source and must stay mapped."]],
                ], 422);
            }
            $data['customer_ids'] = array_values(array_unique(array_merge([$source], array_map('intval', $data['customer_ids']))));
            $data['customer_id']  = $source;
        }

        ConsigneeForm::assertLinkage($user, $data, $consignee);

        // Customers dropped from customer_ids are unmapped — same guard as the unmap endpoint.
        $dropped = array_diff($consignee->customers()->pluck('customers.id')->map(fn ($i) => (int) $i)->all(), $data['customer_ids']);
        foreach ($dropped as $cid) {
            if ($used = ConsigneeLinks::pairUsage((int) $cid, (int) $consignee->id)) {
                $name = Customer::whereKey($cid)->value('company_name') ?: ('#' . $cid);
                return response()->json([
                    'message' => "Can't unmap {$name} — it is used with this consignee on " . implode(', ', $used) . '.',
                    'errors'  => ['customer_ids' => ["{$name} is used with this consignee on " . implode(', ', $used) . '.']],
                ], 422);
            }
        }

        $derivedSegment = SegmentGuard::forCustomers($data['customer_ids']);

        $oldSegment = $consignee->segment;
        $removed    = SegmentGuard::removedNames($oldSegment, $derivedSegment ?: null);

        $keep = array_values(array_unique(array_merge(
            SegmentGuard::blockedByProductMapping(
                \App\Models\Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed,
            ),
            SegmentGuard::blockedByCompletedDocs(
                \App\Models\Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed,
            ),
            SegmentGuard::blockedByOrphanDocs(
                \App\Models\Consignee::class, (int) $consignee->id, (int) $consignee->client_id, $removed, SegmentGuard::names($derivedSegment ?: null),
            ),
        )));
        if (!empty($keep)) {
            $derivedSegment = SegmentGuard::mergeRetained($derivedSegment, $keep);
        }
        $derivedIds = SegmentGuard::consigneeIds($data['customer_ids'], $keep, $consignee);

        $row = DB::transaction(function () use ($consignee, $data, $derivedSegment, $derivedIds) {
            $consignee->update(ConsigneeForm::columns($data) + [
                'segment'          => $derivedSegment ?: null,
                'segment_ids'      => $derivedIds ?: null,
                'status'           => $data['status'] ?? $consignee->status,
                'same_as_customer' => $data['same_as_customer'] ?? $consignee->same_as_customer,
            ]);

            // Contacts: update by id, add new, remove the rest (creation order is kept).
            PartyContacts::sync($consignee, ConsigneeAddress::class, 'consignee_id', $data['contacts'], 'consignee_contacts/');

            $consignee->customers()->sync($data['customer_ids']);

            return $consignee->load(['primaryAddress', 'addresses', 'customer', 'customers.primaryAddress'])
                ->loadCount(['customers', 'bankAccounts', 'gstScrutiny']);
        });

        \App\Support\SalesActivity::log($user, 'cnupd', ['record' => $row, 'detail' => "Consignee {$row->company_name} updated"]);

        return response()->json(['data' => $this->shape($row)]);
    }

    public function destroy(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $consignee = Consignee::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $consignee, 'delete')) {
            return response()->json(['message' => $denial], 403);
        }

        $consignee->delete();
        return response()->json(['id' => $consignee->id, 'deleted' => true]);
    }

    public function cloneFromCustomer(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $consignee = Consignee::query()
            ->with(['documents', 'owners'])
            ->forUser($user)
            ->findOrFail($id);

        $data = $request->validate([
            'customer_id' => 'required|integer|exists:customers,id',
        ]);

        $customer = Customer::query()
            ->forUser($user)
            ->with(['documents', 'owners'])
            ->findOrFail($data['customer_id']);

        $copied = ['documents' => 0, 'owners' => 0];

        DB::transaction(function () use ($consignee, $customer, $user, &$copied) {
            $disk = Storage::disk('public');

            foreach ($consignee->documents as $d) {
                if ($d->attachment_path) $disk->delete($d->attachment_path);
            }
            foreach ($consignee->owners as $o) {
                foreach (['id_proof_path', 'address_proof_path', 'photograph_path'] as $f) {
                    if ($o->{$f}) $disk->delete($o->{$f});
                }
            }
            $consignee->documents()->delete();
            $consignee->owners()->delete();

            foreach ($customer->documents as $doc) {
                $newPath = null;
                if ($doc->attachment_path && $disk->exists($doc->attachment_path)) {
                    $ext = pathinfo($doc->attachment_path, PATHINFO_EXTENSION) ?: 'bin';
                    $newPath = "consignee_documents/{$consignee->id}/cloned-" . bin2hex(random_bytes(6)) . ".{$ext}";
                    $disk->copy($doc->attachment_path, $newPath);
                }
                ConsigneeDocument::create([
                    'consignee_id'      => $consignee->id,
                    'kind'              => $doc->kind,
                    'name'              => $doc->name,
                    'license_number'    => $doc->license_number,
                    'issuing_authority' => $doc->issuing_authority,
                    'issue_date'        => $doc->issue_date,
                    'expiry_date'       => $doc->expiry_date,
                    'attachment_path'   => $newPath,
                    'description'       => $doc->description,
                    'status'            => $doc->status ?? 'Active',
                    'created_by'        => optional($user)->id,
                ]);
                $copied['documents']++;
            }

            $fileSlots = ['id_proof_path', 'address_proof_path', 'photograph_path'];
            foreach ($customer->owners as $owner) {
                $copies = [];
                foreach ($fileSlots as $slot) {
                    $copies[$slot] = null;
                    if ($owner->{$slot} && $disk->exists($owner->{$slot})) {
                        $ext = pathinfo($owner->{$slot}, PATHINFO_EXTENSION) ?: 'bin';
                        $slotLabel = str_replace('_path', '', $slot);
                        $newPath = "consignee_documents/{$consignee->id}/owner-clone-{$slotLabel}-" . bin2hex(random_bytes(6)) . ".{$ext}";
                        $disk->copy($owner->{$slot}, $newPath);
                        $copies[$slot] = $newPath;
                    }
                }
                ConsigneeOwner::create([
                    'consignee_id'       => $consignee->id,
                    'owner_name'         => $owner->owner_name,
                    'designation'        => $owner->designation,
                    'official_email'     => $owner->official_email,
                    'phone_number'       => $owner->phone_number,
                    'id_proof_path'      => $copies['id_proof_path'],
                    'address_proof_path' => $copies['address_proof_path'],
                    'photograph_path'    => $copies['photograph_path'],
                    'status'             => $owner->status ?? 'Active',
                    'created_by'         => optional($user)->id,
                ]);
                $copied['owners']++;
            }
        });

        return response()->json([
            'ok'      => true,
            'cloned'  => $copied,
        ]);
    }

    /** POST /consignees/{id}/map-customer  { customer_id } or { customer_ids: [..] } */
    public function mapCustomer(Request $request, $id): JsonResponse
    {
        $user = $request->user();
        $consignee = Consignee::query()->forUser($user)->with('primaryAddress')->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $consignee, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        if (!$request->filled('customer_ids') && $request->filled('customer_id')) {
            $request->merge(['customer_ids' => [$request->input('customer_id')]]);
        }
        $data = $request->validate([
            'customer_ids'   => 'required|array|min:1|max:100',
            'customer_ids.*' => 'integer|distinct|exists:customers,id',
        ]);
        ConsigneeForm::assertCustomersInScope($user, $data['customer_ids']);

        $customers = Customer::query()->forUser($user)->with('primaryAddress')->whereIn('id', $data['customer_ids'])->get();
        DB::transaction(function () use ($consignee, $customers) {
            foreach ($customers as $customer) ConsigneeLinks::map($consignee, $customer);
        });
        foreach ($customers as $customer) {
            \App\Support\SalesActivity::log($user, 'cnmap', ['record' => $consignee, 'detail' => "Consignee {$consignee->company_name} mapped to {$customer->company_name}"]);
        }

        return $this->linkedResponse($consignee, $customers->count() . ' customer(s) mapped to ' . $consignee->company_name . '.');
    }

    /** DELETE /consignees/{id}/customers/{customer} — unmap a customer from this consignee. */
    public function unmapCustomer(Request $request, $id, $customerId): JsonResponse
    {
        $user = $request->user();
        $consignee = Consignee::query()->forUser($user)->findOrFail($id);

        if ($denial = MasterVisibility::hierarchicalDenial($user, $consignee, 'edit')) {
            return response()->json(['message' => $denial], 403);
        }

        $customer = Customer::query()->forUser($user)->findOrFail((int) $customerId);
        ConsigneeLinks::unmap($consignee, $customer);

        return $this->linkedResponse($consignee, $customer->company_name . ' unmapped from ' . $consignee->company_name . '.');
    }

    private function linkedResponse(Consignee $consignee, string $message): JsonResponse
    {
        $consignee = $consignee->fresh(['primaryAddress', 'addresses', 'customer', 'customers.primaryAddress'])
            ->loadCount(['customers', 'bankAccounts', 'gstScrutiny']);
        return response()->json(['message' => $message, 'data' => $this->shape($consignee)]);
    }

    /** Shape used by other controllers (e.g. a customer's mapped consignees). */
    public static function shapeRow(Consignee $c): array
    {
        return (new self())->shape($c);
    }

    private function shape(Consignee $c): array
    {
        $primary = $c->relationLoaded('addresses')
            ? ($c->addresses->firstWhere('is_primary', true) ?? $c->addresses->sortBy('id')->first())
            : $c->primaryAddress;
        $contacts = $c->relationLoaded('addresses') ? PartyContacts::list($c->addresses) : [];
        $mapped = $c->relationLoaded('customers')
            ? $c->customers->map(function ($m) use ($c) {
                $pa = $m->relationLoaded('primaryAddress') ? $m->primaryAddress : null;
                return [
                    'id'      => $m->id,
                    'code'    => $m->customer_code,
                    'name'    => $m->company_name,
                    'segment' => $m->segment,
                    'segments' => SegmentGuard::rowsFor(SegmentGuard::idsOf($m)),
                    'type'    => $m->type,
                    'risk'    => $m->risk_level,
                    'status'  => $m->status,
                    'classification' => $m->classification,
                    'country' => $pa?->country,
                    'country_iso' => \App\Models\Masters\Countries::isoFor($pa?->country),
                    'state'   => $pa?->state,
                    'city'    => $pa?->city,
                    'whatsapp' => $pa?->cp_whatsapp,
                    'is_own_customer' => (int) $m->id === (int) $c->customer_id,
                    'contact' => $pa?->cp_name,
                    'email'   => $pa?->cp_email,
                    'phone'   => $pa?->cp_contact,
                ];
            })->values()->all()
            : [];
        return [
            'id'              => $c->consignee_code ?: ('CN-' . str_pad((string) $c->id, 3, '0', STR_PAD_LEFT)),
            'db_id'           => $c->id,
            'customer_id'     => $c->customer_id,
            'customer_code'   => $c->customer?->customer_code,
            'customer_name'   => $c->customer?->company_name,
            'customer_ids'    => array_map(fn($m) => $m['id'], $mapped),
            'customers'       => $mapped,
            'company'         => $c->company_name,
            'legalName'       => $c->legal_name,
            'type'            => $c->type,
            'segment'         => $c->segment,
            'segment_ids'     => SegmentGuard::idsOf($c),
            'segments'        => SegmentGuard::rowsFor(SegmentGuard::idsOf($c)),
            'classification'  => $c->classification,
            'riskLevel'       => $c->risk_level,
            'gstApplicable'   => $c->gst_applicable,
            'gstNumber'       => $c->gst_number,
            'tin'             => $c->tin,
            'website'         => $c->website,
            'status'          => $c->status,
            'country'         => $primary?->country,
            'country_name'    => $primary?->country,
            'country_iso'     => \App\Models\Masters\Countries::isoFor($primary?->country),
            'origin'          => Gst::isDomestic($primary?->country) ? 'domestic' : 'international',
            'stateCode'       => $primary?->state_code,
            'countryDetail'   => trim(implode(', ', array_filter([$primary?->city, $primary?->state, $primary?->country]))),
            'state'           => $primary?->state,
            'city'            => $primary?->city,
            'pin'             => $primary?->pin,
            'addr'            => $primary?->address_line,
            'addrType'        => $primary?->type,
            'contact'         => $primary?->cp_name,
            'cpDesig'         => $primary?->cp_designation,
            'phone'           => $primary?->cp_contact,
            'email'           => $primary?->cp_email,
            'whatsapp'        => $primary?->cp_whatsapp === 'yes' ? 'Yes' : ($primary?->cp_whatsapp === 'no' ? 'No' : null),
            'same_as_customer' => (bool) $c->same_as_customer,
            'risk'            => $c->risk_level,
            'customers_count' => count($mapped) ?: (int) ($c->customers_count ?? 0),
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

    private function shapeAddress(ConsigneeAddress $a): array
    {
        return [
            'id'             => $a->id,
            'type'           => $a->type,
            'address_line'   => $a->address_line,
            'country'        => $a->country,
            'state'          => $a->state,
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
}
