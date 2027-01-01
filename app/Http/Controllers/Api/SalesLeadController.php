<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\EnforcesSegmentBuyerConsignee;
use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\Employee;
use App\Models\Lead;
use App\Models\LeadAckReason;
use App\Models\LeadAcknowledgement;
use App\Models\LeadProduct;
use App\Models\LeadProductSharedPrice;
use App\Models\LeadRemark;
use App\Models\LeadTaskManager;
use App\Models\ProcurementProduct;
use Barryvdh\DomPDF\Facade\Pdf;
use App\Models\User;
use App\Services\IndiaMartLeadSyncService;
use App\Support\LeadActivity;
use App\Support\PostalCode;
use App\Support\SalesModuleAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

class SalesLeadController extends Controller
{
    use EnforcesSegmentBuyerConsignee;

    private const ISO_COUNTRY_NAMES = [
        'IN' => 'India',         'US' => 'United States', 'GB' => 'United Kingdom',
        'AU' => 'Australia',     'CA' => 'Canada',        'IT' => 'Italy',
        'PK' => 'Pakistan',      'CN' => 'China',         'SA' => 'Saudi Arabia',
        'AE' => 'United Arab Emirates', 'NG' => 'Nigeria','KE' => 'Kenya',
        'KR' => 'South Korea',   'UG' => 'Uganda',        'YE' => 'Yemen',
        'KZ' => 'Kazakhstan',    'JP' => 'Japan',         'DE' => 'Germany',
        'FR' => 'France',        'ES' => 'Spain',         'BR' => 'Brazil',
        'MX' => 'Mexico',        'RU' => 'Russia',        'ZA' => 'South Africa',
        'EG' => 'Egypt',         'TR' => 'Turkey',        'BD' => 'Bangladesh',
        'LK' => 'Sri Lanka',     'NP' => 'Nepal',         'TH' => 'Thailand',
        'VN' => 'Vietnam',       'MY' => 'Malaysia',      'SG' => 'Singapore',
        'PH' => 'Philippines',   'ID' => 'Indonesia',     'OM' => 'Oman',
        'QA' => 'Qatar',         'KW' => 'Kuwait',        'BH' => 'Bahrain',
        'JO' => 'Jordan',        'LB' => 'Lebanon',       'IQ' => 'Iraq',
        'IR' => 'Iran',          'AF' => 'Afghanistan',   'NZ' => 'New Zealand',
    ];

    /** Lead type codes (query_type) and the names the leads list shows for them. */
    public const LEAD_TYPE_LABELS = [
        'BUY' => 'Buy Lead', 'B' => 'Buy Lead', 'W' => 'Direct Enquiry',
        'BIZ' => 'Catalog-View Lead', 'P' => 'PNS Call', 'WA' => 'WhatsApp Enquiry',
    ];

    public const STAGE_LABELS = [
        1 => 'Inquiry Received',
        2 => 'Lead Acknowledgement',
        3 => 'Product Sourcing',
        4 => 'Price Shared',
        5 => 'Quotation vs PI',
        6 => 'Victory',
    ];

