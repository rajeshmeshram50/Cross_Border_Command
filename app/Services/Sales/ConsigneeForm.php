<?php

namespace App\Services\Sales;

use App\Models\Consignee;
use App\Models\ConsigneeAddress;
use App\Models\Customer;
use App\Support\Gst;
use App\Support\SegmentGuard;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Add / Edit Consignee — validation, linkage checks and save, shared by the API
 * (POST / PUT /consignees) and the bulk import.
 */
final class ConsigneeForm
{
    /**
     * @return array validated data + `customer_ids` (unique, own customer first), `customer_id`,
     *               `contacts`, `main`, `primary_address`, `origin`
     * @throws ValidationException
     */
    public static function validate(array $input, ?int $consigneeId, $clientId, $branchId): array
    {
        [$input, $legacy] = PartyContacts::normalize($input);
        $mirror = filter_var($input['same_as_customer'] ?? false, FILTER_VALIDATE_BOOLEAN);

        $ids = $input['customer_ids'] ?? null;
        if ((!is_array($ids) || !$ids) && !empty($input['customer_id'])) {
            $input['customer_ids'] = [$input['customer_id']];
        }

        $existingIds = $consigneeId
            ? ConsigneeAddress::where('consignee_id', $consigneeId)->pluck('id')->map(fn ($i) => (int) $i)->all()
            : [];
        $contacts = is_array($input['contacts'] ?? null) ? $input['contacts'] : [];
        $main = PartyContacts::mainIndex($contacts, $existingIds);
        $mainCountry = $contacts[$main]['country'] ?? null;

        $input['gst_applicable'] = Gst::applicableFor($mainCountry);
        if (isset($input['gst_number']) && is_string($input['gst_number'])) {
            $input['gst_number'] = strtoupper(trim($input['gst_number']));
        }
        // A Same-as-Customer consignee takes its own customer's GST number when none is sent.
        if ($mirror && $input['gst_applicable'] === 'Yes' && empty($input['gst_number'])) {
            $first = is_array($input['customer_ids'] ?? null) ? (int) reset($input['customer_ids']) : 0;
            $input['gst_number'] = $first ? Customer::whereKey($first)->value('gst_number') : null;
        }
        $input = CustomerForm::normalizeTin($input);
        $international = $input['gst_applicable'] !== 'Yes';
        // ...and its customer's TIN (international) the same way.
        // Consignee Category: trimmed, empty = none; a Same-as-Customer copy takes its customer's.
        if (array_key_exists('type', $input)) {
            $input['type'] = is_string($input['type']) && trim($input['type']) !== '' ? trim($input['type']) : null;
        }
        if ($mirror && empty($input['type'])) {
            $first = is_array($input['customer_ids'] ?? null) ? (int) reset($input['customer_ids']) : 0;
            if ($first) $input['type'] = Customer::whereKey($first)->value('type');
        }
        if ($mirror && $international && empty($input['tin'])) {
            $first = is_array($input['customer_ids'] ?? null) ? (int) reset($input['customer_ids']) : 0;
            $input['tin'] = $first ? Customer::whereKey($first)->value('tin') : null;
        }

        $sameScope = function ($q) use ($clientId, $branchId) {
            $q->whereNull('deleted_at');
            $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
            $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        };

        $rules = [
            'customer_ids'     => 'required|array|min:1',
            // Bulk import: the ids come from a lookup of the branch's own customers already.
            'customer_ids.*'   => PartyBulkIndex::active() && !$consigneeId ? 'integer' : 'integer|exists:customers,id',
            'company_name'     => 'required|string|max:255',
            'legal_name'       => 'required|string|max:255',
            'type'             => 'nullable|string|max:64',
            'classification'   => 'nullable|string|max:64',
            'risk_level'       => 'required|string|max:32',
            'website'          => 'nullable|string|max:500',
            'status'           => 'nullable|in:Active,Inactive',
            'same_as_customer' => 'sometimes|boolean',
            'gst_applicable'   => ['nullable', Rule::in(['Yes', 'No'])],
            'gst_number'       => [
                'nullable', 'required_if:gst_applicable,Yes', 'string', 'regex:' . CustomerForm::GSTIN_RE,
                function ($attribute, $value, $fail) use ($input, $mirror, $sameScope, $consigneeId) {
                    if ($mirror || ($input['gst_applicable'] ?? null) !== 'Yes') return;
                    // Same-as-Customer copies carry their customer's GST — not a clash (matches gst-available).
                    $exists = ($consigneeId ? null : PartyBulkIndex::has('gst', (string) $value))
                        ?? Consignee::query()->where($sameScope)->where('same_as_customer', false)
                        ->where('gst_number', strtoupper(trim((string) $value)))
                        ->when($consigneeId, fn ($q) => $q->where('id', '!=', $consigneeId))
                        ->exists();
                    if ($exists) $fail('This GST Number is already used by another consignee in this branch.');
                },
            ],
            // A Same-as-Customer copy follows its customer's TIN, so it is never blocked on it.
            'tin'              => CustomerForm::tinRules($international, !$mirror && ($consigneeId === null || array_key_exists('tin', $input))),
        ] + PartyContacts::rules($input);

        if (!$mirror) {
            $rules['legal_name'] = [
                'required', 'string', 'max:255',
                function ($attribute, $value, $fail) use ($sameScope, $consigneeId) {
                    $exists = ($consigneeId ? null : PartyBulkIndex::has('legal', (string) $value))
                        ?? Consignee::query()->where($sameScope)
                        ->whereRaw('LOWER(legal_name) = ?', [mb_strtolower(trim((string) $value))])
                        ->when($consigneeId, fn ($q) => $q->where('id', '!=', $consigneeId))
                        ->exists();
                    if ($exists) $fail('This legal name is already used by another consignee in this branch.');
                },
            ];
            $rules["contacts.{$main}.cp_email"] = ['required', 'email', 'max:255', 'regex:' . PartyContacts::EMAIL_RE,
                !$consigneeId && PartyBulkIndex::active()
                    ? function ($attribute, $value, $fail) {
                        if (PartyBulkIndex::has('email', (string) $value)) $fail('This email is already used by another consignee in this branch.');
                    }
                    : Rule::unique('consignees', 'primary_email')->where($sameScope)->ignore($consigneeId)];
            $rules["contacts.{$main}.cp_contact"] = [
            'required', 'string', 'regex:' . PartyContacts::PHONE_RE,
                function ($attribute, $value, $fail) use ($clientId, $branchId, $consigneeId) {
                    $exists = ($consigneeId ? null : PartyBulkIndex::has('phone', (string) $value))
                        ?? ConsigneeAddress::query()
                        ->where('cp_contact', $value)
                        ->where('is_primary', true)
                        ->whereHas('consignee', function ($q) use ($clientId, $branchId, $consigneeId) {
                            $q->whereNull('deleted_at');
                            $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
                            $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
                            if ($consigneeId) $q->where('id', '!=', $consigneeId);
                        })
                        ->exists();
                    if ($exists) $fail('This phone number is already used by another consignee in this branch.');
                },
            ];
        }

        try {
            $data = Validator::make($input, $rules, [
                'gst_number.required_if' => 'GST Number is required for an India (domestic) consignee.',
                'gst_number.regex'       => CustomerForm::GSTIN_MSG,
                'tin.required'           => 'Tax Identification Number (TIN) is required for an international consignee.',
                'tin.regex'              => CustomerForm::TIN_MSG,
                "contacts.{$main}.cp_email.unique" => 'This email is already used by another consignee in this branch.',
            ], PartyContacts::attributes())->validate();

            if ($errors = PartyContacts::crossRowErrors($data['contacts'], $main, 'consignee')) {
                throw ValidationException::withMessages($errors);
            }
        } catch (ValidationException $e) {
            throw $legacy ? PartyContacts::legacyKeys($e, $main) : $e;
        }

        if (($data['gst_applicable'] ?? null) !== 'Yes') $data['gst_number'] = null;
        $data = CustomerForm::finishTin($data, $international);

        // customer_ids[0] is the consignee's OWN customer (the one a Same-as-Customer consignee mirrors).
        $data['customer_ids']    = array_values(array_unique(array_map('intval', $data['customer_ids'])));
        $data['customer_id']     = $data['customer_ids'][0];
        $data['same_as_customer'] = array_key_exists('same_as_customer', $data) ? (bool) $data['same_as_customer'] : null;
        $data['contacts']        = PartyContacts::prepare($data['contacts']);
        $data['main']            = $main;
        $data['primary_address'] = $data['contacts'][$main];
        $data['origin']          = Gst::isDomestic($mainCountry) ? 'domestic' : 'international';
        $data['legacy']          = $legacy;

        return $data;
    }

