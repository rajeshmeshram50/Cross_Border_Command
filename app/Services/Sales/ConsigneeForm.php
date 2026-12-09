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
            'customer_ids.*'   => 'integer|exists:customers,id',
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
                    $exists = Consignee::query()->where($sameScope)->where('same_as_customer', false)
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
                    $exists = Consignee::query()->where($sameScope)
                        ->whereRaw('LOWER(legal_name) = ?', [mb_strtolower(trim((string) $value))])
                        ->when($consigneeId, fn ($q) => $q->where('id', '!=', $consigneeId))
                        ->exists();
                    if ($exists) $fail('This legal name is already used by another consignee in this branch.');
                },
            ];
            $rules["contacts.{$main}.cp_email"] = ['required', 'email', 'max:255', 'regex:' . PartyContacts::EMAIL_RE, Rule::unique('consignees', 'primary_email')->where($sameScope)->ignore($consigneeId)];
            $rules["contacts.{$main}.cp_contact"] = [
            'required', 'string', 'regex:' . PartyContacts::PHONE_RE,
                function ($attribute, $value, $fail) use ($clientId, $branchId, $consigneeId) {
                    $exists = ConsigneeAddress::query()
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

    public static function assertCountryCompatible(?string $consigneeCountry, array $customerIds): void
    {
        $ids = array_values(array_filter(array_map('intval', $customerIds)));
        if (empty($ids)) return;

        $consigneeDomestic = Gst::isDomestic($consigneeCountry);
        $bad = [];
        foreach (Customer::query()->whereIn('id', $ids)->with('primaryAddress:id,customer_id,country')->get(['id', 'company_name']) as $c) {
            $cCountry = optional($c->primaryAddress)->country;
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

    public static function assertContactEmailNotCustomers(?string $cpEmail, bool $isMirror, array $customerIds, string $errorKey = 'contacts.0.cp_email'): void
    {
        if ($isMirror) return;
        $email = mb_strtolower(trim((string) $cpEmail));
        $ids = array_values(array_filter(array_map('intval', $customerIds)));
        if ($email === '' || empty($ids)) return;

        $clash = Customer::query()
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
    public static function assertLinkage($user, array $data, ?Consignee $existing = null): void
    {
        self::assertCustomersInScope($user, $data['customer_ids']);
        self::assertCountryCompatible($data['primary_address']['country'] ?? null, $data['customer_ids']);
        $mirror = $data['same_as_customer'] ?? ($existing ? (bool) $existing->same_as_customer : false);
        self::assertSingleMirrorPerCustomer((int) $data['customer_id'], (bool) $mirror, $existing?->id);
        self::assertContactEmailNotCustomers(
            $data['primary_address']['cp_email'] ?? null, (bool) $mirror, $data['customer_ids'],
            !empty($data['legacy']) ? 'primary_address.cp_email' : 'contacts.' . (int) ($data['main'] ?? 0) . '.cp_email',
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

    public static function nextCode($clientId, $branchId = null): string
    {
        $codes = Consignee::withTrashed()
            ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId))
            ->pluck('consignee_code');

        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^CN-0*(\d+)$/', (string) $c, $m)) $max = max($max, (int) $m[1]);
        }

        return 'CN-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
