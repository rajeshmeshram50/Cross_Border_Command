<?php

namespace App\Services\Sales;

use App\Models\Customer;
use App\Models\CustomerAddress;
use App\Support\Gst;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Add / Edit Customer — validation + save, shared by the API (POST / PUT /customers)
 * and the bulk import.
 */
final class CustomerForm
{
    public const GSTIN_RE = '/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/';
    public const GSTIN_MSG = 'Invalid GST format. Expected 15 characters: 2 digits, 5 letters, 4 digits, 1 letter, 1 digit/letter, Z, 1 digit/letter (e.g. 27AADCI6120M1ZH).';
    /** International: Tax Identification Number — same rule as the Add / Edit form (3–32 characters). */
    public const TIN_RE  = '#^[A-Z0-9][A-Z0-9 /-]{2,31}$#';
    public const TIN_MSG = 'TIN may contain only letters, digits, spaces, "/" and "-" (3–32 characters).';

    /** Upper-case and single-space the TIN when it is sent. */
    public static function normalizeTin(array $input): array
    {
        if (isset($input['tin']) && is_string($input['tin'])) {
            $input['tin'] = strtoupper(preg_replace('/\s+/', ' ', trim($input['tin'])));
        }
        return $input;
    }

    /**
     * TIN rules. International: required when `$required` (a create, or the key is sent on an
     * edit — an edit that leaves `tin` out keeps the saved value). Domestic: ignored (saved as null).
     */
    public static function tinRules(bool $international, bool $required): array
    {
        return $international
            ? [$required ? 'required' : 'nullable', 'string', 'max:32', 'regex:' . self::TIN_RE]
            : ['nullable'];
    }

    /** Domestic → TIN null; international edit without the key → TIN left out (kept). */
    public static function finishTin(array $data, bool $international): array
    {
        if (!$international) $data['tin'] = null;
        return $data;
    }