    /* ───────────────────── linkage checks (422 / 404) ───────────────────── */

    public static function assertCustomersInScope($user, array $customerIds): void
    {
        $ids = array_values(array_unique(array_map('intval', $customerIds)));
        $found = Customer::query()->forUser($user)->whereIn('id', $ids)->count();
        if ($found !== count($ids)) abort(404, 'Customer not found');
    }

    /**
     * @param array<int, array{name: string, country: ?string, emails: array<string, true>}>|null $known
     *        the customers read ahead by a bulk import (id => …); null reads them here.
     */
    public static function assertCountryCompatible(?string $consigneeCountry, array $customerIds, ?array $known = null): void
    {
        $ids = array_values(array_filter(array_map('intval', $customerIds)));
        if (empty($ids)) return;

        $consigneeDomestic = Gst::isDomestic($consigneeCountry);
        $bad = [];
        $list = $known !== null
            ? array_map(fn ($id) => (object) ['company_name' => $known[$id]['name'] ?? '', 'country' => $known[$id]['country'] ?? null], $ids)
            : Customer::query()->whereIn('id', $ids)->with('primaryAddress:id,customer_id,country')->get(['id', 'company_name'])
                ->map(fn ($c) => (object) ['company_name' => $c->company_name, 'country' => optional($c->primaryAddress)->country])->all();
        foreach ($list as $c) {
            $cCountry = $c->country;
            if (Gst::isDomestic($cCountry) !== $consigneeDomestic) {
                $bad[] = $c->company_name . ' (' . (trim((string) $cCountry) ?: 'no country') . ')';
            }
        }

        if (!empty($bad)) {
            $side = $consigneeDomestic ? 'in India' : 'outside India';
            abort(response()->json([
                'message' => 'This consignee is in ' . ($consigneeDomestic ? 'India' : (trim((string) $consigneeCountry) ?: 'no country'))
                    . ', so it can only be mapped to customers ' . $side . '. Not allowed: ' . implode(', ', $bad) . '.',
                'errors'  => ['customer_ids' => ['Customer and consignee must both be in India, or both outside it.']],
            ], 422));
        }
    }

