<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Lead;
use App\Models\Masters\Incoterms;
use App\Models\Product;
use App\Models\ProformaInvoice;
use App\Models\ShipmentOrder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ShipmentOrderController extends Controller
{
    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        $data = $request->validate([
            'lead_id'             => 'required|integer|exists:leads,id',
            'proforma_invoice_id' => 'nullable|integer|exists:proforma_invoices,id',
            'shipping_liability'  => 'nullable|string|max:64',
            'cold_chain'          => 'nullable|boolean',
            'zip_code'            => 'nullable|string|max:12|regex:/^[A-Za-z0-9\s\-]+$/',
            'freight_cost'        => 'nullable|numeric|gt:0',
            'shipping_mode'       => 'nullable|string|max:64',
            'inco_term'           => 'nullable|string|max:100',
            'inco_term_id'        => 'nullable|integer|exists:master_incoterms,id',
            'port_of_loading'     => 'nullable|string|max:128',
            'port_of_unloading'   => 'nullable|string|max:128',
            'final_destination'   => 'nullable|string|max:128',
            'origin_country'      => 'nullable|string|max:64',

            'pin_code'            => 'nullable|string|max:12|regex:/^\d{6}$/',
            'shipping_cost'       => 'nullable|numeric|gt:0',
            'place_of_dispatch'   => 'nullable|string|max:128',
            'place_of_delivery'   => 'nullable|string|max:128',

            'attachments'         => 'nullable|array|max:1',
            'attachments.*'       => 'file|mimes:jpg,jpeg,png,webp,pdf,doc,docx|max:2048',
            'remarks'             => 'nullable|string|max:20000',
        ]);

        $belongs = Lead::where('id', $data['lead_id'])->where('client_id', $user->client_id)->exists();
        if (!$belongs) {
            return response()->json(['status' => false, 'message' => 'Lead not in your tenant'], 403);
        }

        if (!empty($data['inco_term_id']) && !$this->incoTermInTenant($data['inco_term_id'], $user->client_id)) {
            return response()->json(['status' => false, 'message' => 'INCO term not in your tenant'], 403);
        }

        if (ShipmentOrder::where('lead_id', $data['lead_id'])->exists()) {
            return response()->json([
                'status'  => false,
                'message' => 'This opportunity already has a shipment order. Edit it instead of creating a new one.',
            ], 409);
        }

        if (!empty($data['proforma_invoice_id'])) {
            $piBelongs = ProformaInvoice::where('id', $data['proforma_invoice_id'])
                ->where('client_id', $user->client_id)->exists();
            if (!$piBelongs) {
                return response()->json(['status' => false, 'message' => 'PI not in your tenant'], 403);
            }
        }

        $paths = [];
        foreach ((array) $request->file('attachments') as $file) {
            $paths[] = $file->storeAs(
                'shipment_orders',
                time() . '_' . preg_replace('/[^A-Za-z0-9._-]/', '_', $file->getClientOriginalName()),
                'public',
            );
        }

        try {
            $branchId = Lead::where('id', $data['lead_id'])->value('branch_id') ?? $user->branch_id;
            $domestic = $this->isDomesticShipment(
                $data['proforma_invoice_id'] ?? null,
                $data['lead_id'] ?? null,
            );

            $shipment = DB::transaction(function () use ($user, $branchId, $data, $paths, $domestic) {
                DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();

                $attrs = [
                    'client_id'           => $user->client_id,
                    'branch_id'           => $branchId,
                    'shipment_code'       => $this->nextShipmentCode($user->client_id, $branchId, $domestic),
                    'lead_id'             => $data['lead_id'],
                    'proforma_invoice_id' => $data['proforma_invoice_id']  ?? null,
                    'shipping_liability'  => $data['shipping_liability']   ?? null,
                    'cold_chain'          => (bool) ($data['cold_chain']   ?? false),
                    'shipping_mode'       => $data['shipping_mode']        ?? null,
                    'attachments'         => $paths ?: null,
                    'remarks'             => $data['remarks']              ?? null,
                    'created_by'          => $user->id,
                ];

                if ($domestic) {
                    $attrs += [
                        'pin_code'          => $data['pin_code']          ?? null,
                        'shipping_cost'     => $data['shipping_cost']     ?? null,
                        'place_of_dispatch' => $data['place_of_dispatch'] ?? null,
                        'place_of_delivery' => $data['place_of_delivery'] ?? null,
                    ];
                } else {
                    $attrs += [
                        'zip_code'          => $data['zip_code']          ?? null,
                        'freight_cost'      => $data['freight_cost']      ?? null,
                        'inco_term'         => $data['inco_term']         ?? null,
                        'inco_term_id'      => $data['inco_term_id']      ?? null,
                        'port_of_loading'   => $data['port_of_loading']   ?? null,
                        'port_of_unloading' => $data['port_of_unloading'] ?? null,
                        'final_destination' => $data['final_destination'] ?? null,
                        'origin_country'    => $data['origin_country']    ?? null,
                    ];
                }

                return ShipmentOrder::create($attrs);
            });
        } catch (\Illuminate\Database\UniqueConstraintViolationException $e) {
            return response()->json([
                'status'  => false,
                'message' => 'This opportunity already has a shipment order. Edit it instead of creating a new one.',
            ], 409);
        }

        return response()->json([
            'status' => true,
            'data'   => $shipment->load(['proformaInvoice:id,code', 'creator:id,name']),
        ], 201);
    }

    private function incoTermInTenant(int $incoTermId, int $clientId): bool
    {
        return Incoterms::where('id', $incoTermId)
            ->where(fn ($q) => $q->whereNull('client_id')->orWhere('client_id', $clientId))
            ->exists();
    }

    private function shipmentPrefix(bool $domestic): string
    {
        return $domestic ? 'DSHP-' : 'SHP-';
    }

    private function isDomesticShipment(?int $proformaInvoiceId, ?int $leadId): bool
    {
        $docType = null;
        if ($proformaInvoiceId) {
            $docType = ProformaInvoice::where('id', $proformaInvoiceId)->value('doc_type');
        }
        if ($docType === null && $leadId) {
            $docType = ProformaInvoice::where('opp_id', $leadId)
                ->orderByDesc('id')
                ->value('doc_type');
        }
        return strtolower(trim((string) $docType)) === 'domestic';
    }

    private function nextShipmentCode(int $clientId, ?int $branchId, bool $domestic = false): string
    {
        $prefix = $this->shipmentPrefix($domestic);

        $row = ShipmentOrder::query()
            ->where('client_id', $clientId)
            ->when($branchId !== null, fn ($q) => $q->where('branch_id', $branchId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'))
            ->where('shipment_code', 'like', $prefix . '%')
            ->selectRaw("
                COALESCE(MAX(CAST(NULLIF(regexp_replace(COALESCE(shipment_code, ''), '\\D', '', 'g'), '') AS INTEGER)), 0) AS max_code
            ")
            ->first();

        $next = (int) ($row->max_code ?? 0) + 1;
        return $prefix . str_pad((string) $next, 3, '0', STR_PAD_LEFT);
    }

    public function nextCode(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }
        $branchId = $request->integer('lead_id')
            ? (Lead::where('id', $request->integer('lead_id'))->value('branch_id') ?? $user->branch_id)
            : $user->branch_id;
        $domestic = $this->isDomesticShipment(
            $request->integer('proforma_invoice_id') ?: null,
            $request->integer('lead_id') ?: null,
        );
        return response()->json([
            'status' => true,
            'code'   => $this->nextShipmentCode($user->client_id, $branchId, $domestic),
        ]);
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $row = ShipmentOrder::with([
            'lead:id,opp_code,unique_query_id,query_time,sender_country_iso,customer_id,consignee_id',
            'lead.customer:id,company_name,customer_code',
            'lead.consignee:id,company_name,consignee_code',
            'proformaInvoice:id,code,created_at,opp_id,grand_total,currency',
            'creator:id,name',
            'incoterm:id,code,full_name',
        ])
            ->where('client_id', $user->client_id)
            ->findOrFail($id);

        $row->inco_term = $row->incoTermLabel();
        $this->attachAttachmentUrls($row);

        return response()->json(['status' => true, 'data' => $row]);
    }

    private function attachAttachmentUrls(ShipmentOrder $row): void
    {
        $paths = is_array($row->attachments) ? $row->attachments : [];
        $row->setAttribute('attachments_url', array_map(fn ($p) => file_url($p), $paths));
    }

    public function getByLead(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $row = ShipmentOrder::with([
            'lead:id,opp_code,unique_query_id,query_time,sender_country_iso,customer_id,consignee_id',
            'lead.customer:id,company_name,customer_code',
            'lead.consignee:id,company_name,consignee_code',
            'proformaInvoice:id,code,created_at,opp_id,grand_total,currency',
            'creator:id,name',
            'incoterm:id,code,full_name',
        ])
            ->where('client_id', $user->client_id)
            ->where('lead_id', $leadId)
            ->first();

        if ($row) {
            $row->inco_term = $row->incoTermLabel();
            $this->attachAttachmentUrls($row);
        }

        return response()->json(['status' => true, 'data' => $row]);
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id && $user->user_type !== 'super_admin') {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        // Same access rule as the PI list: tenant, own branch (or the branch switcher), then sales visibility.
        $base = ShipmentOrder::query();
        $this->applyScope($base, $user, $request->integer('branch_id') ?: null);
        $this->applySearch($base, trim((string) $request->query('search', '')));

        // Tab counts follow scope and search, not the type filter.
        $domesticPi = fn ($q) => $q->whereRaw('LOWER(TRIM(doc_type)) = ?', ['domestic']);
        $domesticCount = (clone $base)->whereHas('proformaInvoice', $domesticPi)->count();
        $allCount      = (clone $base)->count();
        $counts = [
            'all'           => $allCount,
            'domestic'      => $domesticCount,
            'international' => $allCount - $domesticCount,
        ];

        $q = (clone $base)->with([
            'lead:id,opp_code,query_time,customer_id,consignee_id,salesperson_id',
            'lead.customer:id,company_name,customer_code',
            'lead.customer.primaryAddress:id,customer_id,city,state,country',
            'lead.consignee:id,company_name,consignee_code,customer_id,same_as_customer',
            'lead.consignee.primaryAddress:id,consignee_id,city,state,country',
            'lead.salesperson:id,name,designation',
            'proformaInvoice:id,code,created_at,doc_type,grand_total,currency',
            'proformaInvoice.items:id,proforma_invoice_id,product_id',
            'incoterm:id,code,full_name',
        ])->orderByDesc('id');

        $type = strtolower(trim((string) ($request->query('type') ?? $request->query('doc_type') ?? '')));
        if ($type === 'domestic') {
            $q->whereHas('proformaInvoice', $domesticPi);
        } elseif ($type === 'international') {
            $q->whereDoesntHave('proformaInvoice', $domesticPi);
        }

        // Without page / per_page the list comes back whole, as before.
        $paged = $request->has('page') || $request->has('per_page');
        $pagination = null;
        if ($paged) {
            $perPage   = min(max((int) $request->query('per_page', 25), 1), 200);
            $page      = max((int) $request->query('page', 1), 1);
            $paginator = $q->paginate($perPage, ['*'], 'page', $page);
            $rows      = collect($paginator->items());
            $pagination = [
                'current_page' => $paginator->currentPage(),
                'last_page'    => $paginator->lastPage(),
                'per_page'     => $paginator->perPage(),
                'total'        => $paginator->total(),
            ];
        } else {
            $rows = $q->get();
        }

        $productIds = $rows
            ->flatMap(fn ($s) => $s->proformaInvoice?->items?->pluck('product_id') ?? collect())
            ->filter()
            ->unique()
            ->values();

        $hazProductIds = $productIds->isEmpty()
            ? collect()
            : Product::whereIn('id', $productIds)
                ->when($user->client_id, fn ($p) => $p->where('client_id', $user->client_id))
                ->whereRaw('LOWER(TRIM(haz_type)) = ?', ['haz'])
                ->pluck('id')
                ->flip();

        $hazByPi = [];
        foreach ($rows as $s) {
            $pi = $s->proformaInvoice;
            if (!$pi) continue;
            $ids = $pi->items->pluck('product_id')->filter();
            $hazByPi[$pi->id] = $ids->isEmpty() ? null : $ids->contains(fn ($id) => $hazProductIds->has($id));
        }

        // Salesperson role = their employee designation; a branch user has none, so theirs comes from the user row.
        $spIds = $rows->pluck('lead.salesperson_id')->filter()->unique()->values()->all();
        $desigByUser = empty($spIds) ? collect() : \App\Models\Employee::query()
            ->whereIn('user_id', $spIds)
            ->with('designation:id,name')
            ->get(['id', 'user_id', 'designation_id'])
            ->mapWithKeys(fn ($e) => [(int) $e->user_id => $e->designation?->name]);

        // Signed PI for the Download button: latest completed signature request per PI, as in the vault.
        $piIds = $rows->pluck('proforma_invoice_id')->filter()->unique()->values()->all();
        $sigByPi = [];
        $latestByPi = [];
        if ($piIds) {
            \App\Models\ClmSignatureRequest::query()
                ->when($user->client_id, fn ($r) => $r->where('client_id', $user->client_id))
                ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
                ->whereIn('trade_doc_id', $piIds)
                ->orderBy('id')
                ->get(['id', 'trade_doc_id', 'status', 'completed_at', 'signed_document_path', 'signed_document_paths'])
                ->each(function ($r) use (&$sigByPi, &$latestByPi) {
                    $latestByPi[(int) $r->trade_doc_id] = $r;
                    if (strtolower((string) $r->status) === 'completed') $sigByPi[(int) $r->trade_doc_id] = $r;
                });
        }
        $signedUrl = function ($req): ?string {
            if (!$req) return null;
            $paths = is_array($req->signed_document_paths) ? $req->signed_document_paths : [];
            $url = $paths[0]['file_url'] ?? $paths[0]['url'] ?? null;
            return $url ?: ($req->signed_document_path ? file_url($req->signed_document_path) : null);
        };

        $location = function ($addr): ?string {
            if (!$addr) return null;
            $parts = array_filter([$addr->city, $addr->state, $addr->country], fn ($v) => trim((string) $v) !== '');
            return $parts ? implode(', ', $parts) : null;
        };

        $portLocation = $this->portLocations($rows, $user, $request->integer('branch_id') ?: null);

        $rows = $rows
            ->map(function ($s) use ($hazByPi, $desigByUser, $location, $sigByPi, $latestByPi, $signedUrl, $portLocation) {
                $pi       = $s->proformaInvoice;
                $lead     = $s->lead;
                $customer = $lead?->customer;
                $consignee = $lead?->consignee;
                $sp       = $lead?->salesperson;
                $domestic = strtolower(trim((string) $pi?->doc_type)) === 'domestic';
                $signed   = $pi ? ($sigByPi[(int) $pi->id] ?? null) : null;
                $latest   = $pi ? ($latestByPi[(int) $pi->id] ?? null) : null;
                $latestSt = $latest ? strtolower((string) $latest->status) : null;
                return [
                    'id'                 => $s->id,
                    'shipment_code'      => $s->shipment_code,
                    'created_at'         => $s->created_at,
                    'lead_id'            => $s->lead_id,
                    'proforma_invoice_id'=> $s->proforma_invoice_id,
                    'opp_code'           => $lead?->opp_code,
                    'opp_date'           => $lead?->query_time,
                    'customer_name'      => $customer?->company_name,
                    'customer_code'      => $customer?->customer_code,
                    'customer_location'  => $location($customer?->primaryAddress),
                    'consignee_name'     => $consignee?->company_name,
                    'consignee_code'     => $consignee?->consignee_code,
                    'consignee_location' => $location($consignee?->primaryAddress),
                    'same_as_customer'   => $consignee ? $consignee->isSameAsCustomer($lead?->customer_id) : false,
                    'salesperson_id'     => $lead?->salesperson_id,
                    'salesperson_name'   => $sp?->name,
                    'salesperson_role'   => $sp ? ($desigByUser->get((int) $sp->id) ?: ($sp->designation ?: null)) : null,
                    'pi_no'              => $pi?->code,
                    'pi_date'            => $pi?->created_at,
                    'grand_total'        => $pi?->grand_total,
                    'currency'           => $pi?->currency,
                    'products_count'     => $pi ? $pi->items->count() : 0,
                    'pi_sign_status'     => $signed ? 'Signed'
                        : (in_array($latestSt, ['declined', 'rejected'], true) ? 'Declined'
                            : ($latestSt === 'recalled' ? 'Recalled' : ($latest ? 'Pending' : null))),
                    'pi_signature_request_id' => $signed?->id,
                    'pi_signed_at'       => $signed?->completed_at,
                    'pi_signed_url'      => $signedUrl($signed),
                    'shipping_liability' => $s->shipping_liability,
                    'cold_chain'         => (bool) $s->cold_chain,
                    'hazardous'          => $pi ? ($hazByPi[$pi->id] ?? null) : null,
                    'shipping_mode'      => $s->shipping_mode,
                    'doc_type'           => $domestic ? 'Domestic' : 'International',
                    'is_domestic'        => $domestic,
                    'inco_term'          => $s->incoTermLabel(),
                    'inco_term_id'       => $s->inco_term_id,
                    'port_of_loading'    => $s->port_of_loading,
                    'port_of_unloading'  => $s->port_of_unloading,
                    'port_of_loading_location'   => $portLocation('loading', $s),
                    'port_of_unloading_location' => $portLocation('unloading', $s),
                    'final_destination'  => $s->final_destination,
                    'origin_country'     => $s->origin_country,
                    'freight_cost'       => $s->freight_cost,
                    'zip_code'           => $s->zip_code,
                    'place_of_dispatch'  => $s->place_of_dispatch,
                    'place_of_delivery'  => $s->place_of_delivery,
                    'shipping_cost'      => $s->shipping_cost,
                    'pin_code'           => $s->pin_code,
                ];
            })->values();

        $body = ['status' => true, 'data' => $rows, 'counts' => $counts];
        if ($pagination) $body['pagination'] = $pagination;
        return response()->json($body);
    }

    /** Port code from the saved text: "INNSA – Jawaharlal Nehru Port" gives INNSA; text without a dash is the code itself. */
    private static function portCode(?string $text): ?string
    {
        $text = trim((string) $text);
        if ($text === '') return null;
        $code = trim(preg_split('/\s*[-\x{2013}\x{2014}]\s*/u', $text, 2)[0] ?? '');
        return $code === '' ? null : mb_strtoupper($code);
    }

    /**
     * Location of each shipment's port of loading / unloading, from the port masters the user can read
     * (same scope as the master dropdowns). One query per master for the whole list, matched on the code
     * before the dash; the shipment's own branch wins over a client-wide port. Null when not found or empty.
     *   loading:   the Port of Loading address.
     *   unloading: "City, Country" of the Port of Discharge, else its address.
     */
    private function portLocations($rows, $user, ?int $branchFilter): \Closure
    {
        $load = function (string $model, string $field, bool $discharge) use ($rows, $user, $branchFilter) {
            $codes = $rows->map(fn ($s) => self::portCode($s->{$field}))->filter()->unique()->values()->all();
            if (!$codes) return [];
            $table = (new $model)->getTable();
            $q = $model::query()->whereIn(DB::raw("upper(trim({$table}.code))"), $codes);
            \App\Support\MasterVisibility::applyReadScope($q, $user, $branchFilter);
            $cols = ["{$table}.id", "{$table}.code", "{$table}.client_id", "{$table}.branch_id", "{$table}.address"];
            if ($discharge) $cols = array_merge($cols, ["{$table}.city", "{$table}.country_id"]);
            $ports = $q->orderBy("{$table}.id")->get($cols);
            // Country names in one query (a join would make the scope's client_id / branch_id ambiguous).
            $countryIds = $discharge ? $ports->pluck('country_id')->filter()->unique()->values()->all() : [];
            $countries = $countryIds ? DB::table('master_countries')->whereIn('id', $countryIds)->pluck('name', 'id')->all() : [];
            $byCode = [];
            foreach ($ports as $p) {
                if ($discharge) $p->country_name = $countries[(int) $p->country_id] ?? null;
                $byCode[mb_strtoupper(trim((string) $p->code))][] = $p;
            }
            return $byCode;
        };
        $maps = [
            'loading'   => ['port_of_loading', $load(\App\Models\Masters\PortOfLoading::class, 'port_of_loading', false)],
            'unloading' => ['port_of_unloading', $load(\App\Models\Masters\PortOfDischarge::class, 'port_of_unloading', true)],
        ];
        $clean = fn ($v) => ($v = trim((string) $v)) === '' ? null : $v;

        return function (string $kind, $s) use ($maps, $clean): ?string {
            [$field, $byCode] = $maps[$kind];
            $cands = $byCode[self::portCode($s->{$field}) ?? ''] ?? [];
            if (!$cands) return null;
            $same = fn ($p) => (int) $p->client_id === (int) $s->client_id;
            $port = collect($cands)->first(fn ($p) => $same($p) && $p->branch_id !== null && (int) $p->branch_id === (int) $s->branch_id)
                ?? collect($cands)->first(fn ($p) => $same($p) && $p->branch_id === null)
                ?? collect($cands)->first($same)
                ?? $cands[0];
            if ($kind === 'loading') return $clean($port->address);
            $cityCountry = implode(', ', array_filter([$clean($port->city), $clean($port->country_name)]));
            return $cityCountry !== '' ? $cityCountry : $clean($port->address);
        };
    }

    private function applyScope($q, $user, ?int $branchFilter = null): void
    {
        if ($user->user_type === 'super_admin') {
            if ($branchFilter !== null) $q->where('branch_id', $branchFilter);
            return;
        }
        $q->where('client_id', $user->client_id);

        if (\App\Support\SalesVisibility::pinnedToOwnBranch($user)) {
            $q->where('branch_id', $user->branch_id);
        } elseif ($branchFilter !== null
            && \App\Models\Branch::where('id', $branchFilter)->where('client_id', $user->client_id)->exists()) {
            $q->where('branch_id', $branchFilter);
        }
        \App\Support\SalesVisibility::applyToSalesDocs($q, $user, 'lead_id', 'created_by');
    }

    private function applySearch($q, string $term): void
    {
        if ($term === '') return;
        $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\%', '\_'], $term) . '%';
        $q->where(function ($w) use ($like) {
            $w->where('shipment_code', 'ILIKE', $like)
                ->orWhere('port_of_loading', 'ILIKE', $like)
                ->orWhere('port_of_unloading', 'ILIKE', $like)
                ->orWhere('final_destination', 'ILIKE', $like)
                ->orWhereHas('proformaInvoice', fn ($p) => $p->where('code', 'ILIKE', $like))
                ->orWhereHas('lead', function ($l) use ($like) {
                    $l->where('opp_code', 'ILIKE', $like)
                        ->orWhereHas('customer', fn ($c) => $c->where('company_name', 'ILIKE', $like)->orWhere('customer_code', 'ILIKE', $like))
                        ->orWhereHas('consignee', fn ($c) => $c->where('company_name', 'ILIKE', $like)->orWhere('consignee_code', 'ILIKE', $like))
                        ->orWhereHas('salesperson', fn ($u) => $u->where('name', 'ILIKE', $like));
                });
        });
    }

    public function update(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $row = ShipmentOrder::where('client_id', $user->client_id)->findOrFail($id);

        $data = $request->validate([
            'shipping_liability'  => 'nullable|string|max:64',
            'cold_chain'          => 'nullable|boolean',
            'zip_code'            => 'nullable|string|max:12|regex:/^[A-Za-z0-9\s\-]+$/',
            'freight_cost'        => 'nullable|numeric|gt:0',
            'shipping_mode'       => 'nullable|string|max:64',
            'inco_term'           => 'nullable|string|max:100',
            'inco_term_id'        => 'nullable|integer|exists:master_incoterms,id',
            'port_of_loading'     => 'nullable|string|max:128',
            'port_of_unloading'   => 'nullable|string|max:128',
            'final_destination'   => 'nullable|string|max:128',
            'origin_country'      => 'nullable|string|max:64',
            'pin_code'            => 'nullable|string|max:12|regex:/^\d{6}$/',
            'shipping_cost'       => 'nullable|numeric|gt:0',
            'place_of_dispatch'   => 'nullable|string|max:128',
            'place_of_delivery'   => 'nullable|string|max:128',
            'attachments'         => 'nullable|array|max:1',
            'attachments.*'       => 'file|mimes:jpg,jpeg,png,webp,pdf,doc,docx|max:2048',
            'remarks'             => 'nullable|string|max:20000',
        ]);

        if (!empty($data['inco_term_id']) && !$this->incoTermInTenant($data['inco_term_id'], $user->client_id)) {
            return response()->json(['status' => false, 'message' => 'INCO term not in your tenant'], 403);
        }

        $domesticRow  = $this->isDomesticShipment($row->proforma_invoice_id, $row->lead_id);
        $exportOnly   = ['zip_code', 'freight_cost', 'inco_term', 'inco_term_id', 'port_of_loading',
                         'port_of_unloading', 'final_destination', 'origin_country'];
        $domesticOnly = ['pin_code', 'shipping_cost', 'place_of_dispatch', 'place_of_delivery'];
        foreach ($domesticRow ? $exportOnly : $domesticOnly as $k) {
            unset($data[$k]);
        }

        if ($request->hasFile('attachments')) {
            $existing = (array) ($row->attachments ?? []);
            foreach ((array) $request->file('attachments') as $file) {
                $existing[] = $file->storeAs(
                    'shipment_orders',
                    time() . '_' . preg_replace('/[^A-Za-z0-9._-]/', '_', $file->getClientOriginalName()),
                    'public',
                );
            }
            $data['attachments'] = $existing;
        } else {
            unset($data['attachments']);
        }

        $row->update($data);

        return response()->json([
            'status' => true,
            'data'   => $row->fresh(['proformaInvoice:id,code', 'creator:id,name']),
        ]);
    }
}