    private const BUYING_PLAN_CUSTOM  = 'custom_date';
    private const BUYING_PLAN_OPTIONS = ['within_7_days', 'within_1_month', '1_3_months', '3_6_months', 'more_than_6_months', 'not_decided', self::BUYING_PLAN_CUSTOM];

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $q = Lead::query()
            ->select('leads.*')
            ->addSelect(['currency' => \Illuminate\Support\Facades\DB::table('lead_products')
                ->select('currency')
                ->whereColumn('lead_products.lead_id', 'leads.id')
                ->whereNotNull('currency')
                ->limit(1)])
            ->addSelect(['pi_number' => \Illuminate\Support\Facades\DB::table('proforma_invoices')
                ->select('code')
                ->whereColumn('proforma_invoices.opp_id', 'leads.id')
                ->where('proforma_invoices.status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)
                ->orderByDesc('id')
                ->limit(1)])
            ->addSelect(['shipment_id' => \Illuminate\Support\Facades\DB::table('shipment_orders')
                ->select('shipment_code')
                ->whereColumn('shipment_orders.lead_id', 'leads.id')
                ->whereNotNull('shipment_code')
                ->orderByDesc('id')
                ->limit(1)])
            ->with([
                'salesperson' => fn ($r) => $r->select('id', 'name')->withTrashed(),
                'customer'    => fn ($r) => $r->select('id', 'company_name', 'legal_name', 'customer_code', 'primary_email')
                    ->withTrashed()
                    ->with(['primaryAddress' => fn ($a) => $a->select('id', 'customer_id', 'cp_name', 'cp_email', 'cp_contact', 'country', 'state', 'city')]),
                'consignee'   => fn ($r) => $r->select('id', 'company_name')->withTrashed(),
            ])
            ->orderByDesc('id');

        $this->applyScope($q, $user, $request->integer('branch_id') ?: null, true);

        $status = $request->query('status');
        if ($status === 'qualified') {
            $q->where('qualified', true)->where('disqualified', false);
        } elseif ($status === 'disqualified') {
            $q->where('disqualified', true);
        } elseif ($status === 'key_opportunity') {
            $q->where('key_opportunity', true);
            $dealState = $request->query('deal_state');
            if ($dealState === 'in_progress') {
                $q->whereNull('won_at');
            } elseif ($dealState === 'won') {
                $q->whereNotNull('won_at');
            }
        }

        $this->applyListFilters($q, $request);

        if ($request->boolean('lead_ack_complete') || $request->boolean('price_shared_complete')) {
            $q->where('leads.qualified', true)
              ->where('leads.disqualified', false)
              ->whereExists(function ($sub) {
                  $sub->select(\Illuminate\Support\Facades\DB::raw(1))
                      ->from('lead_acknowledgements')
                      ->whereColumn('lead_acknowledgements.lead_id', 'leads.id');
              })
              ->whereExists(function ($sub) {
                  $sub->select(\Illuminate\Support\Facades\DB::raw(1))
                      ->from('lead_products')
                      ->whereColumn('lead_products.lead_id', 'leads.id');
              })
              ->whereNotExists(function ($sub) {
                  $sub->select(\Illuminate\Support\Facades\DB::raw(1))
                      ->from('lead_products')
                      ->whereColumn('lead_products.lead_id', 'leads.id')
                      ->whereNotExists(function ($sp) {
                          $sp->select(\Illuminate\Support\Facades\DB::raw(1))
                             ->from('lead_product_shared_prices')
                             ->whereColumn('lead_product_shared_prices.lead_product_id', 'lead_products.id');
                      });
              });
        }

        if ($request->boolean('exclude_with_pi')) {
            $q->whereNotExists(function ($sub) {
                $sub->select(\Illuminate\Support\Facades\DB::raw(1))
                    ->from('proforma_invoices')
                    ->whereColumn('proforma_invoices.opp_id', 'leads.id')
                    ->where('proforma_invoices.status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED);
            });
        }

        $docScope = $request->query('doc_scope');
        if (in_array($docScope, ['Domestic', 'International'], true)) {
            $knownCountry = function ($sub) {
                $sub->select(\Illuminate\Support\Facades\DB::raw(1))
                    ->from('customers')
                    ->join('customer_addresses', function ($j) {
                        $j->on('customer_addresses.customer_id', '=', 'customers.id')
                          ->where('customer_addresses.is_primary', true);
                    })
                    ->whereColumn('customers.id', 'leads.customer_id')
                    ->whereRaw("TRIM(COALESCE(customer_addresses.country, '')) <> ''");
            };
            $q->where(function ($outer) use ($docScope, $knownCountry) {
                $outer
                    ->whereExists(function ($sub) use ($docScope, $knownCountry) {
                        $knownCountry($sub);
                        $sub->whereRaw(
                            $docScope === 'Domestic'
                                ? "LOWER(TRIM(customer_addresses.country)) = 'india'"
                                : "LOWER(TRIM(customer_addresses.country)) <> 'india'"
                        );
                    })
                    ->orWhereNotExists($knownCountry);
            });
        }

        $perPage = min(max((int) $request->query('per_page', 50), 1), 200);
        $page    = max((int) $request->query('page', 1), 1);

        $paginator = $q->paginate($perPage, ['*'], 'page', $page);

        $spIds = collect($paginator->items())->pluck('salesperson_id')->filter()->unique()->values();
        $spEmps = $spIds->isEmpty() ? collect() : Employee::query()
            ->whereIn('user_id', $spIds)
            ->with(['designation:id,name', 'primaryRole:id,name'])
            ->get(['id', 'user_id', 'designation_id', 'primary_role_id'])
            ->keyBy('user_id');
        $spUserDesig = $spIds->isEmpty() ? collect() : User::withTrashed()->whereIn('id', $spIds)->pluck('designation', 'id');

        foreach ($paginator->items() as $lead) {
            $lead->setAttribute('read_only', \App\Support\SalesVisibility::isReadOnlyLead(
                $user,
                $lead->salesperson_id ? (int) $lead->salesperson_id : null,
            ));
            $emp = $lead->salesperson_id ? $spEmps->get($lead->salesperson_id) : null;
            $lead->setAttribute('salesperson_designation', $emp?->designation?->name ?: ($spUserDesig[$lead->salesperson_id] ?? null ?: null));
            $lead->setAttribute('salesperson_primary_role', $emp?->primaryRole?->name);
        }

        $removedIds = $this->customerRemovedLeadIds($paginator->items());
        foreach ($paginator->items() as $lead) {
            $lead->setAttribute('customer_removed', isset($removedIds[(int) $lead->id]));
        }

        $manualCountry = fn ($l) => $l->query_type === 'Manual' ? $l->customer?->primaryAddress?->country : null;
        $addrCountries = collect($paginator->items())
            ->map($manualCountry)
            ->filter(fn ($c) => is_string($c) && trim($c) !== '')
            ->map(fn ($c) => mb_strtolower(trim($c)))
            ->unique()->values();

        $isoByCountry = $addrCountries->isEmpty()
            ? collect()
            : collect(DB::table('master_countries')
                    ->whereIn(DB::raw('LOWER(name)'), $addrCountries->all())
                    ->get(['name', 'iso_code']))
                ->mapWithKeys(fn ($r) => [mb_strtolower(trim($r->name)) => $r->iso_code]);

        foreach ($paginator->items() as $lead) {
            $c   = $manualCountry($lead);
            $key = is_string($c) && trim($c) !== '' ? mb_strtolower(trim($c)) : null;
            $lead->setAttribute(
                'effective_country_iso',
                ($key ? $isoByCountry->get($key) : null) ?: $lead->sender_country_iso,
            );
        }

        $counts = null;
        if ((int) $request->query('with_counts', 1) === 1) {
            $countsQ = Lead::query();
            $this->applyScope($countsQ, $user, $request->integer('branch_id') ?: null, true);
            $this->applyListFilters($countsQ, $request);

            $row = $countsQ->selectRaw(
                "COUNT(*) AS c_all,
                 SUM(CASE WHEN qualified = true AND disqualified = false THEN 1 ELSE 0 END) AS c_qual,
                 SUM(CASE WHEN disqualified = true THEN 1 ELSE 0 END) AS c_disq,
                 SUM(CASE WHEN key_opportunity = true THEN 1 ELSE 0 END) AS c_key,
                 SUM(CASE WHEN key_opportunity = true AND won_at IS NULL THEN 1 ELSE 0 END) AS c_key_inprogress,
                 SUM(CASE WHEN key_opportunity = true AND won_at IS NOT NULL THEN 1 ELSE 0 END) AS c_key_won"
            )->first();

            $counts = [
                'all'             => (int) ($row->c_all  ?? 0),
                'qualified'       => (int) ($row->c_qual ?? 0),
                'disqualified'    => (int) ($row->c_disq ?? 0),
                'key_opportunity' => (int) ($row->c_key  ?? 0),
                'key_in_progress' => (int) ($row->c_key_inprogress ?? 0),
                'key_won'         => (int) ($row->c_key_won ?? 0),
            ];
        }

        $response = [
            'status' => true,
            'data'   => $paginator->items(),
            'pagination' => [
                'current_page' => $paginator->currentPage(),
                'last_page'    => $paginator->lastPage(),
                'per_page'     => $paginator->perPage(),
                'total'        => $paginator->total(),
            ],
            'can_distribute' => \App\Support\SalesVisibility::canDistribute($user),
        ];
        if ($counts !== null) $response['counts'] = $counts;

        return response()->json($response);
    }

    /**
     * ISO code of the country the list shows for a lead: a Manual lead uses its mapped customer's
     * country (sender country when none); IndiaMart and other synced leads use the sender's country.
     */
    private const EFFECTIVE_COUNTRY_SQL = "UPPER(COALESCE(CASE WHEN leads.query_type = 'Manual' THEN (
            SELECT mc.iso_code FROM customer_addresses ca
              JOIN master_countries mc ON LOWER(mc.name) = LOWER(TRIM(ca.country))
             WHERE ca.customer_id = leads.customer_id AND ca.is_primary = true AND TRIM(COALESCE(ca.country, '')) <> ''
             LIMIT 1
        ) END, leads.sender_country_iso))";

    /**
     * Manual leads created from an existing customer that was removed later, keyed by lead id: their sender
     * name and company are only a copy of that customer. A lead whose first customer entry is "mapped" was
     * created with a typed name, so it is left out.
     */
    private function customerRemovedLeadIds(array $leads): array
    {
        $ids = collect($leads)
            ->filter(fn ($l) => $l->query_type === 'Manual' && !$l->customer_id)
            ->pluck('id')->all();
        if (!$ids) return [];

        return \App\Models\LeadAssignmentHistory::query()
            ->whereIn('lead_id', $ids)
            ->whereIn('action', [
                LeadActivity::ACTION_CUSTOMER_MAPPED,
                LeadActivity::ACTION_CUSTOMER_CHANGED,
                LeadActivity::ACTION_CUSTOMER_REMOVED,
            ])
            ->orderBy('id')
            ->get(['lead_id', 'action'])
            ->groupBy('lead_id')
            ->filter(fn ($rows) => $rows->first()->action !== LeadActivity::ACTION_CUSTOMER_MAPPED)
            ->all();
    }

    private function applyListFilters($q, Request $request): void
    {
        $applyFacet = function (string $column, string $param) use ($q, $request) {
            $v = $request->query($param);
            if (is_array($v)) {
                $vals = array_values(array_filter($v, fn ($x) => $x !== null && $x !== ''));
                if (count($vals)) $q->whereIn($column, $vals);
            } elseif ($v !== null && $v !== '') {
                $q->where($column, $v);
            }
        };
        $applyFacet('platform',           'platform');
        $applyFacet('query_type',         'query_type');
        $applyFacet('salesperson_id',     'salesperson_id');

        if ($request->filled('assigned')) {
            $assigned = filter_var($request->query('assigned'), FILTER_VALIDATE_BOOLEAN);
            if ($assigned) $q->whereNotNull('salesperson_id');
            else           $q->whereNull('salesperson_id');
        }
        /* Same stage the list shows: lead_stage_id held to 1..6 (no stage = 1). A legacy 8 means Victory (6). */
        $stageParam = $request->query('lead_stage_id');
        $stageVals  = is_array($stageParam)
            ? array_values(array_filter($stageParam, fn ($x) => $x !== null && $x !== ''))
            : (($stageParam !== null && $stageParam !== '') ? [(string) $stageParam] : []);
        $stageVals = array_values(array_unique(array_filter(
            array_map(fn ($v) => (int) $v === 8 ? 6 : (int) $v, $stageVals),
            fn ($v) => $v >= 1 && $v <= 6,
        )));
        if (count($stageVals)) {
            $q->whereIn(DB::raw('LEAST(GREATEST(COALESCE(leads.lead_stage_id, 1), 1), 6)'), $stageVals);
        }

        /* Country: the mapped customer's country when it has one, else the enquiry country (what the list shows). */
        $countryParam = $request->query('sender_country_iso');
        $countryVals  = array_values(array_filter((array) $countryParam, fn ($x) => is_string($x) && $x !== ''));
        if (count($countryVals)) {
            $q->whereIn(DB::raw(self::EFFECTIVE_COUNTRY_SQL), array_map('strtoupper', $countryVals));
        }
        $applyFacet('customer_id',        'customer_id');

        if ($request->filled('start_date') && $request->filled('end_date')) {
            $q->whereBetween('query_time', [
                $request->query('start_date') . ' 00:00:00',
                $request->query('end_date')   . ' 23:59:59',
            ]);
        }

        if ($search = trim((string) $request->query('search', ''))) {
            $like = '%' . mb_strtolower($search) . '%';
            $cols = [
                'opp_code', 'unique_query_id', 'query_type', 'platform',
                'source_account', 'sender_name', 'sender_mobile',
                'sender_mobile_alt', 'sender_email', 'sender_email_alt',
                'sender_company', 'sender_address', 'sender_city',
                'sender_state', 'sender_pincode', 'sender_country_iso',
                'sender_country_name', 'query_product_name', 'query_mcat_name',
                'query_message', 'remark', 'whatsapp_status',
            ];
            $q->where(function ($w) use ($cols, $like, $search) {
                foreach ($cols as $col) {
                    $w->orWhereRaw('LOWER(' . $col . ') LIKE ?', [$like]);
                }
                $w->orWhereHas('salesperson', function ($s) use ($like) {
                    $s->whereRaw('LOWER(name) LIKE ?', [$like])
                      ->orWhereRaw('LOWER(email) LIKE ?', [$like])
                      ->orWhereRaw('LOWER(designation) LIKE ?', [$like]);
                })
                // Salesperson's designation / primary role (shown under the name in Assigned To).
                ->orWhereExists(fn ($e) => $e->selectRaw('1')->from('employees')
                    ->whereColumn('employees.user_id', 'leads.salesperson_id')
                    ->where(fn ($r) => $r
                        ->whereExists(fn ($d) => $d->selectRaw('1')->from('master_designations')
                            ->whereColumn('master_designations.id', 'employees.designation_id')
                            ->whereRaw('LOWER(master_designations.name) LIKE ?', [$like]))
                        ->orWhereExists(fn ($d) => $d->selectRaw('1')->from('master_roles')
                            ->whereColumn('master_roles.id', 'employees.primary_role_id')
                            ->whereRaw('LOWER(master_roles.name) LIKE ?', [$like]))))
                ->orWhereHas('customer', function ($c) use ($like) {
                    $c->whereRaw('LOWER(company_name) LIKE ?', [$like])
                      ->orWhereRaw('LOWER(legal_name) LIKE ?', [$like])
                      ->orWhereRaw('LOWER(customer_code) LIKE ?', [$like])
                      ->orWhereRaw('LOWER(primary_email) LIKE ?', [$like]);
                })
                ->orWhereHas('customer.primaryAddress', fn ($a) => $a->whereRaw('LOWER(country) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(city) LIKE ?', [$like]))
                ->orWhereExists(fn ($e) => $e->selectRaw('1')->from('proforma_invoices')
                    ->whereColumn('proforma_invoices.opp_id', 'leads.id')
                    ->where('proforma_invoices.status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)
                    ->whereRaw('LOWER(proforma_invoices.code) LIKE ?', [$like]))
                ->orWhereExists(fn ($e) => $e->selectRaw('1')->from('shipment_orders')
                    ->whereColumn('shipment_orders.lead_id', 'leads.id')
                    ->whereRaw('LOWER(shipment_orders.shipment_code) LIKE ?', [$like]));

                $dateExpr = 'COALESCE(leads.query_time, leads.created_at)';
                $driver = $w->getConnection()->getDriverName();
                [$display, $iso] = match ($driver) {
                    'pgsql'  => ["LOWER(TO_CHAR($dateExpr, 'DD-Mon-YYYY'))", "TO_CHAR($dateExpr, 'YYYY-MM-DD')"],
                    'mysql', 'mariadb' => ["LOWER(DATE_FORMAT($dateExpr, '%d-%b-%Y'))", "DATE_FORMAT($dateExpr, '%Y-%m-%d')"],
                    default  => [null, "strftime('%Y-%m-%d', $dateExpr)"],
                };
                if ($display) $w->orWhereRaw("$display LIKE ?", [$like]);
                $isoNeedle = preg_match('#^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$#', $search, $m)
                    ? sprintf('%04d-%02d-%02d', $m[3], $m[2], $m[1])
                    : (preg_match('#^\d{4}-\d{2}(-\d{2})?$#', $search) ? $search : null);
                if ($isoNeedle) $w->orWhereRaw("$iso LIKE ?", [$isoNeedle . '%']);

                if (ctype_digit($search)) {
                    $w->orWhere('product_quantity', (int) $search);
                }

                // Lead type as shown in the list (Buy Lead, Direct Enquiry, ...), not only its code.
                $needle = mb_strtolower($search);
                $typeCodes = [];
                foreach (self::LEAD_TYPE_LABELS as $code => $label) {
                    if (str_contains(mb_strtolower($label), $needle)) $typeCodes[] = $code;
                }
                if ($typeCodes) $w->orWhereIn(DB::raw('UPPER(query_type)'), $typeCodes);

                // "Unassigned" is shown for leads with no salesperson.
                if (str_contains('unassigned', $needle)) $w->orWhereNull('salesperson_id');
            });
        }
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }
        SalesModuleAccess::authorize($user, 'can_add', SalesModuleAccess::WORKPLACE);

        $data = $request->validate([
            'sender_name'         => 'required|string|max:255',
            'sender_mobile'       => 'nullable|string|max:32',
            'sender_email'        => 'nullable|email|max:255',
            'sender_company'      => 'nullable|string|max:255',
            'sender_address'      => 'nullable|string|max:1000',
            'sender_city'         => 'nullable|string|max:128',
            'sender_state'        => 'nullable|string|max:128',
            'sender_country_iso'  => 'nullable|string|max:8',
            'sender_country_name' => 'nullable|string|max:128',
            'sender_pincode'      => [
                'nullable', 'string', 'max:32',
                PostalCode::rule(fn () => $request->input('sender_country_name')),
            ],
            'customer_id'         => 'nullable|integer|exists:customers,id',
            'consignee_id'        => 'nullable|integer|exists:consignees,id',
            'query_message'       => 'nullable|string|max:10000',
            'product_quantity'    => 'nullable|string|max:64',
            'query_product_name'  => 'nullable|string|max:255',
        ]);
        if (!empty($data['sender_email'])) $data['sender_email'] = mb_strtolower(trim($data['sender_email']));
        $this->assertPartiesInClient((int) $user->client_id, $data);

        if (empty($data['sender_country_iso']) && !empty($data['sender_country_name'])) {
            $iso = \App\Models\Masters\Countries::query()
                ->whereRaw('LOWER(name) = ?', [strtolower(trim($data['sender_country_name']))])
                ->value('iso_code');
            if ($iso) {
                $data['sender_country_iso'] = strtoupper($iso);
            }
        }

        $lead = DB::transaction(function () use ($data, $user) {
            \App\Models\Customer::markMappedToLead(
                isset($data['customer_id']) ? (int) $data['customer_id'] : null,
            );

            return Lead::create(array_merge($data, [
                'client_id'       => $user->client_id,
                'branch_id'       => $user->branch_id,
                'salesperson_id'  => (($user->user_type ?? null) === 'super_admin') ? null : $user->id,
                'opp_code'        => $this->nextOppCode($user->client_id, $user->branch_id),
                'unique_query_id' => (string) mt_rand(100000000, 999999999),
                'platform'        => 'Offline',
                'query_type'      => 'Manual',
                'query_time'      => now(),
                'lead_stage_id'   => 1,
                'qualified'       => true,
                'disqualified'    => false,
                'key_opportunity' => false,
                'has_whatsapp'    => false,
                'whatsapp_status' => 'pending',
                'created_by'      => $user->id,
            ]));
        });

        $lead->load(['salesperson:id,name', 'customer:id,company_name,customer_code']);

        \App\Support\LeadActivity::log(
            $user,
            $lead,
            \App\Support\LeadActivity::ACTION_GENERATED,
            'Lead generated (' . ($lead->query_type ?: 'Manual') . ' · ' . ($lead->platform ?: 'Offline') . ')',
            null,
            [
                'opp_code'         => $lead->opp_code,
                'salesperson_id'   => $lead->salesperson_id ? (int) $lead->salesperson_id : null,
                'salesperson_name' => $lead->salesperson?->name,
            ],
        );

        return response()->json(['status' => true, 'data' => $lead], 201);
    }

    public function show(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $q = Lead::with([
            'salesperson' => fn ($r) => $r->withTrashed(),
            'customer'  => fn ($r) => $r->withTrashed()->with([
                'primaryAddress' => fn ($a) => $a->select('id', 'customer_id', 'cp_contact', 'country'),
            ]),
            'consignee' => fn ($r) => $r->withTrashed(),
            'ackReason',
            'taskManager',
            'acknowledgements',
        ]);
        $this->applyScope($q, $user, null, true);
        $lead = $q->findOrFail($id);

        $lead->setAttribute('read_only', \App\Support\SalesVisibility::isReadOnlyLead(
            $user,
            $lead->salesperson_id ? (int) $lead->salesperson_id : null,
        ));

        $lead->setAttribute('customer_removed', isset($this->customerRemovedLeadIds([$lead])[(int) $lead->id]));

        $lead->setAttribute('whatsapp_screenshot_url', file_url($lead->whatsapp_screenshot));

        $lead->setAttribute('downstream_work', $this->downstreamWork($lead));

        if ($lead->taskManager) {
            $lead->taskManager->setAttribute('attachment_url', file_url($lead->taskManager->attachment));
        }

        $piSignedAt = \App\Models\ClmSignatureRequest::query()
            ->where('lead_id', $lead->id)
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->where('status', 'completed')
            ->orderByDesc('completed_at')
            ->value('completed_at');
        $lead->setAttribute('pi_signed_at', $piSignedAt ? \Illuminate\Support\Carbon::parse($piSignedAt)->toIso8601String() : null);

        $piSentRow = \App\Models\ClmSignatureRequest::query()
            ->where('lead_id', $lead->id)
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->whereIn('status', ['inprogress', 'completed'])
            ->orderBy('created_at')
            ->first();
        $piSentAt = $piSentRow
            ? ($piSentRow->created_at ?? $piSentRow->updated_at ?? $lead->updated_at)
            : null;
        $lead->setAttribute('pi_sent_for_signature_at', $piSentAt ? \Illuminate\Support\Carbon::parse($piSentAt)->toIso8601String() : null);

        $oppDate = $lead->query_time ?? $lead->created_at;
        $lead->setAttribute('opportunity_date_iso', $oppDate ? \Illuminate\Support\Carbon::parse($oppDate)->toIso8601String() : null);

        $piSentAt = \App\Models\ClmSignatureRequest::query()
            ->where('lead_id', $lead->id)
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->orderByDesc('created_at')
            ->value('created_at');
        if (!$piSentAt) {
            $pi = \App\Models\ProformaInvoice::where('client_id', $lead->client_id)
                ->where('opp_id', $lead->id)
                ->where('status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)
                ->orderByDesc('id')
                ->first(['id', 'emailed_at', 'created_at']);
            $piSentAt = $pi?->emailed_at ?? $pi?->created_at;
        }
        $lead->setAttribute('pi_sent_at', $piSentAt ? \Illuminate\Support\Carbon::parse($piSentAt)->toIso8601String() : null);

        $lead->setAttribute('locked_currency', LeadProduct::where('lead_id', $lead->id)
            ->whereNotNull('currency')
            ->value('currency'));

        $lead->setAttribute('badge_counts', $this->badgeCounts($lead, $user));

        $lead->setAttribute('won_by_name', $lead->won_by
            ? User::withTrashed()->whereKey($lead->won_by)->value('name')
            : null);

        return response()->json(['status' => true, 'data' => $lead]);
    }

    private function currencyCustomerMismatchResponse(int $clientId, ?string $currency, ?int $customerId): ?\Illuminate\Http\JsonResponse
    {
        if (!$currency || !$customerId) return null;
        $customer = Customer::where('client_id', $clientId)
            ->with('primaryAddress:id,customer_id,country')
            ->find($customerId);
        if (!$customer) return null;
        $country = mb_strtolower(trim((string) optional($customer->primaryAddress)->country));
        $isIndia = in_array($country, ['india', 'in', 'ind'], true);
        $isInr   = strtoupper(trim($currency)) === 'INR';
        if ($isInr && !$isIndia) {
            return response()->json([
                'status'  => false,
                'message' => "This opportunity's products are priced in INR (a domestic sale), so only a domestic (Indian) customer can be mapped. Map an Indian customer, or remove the INR products first.",
            ], 422);
        }
        if (!$isInr && $isIndia) {
            return response()->json([
                'status'  => false,
                'message' => "This opportunity's products are priced in {$currency} (an export sale), so only an international (non-Indian) customer can be mapped. Map a foreign customer, or change the products' currency first.",
            ], 422);
        }
        return null;
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);
        $lead = $this->findLeadForWrite($user, $id, 'edit it');

        $data = $request->validate([
            'sender_name'        => 'sometimes|required|string|max:255',
            'sender_mobile'      => 'nullable|string|max:32',
            'sender_email'       => 'nullable|email|max:255',
            'sender_company'     => 'nullable|string|max:255',
            'sender_address'     => 'nullable|string|max:1000',
            'sender_city'        => 'nullable|string|max:128',
            'sender_state'       => 'nullable|string|max:128',
            'sender_pincode'     => [
                'nullable', 'string', 'max:32',
                PostalCode::rule(fn () => $request->input('sender_country_name')),
            ],
            'sender_country_iso' => 'nullable|string|max:8',
            'qualified'          => 'nullable|boolean',
            'disqualified'       => 'nullable|boolean',
            'lead_stage_id'      => 'nullable|integer|between:1,6',
            'salesperson_id'     => ['nullable', 'integer', \Illuminate\Validation\Rule::exists('users', 'id')->whereNull('deleted_at')],
            'key_opportunity'    => 'nullable|boolean',
            'remark'             => 'nullable|string|max:5000',
            'price'              => 'nullable|string|max:64',
            'lead_ack_reason_id' => ['nullable', 'integer', \Illuminate\Validation\Rule::exists('lead_ack_reasons', 'id')->where(fn ($w) => $w->where('status', 'active'))],
            'customer_id'        => 'nullable|integer|exists:customers,id',
            'consignee_id'       => 'nullable|integer|exists:consignees,id',
            'has_whatsapp'       => 'nullable|boolean',
            'whatsapp_status'    => 'nullable|string|in:connected,pending,not_connected,opted_out',
            'whatsapp_reason'    => 'nullable|string|max:1000',
        ]);
        if (!empty($data['sender_email'])) $data['sender_email'] = mb_strtolower(trim($data['sender_email']));

        if (!empty($data['qualified']) && !empty($data['disqualified'])) {
            return response()->json([
                'status'  => false,
                'message' => 'A lead cannot be both Qualified and Disqualified at the same time.',
            ], 422);
        }

        $before = $lead->only(['customer_id', 'consignee_id', 'key_opportunity', 'lead_stage_id', 'remark', 'whatsapp_status']);
        $wasDisqualified = (bool) $lead->disqualified;
        $oldCustomerId = $lead->customer_id ? (int) $lead->customer_id : null;

        /* Customer removed or changed: only while no quotation / PI exists and the PI is not out for signature. */
        $customerChanging = array_key_exists('customer_id', $data)
            && (($data['customer_id'] ? (int) $data['customer_id'] : null) !== $oldCustomerId);
        if ($customerChanging && $oldCustomerId) {
            if ($block = $this->customerLockedResponse($lead)) return $block;
        }
        if ($customerChanging && (!array_key_exists('consignee_id', $data)
            || (int) ($data['consignee_id'] ?? 0) === (int) ($lead->consignee_id ?? 0))) {
            $data['consignee_id'] = null;
        }

        $partyCheck = $data;
        if (!$customerChanging && array_key_exists('consignee_id', $partyCheck)
            && (int) ($partyCheck['consignee_id'] ?? 0) === (int) ($lead->consignee_id ?? 0)) {
            unset($partyCheck['consignee_id']);
        }
        if (!$customerChanging) unset($partyCheck['customer_id']);
        if (array_key_exists('salesperson_id', $partyCheck) && (int) ($partyCheck['salesperson_id'] ?? 0) === (int) ($lead->salesperson_id ?? 0)) {
            unset($partyCheck['salesperson_id']);
        }
        $this->assertPartiesInClient((int) $lead->client_id, $partyCheck, $customerChanging ? null : $oldCustomerId);

        /* Save & Next only moves forward: re-saving an earlier stage keeps the lead where it is. */
        if (isset($data['lead_stage_id'])) {
            $currentStage = min(6, max(1, (int) ($lead->lead_stage_id ?? 1)));
            if ((int) $data['lead_stage_id'] < $currentStage) {
                unset($data['lead_stage_id']);
            }
        }

        $losesQualification = (array_key_exists('disqualified', $data) && !empty($data['disqualified']) && !$lead->disqualified)
            || (array_key_exists('qualified', $data) && empty($data['qualified']) && $lead->qualified);
        if ($losesQualification) {
            $blocked = $this->blockUnqualifyWithWork(
                $lead,
                !empty($data['disqualified']) ? 'Disqualified' : 'not Qualified',
            );
            if ($blocked) return $blocked;
        }

        if (isset($data['lead_stage_id'])
            && (int) $data['lead_stage_id'] === 6
            && (int) ($lead->lead_stage_id ?? 0) < 6
        ) {
            $pi = \App\Models\ProformaInvoice::where('client_id', $user->client_id)
                ->where('opp_id', $lead->id)
                ->where('status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)
                ->orderByDesc('id')
                ->first();
            if (!$pi) {
                return response()->json([
                    'status'  => false,
                    'message' => 'Create a Proforma Invoice on this opportunity before moving to Victory (Stage 6).',
                ], 422);
            }
            if (!\App\Models\ClmSignatureRequest::hasSentForDoc(
                $user->client_id,
                \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE,
                $pi->id,
            )) {
                return response()->json([
                    'status'  => false,
                    'message' => "Send the Proforma Invoice {$pi->code} for signature before moving to Victory (Stage 6).",
                ], 422);
            }
        }

        if (isset($data['lead_stage_id']) && (int) $data['lead_stage_id'] === 6 && $lead->won_at === null) {
            $data['won_at'] = now();
            $data['won_by'] = $user->id;
        }
        if (isset($data['lead_stage_id']) && (int) $data['lead_stage_id'] < 6 && $lead->won_at !== null) {
            $data['won_at'] = null;
            $data['won_by'] = null;
        }

        if (array_key_exists('consignee_id', $data) && $data['consignee_id']) {
            $leadProductIds = LeadProduct::where('lead_id', $lead->id)
                ->pluck('product_id')
                ->all();
            if ($block = $this->segmentPartyBlockResponse(
                (int) $user->client_id,
                $leadProductIds,
                (int) $data['consignee_id'],
                array_key_exists('customer_id', $data) ? ($data['customer_id'] ? (int) $data['customer_id'] : null) : $lead->customer_id,
            )) {
                return $block;
            }
        }

        if (array_key_exists('customer_id', $data) && $data['customer_id']) {
            $leadProductIds = LeadProduct::where('lead_id', $lead->id)
                ->pluck('product_id')
                ->all();
            if ($block = $this->segmentCustomerProductMismatchResponse(
                (int) $user->client_id,
                $leadProductIds,
                (int) $data['customer_id'],
            )) {
                return $block;
            }
            $leadCurrency = LeadProduct::where('lead_id', $lead->id)
                ->whereNotNull('currency')
                ->value('currency');
            if ($block = $this->currencyCustomerMismatchResponse(
                (int) $user->client_id,
                $leadCurrency,
                (int) $data['customer_id'],
            )) {
                return $block;
            }
        }

        $prevSalesId = $lead->salesperson_id ? (int) $lead->salesperson_id : null;

        if (array_key_exists('salesperson_id', $data)) {
            $incomingSalesId = $data['salesperson_id'] ? (int) $data['salesperson_id'] : null;
            if ($incomingSalesId !== $prevSalesId) {
                $piOut = \App\Models\ClmSignatureRequest::query()
                    ->where('lead_id', $lead->id)
                    ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
                    ->whereIn('status', ['inprogress', 'completed'])
                    ->exists();
                if ($piOut) {
                    return response()->json([
                        'message' => 'The Proforma Invoice has been sent for signature, so this opportunity cannot be reassigned. Recall the PI first if the owner has to change.',
                        'errors'  => ['salesperson_id' => ['Owner is fixed once the PI is sent for signature.']],
                    ], 422);
                }
                if ($incomingSalesId !== null && ($block = $this->salespersonNotAllowedResponse($user, $incomingSalesId))) {
                    return $block;
                }
            }
        }

        $lead->update($data);
        $this->logLeadChanges($user, $lead, $before, $data);

        if (!empty($data['won_by'])) {
            \App\Support\SalesActivity::log($user, 'won', ['lead' => $lead, 'detail' => 'Deal won (Victory)',
                'source_key' => "lead:{$lead->id}:won:" . \App\Support\SalesActivity::ts($lead->won_at)]);
        }
        // Disqualified from the opportunity form (no acknowledgement row): Disqualified + Lead closed.
        if (!$wasDisqualified && !empty($data['disqualified'])) {
            $reason = !empty($data['lead_ack_reason_id']) ? LeadAckReason::whereKey($data['lead_ack_reason_id'])->value('reason') : null;
            $t = now()->timestamp;
            \App\Support\SalesActivity::log($user, 'disq', ['lead' => $lead, 'detail' => 'Disqualified' . ($reason ? ": {$reason}" : ''),
                'source_key' => "lead:{$lead->id}:disq:{$t}"]);
            \App\Support\SalesActivity::log($user, 'lost', ['lead' => $lead, 'detail' => 'Closed as lost' . ($reason ? ": {$reason}" : ''),
                'source_key' => "lead:{$lead->id}:lost:{$t}"]);
        }

        if (!empty($data['customer_id'])) {
            \App\Models\Customer::markMappedToLead((int) $data['customer_id']);
        }

        if (array_key_exists('salesperson_id', $data)) {
            $newSalesId = $data['salesperson_id'] ? (int) $data['salesperson_id'] : null;
            if ($newSalesId !== $prevSalesId && $newSalesId !== null) {
                $names = \App\Models\User::query()
                    ->whereIn('id', array_filter([$prevSalesId, $newSalesId]))
                    ->pluck('name', 'id');
                $newName  = $names[$newSalesId] ?? ('User #' . $newSalesId);
                $prevName = $prevSalesId ? ($names[$prevSalesId] ?? ('User #' . $prevSalesId)) : null;

                \App\Support\LeadActivity::log(
                    $user,
                    $lead,
                    $prevSalesId ? \App\Support\LeadActivity::ACTION_REASSIGNED : \App\Support\LeadActivity::ACTION_ASSIGNED,
                    $prevSalesId ? "Reassigned from {$prevName} to {$newName}" : "Assigned to {$newName}",
                    $prevSalesId ? ['salesperson_id' => $prevSalesId, 'salesperson_name' => $prevName] : null,
                    ['salesperson_id' => $newSalesId, 'salesperson_name' => $newName],
                );
            }
        }

        return response()->json(['status' => true, 'data' => $lead->fresh(['salesperson:id,name'])]);
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        SalesModuleAccess::authorize($user, 'can_delete', SalesModuleAccess::WORKPLACE);
        $lead = $this->findLeadForWrite($user, $id, 'delete it');
        $lead->delete();

        return response()->json(['status' => true, 'message' => 'Lead deleted']);
    }

    public function syncFromCrm(Request $request, IndiaMartLeadSyncService $service)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $gateError = $this->checkSyncTenantGate($user);
        if ($gateError) {
            return response()->json(['status' => false, 'message' => $gateError], 403);
        }

        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }
        $client = $user->client;
        if (!$client) {
            return response()->json(['status' => false, 'message' => 'Client not loaded'], 422);
        }

        $result = $service->syncForClient($client, $user);

        return response()->json(array_merge(['status' => true], $result));
    }

    public function syncConfig(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $keys    = (array) config('lead_sync.indiamart.keys', []);
        $enabled = $this->checkSyncTenantGate($user) === null && !empty($keys);

        return response()->json([
            'enabled' => $enabled,
            'labels'  => array_column($keys, 'label'),
        ]);
    }

    public function assign(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE, SalesModuleAccess::DISTRIBUTION);

        $data = $request->validate([
            'lead_ids'        => 'required_without:start_date|array|min:1',
            'lead_ids.*'      => 'integer',
            'account'         => 'nullable|string|max:128',
            'start_date'      => 'required_without:lead_ids|nullable|date_format:Y-m-d',
            'end_date'        => 'required_with:start_date|nullable|date_format:Y-m-d|after_or_equal:start_date',
            'salesperson_id'  => 'required|integer|exists:users,id',
        ]);

        if ($block = $this->salespersonNotAllowedResponse($user, (int) $data['salesperson_id'])) {
            return $block;
        }

        /* Leads the user can see: the picked ids, or every lead of the account in the date range. */
        $q = Lead::query();
        $this->applyScope($q, $user, null, true);
        if (!empty($data['lead_ids'])) {
            $q->whereIn('id', $data['lead_ids']);
        } else {
            $q->whereBetween('query_time', [$data['start_date'] . ' 00:00:00', $data['end_date'] . ' 23:59:59']);
            if (!empty($data['account'])) $q->where('platform', $data['account']);
        }
        $leads = $q->get(['id', 'client_id', 'branch_id', 'salesperson_id', 'opp_code', 'platform', 'query_type']);

        $writable = Lead::query()->whereIn('id', $leads->pluck('id'));
        $this->applyScope($writable, $user);
        $writableIds = $writable->pluck('id')->map(fn ($v) => (int) $v)->flip();

        $shipped = \App\Models\ShipmentOrder::query()
            ->whereIn('lead_id', $leads->pluck('id'))
            ->pluck('lead_id')->map(fn ($v) => (int) $v)->flip();
        $piOut = \App\Models\ClmSignatureRequest::query()
            ->whereIn('lead_id', $leads->pluck('id'))
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->whereIn('status', ['inprogress', 'completed'])
            ->pluck('lead_id')->map(fn ($v) => (int) $v)->flip();

        $targetId   = (int) $data['salesperson_id'];
        $targetName = \App\Models\User::query()->whereKey($targetId)->value('name') ?: ('User #' . $targetId);

        $prevIds   = $leads->pluck('salesperson_id')->filter()->map(fn ($v) => (int) $v)->unique()->all();
        $prevNames = !empty($prevIds)
            ? \App\Models\User::query()->whereIn('id', $prevIds)->pluck('name', 'id')->all()
            : [];

        $newCount      = 0;
        $reassignCount = 0;
        $touchedIds    = [];
        $activity      = [];
        $skipped       = [];

        if (!empty($data['lead_ids'])) {
            $found = $leads->pluck('id')->map(fn ($v) => (int) $v)->flip();
            foreach (array_unique(array_map('intval', $data['lead_ids'])) as $lid) {
                if (!$found->has($lid)) {
                    $skipped[] = ['lead_id' => $lid, 'opp_code' => null, 'reason' => 'Not found, or outside your access.'];
                }
            }
        }

        foreach ($leads as $lead) {
            $lid    = (int) $lead->id;
            $code   = $lead->opp_code ?: ('OPP-' . $lid);
            $prevId = $lead->salesperson_id ? (int) $lead->salesperson_id : null;

            if ($prevId === $targetId) continue;
            $reason = match (true) {
                !$writableIds->has($lid) => 'View-only for you: it is assigned to another user.',
                $shipped->has($lid)      => 'It already has a shipment, so the owner can no longer change.',
                $piOut->has($lid)        => 'Its Proforma Invoice is sent for signature, so the owner is fixed.',
                default                  => null,
            };
            if ($reason) {
                $skipped[] = ['lead_id' => $lid, 'opp_code' => $code, 'reason' => $reason];
                continue;
            }

            if ($prevId) {
                $reassignCount++;
                $activity[] = [$lead, LeadActivity::ACTION_REASSIGNED, $prevId];
            } else {
                $newCount++;
                $activity[] = [$lead, LeadActivity::ACTION_ASSIGNED, null];
            }
            $touchedIds[] = $lid;
        }

        if (!empty($touchedIds)) {
            DB::transaction(function () use ($touchedIds, $targetId) {
                foreach (array_chunk($touchedIds, 1000) as $chunk) {
                    Lead::whereIn('id', $chunk)->update(['salesperson_id' => $targetId]);
                }
            });

            foreach ($activity as [$lead, $action, $prevId]) {
                $prevName = $prevId ? ($prevNames[$prevId] ?? ('User #' . $prevId)) : null;
                LeadActivity::log(
                    $user,
                    $lead,
                    $action,
                    $prevId ? "Reassigned from {$prevName} to {$targetName}" : "Assigned to {$targetName}",
                    $prevId ? ['salesperson_id' => $prevId, 'salesperson_name' => $prevName] : null,
                    ['salesperson_id' => $targetId, 'salesperson_name' => $targetName],
                );
            }
        }

        $assigned = $newCount + $reassignCount;
        $blocked  = array_values(array_filter($skipped, fn ($r) => $r['opp_code'] !== null));
        if ($assigned === 0 && $blocked) {
            return response()->json([
                'status'  => false,
                'message' => count($blocked) === 1
                    ? "{$blocked[0]['opp_code']}: {$blocked[0]['reason']}"
                    : 'None of the selected leads could be assigned. See the skipped list.',
                'skipped' => $skipped,
            ], 422);
        }

        return response()->json([
            'status'           => true,
            'message'          => $skipped ? "{$assigned} lead(s) assigned, " . count($skipped) . ' skipped' : 'Leads assigned',
            'new_assigned'     => $newCount,
            'reassigned'       => $reassignCount,
            'skipped_no_scope' => count(array_filter($skipped, fn ($r) => $r['opp_code'] === null)),
            'skipped'          => $skipped,
        ]);
    }

    public function activity(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $q = Lead::query()->whereKey($id)->with([
            'salesperson' => fn ($r) => $r->select('id', 'name')->withTrashed(),
            'customer'    => fn ($r) => $r->select('id', 'company_name', 'customer_code')->withTrashed(),
            'consignee'   => fn ($r) => $r->select('id', 'company_name')->withTrashed(),
        ]);
        $this->applyScope($q, $user, null, true);
        $lead = $q->first();

        if (!$lead) {
            return response()->json([
                'status'  => false,
                'message' => 'Opportunity not found, or it is outside your access.',
            ], 404);
        }

        $stage = min(6, max(1, (int) ($lead->lead_stage_id ?? 1)));
        $oppDate = $lead->query_time ?? $lead->created_at;
        return response()->json([
            'status'   => true,
            'opp_code' => $lead->opp_code,
            'lead'     => [
                'id'               => $lead->id,
                'opp_code'         => $lead->opp_code,
                'unique_query_id'  => $lead->unique_query_id,
                'opportunity_date' => $oppDate ? \Illuminate\Support\Carbon::parse($oppDate)->toIso8601String() : null,
                'platform'         => $lead->platform,
                'query_type'       => $lead->query_type,
                'sender_name'      => $lead->sender_name,
                'sender_company'   => $lead->sender_company,
                'sender_email'     => $lead->sender_email,
                'sender_mobile'    => $lead->sender_mobile,
                'customer'         => $lead->customer ? ['id' => $lead->customer->id, 'name' => $lead->customer->company_name, 'code' => $lead->customer->customer_code] : null,
                'consignee'        => $lead->consignee ? ['id' => $lead->consignee->id, 'name' => $lead->consignee->company_name] : null,
                'salesperson'      => $lead->salesperson ? ['id' => $lead->salesperson->id, 'name' => $lead->salesperson->name] : null,
                'stage'            => $stage,
                'stage_label'      => self::STAGE_LABELS[$stage],
                'qualified'        => (bool) $lead->qualified,
                'disqualified'     => (bool) $lead->disqualified,
                'key_opportunity'  => (bool) $lead->key_opportunity,
                'won_at'           => $lead->won_at ? \Illuminate\Support\Carbon::parse($lead->won_at)->toIso8601String() : null,
            ],
            'data'     => $this->activityWithMilestones($lead),
        ]);
    }

    /**
     * The activity feed plus the deal milestones kept outside it: PI sent for signature, PI signed
     * (from the PI's signature requests) and Deal won (won_at). Newest first, like the feed.
     */
    private function activityWithMilestones(Lead $lead): array
    {
        $feed = LeadActivity::feed((int) $lead->id);
        $extra = [];
        $item = fn (string $key, string $action, string $text, $at, ?int $actorId = null, ?string $actor = null) => [
            'id' => $key, 'action' => $action, 'description' => $text, 'actor' => $actor, 'actor_id' => $actorId,
            'platform' => $lead->platform, 'source' => 'milestone', 'old' => null,
            'new' => ['salesperson_id' => null, 'salesperson_name' => null, 'opp_code' => $lead->opp_code],
            'at' => $at ? \Illuminate\Support\Carbon::parse($at)->toIso8601String() : null,
        ];

        $sigs = \App\Models\ClmSignatureRequest::query()
            ->where('lead_id', $lead->id)
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->with('creator:id,name')
            ->orderBy('created_at')
            ->get(['id', 'request_name', 'document_names', 'status', 'created_at', 'completed_at', 'created_by']);
        foreach ($sigs as $s) {
            $doc = $s->request_name ?: 'Proforma Invoice';
            $extra[] = $item("pi_sent_{$s->id}", LeadActivity::ACTION_PI_SENT_FOR_SIGNATURE, "PI sent for signature ({$doc})",
                $s->created_at, $s->created_by ? (int) $s->created_by : null, $s->creator?->name);
            if ($s->status === 'completed' && $s->completed_at) {
                $extra[] = $item("pi_signed_{$s->id}", LeadActivity::ACTION_PI_SIGNED, "PI signed ({$doc})", $s->completed_at);
            }
        }
        if ($lead->won_at) {
            // The person who moved it to Victory; older leads (before won_by) fall back to the owner.
            $closer = $lead->won_by ? User::withTrashed()->find($lead->won_by, ['id', 'name']) : null;
            $extra[] = $item("deal_won_{$lead->id}", LeadActivity::ACTION_DEAL_WON, 'Deal won (Victory)', $lead->won_at,
                $closer?->id ?? $lead->salesperson?->id, $closer?->name ?? $lead->salesperson?->name);
        }
        if (!$extra) return $feed;

        $all = array_merge($feed, $extra);
        usort($all, fn ($a, $b) => strcmp((string) $b['at'], (string) $a['at']));
        return $all;
    }

    public function convertToQualified(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'lead_ids'   => 'required|array|min:1',
            'lead_ids.*' => 'integer',
        ]);

        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);

        $q = Lead::query()->whereIn('id', $data['lead_ids']);
        $this->applyScope($q, $user);
        $leads = (clone $q)->where(fn ($w) => $w->where('qualified', false)->orWhere('disqualified', true))
            ->get(['id', 'client_id', 'branch_id', 'opp_code', 'platform', 'query_type', 'sender_company', 'sender_name', 'sender_country_name']);

        $touched = $q->update([
            'qualified'    => true,
            'disqualified' => false,
            'lead_ack_reason_id' => null,
        ]);
        LeadActivity::logMany($user, $leads, LeadActivity::ACTION_CONVERTED_QUALIFIED, fn () => 'Converted to Qualified');

        return response()->json([
            'status'    => true,
            'message'   => "$touched lead(s) converted to Qualified",
            'converted' => $touched,
        ]);
    }

    public function storeTaskManager(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);
        $lead = $this->findLeadForWrite($user, $leadId, 'add tasks to it');

        $data = $request->validate([
            'name'        => ['required', 'string', 'max:150', "regex:/^[A-Za-z][A-Za-z .'\-]*$/"],
            'mobile_no'   => ['nullable', 'string', 'regex:/^\d{6,15}$/'],
            'email'       => [
                'nullable',
                'email:rfc',
                'max:191',
                'regex:/^[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/',
                'not_regex:/\.\./',
            ],
            'order_value' => 'nullable|numeric|min:0',
            'order_value_currency' => ['nullable', 'string', 'size:3', 'alpha'],
            'buying_plan_option'   => ['nullable', 'string', \Illuminate\Validation\Rule::in(self::BUYING_PLAN_OPTIONS)],
            'buying_plan' => ['nullable', 'date_format:Y-m-d', 'required_if:buying_plan_option,' . self::BUYING_PLAN_CUSTOM],
            'attachment'  => 'nullable|file|mimes:jpg,jpeg,png,webp,pdf,doc,docx,xls,xlsx|max:10240',
            'remove_attachment' => 'nullable|boolean',
        ], [
            'attachment.max'   => 'Attachment cannot be larger than 10 MB',
            'attachment.mimes' => 'Attachment must be an image, PDF, Word or Excel file',
            'buying_plan.required_if' => 'Pick the date for a custom buying plan',
            'mobile_no.regex' => 'Mobile number must be 6–15 digits',
            'name.regex'      => 'Name can contain only letters, spaces, dots, hyphens and apostrophes',
            'email.regex'     => 'Please enter a valid email address',
            'email.not_regex' => 'Please enter a valid email address',
        ]);

        $existing = LeadTaskManager::where('client_id', $user->client_id)
            ->where('lead_id', $lead->id)
            ->first();

        $attachmentPath = $existing?->attachment;
        $attachmentName = $existing?->attachment_original;
        $attachmentSize = $existing?->attachment_size;
        $dropOld = $request->hasFile('attachment') || !empty($data['remove_attachment']);
        if ($dropOld && $existing?->attachment) {
            if (Storage::disk('public')->exists($existing->attachment)) {
                Storage::disk('public')->delete($existing->attachment);
            }
            $attachmentPath = $attachmentName = $attachmentSize = null;
        }
        if ($request->hasFile('attachment')) {
            $file           = $request->file('attachment');
            $attachmentName = $file->getClientOriginalName();
            $attachmentSize = (int) $file->getSize();
            $attachmentPath = $file->store(
                "leads/task-manager/{$user->client_id}",
                'public',
            );
        }

        /* A preset buying plan ("More than 6 months", "Not decided yet") has no date; Custom Date keeps one. */
        $planOption = $data['buying_plan_option'] ?? null;
        if ($planOption === null && !empty($data['buying_plan'])) $planOption = self::BUYING_PLAN_CUSTOM;
        $planDate = $planOption === self::BUYING_PLAN_CUSTOM ? ($data['buying_plan'] ?? null) : null;

        $payload = [
            'client_id'           => $user->client_id,
            'lead_id'             => $lead->id,
            'name'                => $data['name'],
            'mobile_no'           => $data['mobile_no'] ?? null,
            'email'               => isset($data['email']) ? mb_strtolower(trim($data['email'])) : null,
            'order_value'         => $data['order_value'] ?? null,
            'order_value_currency'=> isset($data['order_value_currency']) ? strtoupper($data['order_value_currency']) : null,
            'buying_plan'         => $planDate,
            'buying_plan_option'  => $planOption,
            'attachment'          => $attachmentPath,
            'attachment_original' => $attachmentName,
            'attachment_size'     => $attachmentSize,
            'updated_by'          => $user->id,
        ];

        $row = $existing
            ? tap($existing)->update($payload)
            : LeadTaskManager::create($payload);

        $fresh = $row->fresh();
        $fresh->setAttribute('attachment_url', file_url($fresh->attachment));

        return response()->json([
            'status'  => true,
            'message' => $existing ? 'Task manager updated' : 'Task manager saved',
            'data'    => $fresh,
        ], $existing ? 200 : 201);
    }

    public function updateWhatsApp(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);
        $lead = $this->findLeadForWrite($user, $leadId, 'change its WhatsApp details');
        $oldWhatsApp = $lead->whatsapp_status;

        $data = $request->validate([
            'whatsapp_status' => 'required|string|in:connected,pending,not_connected,opted_out',
            'whatsapp_reason' => 'nullable|string|min:5|max:250',
            'screenshot'      => 'nullable|file|mimes:jpg,jpeg,png,webp,pdf|max:5120',
        ]);

        $screenshotPath = $lead->whatsapp_screenshot;
        if ($request->hasFile('screenshot')) {
            if ($lead->whatsapp_screenshot && Storage::disk('public')->exists($lead->whatsapp_screenshot)) {
                Storage::disk('public')->delete($lead->whatsapp_screenshot);
            }
            $screenshotPath = $request->file('screenshot')->store(
                "leads/whatsapp/{$user->client_id}",
                'public',
            );
        }

        $lead->update([
            'whatsapp_status'     => $data['whatsapp_status'],
            'whatsapp_reason'     => $data['whatsapp_reason'] ?? null,
            'whatsapp_screenshot' => $screenshotPath,
            'has_whatsapp'        => $data['whatsapp_status'] === 'connected',
        ]);
        if ($oldWhatsApp !== $data['whatsapp_status']) {
            LeadActivity::log($user, $lead, LeadActivity::ACTION_WHATSAPP_CHANGED,
                'WhatsApp status changed from ' . self::whatsAppLabel($oldWhatsApp) . ' to ' . self::whatsAppLabel($data['whatsapp_status'])
                . (!empty($data['whatsapp_reason']) ? ' · ' . $data['whatsapp_reason'] : ''));
        }

        $fresh = $lead->fresh();
        return response()->json([
            'status' => true,
            'data'   => $fresh->only([
                'id', 'has_whatsapp', 'whatsapp_status', 'whatsapp_reason', 'whatsapp_screenshot',
            ]) + ['whatsapp_screenshot_url' => file_url($fresh->whatsapp_screenshot)],
        ]);
    }

    public function listLeadProducts(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $leadQ = Lead::query();
        $this->applyScope($leadQ, $user, null, true);
        $lead = $leadQ->findOrFail($leadId);

        $rows = LeadProduct::with([
                'product:id,product_code,name,status,segment_id',
                'product.segment:id,name,regulatory_status',
            ])
            ->where('lead_id', $lead->id)
            ->orderByDesc('id')
            ->get();

        $procByLeadProduct = ProcurementProduct::query()
            ->whereIn('lead_product_id', $rows->pluck('id'))
            ->orderByDesc('id')
            ->get()
            ->groupBy('lead_product_id')
            ->map(fn ($g) => $g->first()->procurement_id);

        $vendorCountByProduct = \App\Models\ProductVendorMap::query()
            ->whereIn('product_id', $rows->pluck('product_id')->filter()->unique()->values())
            ->selectRaw('product_id, COUNT(*) as c')
            ->groupBy('product_id')
            ->pluck('c', 'product_id');

        $docsByProduct = $this->documentCodesByProduct(
            $lead->id,
            $rows->pluck('product_id')->filter()->unique()->values()->all(),
        );

        $sharedPriceIds = LeadProductSharedPrice::query()
            ->whereIn('lead_product_id', $rows->pluck('id'))
            ->distinct()
            ->pluck('lead_product_id')
            ->flip();

        $mapped = $rows->map(fn ($r) => [
            'id'               => $r->id,
            'product_id'       => $r->product_id,
            'used_in_documents' => array_values($docsByProduct[$r->product_id] ?? []),
            'product_code'     => $r->product?->product_code,
            'product_name'     => $r->product?->name,
            'product_status'   => $r->product?->status,
            'product_category' => $r->product?->segment?->name,
            'currency'         => $r->currency,
            'quantity'         => $r->quantity,
            'target_price'     => $r->target_price,
            'notes'            => $r->notes,
            'sourcing_status'  => $r->sourcing_status,
            'procurement_done' => (bool) $r->procurement_done,
            'procurement_id'   => $procByLeadProduct[$r->id] ?? null,
            'vendor_count'     => (int) ($vendorCountByProduct[$r->product_id] ?? 0),
            'has_shared_price' => $sharedPriceIds->has($r->id),
            'created_at'       => $r->created_at,
        ]);

        return response()->json(['status' => true, 'data' => $mapped]);
    }

    public function updateLeadProductSourcingStatus(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $lead = $this->findLeadForWrite($user, $leadId, 'change its sourcing status');

        $blocked = $this->blockSourcingUnlessQualified($lead);
        if ($blocked) return $blocked;

        $row = LeadProduct::with('product:id,status')
            ->where('lead_id', $lead->id)
            ->findOrFail($mappingId);

        $data = $request->validate([
            'sourcing_status' => 'required|in:required,not_required',
        ]);

        $productStatus = strtolower((string) ($row->product?->status ?? ''));
        if (in_array($productStatus, ['inactive', 'draft'], true)
            && $data['sourcing_status'] !== 'required'
        ) {
            return response()->json([
                'status'  => false,
                'message' => 'Inactive or draft products must be marked Sourcing Required',
            ], 422);
        }

        $row->update([
            'sourcing_status'  => $data['sourcing_status'],
            'procurement_done' => $data['sourcing_status'] === 'required'
                ? $row->procurement_done
                : false,
        ]);

        return response()->json(['status' => true, 'data' => [
            'id'               => $row->id,
            'sourcing_status'  => $row->sourcing_status,
            'procurement_done' => (bool) $row->procurement_done,
        ]]);
    }

    public function markLeadProductSourced(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $lead = $this->findLeadForWrite($user, $leadId, 'mark its products sourced');

        $blocked = $this->blockSourcingUnlessQualified($lead);
        if ($blocked) return $blocked;

        $row = LeadProduct::where('lead_id', $lead->id)->findOrFail($mappingId);

        if ($row->sourcing_status !== 'required') {
            return response()->json([
                'status'  => false,
                'message' => 'Only Sourcing Required products can be marked sourced',
            ], 422);
        }

        if ($row->procurement_done) {
            return response()->json([
                'status'  => false,
                'message' => 'This product is already marked sourced.',
                'data'    => [
                    'id'               => $row->id,
                    'sourcing_status'  => $row->sourcing_status,
                    'procurement_done' => true,
                ],
            ], 409);
        }

        // A P2P RFQ on this opportunity for this product, or an old procurement (PROC) row.
        $hasProcurement = ProcurementProduct::where('lead_product_id', $row->id)->exists();
        $hasRfq = $row->product_id && DB::table('p2p_rfq_items as i')
            ->join('p2p_rfqs as r', 'r.id', '=', 'i.rfq_id')
            ->where('r.client_id', $lead->client_id)
            ->where('r.opportunity_id', $lead->id)
            ->where('i.product_id', $row->product_id)
            ->whereNull('r.deleted_at')
            ->whereNull('i.deleted_at')
            ->exists();
        if (!$hasProcurement && !$hasRfq) {
            return response()->json([
                'status'  => false,
                'message' => 'Create an RFQ for this product before marking it sourced',
            ], 422);
        }

        // Same count as vendor_count in the lead products list.
        $vendorCount = $row->product_id
            ? \App\Models\ProductVendorMap::where('product_id', $row->product_id)->count()
            : 0;
        if ($vendorCount === 0) {
            return response()->json([
                'status'  => false,
                'message' => 'Map a supplier to this product in the Product Master first',
            ], 422);
        }

        $productStatus = $row->product_id
            ? \App\Models\Product::withoutGlobalScopes()->whereKey($row->product_id)->value('status')
            : null;
        if (strtolower(trim((string) $productStatus)) !== 'active') {
            return response()->json([
                'status'  => false,
                'message' => 'Activate this product in the Product Master first',
            ], 422);
        }

        $row->update(['procurement_done' => true]);

        return response()->json(['status' => true, 'data' => [
            'id'               => $row->id,
            'sourcing_status'  => $row->sourcing_status,
            'procurement_done' => true,
        ]]);
    }

    public function storeSharedPrice(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        $lead = $this->findLeadForWrite($user, $leadId, 'share prices on it');

        $blocked = $this->blockSourcingUnlessQualified($lead);
        if ($blocked) return $blocked;

        $row = LeadProduct::with('product:id,status')
            ->where('lead_id', $lead->id)
            ->findOrFail($mappingId);

        $productStatus = strtolower((string) ($row->product?->status ?? ''));
        if (in_array($productStatus, ['draft', 'inactive', 'pending'], true)) {
            return response()->json([
                'status'  => false,
                'message' => 'Cannot share a price for an incomplete product. Activate it on the Product Master first.',
            ], 422);
        }

        if (empty($row->sourcing_status)) {
            return response()->json([
                'status'  => false,
                'message' => 'Set a sourcing status (Sourcing Required / Not Required) for this product before sharing a price.',
            ], 422);
        }

        $data = $request->validate([
            'quoted_price' => 'required|numeric|gt:0',
        ]);

        $entry = LeadProductSharedPrice::create([
            'client_id'       => $user->client_id,
            'lead_id'         => $lead->id,
            'lead_product_id' => $row->id,
            'quoted_price'    => $data['quoted_price'],
            'shared_at'       => now(),
            'created_by'      => $user->id,
        ]);

        // The first price for a product is "shared"; a later one revises it.
        $again = LeadProductSharedPrice::where('lead_product_id', $row->id)->where('id', '<', $entry->id)->exists();
        $productName = \App\Models\Product::whereKey($row->product_id)->value('name');
        \App\Support\SalesActivity::log($user, $again ? 'reprice' : 'price', ['lead' => $lead, 'source_key' => "lpsp:{$entry->id}",
            'detail' => ($again ? 'Price revised' : 'Price shared') . ($productName ? " for {$productName}" : '') . ': ' . ($row->currency ? "{$row->currency} " : '') . $entry->quoted_price]);

        return response()->json([
            'status' => true,
            'data'   => $entry->load('creator:id,name'),
        ], 201);
    }

    public function listSharedPrices(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $leadQ = Lead::query();
        $this->applyScope($leadQ, $user, null, true);
        $lead = $leadQ->findOrFail($leadId);

        $rows = LeadProductSharedPrice::with([
            'leadProduct:id,product_id,currency,quantity,target_price',
            'leadProduct.product:id,product_code,name,status,segment_id',
            'leadProduct.product.segment:id,name,regulatory_status',
        ])
            ->where('lead_id', $lead->id)
            ->when($user->client_id, fn ($q) => $q->where('client_id', $user->client_id))
            ->orderByDesc('shared_at')
            ->get()
            ->map(fn ($e) => [
                'id'               => $e->id,
                'lead_product_id'  => $e->lead_product_id,
                'product_id'       => $e->leadProduct?->product_id,
                'product_code'     => $e->leadProduct?->product?->product_code,
                'product_name'     => $e->leadProduct?->product?->name,
                'product_status'   => $e->leadProduct?->product?->status,
                'product_category' => $e->leadProduct?->product?->segment?->name,
                'currency'         => $e->leadProduct?->currency,
                'quantity'         => $e->leadProduct?->quantity,
                'target_price'     => $e->leadProduct?->target_price,
                'quoted_price'     => $e->quoted_price,
                'shared_at'        => $e->shared_at,
            ]);

        return response()->json(['status' => true, 'data' => $rows]);
    }

    public function listSharedPricesByProduct(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $leadQ = Lead::query();
        $this->applyScope($leadQ, $user, null, true);
        $lead = $leadQ->findOrFail($leadId);

        $product = LeadProduct::where('lead_id', $lead->id)->findOrFail($mappingId);

        $rows = LeadProductSharedPrice::where('lead_id', $lead->id)
            ->where('lead_product_id', $product->id)
            ->when($user->client_id, fn ($q) => $q->where('client_id', $user->client_id))
            ->orderByDesc('shared_at')
            ->get()
            ->map(fn ($e) => [
                'id'           => $e->id,
                'quoted_price' => $e->quoted_price,
                'shared_at'    => $e->shared_at,
            ]);

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'product' => [
                'lead_product_id' => $product->id,
                'currency'        => $product->currency,
                'quantity'        => $product->quantity,
                'target_price'    => $product->target_price,
            ],
        ]);
    }

    /**
     * POST /sales/shared-prices/{id}/email — email the quotation PDF of one shared price.
     * Body: to[] (at least one), cc[] (optional), subject (max 200), message (line breaks kept).
     */
    public function emailSharedPrice(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'to'        => 'required|array|min:1|max:20',
            'to.*'      => 'required|string|email|max:150|distinct',
            'cc'        => 'nullable|array|max:20',
            'cc.*'      => 'required|string|email|max:150|distinct',
            'subject'   => 'required|string|max:200',
            'message'   => 'required|string|max:5000',
        ], [
            'to.required' => 'Enter at least one email address in To.',
            'to.min'      => 'Enter at least one email address in To.',
            'to.*.email'  => 'Enter a valid email address in To.',
            'cc.*.email'  => 'Enter a valid email address in CC.',
        ]);

        $pdfs  = app(SalesPdfController::class);
        $entry = $pdfs->findSharedPrice($user, $id);
        $lead  = $this->findLeadForWrite($user, (int) $entry->lead_id, 'email this quotation');

        $key = 'email-shared-price:' . $user->id . ':' . $entry->id;
        if (\Illuminate\Support\Facades\RateLimiter::tooManyAttempts($key, 3)) {
            $seconds = \Illuminate\Support\Facades\RateLimiter::availableIn($key);
            return response()->json([
                'status'              => false,
                'message'             => "Too many email attempts. Please try again after {$seconds} seconds.",
                'retry_after_seconds' => $seconds,
            ], 429);
        }
        \Illuminate\Support\Facades\RateLimiter::hit($key, 60);

        $to = array_values(array_unique(array_map(fn ($e) => strtolower(trim($e)), $data['to'])));
        $cc = array_values(array_diff(array_unique(array_map(fn ($e) => strtolower(trim($e)), $data['cc'] ?? [])), $to));

        $pdfPath = null;
        try {
            [$pdf, $filename] = $pdfs->sharedPriceQuotationPdf($user, $entry);
            $dir = storage_path('app/tmp/sales-pdfs');
            if (!is_dir($dir)) @mkdir($dir, 0775, true);
            $pdfPath = $dir . '/' . uniqid('mail-', true) . '-' . $filename;
            $pdf->save($pdfPath);

            $customer = $lead->customer_id
                ? Customer::withoutGlobalScopes()->where('client_id', $user->client_id)->find($lead->customer_id, ['id', 'company_name', 'legal_name'])
                : null;
            $recipient = $customer?->legal_name ?: ($customer?->company_name ?: ($lead->sender_name ?: 'Sir/Madam'));
            $orgName = $user->client?->org_name ?: config('mail.from.name', 'Cross Border Command');

            // Escape the text, then keep its line breaks.
            $bodyHtml = nl2br(e(trim($data['message'])), false);

            $mail = \Illuminate\Support\Facades\Mail::to($to);
            if ($cc) $mail->cc($cc);
            $mail->send(new \App\Mail\ComposedEmail(
                trim($data['subject']), $bodyHtml, $recipient, $orgName, (string) $user->name,
                [['path' => $pdfPath, 'name' => $filename, 'mime' => 'application/pdf']],
            ));
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('Shared price email failed', [
                'shared_price_id' => $entry->id, 'error' => $e->getMessage(),
            ]);
            return response()->json([
                'status'  => false,
                'message' => config('app.debug')
                    ? 'Could not send the quotation email: ' . $e->getMessage()
                    : 'Could not send the quotation email. Please try again or contact support.',
            ], 500);
        } finally {
            if ($pdfPath) @unlink($pdfPath);
        }

        return response()->json([
            'status'  => true,
            'message' => 'Quotation emailed to ' . implode(', ', $to) . ($cc ? ' (cc ' . implode(', ', $cc) . ')' : ''),
        ]);
    }

    public function sharedPricePdf(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $entry = LeadProductSharedPrice::with([
            'lead:id,opp_code,unique_query_id,sender_name,sender_email,sender_mobile',
            'lead.customer:id,company_name,customer_code',
            'leadProduct:id,product_id,currency,quantity,target_price',
            'leadProduct.product:id,product_code,name',
            'creator:id,name',
        ])
            ->where('client_id', $user->client_id)
            ->findOrFail($id);

        $client = \App\Models\Client::find($entry->client_id);

        $quoteCode = 'Q-' . str_pad((string) $entry->id, 5, '0', STR_PAD_LEFT);
        $barcodeHtml = '';
        try {
            $generator = new \Milon\Barcode\DNS1D();
            $barcodeHtml = $generator->getBarcodeHTML($quoteCode, 'C128', 1.4, 30);
        } catch (\Throwable $e) {
            $barcodeHtml = '';
        }

        $pdf = Pdf::loadView('pdf.shared_price_quotation', [
            'entry'       => $entry,
            'client'      => $client,
            'quoteCode'   => $quoteCode,
            'barcodeHtml' => $barcodeHtml,
            'inline'      => $request->boolean('inline'),
        ])->setPaper('a4');

        $filename = 'quotation_' . str_pad((string) $entry->id, 5, '0', STR_PAD_LEFT) . '.pdf';

        return $request->boolean('inline')
            ? $pdf->stream($filename)
            : $pdf->download($filename);
    }

    public function storeLeadProduct(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        $lead = $this->findLeadForWrite($user, $leadId, 'add products to it');

        $blocked = $this->blockSourcingUnlessQualified($lead);
        if ($blocked) return $blocked;

        $data = $request->validate([
            'product_id'   => 'required|integer|exists:products,id',
            'currency'     => 'nullable|string',
            'quantity'     => 'nullable|numeric|min:0',
            'target_price' => 'nullable|numeric|min:0',
            'notes'        => 'nullable|string|max:1000',
        ]);

        $dupe = LeadProduct::where('lead_id', $lead->id)
            ->where('product_id', $data['product_id'])
            ->exists();
        if ($dupe) {
            return response()->json([
                'status'  => false,
                'message' => 'This product is already mapped to the lead — edit the existing row instead',
            ], 422);
        }

        if ($block = $this->segmentPartyBlockResponse(
            (int) $user->client_id,
            [$data['product_id']],
            $lead->consignee_id,
            $lead->customer_id,
        )) {
            return $block;
        }

        if ($block = $this->segmentCustomerProductMismatchResponse(
            (int) $user->client_id,
            [$data['product_id']],
            $lead->customer_id,
        )) {
            return $block;
        }

        $lockedCurrency = LeadProduct::where('lead_id', $lead->id)
            ->whereNotNull('currency')
            ->value('currency');
        $picked = $data['currency'] ?? null;
        if ($lockedCurrency && $picked && strtoupper($picked) !== strtoupper($lockedCurrency)) {
            return response()->json([
                'status'  => false,
                'message' => "This opportunity is already using {$lockedCurrency}. All products on a lead must share one currency — remove the existing rows first if you want to switch.",
                'locked_currency' => $lockedCurrency,
            ], 422);
        }
        $effectiveCurrency = $picked ?? $lockedCurrency ?? 'USD';

        if ($lead->customer_id && $block = $this->currencyCustomerMismatchResponse(
            (int) $user->client_id,
            $effectiveCurrency,
            (int) $lead->customer_id,
        )) {
            return $block;
        }

        $row = LeadProduct::create([
            'client_id'    => $user->client_id,
            'lead_id'      => $lead->id,
            'product_id'   => $data['product_id'],
            'currency'     => $effectiveCurrency,
            'quantity'     => $data['quantity']     ?? null,
            'target_price' => $data['target_price'] ?? null,
            'notes'        => $data['notes']        ?? null,
            'created_by'   => $user->id,
        ]);

        $productName = \App\Models\Product::whereKey($row->product_id)->value('name');
        \App\Support\SalesActivity::log($user, 'product', ['lead' => $lead, 'source_key' => "lp:{$row->id}:created",
            'detail' => 'Product added: ' . ($productName ?: "#{$row->product_id}") . ($row->quantity ? " (qty {$row->quantity})" : '')]);

        return response()->json(['status' => true, 'data' => $row->fresh([
            'product:id,product_code,name,status,segment_id',
            'product.segment:id,name,regulatory_status',
        ])], 201);
    }

    public function updateLeadProduct(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $lead = $this->findLeadForWrite($user, $leadId, 'change its products');

        $blocked = $this->blockSourcingUnlessQualified($lead);
        if ($blocked) return $blocked;

        $row = LeadProduct::where('lead_id', $lead->id)->findOrFail($mappingId);

        $data = $request->validate([
            'currency'     => 'nullable|string',
            'quantity'     => 'nullable|numeric|min:0',
            'target_price' => 'nullable|numeric|min:0',
            'notes'        => 'nullable|string|max:1000',
            'cascade_currency' => 'sometimes|boolean',
        ]);
        $cascade = (bool) ($data['cascade_currency'] ?? false);
        unset($data['cascade_currency']);

        $cascadeTo = null;
        if (array_key_exists('currency', $data) && $data['currency'] !== null && $data['currency'] !== '') {
            $picked = strtoupper($data['currency']);
            $others = LeadProduct::where('lead_id', $lead->id)
                ->where('id', '!=', $row->id)
                ->whereNotNull('currency')
                ->pluck('currency')
                ->map(fn ($c) => strtoupper((string) $c))
                ->unique()
                ->values();
            if ($others->isNotEmpty() && !$others->contains($picked)) {
                if (!$cascade) {
                    return response()->json([
                        'status'  => false,
                        'message' => "This opportunity already uses {$others->first()}. All products on a lead must share one currency — confirm the switch to re-price every product in {$picked}.",
                        'locked_currency' => $others->first(),
                        'cascade_available' => true,
                    ], 422);
                }
                $cascadeTo = $picked;
            }
            $data['currency'] = $picked;
        }

        $cascaded = 0;
        \Illuminate\Support\Facades\DB::transaction(function () use ($row, $data, $cascadeTo, $lead, &$cascaded) {
            $row->update($data);
            if ($cascadeTo !== null) {
                $cascaded = LeadProduct::where('lead_id', $lead->id)
                    ->where('id', '!=', $row->id)
                    ->update(['currency' => $cascadeTo]);
            }
        });

        return response()->json([
            'status' => true,
            'data'   => $row->fresh(['product:id,product_code,name']),
            'cascaded_count' => $cascaded,
        ]);
    }

    public function destroyLeadProduct(Request $request, int $leadId, int $mappingId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $lead = $this->findLeadForWrite($user, $leadId, 'remove its products');

        $row = LeadProduct::where('lead_id', $lead->id)->findOrFail($mappingId);

        $usedIn = $this->documentCodesByProduct($lead->id, [$row->product_id])[$row->product_id] ?? [];
        if (!empty($usedIn)) {
            return response()->json([
                'status'  => false,
                'message' => "You can't unmap this product — it's still on " . implode(', ', $usedIn)
                    . '. Remove the product from ' . (count($usedIn) > 1 ? 'those documents' : 'that document')
                    . ' first, then unmap it.',
                'used_in' => $usedIn,
            ], 422);
        }

        if (!empty($row->sourcing_status)) {
            return response()->json([
                'status'  => false,
                'message' => "You can't unmap this product — a sourcing decision has been set for it. "
                    . 'Unmapping is only allowed before the product is sent for sourcing.',
            ], 422);
        }

        if (LeadProductSharedPrice::where('lead_product_id', $row->id)->exists()) {
            return response()->json([
                'status'  => false,
                'message' => "You can't unmap this product — a price has already been shared for it.",
            ], 422);
        }

        DB::transaction(function () use ($row) {
            LeadProductSharedPrice::where('lead_product_id', $row->id)->delete();
            ProcurementProduct::where('lead_product_id', $row->id)->update(['lead_product_id' => null]);
            $row->delete();
        });

        return response()->json(['status' => true, 'message' => 'Product unmapped']);
    }

    private function documentCodesByProduct(int $leadId, array $productIds): array
    {
        $ids = array_values(array_filter($productIds, fn ($v) => !empty($v)));
        if (empty($ids)) return [];

        $quoted = DB::table('quotation_items as qi')
            ->join('quotations as q', 'q.id', '=', 'qi.quotation_id')
            ->where('q.opp_id', $leadId)
            ->where('q.status', '!=', \App\Models\Quotation::STATUS_CANCELLED)
            ->whereIn('qi.product_id', $ids)
            ->select('qi.product_id', 'q.code')
            ->distinct()
            ->get();

        $invoiced = DB::table('proforma_invoice_items as pii')
            ->join('proforma_invoices as p', 'p.id', '=', 'pii.proforma_invoice_id')
            ->where('p.opp_id', $leadId)
            ->where('p.status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)
            ->whereIn('pii.product_id', $ids)
            ->select('pii.product_id', 'p.code')
            ->distinct()
            ->get();

        $out = [];
        foreach ($quoted->concat($invoiced) as $r) {
            $pid = (int) $r->product_id;
            $code = $r->code ?: '(untitled document)';
            if (!in_array($code, $out[$pid] ?? [], true)) $out[$pid][] = $code;
        }

        return $out;
    }

    public function listAcknowledgements(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $leadQ = Lead::query();
        $this->applyScope($leadQ, $user, null, true);
        $lead = $leadQ->findOrFail($leadId);

        $rows = LeadAcknowledgement::where('lead_id', $lead->id)
            ->orderByDesc('id')
            ->get();

        return response()->json(['status' => true, 'data' => $rows]);
    }

    public function storeAcknowledgements(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) {
            return response()->json(['status' => false, 'message' => 'No client tenant on user'], 422);
        }

        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);
        $lead = $this->findLeadForWrite($user, $leadId, 'record an acknowledgement on it');

        $data = $request->validate([
            'reason_ids'   => 'required|array|min:1',
            'reason_ids.*' => 'integer',
        ]);

        $reasons = LeadAckReason::where('client_id', $user->client_id)
            ->whereIn('id', $data['reason_ids'])
            ->get();

        if ($reasons->count() !== count($data['reason_ids'])) {
            return response()->json([
                'status'  => false,
                'message' => 'One or more reasons are unavailable for this tenant',
            ], 422);
        }

        $types = $reasons->pluck('opportunity_type')->unique();
        if ($types->count() !== 1) {
            return response()->json([
                'status'  => false,
                'message' => 'All picked reasons must belong to the same opportunity bucket',
            ], 422);
        }
        $type = $types->first();

        if ($type !== LeadAckReason::TYPE_QUALIFIED) {
            $blocked = $this->blockUnqualifyWithWork(
                $lead,
                $type === LeadAckReason::TYPE_DISQUALIFIED ? 'Disqualified' : 'Clarity Pending',
            );
            if ($blocked) return $blocked;
        }

        $created = DB::transaction(function () use ($lead, $reasons, $type, $user) {
            $rows = [];
            foreach ($reasons as $r) {
                $rows[] = LeadAcknowledgement::create([
                    'client_id'         => $user->client_id,
                    'lead_id'           => $lead->id,
                    'lead_ack_reason_id'=> $r->id,
                    'opportunity_type'  => $r->opportunity_type,
                    'dq_status'         => $r->dq_status,
                    'reason_snapshot'   => $r->reason,
                    'created_by'        => $user->id,
                ]);
            }

            $lead->update([
                'qualified'          => $type === LeadAckReason::TYPE_QUALIFIED,
                'disqualified'       => $type === LeadAckReason::TYPE_DISQUALIFIED,
                'lead_ack_reason_id' => $reasons->first()->id,
            ]);

            return $rows;
        });

        [$ackAction, $ackLabel] = match ($type) {
            LeadAckReason::TYPE_QUALIFIED    => [LeadActivity::ACTION_ACK_QUALIFIED, 'Qualified'],
            LeadAckReason::TYPE_DISQUALIFIED => [LeadActivity::ACTION_ACK_DISQUALIFIED, 'Disqualified'],
            default                          => [LeadActivity::ACTION_ACK_CLARITY_PENDING, 'Clarity Pending'],
        };
        LeadActivity::log($user, $lead, $ackAction,
            "Acknowledged as {$ackLabel}: " . $reasons->pluck('reason')->map(fn ($r) => trim((string) $r))->implode('; '));

        return response()->json([
            'status'        => true,
            'message'       => 'Acknowledgement(s) recorded',
            'created_count' => count($created),
            'data'          => array_map(fn ($r) => $r->fresh(), $created),
            'lead'          => $lead->fresh()->only(['id', 'qualified', 'disqualified', 'lead_stage_id', 'lead_ack_reason_id']),
        ], 201);
    }

    public function salespersonSummary(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $branchFilter = $request->integer('branch_id') ?: null;

        $countsQ = Lead::query()
            ->whereNotNull('salesperson_id')
            ->selectRaw('salesperson_id, platform, COUNT(*) AS cnt')
            ->groupBy('salesperson_id', 'platform');
        $this->applyScope($countsQ, $user, $branchFilter);
        $countRows = $countsQ->get();

        $platforms = $countRows->pluck('platform')->filter()->unique()->sort()->values()->all();

        $perUser = [];
        foreach ($countRows as $r) {
            $uid = (int) $r->salesperson_id;
            if (!isset($perUser[$uid])) {
                $perUser[$uid] = ['platform_counts' => array_fill_keys($platforms, 0), 'total' => 0];
            }
            $platform = $r->platform ?? 'Unknown';
            $perUser[$uid]['platform_counts'][$platform] = (int) $r->cnt;
            $perUser[$uid]['total']                     += (int) $r->cnt;
        }

        $totalsQ = Lead::query();
        $this->applyScope($totalsQ, $user, $branchFilter);
        $totalsRow = $totalsQ->selectRaw(
            "COUNT(*) AS total_all,
             SUM(CASE WHEN salesperson_id IS NOT NULL THEN 1 ELSE 0 END) AS total_assigned,
             SUM(CASE WHEN salesperson_id IS NULL THEN 1 ELSE 0 END) AS total_unassigned"
        )->first();

        $holdsLeads = array_keys($perUser);

        $usersQ = User::query()
            ->whereIn('user_type', ['client_admin', 'client_user', 'branch_user', 'employee'])
            ->where(function ($w) use ($holdsLeads) {
                $w->where('status', 'active');
                if (!empty($holdsLeads)) $w->orWhereIn('id', $holdsLeads);
            });

        if ($user->user_type !== 'super_admin') {
            $usersQ->where('client_id', $user->client_id);
            if (\App\Support\SalesVisibility::pinnedToOwnBranch($user)) {
                $usersQ->where(function ($w) use ($user) {
                    $w->whereNull('branch_id')->orWhere('branch_id', $user->branch_id);
                });
            }
        }

        $users = $usersQ->orderBy('name')->get(['id', 'name', 'designation', 'user_type', 'email', 'status']);

        $userIds = $users->pluck('id')->all();
        $employees = Employee::whereIn('user_id', $userIds)
            ->with([
                'department:id,name',
                'designation:id,name',
                'primaryRole:id,name',
                'ancillaryRole:id,name',
                'reportingManager:id,first_name,last_name,display_name',
            ])
            ->get()
            ->keyBy('user_id');

        $data = [];
        foreach ($users as $u) {
            $emp     = $employees->get($u->id);
            $counts  = $perUser[$u->id]['platform_counts'] ?? array_fill_keys($platforms, 0);
            $total   = $perUser[$u->id]['total']           ?? 0;

            $mgr = $emp?->reportingManager;
            $mgrName = $mgr
                ? trim($mgr->display_name ?: trim(($mgr->first_name ?? '') . ' ' . ($mgr->last_name ?? '')))
                : null;

            $data[] = [
                'salesperson_id'        => $u->id,
                'salesperson_name'      => $emp
                    ? trim($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? '')))
                    : ($u->name ?: '—'),
                'salesperson_code'      => $emp?->emp_code ?: ('EMP-' . str_pad((string) $u->id, 3, '0', STR_PAD_LEFT)),
                'department'            => $emp?->department?->name,
                'designation'           => $emp?->designation?->name ?: ($u->designation ?: null),
                'primary_role'          => $emp?->primaryRole?->name,
                'ancillary_role'        => $emp?->ancillaryRole?->name,
                'reporting_manager'     => $mgrName,
                'email'                 => $u->email,
                'is_active'             => $u->status === 'active',
                'platform_counts'       => $counts,
                'total_assigned_leads'  => $total,
            ];
        }

        $data = array_values(array_filter($data, function ($r) {
            if (($r['total_assigned_leads'] ?? 0) > 0) return true;
            $dept = $r['department'] ?? null;
            return $dept !== null && str_contains(mb_strtolower($dept), 'sales');
        }));

        usort($data, function ($a, $b) {
            $diff = $b['total_assigned_leads'] - $a['total_assigned_leads'];
            return $diff !== 0 ? $diff : strcmp($a['salesperson_name'], $b['salesperson_name']);
        });

        return response()->json([
            'status'    => true,
            'summary'   => [
                'total_sales_persons' => count($data),
                'total_leads'         => (int) ($totalsRow->total_all        ?? 0),
                'assigned_leads'      => (int) ($totalsRow->total_assigned   ?? 0),
                'unassigned_leads'    => (int) ($totalsRow->total_unassigned ?? 0),
            ],
            'platforms' => $platforms,
            'data'      => $data,
        ]);
    }

    public function salespeople(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $emps = \App\Models\Employee::query()
            ->whereNotNull('user_id')
            ->with(['designation:id,name', 'department:id,name', 'primaryRole:id,name'])
            ->get(['id', 'user_id', 'emp_code', 'designation_id', 'department_id', 'primary_role_id'])
            ->keyBy('user_id');

        $branchId = (int) ($request->query('branch_id') ?: $user->branch_id ?: 0);

        $q = User::query()
            ->where('status', 'active');

        if ($user->user_type !== 'super_admin') {
            $q->where('client_id', $user->client_id);
        }
        if ($branchId) {
            $q->where('branch_id', $branchId);
        }

        $assignable = \App\Support\SalesVisibility::assignableUserIds($user);
        if ($assignable !== null) {
            $q->whereIn('id', $assignable ?: [-1]);
        }

        if (!empty(\App\Support\SalesVisibility::salesDepartmentIds())) {
            $salesUserIds = \App\Support\SalesVisibility::salesDepartmentUserIds($user, $branchId ?: null);
            $q->whereIn('id', $salesUserIds ?: [-1]);
        }

        $blockedUserIds = \App\Models\Employee::withTrashed()
            ->whereNotNull('user_id')
            ->where(function ($w) {
                $w->whereNotNull('deleted_at')
                  ->orWhere('status', '!=', 'Active')
                  ->orWhereNull('onboarding_stage_completed')
                  ->orWhere('onboarding_stage_completed', '<', 6);
            })
            ->pluck('user_id')
            ->all();
        if ($blockedUserIds) {
            $q->whereNotIn('id', $blockedUserIds);
        }

        $rows = $q->select(['id', 'name', 'user_type', 'email', 'designation'])
                  ->orderBy('name')
                  ->get();

        return response()->json([
            'status' => true,
            'data'   => $rows->map(function ($u) use ($emps) {
                $emp  = $emps->get($u->id);
                $desg = $emp?->designation?->name ?: ($u->designation ?: null);
                $dept = $emp?->department?->name;
                return [
                    'id'        => $u->id,
                    'name'      => $u->name,
                    'code'      => $emp?->emp_code ?: ('EMP-' . str_pad((string) $u->id, 3, '0', STR_PAD_LEFT)),
                    'department'   => $dept,
                    'designation'  => $desg,
                    'primary_role' => $emp?->primaryRole?->name,
                    'role'      => $desg ?: $u->user_type,
                    'subtitle'  => trim(implode(' · ', array_filter([$desg, $dept]))) ?: ucfirst(str_replace('_', ' ', (string) $u->user_type)),
                ];
            })->values(),
        ]);
    }

    public function filterOptions(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $base = Lead::query();
        $this->applyScope($base, $user, $request->integer('branch_id') ?: null);

        $platforms = (clone $base)
            ->select('platform')->whereNotNull('platform')
            ->distinct()->orderBy('platform')->pluck('platform')->values();

        $queryTypes = (clone $base)
            ->select('query_type')->whereNotNull('query_type')
            ->distinct()->orderBy('query_type')->pluck('query_type')->values();

        $isoCodes = (clone $base)
            ->selectRaw(self::EFFECTIVE_COUNTRY_SQL . ' AS iso')
            ->whereRaw(self::EFFECTIVE_COUNTRY_SQL . ' IS NOT NULL')
            ->distinct()
            ->pluck('iso')
            ->sort()->values();
        $masterNames = DB::table('master_countries')->whereIn(DB::raw('UPPER(iso_code)'), $isoCodes->all())
            ->pluck('name', 'iso_code')->mapWithKeys(fn ($n, $iso) => [strtoupper($iso) => $n])->all();

        $nameByIso = (clone $base)
            ->whereIn('sender_country_iso', $isoCodes)
            ->whereNotNull('sender_country_name')
            ->select('sender_country_iso', 'sender_country_name')
            ->groupBy('sender_country_iso', 'sender_country_name')
            ->pluck('sender_country_name', 'sender_country_iso')
            ->all();

        $countries = $isoCodes
            ->map(function ($iso) use ($nameByIso, $masterNames) {
                $name = $masterNames[$iso] ?? $nameByIso[$iso] ?? self::ISO_COUNTRY_NAMES[$iso] ?? $iso;
                return ['value' => $iso, 'label' => $name];
            })
            ->sortBy('label')
            ->values();

        /* Every customer (no 500 cap); customer_search narrows the list for a type-ahead. */
        $cq = Customer::query()->forUser($user, $request->integer('branch_id') ?: null)
            ->leftJoin('customer_addresses as pa', function ($j) {
                $j->on('pa.customer_id', '=', 'customers.id')->where('pa.is_primary', true);
            });
        if ($cs = trim((string) $request->query('customer_search', ''))) {
            $like = '%' . mb_strtolower($cs) . '%';
            $cq->where(fn ($w) => $w->whereRaw('LOWER(customers.company_name) LIKE ?', [$like])
                ->orWhereRaw('LOWER(customers.legal_name) LIKE ?', [$like])
                ->orWhereRaw('LOWER(customers.customer_code) LIKE ?', [$like]));
        }
        $customers = $cq->select(['customers.id', 'customers.company_name', 'customers.legal_name', 'customers.customer_code', 'pa.city', 'pa.country'])
                        ->orderBy('customers.company_name')
                        ->get()
                        ->unique('id')
                        ->map(fn ($c) => [
                            'value'      => (string) $c->id,
                            'label'      => $c->company_name ?: ('Customer #' . $c->id),
                            'code'       => $c->customer_code,
                            'legal_name' => $c->legal_name,
                            'city'       => $c->city,
                            'country'    => $c->country,
                        ])
                        ->values();

        return response()->json([
            'status'      => true,
            'platforms'   => $platforms,
            'query_types' => $queryTypes,
            'countries'   => $countries,
            'customers'   => $customers,
            'stages'      => collect(self::STAGE_LABELS)
                ->map(fn ($label, $n) => ['value' => (string) $n, 'label' => $label])->values(),
        ]);
    }

    public function listRemarks(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $leadQ = Lead::query();
        $this->applyScope($leadQ, $user, null, true);
        $lead = $leadQ->findOrFail($leadId);

        $rows = LeadRemark::query()
            ->where('lead_id', $lead->id)
            ->with(['creator' => fn ($r) => $r->select('id', 'name')->withTrashed()])
            ->orderByDesc('created_at')->orderByDesc('id')
            ->get()
            ->map(fn (LeadRemark $r) => [
                'id'          => $r->id,
                'remark'      => $r->remark,
                'stage'       => $r->stage,
                'stage_label' => $r->stage ? (self::STAGE_LABELS[$r->stage] ?? null) : null,
                'user_id'     => $r->created_by,
                'user_name'   => $r->creator?->name,
                'created_at'  => optional($r->created_at)->toIso8601String(),
            ]);

        return response()->json(['status' => true, 'data' => $rows]);
    }

    public function storeRemark(Request $request, int $leadId)
    {
        $user = $request->user();
        if (!$user) abort(401);
        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::WORKPLACE);

        $lead = $this->findLeadForWrite($user, $leadId, 'add a remark to it');
        $data = $request->validate(['remark' => 'required|string|max:5000']);
        $text = trim($data['remark']);
        if ($text === '') {
            return response()->json(['message' => 'Remark is required.', 'errors' => ['remark' => ['Remark is required.']]], 422);
        }

        $row = DB::transaction(function () use ($lead, $user, $text) {
            $lead->update(['remark' => $text]);
            return $this->addRemark($user, $lead, $text);
        });

        return response()->json(['status' => true, 'data' => [
            'id'          => $row->id,
            'remark'      => $row->remark,
            'stage'       => $row->stage,
            'stage_label' => self::STAGE_LABELS[$row->stage] ?? null,
            'user_id'     => $user->id,
            'user_name'   => $user->name,
            'created_at'  => optional($row->created_at)->toIso8601String(),
        ]], 201);
    }

    /** One row in the remarks history plus its activity entry. leads.remark keeps the latest text. */
    private function addRemark($user, Lead $lead, string $text): LeadRemark
    {
        $stage = min(6, max(1, (int) ($lead->lead_stage_id ?? 1)));
        $row = LeadRemark::create([
            'client_id'  => $lead->client_id,
            'branch_id'  => $lead->branch_id,
            'lead_id'    => $lead->id,
            'remark'     => $text,
            'stage'      => $stage,
            'created_by' => $user->id,
        ]);
        LeadActivity::log($user, $lead, LeadActivity::ACTION_REMARK_ADDED,
            'Remark added at Stage ' . $stage . ': ' . mb_strimwidth($text, 0, 200, '…'));
        return $row;
    }

    /** Toolbar badges on the lead: remarks, open reminders (the user's own, as the reminder list shows) and upcoming meetings. */
    private function badgeCounts(Lead $lead, $user): array
    {
        $code = $lead->opp_code;
        $today = now('Asia/Kolkata')->toDateString();
        return [
            'remarks'           => LeadRemark::where('lead_id', $lead->id)->count(),
            'open_reminders'    => $code ? \App\Models\SalesReminder::query()
                ->where('client_id', $lead->client_id)->where('opp_id', $code)
                ->where('created_by_user_id', $user->id)
                ->where('status', \App\Models\SalesReminder::STATUS_IN_PROGRESS)->count() : 0,
            'upcoming_meetings' => $code ? \App\Models\SalesMeeting::query()
                ->where('client_id', $lead->client_id)->where('opp_id', $code)
                ->whereIn('status', [\App\Models\SalesMeeting::STATUS_IN_PROGRESS, \App\Models\SalesMeeting::STATUS_POSTPONED])
                ->whereDate('date', '>=', $today)->count() : 0,
        ];
    }

    /**
     * customer_id, consignee_id and salesperson_id must belong to the lead's client, and the consignee
     * must be mapped to the customer ($data's, or the lead's current one passed as $currentCustomerId).
     */
    private function assertPartiesInClient(int $clientId, array $data, ?int $currentCustomerId = null): void
    {
        $errors = [];
        $customerId = !empty($data['customer_id']) ? (int) $data['customer_id'] : null;
        if ($customerId && !Customer::where('client_id', $clientId)->whereKey($customerId)->exists()) {
            $errors['customer_id'] = ['This customer does not belong to your company.'];
        }
        if (!empty($data['consignee_id'])) {
            $consigneeId = (int) $data['consignee_id'];
            if (!\App\Models\Consignee::where('client_id', $clientId)->whereKey($consigneeId)->exists()) {
                $errors['consignee_id'] = ['This consignee does not belong to your company.'];
            } else {
                $forCustomer = array_key_exists('customer_id', $data) ? $customerId : $currentCustomerId;
                if (!$forCustomer) {
                    $errors['consignee_id'] = ['Map a customer before mapping a consignee.'];
                } elseif (!isset($errors['customer_id'])) {
                    $linked = DB::table('consignee_customer')->where('consignee_id', $consigneeId)->where('customer_id', $forCustomer)->exists()
                        || \App\Models\Consignee::whereKey($consigneeId)->where('customer_id', $forCustomer)->exists();
                    if (!$linked) $errors['consignee_id'] = ['This consignee is not mapped to the selected customer.'];
                }
            }
        }
        if (!empty($data['salesperson_id'])
            && !User::where('client_id', $clientId)->whereKey((int) $data['salesperson_id'])->exists()) {
            $errors['salesperson_id'] = ['This salesperson does not belong to your company.'];
        }
        if ($errors) throw \Illuminate\Validation\ValidationException::withMessages($errors);
    }

    /** The customer is fixed once a quotation or PI exists, or the PI is out for signature. */
    private function customerLockedResponse(Lead $lead): ?\Illuminate\Http\JsonResponse
    {
        $why = null;
        if (\App\Models\ClmSignatureRequest::query()
            ->where('lead_id', $lead->id)
            ->where('document_type', \App\Models\ClmSignatureRequest::DOC_PROFORMA_INVOICE)
            ->whereIn('status', ['inprogress', 'completed'])->exists()) {
            $why = 'its Proforma Invoice is sent for signature';
        } elseif ($pi = \App\Models\ProformaInvoice::where('opp_id', $lead->id)
            ->where('status', '!=', \App\Models\ProformaInvoice::STATUS_CANCELLED)->value('code')) {
            $why = "Proforma Invoice {$pi} exists";
        } elseif ($qt = \App\Models\Quotation::where('opp_id', $lead->id)
            ->where('status', '!=', \App\Models\Quotation::STATUS_CANCELLED)->value('code')) {
            $why = "Quotation {$qt} exists";
        }
        if (!$why) return null;
        return response()->json([
            'status'  => false,
            'message' => "The customer cannot be removed or changed because {$why}. Cancel it first.",
            'errors'  => ['customer_id' => ['Customer is locked once a quotation or PI exists.']],
        ], 422);
    }

    /** Same "allowed salesperson" rule as the assign API. */
    private function salespersonNotAllowedResponse($user, int $salespersonId): ?\Illuminate\Http\JsonResponse
    {
        $assignable = \App\Support\SalesVisibility::assignableUserIds($user);
        if ($assignable !== null && !in_array($salespersonId, $assignable, true)) {
            return response()->json([
                'status'  => false,
                'message' => 'You can only assign leads to your reporting manager or your own team members.',
                'errors'  => ['salesperson_id' => ['This salesperson is not one you can assign to.']],
            ], 403);
        }
        if (!empty(\App\Support\SalesVisibility::salesDepartmentIds())) {
            $salesUserIds = \App\Support\SalesVisibility::salesDepartmentUserIds($user, $user->branch_id ?: null);
            if (!in_array($salespersonId, $salesUserIds, true)) {
                return response()->json([
                    'status'  => false,
                    'message' => 'You can only assign leads to Sales-department members in this branch.',
                    'errors'  => ['salesperson_id' => ['This salesperson is not in the Sales department of this branch.']],
                ], 403);
            }
        }
        return null;
    }

    /** Activity rows for what one PUT /sales/leads/{id} changed. */
    private function logLeadChanges($user, Lead $lead, array $before, array $data): void
    {
        if (array_key_exists('key_opportunity', $data) && (bool) $data['key_opportunity'] !== (bool) $before['key_opportunity']) {
            $data['key_opportunity']
                ? LeadActivity::log($user, $lead, LeadActivity::ACTION_KEY_MARKED, 'Marked as Key Opportunity')
                : LeadActivity::log($user, $lead, LeadActivity::ACTION_KEY_REMOVED, 'Removed from Key Opportunity');
        }

        foreach ([
            'customer_id'  => [Customer::class, 'Customer', LeadActivity::ACTION_CUSTOMER_MAPPED, LeadActivity::ACTION_CUSTOMER_CHANGED, LeadActivity::ACTION_CUSTOMER_REMOVED],
            'consignee_id' => [\App\Models\Consignee::class, 'Consignee', LeadActivity::ACTION_CONSIGNEE_MAPPED, LeadActivity::ACTION_CONSIGNEE_CHANGED, LeadActivity::ACTION_CONSIGNEE_REMOVED],
        ] as $col => [$model, $label, $mapped, $changed, $removed]) {
            if (!array_key_exists($col, $data)) continue;
            $old = $before[$col] ? (int) $before[$col] : null;
            $new = $data[$col] ? (int) $data[$col] : null;
            if ($old === $new) continue;
            $names = $model::withTrashed()->whereIn('id', array_filter([$old, $new]))->pluck('company_name', 'id');
            $oldName = $old ? ($names[$old] ?? "#{$old}") : null;
            $newName = $new ? ($names[$new] ?? "#{$new}") : null;
            if (!$old)      LeadActivity::log($user, $lead, $mapped,  "{$label} mapped: {$newName}");
            elseif (!$new)  LeadActivity::log($user, $lead, $removed, "{$label} removed: {$oldName}");
            else            LeadActivity::log($user, $lead, $changed, "{$label} changed from {$oldName} to {$newName}");
        }

        if (isset($data['lead_stage_id'])) {
            $from = min(6, max(1, (int) ($before['lead_stage_id'] ?? 1)));
            $to   = (int) $data['lead_stage_id'];
            if ($to > $from) {
                LeadActivity::log($user, $lead, LeadActivity::ACTION_STAGE_COMPLETED,
                    "Stage {$from} (" . self::STAGE_LABELS[$from] . ") completed, moved to Stage {$to} (" . (self::STAGE_LABELS[$to] ?? $to) . ')');
            }
        }

        if (array_key_exists('remark', $data)) {
            $text = trim((string) $data['remark']);
            if ($text !== '' && $text !== trim((string) $before['remark'])) {
                $this->addRemark($user, $lead, $text);
            }
        }

        if (array_key_exists('whatsapp_status', $data) && $data['whatsapp_status'] !== null
            && $data['whatsapp_status'] !== $before['whatsapp_status']) {
            LeadActivity::log($user, $lead, LeadActivity::ACTION_WHATSAPP_CHANGED,
                'WhatsApp status changed from ' . self::whatsAppLabel($before['whatsapp_status']) . ' to ' . self::whatsAppLabel($data['whatsapp_status']));
        }
    }

    private static function whatsAppLabel(?string $status): string
    {
        return match ($status) {
            'connected'     => 'Connected',
            'pending'       => 'Pending',
            'not_connected' => 'Not Connected',
            'opted_out'     => 'Opted Out',
            null, ''        => 'not set',
            default         => ucfirst(str_replace('_', ' ', $status)),
        };
    }

    private function downstreamWork(Lead $lead): array
    {
        $bits = [];

        $products = LeadProduct::where('lead_id', $lead->id)->count();
        if ($products) {
            $bits[] = $products . ' mapped product' . ($products === 1 ? '' : 's');
        }

        $quotations = \App\Models\Quotation::where('opp_id', $lead->id)->count();
        if ($quotations) {
            $bits[] = $quotations . ' quotation' . ($quotations === 1 ? '' : 's');
        }

        $pis = \App\Models\ProformaInvoice::where('opp_id', $lead->id)->count();
        if ($pis) {
            $bits[] = $pis . ' proforma invoice' . ($pis === 1 ? '' : 's');
        }

        return $bits;
    }

    private function blockUnqualifyWithWork(Lead $lead, string $verdict)
    {
        $work = $this->downstreamWork($lead);
        if (!$work) return null;

        return response()->json([
            'status'  => false,
            'message' => 'This opportunity already carries ' . implode(' and ', $work)
                . '. Remove that work from Stage 3 onwards before marking the lead '
                . $verdict . '.',
            'errors'  => ['reason_ids' => ['Downstream work must be cleared first.']],
        ], 422);
    }

    private function blockSourcingUnlessQualified(Lead $lead)
    {
        if ($lead->qualified && !$lead->disqualified) return null;

        return response()->json([
            'status'  => false,
            'message' => $lead->disqualified
                ? 'This lead is Disqualified — mark it Qualified in Lead Acknowledgement before changing its products or pricing.'
                : 'This lead is not Qualified yet — acknowledge it as Qualified before changing its products or pricing.',
        ], 422);
    }

    private function findLeadForWrite($user, int $leadId, string $action = 'change it'): Lead
    {
        $writeQ = Lead::query();
        $this->applyScope($writeQ, $user);
        $lead = $writeQ->find($leadId);
        if ($lead) return $lead;

        $readQ = Lead::query();
        $this->applyScope($readQ, $user, null, true);
        if ($readQ->whereKey($leadId)->exists()) {
            abort(response()->json([
                'status'  => false,
                'message' => "This lead is view-only for you — it is assigned to another user, so you cannot {$action}.",
            ], 403));
        }

        abort(response()->json([
            'status'  => false,
            'message' => 'This lead no longer exists, or it is not one you have access to.',
        ], 404));
    }

    private function applyScope($q, $user, ?int $branchFilter = null, bool $includeFormerOwned = false): void
    {
        if ($user->user_type === 'super_admin') {
            if ($branchFilter !== null) $q->where('branch_id', $branchFilter);
            return;
        }

        if ($user->client_id) {
            $q->where('client_id', $user->client_id);
        }

        $applyVisibility = function ($qq) use ($user, $includeFormerOwned) {
            $includeFormerOwned
                ? \App\Support\SalesVisibility::applyToLeadsIncludingFormerOwned($qq, $user)
                : \App\Support\SalesVisibility::applyToLeads($qq, $user);
        };

        if (\App\Support\SalesVisibility::pinnedToOwnBranch($user)) {
            $q->where(function ($w) use ($user) {
                $w->whereNull('branch_id')->orWhere('branch_id', $user->branch_id);
            });
            $applyVisibility($q);
            return;
        }

        $this->applySwitcherBranchFilter($q, $user, $branchFilter);
        $applyVisibility($q);
    }

    private function applySwitcherBranchFilter($q, $user, ?int $branchFilter): void
    {
        if ($branchFilter === null) return;
        $belongsToClient = \App\Models\Branch::where('id', $branchFilter)
            ->where('client_id', $user->client_id)
            ->exists();
        if (!$belongsToClient) return;
        $q->where('branch_id', $branchFilter);
    }

    private function checkSyncTenantGate($user): ?string
    {
        if ($user->user_type === 'super_admin') return null;

        $branch    = config('lead_sync.branch');
        $userBr    = (int) $user->branch_id;

        if ($branch === null) {
            return 'Lead sync is not configured. Set LEAD_SYNC_BRANCH_ID in .env.';
        }
        if ($branch === 'all') {
            return null;
        }
        if (is_array($branch)) {
            return in_array($userBr, $branch, true)
                ? null
                : 'Lead sync is configured for a different branch.';
        }
        return $userBr === (int) $branch
            ? null
            : 'Lead sync is configured for a different branch.';
    }

    public function nextOppCode(int $clientId, ?int $branchId = null): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        $max = Lead::withTrashed()
            ->where('client_id', $clientId)
            ->when($branchId !== null, fn ($q) => $q->where('branch_id', $branchId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'))
            ->selectRaw("COALESCE(MAX(CAST(NULLIF(regexp_replace(COALESCE(opp_code, ''), '\\D', '', 'g'), '') AS INTEGER)), 0) AS max_code")
            ->value('max_code');
        return sprintf('OPP-%04d', ((int) $max) + 1);
    }
}