    public static function assertSingleMirrorPerCustomer(int $customerId, bool $intendsMirror, ?int $ignoreConsigneeId): void
    {
        if (!$intendsMirror) return;
        $exists = Consignee::query()
            ->where('customer_id', $customerId)
            ->where('same_as_customer', true)
            ->when($ignoreConsigneeId !== null, fn ($q) => $q->where('id', '!=', $ignoreConsigneeId))
            ->exists();
        if ($exists) {
            abort(response()->json([
                'message' => 'Only one same-as-customer consignee is allowed per customer.',
                'errors'  => ['same_as_customer' => ['This customer already has a same-as-customer consignee. Untick the toggle or pick a different customer.']],
            ], 422));
        }
    }

    public static function assertContactEmailNotCustomers(?string $cpEmail, bool $isMirror, array $customerIds, string $errorKey = 'contacts.0.cp_email', ?array $known = null): void
    {
        if ($isMirror) return;
        $email = mb_strtolower(trim((string) $cpEmail));
        $ids = array_values(array_filter(array_map('intval', $customerIds)));
        if ($email === '' || empty($ids)) return;

        $clash = $known !== null
            ? array_values(array_map(fn ($id) => $known[$id]['name'], array_filter($ids, fn ($id) => isset($known[$id]['emails'][$email]))))
            : Customer::query()
                ->whereIn('customers.id', $ids)
                ->whereHas('addresses', fn ($q) => $q->whereRaw('LOWER(cp_email) = ?', [$email]))
                ->pluck('company_name')
                ->all();

        if (!empty($clash)) {
            abort(response()->json([
                'message' => 'This contact person email is already used by ' . implode(', ', $clash)
                    . '. A consignee that is not the same as the customer needs its own contact email, or tick "Same as customer".',
                'errors'  => [$errorKey => ['Already used by the mapped customer. Use a different email, or tick "Same as customer".']],
            ], 422));
        }
    }

