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
                    $exists = Customer::query()->where($sameScope)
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
                    $exists = Customer::query()->where($sameScope)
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
        $rules["contacts.{$main}.cp_email"] = ['required', 'email', 'max:255', 'regex:' . PartyContacts::EMAIL_RE, Rule::unique('customers', 'primary_email')->where($sameScope)->ignore($customerId)];
        $rules["contacts.{$main}.cp_contact"] = [
            'required', 'string', 'regex:' . PartyContacts::PHONE_RE,
            function ($attribute, $value, $fail) use ($clientId, $branchId, $customerId) {
                $exists = CustomerAddress::query()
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

    public static function nextCode($clientId, $branchId = null): string
    {
        $codes = Customer::withTrashed()
            ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId))
            ->pluck('customer_code');

        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^C-0*(\d+)$/', (string) $c, $m)) $max = max($max, (int) $m[1]);
        }

        return 'C-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