    /**
     * @return array validated data + `contacts` (prepared rows), `main` (index of the
     *               main contact), `primary_address` (= the main contact), `origin`
     * @throws ValidationException
     */
    public static function validate(array $input, ?int $customerId, $clientId, $branchId): array
    {
        [$input, $legacy] = PartyContacts::normalize($input);

        $existingIds = $customerId
            ? CustomerAddress::where('customer_id', $customerId)->pluck('id')->map(fn ($i) => (int) $i)->all()
            : [];
        $contacts = is_array($input['contacts'] ?? null) ? $input['contacts'] : [];
        $main = PartyContacts::mainIndex($contacts, $existingIds);
        $mainCountry = $contacts[$main]['country'] ?? null;

        if (isset($input['gst_number']) && is_string($input['gst_number'])) {
            $input['gst_number'] = strtoupper(trim($input['gst_number']));
        }
        $input['gst_applicable'] = Gst::applicableFor($mainCountry);
        $input = self::normalizeTin($input);
        $international = $input['gst_applicable'] !== 'Yes';

        $sameScope = function ($q) use ($clientId, $branchId) {
            $q->whereNull('deleted_at');
            $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
            $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        };

        $rules = [
            'company_name'   => 'required|string|max:255',
            'legal_name'     => [
                'required', 'string', 'max:255',
                function ($attribute, $value, $fail) use ($sameScope, $customerId) {
                    $exists = ($customerId ? null : PartyBulkIndex::has('legal', (string) $value))
                        ?? Customer::query()->where($sameScope)
                        ->whereRaw('LOWER(legal_name) = ?', [mb_strtolower(trim((string) $value))])
                        ->when($customerId, fn ($q) => $q->where('id', '!=', $customerId))
                        ->exists();
                    if ($exists) $fail('This legal name is already used by another customer in this branch.');
                },
            ],
            'type'           => 'required|string|max:64',
            'segment'        => 'required_without:segment_ids|nullable|string|max:1024',
            'segment_ids'    => 'required_without:segment|nullable|array',
            'segment_ids.*'  => 'integer',
            'classification' => 'required|string|max:64',
            'risk_level'     => 'required|string|max:32',
            'gst_applicable' => ['nullable', Rule::in(['Yes', 'No'])],
            // Domestic: GSTIN format + no other customer in this branch with the same number.
            // (The old "first 2 digits = state code" check is intentionally gone.)
            'gst_number'     => [
                'nullable', 'required_if:gst_applicable,Yes', 'string', 'regex:' . self::GSTIN_RE,
                function ($attribute, $value, $fail) use ($input, $sameScope, $customerId) {
                    if (($input['gst_applicable'] ?? null) !== 'Yes') return;
                    $exists = ($customerId ? null : PartyBulkIndex::has('gst', (string) $value))
                        ?? Customer::query()->where($sameScope)
                        ->where('gst_number', strtoupper(trim((string) $value)))
                        ->when($customerId, fn ($q) => $q->where('id', '!=', $customerId))
                        ->exists();
                    if ($exists) $fail('This GST Number is already used by another customer in this branch.');
                },
            ],
            'tin'            => self::tinRules($international, $customerId === null || array_key_exists('tin', $input)),
            'website'        => 'nullable|string|max:500',
            'status'         => 'nullable|in:Active,Inactive',
        ] + PartyContacts::rules($input);

        // The main contact's email / phone identify the customer in the branch
        // (an explicit key replaces the contacts.* rules, so the format rules are repeated here).
        $rules["contacts.{$main}.cp_email"] = ['required', 'email', 'max:255', 'regex:' . PartyContacts::EMAIL_RE,
            // Bulk import: the email is looked up in the file's index (PartyBulkIndex), not per row.
            !$customerId && PartyBulkIndex::active()
                ? function ($attribute, $value, $fail) {
                    if (PartyBulkIndex::has('email', (string) $value)) $fail('This email is already used by another customer in this branch.');
                }
                : Rule::unique('customers', 'primary_email')->where($sameScope)->ignore($customerId)];
        $rules["contacts.{$main}.cp_contact"] = [
            'required', 'string', 'regex:' . PartyContacts::PHONE_RE,
            function ($attribute, $value, $fail) use ($clientId, $branchId, $customerId) {
                $exists = ($customerId ? null : PartyBulkIndex::has('phone', (string) $value))
                    ?? CustomerAddress::query()
                    ->where('cp_contact', $value)
                    ->where('is_primary', true)
                    ->whereHas('customer', function ($q) use ($clientId, $branchId, $customerId) {
                        $q->whereNull('deleted_at');
                        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
                        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
                        if ($customerId) $q->where('id', '!=', $customerId);
                    })
                    ->exists();
                if ($exists) $fail('This phone number is already used by another customer in this branch.');
            },
        ];

        try {
            $data = Validator::make($input, $rules, [
                'gst_number.required_if' => 'GST Number is required for an India (domestic) customer.',
                'gst_number.regex'       => self::GSTIN_MSG,
                'tin.required'           => 'Tax Identification Number (TIN) is required for an international customer.',
                'tin.regex'              => self::TIN_MSG,
                "contacts.{$main}.cp_email.unique" => 'This email is already used by another customer in this branch.',
            ], PartyContacts::attributes())->validate();

            if ($errors = PartyContacts::crossRowErrors($data['contacts'], $main, 'customer')) {
                throw ValidationException::withMessages($errors);
            }
        } catch (ValidationException $e) {
            throw $legacy ? PartyContacts::legacyKeys($e, $main) : $e;
        }

        if (($data['gst_applicable'] ?? null) !== 'Yes') $data['gst_number'] = null;
        $data = self::finishTin($data, $international);

        $data['contacts']        = PartyContacts::prepare($data['contacts']);
        $data['main']            = $main;
        $data['primary_address'] = $data['contacts'][$main];
        $data['origin']          = Gst::isDomestic($mainCountry) ? 'domestic' : 'international';

        return $data;
    }

    /** Columns written to `customers` from validated data. */
    public static function columns(array $data): array
    {
        return [
            'company_name'   => $data['company_name'],
            'legal_name'     => $data['legal_name']     ?? null,
            'type'           => $data['type']           ?? null,
            'segment'        => $data['segment']        ?? null,
            'segment_ids'    => $data['segment_ids']    ?? null,
            'classification' => $data['classification'] ?? null,
            'risk_level'     => $data['risk_level']     ?? null,
            'gst_applicable' => $data['gst_applicable'] ?? null,
            'gst_number'     => $data['gst_number']     ?? null,
            'website'        => $data['website']        ?? null,
            'primary_email'  => $data['primary_address']['cp_email'] ?? null,
        ] + (array_key_exists('tin', $data) ? ['tin' => $data['tin']] : []);
    }

    /** Create the customer + its contacts (code generated under a client lock). */
    public static function create(array $data, $user, $clientId, $branchId): Customer
    {
        return DB::transaction(function () use ($data, $user, $clientId, $branchId) {
            if ($clientId !== null) {
                DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
            }

            $customer = Customer::create(self::columns($data) + [
                'client_id'     => $clientId,
                'branch_id'     => $branchId,
                'created_by'    => optional($user)->id,
                'customer_code' => self::nextCode($clientId, $branchId),
                'status'        => $data['status'] ?? 'Active',
                'is_map_lead'   => 'No',
            ]);

            // Main contact first so it gets the lowest id (= the record's primary).
            $rows = $data['contacts'];
            $mainRow = array_splice($rows, $data['main'], 1);
            PartyContacts::sync($customer, CustomerAddress::class, 'customer_id', array_merge($mainRow, $rows), 'customer_contacts/');

            return $customer->load(['primaryAddress', 'addresses']);
        });
    }