    /** Every check that needs the database beyond the field rules. */
    /**
     * $known: the customers a bulk import read ahead from the branch (see PartyBulkSheet), so the
     * scope check is already done and the country / email checks read memory.
     */
    public static function assertLinkage($user, array $data, ?Consignee $existing = null, ?array $known = null): void
    {
        if ($known === null) {
            // The linked customers once, with their contacts: the scope, country and email checks
            // below read them from memory (they were four queries, each about the same customers).
            $ids = array_values(array_unique(array_map('intval', $data['customer_ids'])));
            $rows = Customer::query()->forUser($user)->whereIn('id', $ids)
                ->with('addresses:id,customer_id,country,cp_email,is_primary')
                ->get(['id', 'company_name']);
            if ($rows->count() !== count($ids)) abort(404, 'Customer not found');
            $known = [];
            foreach ($rows as $c) {
                $emails = [];
                foreach ($c->addresses as $a) if (trim((string) $a->cp_email) !== '') $emails[mb_strtolower(trim($a->cp_email))] = true;
                $known[(int) $c->id] = ['name' => (string) $c->company_name, 'country' => $c->addresses->firstWhere('is_primary', true)?->country, 'emails' => $emails];
            }
        }
        self::assertCountryCompatible($data['primary_address']['country'] ?? null, $data['customer_ids'], $known);
        $mirror = $data['same_as_customer'] ?? ($existing ? (bool) $existing->same_as_customer : false);
        self::assertSingleMirrorPerCustomer((int) $data['customer_id'], (bool) $mirror, $existing?->id);
        self::assertContactEmailNotCustomers(
            $data['primary_address']['cp_email'] ?? null, (bool) $mirror, $data['customer_ids'],
            !empty($data['legacy']) ? 'primary_address.cp_email' : 'contacts.' . (int) ($data['main'] ?? 0) . '.cp_email',
            $known,
        );
    }

    /* ───────────────────── save ───────────────────── */

    public static function columns(array $data): array
    {
        return [
            'customer_id'    => (int) $data['customer_id'],
            'company_name'   => $data['company_name'],
            'legal_name'     => $data['legal_name']     ?? null,
            'classification' => $data['classification'] ?? null,
            'risk_level'     => $data['risk_level']     ?? null,
            'gst_applicable' => $data['gst_applicable'] ?? null,
            'gst_number'     => $data['gst_number']     ?? null,
            'website'        => $data['website']        ?? null,
            'primary_email'  => $data['primary_address']['cp_email'] ?? null,
        ] + (array_key_exists('tin', $data) ? ['tin' => $data['tin']] : [])
          // An edit that leaves `type` out keeps the saved category.
          + (array_key_exists('type', $data) ? ['type' => $data['type']] : []);
    }

    public static function create(array $data, $user, $clientId, $branchId): Consignee
    {
        return DB::transaction(function () use ($data, $user, $clientId, $branchId) {
            if ($clientId !== null) {
                DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
            }

            $consignee = Consignee::create(self::columns($data) + [
                'client_id'        => $clientId,
                'branch_id'        => $branchId,
                'created_by'       => optional($user)->id,
                'consignee_code'   => self::nextCode($clientId, $branchId),
                'segment'          => SegmentGuard::forCustomers($data['customer_ids']) ?: null,
                'segment_ids'      => SegmentGuard::idsForCustomers($data['customer_ids']) ?: null,
                'status'           => $data['status'] ?? 'Active',
                'same_as_customer' => (bool) ($data['same_as_customer'] ?? false),
            ]);

            $rows = $data['contacts'];
            $mainRow = array_splice($rows, $data['main'], 1);
            PartyContacts::sync($consignee, ConsigneeAddress::class, 'consignee_id', array_merge($mainRow, $rows), 'consignee_contacts/');

            $consignee->customers()->sync($data['customer_ids']);

            return $consignee->load(['primaryAddress', 'addresses', 'customer', 'customers.primaryAddress']);
        });
    }