    /**
     * Bulk import save: the same rows create() writes, in a handful of statements instead of
     * ~11 per record (lock, every code of the branch, email check, insert, contact sync,
     * primary refresh, reload). Codes run on from nextCode(); the main contact is inserted
     * first and flagged primary, as sync() + refreshPrimary() leave it.
     *
     * @param  array<int, array> $datas validated data (validate()) in file order
     * @return array<int, array{id: int, customer_code: string, company_name: string}> in the same order
     */
    public static function createMany(array $datas, $user, $clientId, $branchId): array
    {
        if (!$datas) return [];

        return DB::transaction(function () use ($datas, $user, $clientId, $branchId) {
            if ($clientId !== null) {
                DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
            }

            // The model's saving hook (EnforcesUniqueEmail) is not run by a bulk insert: ask
            // the same question for every email in one pass, then per row from memory.
            $emails = array_map(fn ($d) => $d['primary_address']['cp_email'] ?? null, $datas);
            \App\Support\EmailGuard::warm('customer', $emails, $clientId, [], $branchId);
            foreach ($datas as $i => $d) {
                if ($c = \App\Support\EmailGuard::conflict('customer', $emails[$i], $clientId, [], $branchId)) {
                    throw ValidationException::withMessages(['primary_email' => [\App\Support\EmailGuard::message($c)]]);
                }
            }

            $n   = (int) substr(self::nextCode($clientId, $branchId), 2);
            $now = now();
            $out = [];
            foreach (array_chunk($datas, 200, true) as $chunk) {
                $rows = [];
                foreach ($chunk as $i => $d) {
                    $code = 'C-' . str_pad((string) $n++, 3, '0', STR_PAD_LEFT);
                    $cols = self::columns($d);
                    $cols['segment_ids'] = $cols['segment_ids'] !== null ? json_encode(array_values($cols['segment_ids'])) : null;
                    $rows[$i] = $cols + [
                        'client_id'     => $clientId,
                        'branch_id'     => $branchId,
                        'created_by'    => optional($user)->id,
                        'customer_code' => $code,
                        'status'        => $d['status'] ?? 'Active',
                        'is_map_lead'   => 'No',
                        'created_at'    => $now,
                        'updated_at'    => $now,
                    ];
                }
                // Same columns on every row, so one multi-row insert.
                $keys = array_unique(array_merge(...array_map('array_keys', $rows)));
                DB::table('customers')->insert(array_values(array_map(fn ($r) => array_merge(array_fill_keys($keys, null), $r), $rows)));

                $ids = Customer::withTrashed()
                    ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
                    ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId))
                    ->whereIn('customer_code', array_column($rows, 'customer_code'))
                    ->pluck('id', 'customer_code');

                $contacts = [];
                foreach ($chunk as $i => $d) {
                    $id = (int) $ids[$rows[$i]['customer_code']];
                    $list = $d['contacts'];
                    $main = array_splice($list, $d['main'], 1);
                    foreach (array_merge($main, $list) as $k => $c) {
                        $contacts[] = array_intersect_key($c, array_flip(PartyContacts::FIELDS)) + [
                            'customer_id' => $id, 'is_primary' => $k === 0, 'created_at' => $now, 'updated_at' => $now,
                        ];
                    }
                    $out[$i] = ['id' => $id, 'customer_code' => $rows[$i]['customer_code'], 'company_name' => $d['company_name']];
                }
                $ck = array_unique(array_merge(...array_map('array_keys', $contacts)));
                foreach (array_chunk($contacts, 500) as $part) {
                    DB::table('customer_addresses')->insert(array_map(fn ($r) => array_merge(array_fill_keys($ck, null), $r), $part));
                }
            }

            ksort($out);
            return array_values($out);
        });
    }

    public static function nextCode($clientId, $branchId = null): string
    {
        $q = Customer::withTrashed()
            ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId));

        // Postgres finds the highest number itself: every code of the branch (thousands) was
        // downloaded on each create. Same pattern as below; other drivers keep the PHP scan.
        if (DB::connection()->getDriverName() === 'pgsql') {
            $max = (int) $q->selectRaw("max((substring(customer_code from '^C-0*([0-9]+)$'))::numeric) as m")->value('m');
            return 'C-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
        }
        $codes = $q->pluck('customer_code');

        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^C-0*(\d+)$/', (string) $c, $m)) $max = max($max, (int) $m[1]);
        }

        return 'C-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