    /**
     * Bulk import save: what create() writes for each record, in a handful of statements (see
     * CustomerForm::createMany). Segments follow the linked customers, read once for the file.
     *
     * @return array<int, array{id: int, consignee_code: string, company_name: string}> in file order
     */
    public static function createMany(array $datas, $user, $clientId, $branchId): array
    {
        if (!$datas) return [];

        return DB::transaction(function () use ($datas, $user, $clientId, $branchId) {
            if ($clientId !== null) {
                DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
            }

            $emails = array_map(fn ($d) => $d['primary_address']['cp_email'] ?? null, $datas);
            \App\Support\EmailGuard::warm('consignee', $emails, $clientId, [], $branchId);
            foreach ($datas as $i => $d) {
                if ($c = \App\Support\EmailGuard::conflict('consignee', $emails[$i], $clientId, [], $branchId)) {
                    throw ValidationException::withMessages(['primary_email' => [\App\Support\EmailGuard::message($c)]]);
                }
            }

            // Every linked customer once: their segments become the consignee's (SegmentGuard::forCustomers / idsForCustomers).
            $custIds = array_values(array_unique(array_merge(...array_map(fn ($d) => $d['customer_ids'], $datas))));
            $customers = Customer::whereIn('id', $custIds)->get()->keyBy('id');
            $segOf = function (array $ids) use ($customers) {
                $names = []; $seen = []; $segIds = [];
                foreach ($ids as $id) {
                    if (!$c = $customers->get($id)) continue;
                    foreach (SegmentGuard::names($c->segment) as $name) {
                        $k = mb_strtolower($name);
                        if (isset($seen[$k])) continue;
                        $seen[$k] = true;
                        $names[] = $name;
                    }
                    foreach (SegmentGuard::idsOf($c) as $sid) if (!in_array($sid, $segIds, true)) $segIds[] = $sid;
                }
                return [implode(', ', $names) ?: null, $segIds ?: null];
            };

            $n   = (int) substr(self::nextCode($clientId, $branchId), 3);
            $now = now();
            $out = [];
            foreach (array_chunk($datas, 200, true) as $chunk) {
                $rows = [];
                foreach ($chunk as $i => $d) {
                    [$segment, $segmentIds] = $segOf($d['customer_ids']);
                    $rows[$i] = self::columns($d) + [
                        'client_id'        => $clientId,
                        'branch_id'        => $branchId,
                        'created_by'       => optional($user)->id,
                        'consignee_code'   => 'CN-' . str_pad((string) $n++, 3, '0', STR_PAD_LEFT),
                        'segment'          => $segment,
                        'segment_ids'      => $segmentIds !== null ? json_encode($segmentIds) : null,
                        'status'           => $d['status'] ?? 'Active',
                        'same_as_customer' => (bool) ($d['same_as_customer'] ?? false),
                        'created_at'       => $now,
                        'updated_at'       => $now,
                    ];
                }
                $keys = array_unique(array_merge(...array_map('array_keys', $rows)));
                DB::table('consignees')->insert(array_values(array_map(fn ($r) => array_merge(array_fill_keys($keys, null), $r), $rows)));

                $ids = Consignee::withTrashed()
                    ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
                    ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId))
                    ->whereIn('consignee_code', array_column($rows, 'consignee_code'))
                    ->pluck('id', 'consignee_code');

                $contacts = [];
                $links = [];
                foreach ($chunk as $i => $d) {
                    $id = (int) $ids[$rows[$i]['consignee_code']];
                    $list = $d['contacts'];
                    $main = array_splice($list, $d['main'], 1);
                    foreach (array_merge($main, $list) as $k => $c) {
                        $contacts[] = array_intersect_key($c, array_flip(PartyContacts::FIELDS)) + [
                            'consignee_id' => $id, 'is_primary' => $k === 0, 'created_at' => $now, 'updated_at' => $now,
                        ];
                    }
                    foreach ($d['customer_ids'] as $cid) {
                        $links[] = ['consignee_id' => $id, 'customer_id' => (int) $cid, 'created_at' => $now, 'updated_at' => $now];
                    }
                    $out[$i] = ['id' => $id, 'consignee_code' => $rows[$i]['consignee_code'], 'company_name' => $d['company_name']];
                }
                $ck = array_unique(array_merge(...array_map('array_keys', $contacts)));
                foreach (array_chunk($contacts, 500) as $part) {
                    DB::table('consignee_addresses')->insert(array_map(fn ($r) => array_merge(array_fill_keys($ck, null), $r), $part));
                }
                foreach (array_chunk($links, 1000) as $part) DB::table('consignee_customer')->insert($part);
            }

            ksort($out);
            return array_values($out);
        });
    }

    public static function nextCode($clientId, $branchId = null): string
    {
        $q = Consignee::withTrashed()
            ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId));

        // Postgres finds the highest number itself: every code of the branch (thousands) was
        // downloaded on each create. Same pattern as below; other drivers keep the PHP scan.
        if (DB::connection()->getDriverName() === 'pgsql') {
            $max = (int) $q->selectRaw("max((substring(consignee_code from '^CN-0*([0-9]+)$'))::numeric) as m")->value('m');
            return 'CN-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
        }
        $codes = $q->pluck('consignee_code');

        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^CN-0*(\d+)$/', (string) $c, $m)) $max = max($max, (int) $m[1]);
        }

        return 'CN-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
