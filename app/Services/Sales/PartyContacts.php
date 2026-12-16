<?php

namespace App\Services\Sales;

use App\Support\Gst;
use App\Support\PostalCode;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

/**
 * Address & Contact Persons of a Customer / Consignee — one flat list.
 *
 * There is no primary / secondary contact in the API any more:
 *  - requests send `contacts[]` (rows with an `id` are updated, rows without one are
 *    created, existing rows left out are removed — ids stay stable)
 *  - responses return `contacts[]` in creation order (oldest first)
 * The oldest contact is still flagged `is_primary` in the table because other modules
 * (Leads, Quotation / PI PDFs, CLM, PO, Zoho) read the record's primary address.
 *
 * The old `primary_address` + `locations[]` payload is still accepted (turned into
 * `contacts[]`), and its validation errors keep the old keys.
 */
final class PartyContacts
{
    public const EMAIL_RE = '/^[A-Za-z0-9._%+-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$/';
    public const PHONE_RE = '/^\+?[0-9\s-]{7,15}$/';

    public const FIELDS = [
        'type', 'address_line', 'country', 'state', 'state_code', 'city', 'pin',
        'cp_name', 'cp_designation', 'cp_contact', 'cp_email', 'cp_whatsapp',
    ];

    /** @return array{0: array, 1: bool} [input with `contacts`, came in the legacy shape] */
    public static function normalize(array $input): array
    {
        $legacy = false;
        if (!array_key_exists('contacts', $input) && is_array($input['primary_address'] ?? null)) {
            $legacy = true;
            $input['contacts'] = array_merge(
                [$input['primary_address']],
                is_array($input['locations'] ?? null) ? array_values($input['locations']) : [],
            );
        }
        unset($input['primary_address'], $input['locations']);

        if (is_array($input['contacts'] ?? null)) {
            $input['contacts'] = array_values(array_map(function ($c) {
                if (!is_array($c)) return $c;
                foreach ($c as $k => $v) {
                    if (is_string($v)) $c[$k] = trim($v);
                }
                if (array_key_exists('cp_whatsapp', $c)) $c['cp_whatsapp'] = self::yesNo($c['cp_whatsapp']);
                if (isset($c['cp_email']) && is_string($c['cp_email'])) $c['cp_email'] = strtolower($c['cp_email']);
                return $c;
            }, $input['contacts']));
        }

        return [$input, $legacy];
    }

    public static function yesNo($v)
    {
        if ($v === null || $v === '') return null;
        if (is_bool($v)) return $v ? 'yes' : 'no';
        $n = strtolower(trim((string) $v));
        if (in_array($n, ['yes', 'y', 'true', '1', 'enabled', 'on'], true)) return 'yes';
        if (in_array($n, ['no', 'n', 'false', '0', 'disabled', 'off'], true)) return 'no';
        return $v;   // left as-is so the `in:yes,no` rule reports it
    }

    /**
     * The record's main contact (drives Domestic / International, GST applicability and
     * the record email): the oldest existing contact that is kept, else the first row.
     */
    public static function mainIndex(array $contacts, array $existingIds): int
    {
        $best = null;
        $bestId = PHP_INT_MAX;
        foreach ($contacts as $i => $c) {
            $id = (int) ($c['id'] ?? 0);
            if ($id > 0 && in_array($id, $existingIds, true) && $id < $bestId) {
                $best = $i;
                $bestId = $id;
            }
        }
        return $best ?? 0;
    }

    public static function rules(array $input): array
    {
        // State is required only when the address country has states in the master list.
        // Many countries (e.g. Aland Islands on some servers) have none, so the form cannot
        // offer one. Set per row: a closure rule would be skipped for an empty value.
        $stateRules = [];
        foreach ((array) ($input['contacts'] ?? []) as $i => $c) {
            $country = is_array($c) ? ($c['country'] ?? null) : null;
            $stateRules["contacts.{$i}.state"] = [
                self::countryHasStates(is_string($country) ? $country : null) ? 'required' : 'nullable',
                'string', 'max:64',
            ];
        }

        return $stateRules + [
            'contacts'                  => 'required|array|min:1|max:50',
            'contacts.*'                => 'array',
            'contacts.*.id'             => 'nullable|integer',
            'contacts.*.type'           => 'required|string|max:64',
            'contacts.*.address_line'   => 'required|string|min:4|max:75',
            'contacts.*.country'        => 'required|string|max:64',
            'contacts.*.state'          => 'nullable|string|max:64',   // per-row required, see above
            'contacts.*.city'           => 'required|string|max:64',
            'contacts.*.pin'            => ['required', 'string', PostalCode::locationRule($input, 'contacts')],
            'contacts.*.cp_name'        => 'required|string|max:255',
            'contacts.*.cp_designation' => 'required|string|max:128',
            'contacts.*.cp_contact'     => ['required', 'string', 'regex:' . self::PHONE_RE],
            'contacts.*.cp_email'       => ['required', 'email', 'max:255', 'regex:' . self::EMAIL_RE],
            'contacts.*.cp_whatsapp'    => 'nullable|in:yes,no',
        ];
    }

    /** True when the country (by name) has at least one active state in master_states. */
    public static function countryHasStates(?string $country): bool
    {
        static $cache = [];
        $key = strtolower(trim((string) $country));
        if ($key === '') return false;
        return $cache[$key] ??= DB::table('master_states')
            // master_states.country_id is a varchar column, so compare as text.
            ->join('master_countries', DB::raw('CAST(master_countries.id AS VARCHAR)'), '=', 'master_states.country_id')
            ->whereRaw('LOWER(TRIM(master_countries.name)) = ?', [$key])
            ->whereRaw('LOWER(master_states.status) = ?', ['active'])
            ->exists();
    }

    public static function attributes(): array
    {
        return [
            'contacts'                  => 'address & contact persons',
            'contacts.*.type'           => 'address type',
            'contacts.*.address_line'   => 'address',
            'contacts.*.country'        => 'country',
            'contacts.*.state'          => 'state',
            'contacts.*.city'           => 'city',
            'contacts.*.pin'            => 'PIN / ZIP code',
            'contacts.*.cp_name'        => 'contact person name',
            'contacts.*.cp_designation' => 'designation',
            'contacts.*.cp_contact'     => 'contact number',
            'contacts.*.cp_email'       => 'email',
            'contacts.*.cp_whatsapp'    => 'WhatsApp enabled',
        ];
    }

    /**
     * Checks across the rows: no repeated email / phone inside the record, and every
     * address on the same side of the India border as the main contact.
     */
    public static function crossRowErrors(array $contacts, int $main, string $party): array
    {
        $errors = [];
        $emails = [];
        $phones = [];
        $domestic = Gst::isDomestic($contacts[$main]['country'] ?? null);

        foreach ($contacts as $i => $c) {
            $email = strtolower(trim((string) ($c['cp_email'] ?? '')));
            $phone = preg_replace('/[\s-]/', '', (string) ($c['cp_contact'] ?? ''));
            if ($email !== '') {
                if (isset($emails[$email])) $errors["contacts.{$i}.cp_email"] = ["This email is already used by another contact person on this {$party}."];
                $emails[$email] = true;
            }
            if ($phone !== '') {
                if (isset($phones[$phone])) $errors["contacts.{$i}.cp_contact"] = ["This phone number is already used by another contact person on this {$party}."];
                $phones[$phone] = true;
            }
            if ($i !== $main && trim((string) ($c['country'] ?? '')) !== '' && Gst::isDomestic($c['country']) !== $domestic) {
                $errors["contacts.{$i}.country"] = [$domestic
                    ? "A domestic {$party}'s addresses must all be in India."
                    : "An international {$party}'s addresses must all be outside India."];
            }
        }

        return $errors;
    }

    /** Fill `state_code` (domestic rows) and keep only the stored columns + id. */
    public static function prepare(array $contacts): array
    {
        return array_map(function ($c) {
            $row = ['id' => isset($c['id']) ? (int) $c['id'] : null];
            foreach (self::FIELDS as $f) $row[$f] = $c[$f] ?? null;
            $row['state_code'] = Gst::isDomestic($row['country']) ? Gst::stateCodeFor($row['state']) : null;
            return $row;
        }, $contacts);
    }

    /** Old payload → old error keys (primary_address.* / locations.N.*). */
    public static function legacyKeys(ValidationException $e, int $main): ValidationException
    {
        $out = [];
        foreach ($e->errors() as $key => $msgs) {
            if (preg_match('/^contacts\.(\d+)\.(.+)$/', $key, $m)) {
                $i = (int) $m[1];
                $key = $i === $main ? "primary_address.{$m[2]}" : 'locations.' . ($i > $main ? $i - 1 : $i) . ".{$m[2]}";
            } elseif ($key === 'contacts') {
                $key = 'primary_address';
            }
            $out[$key] = $msgs;
        }
        return ValidationException::withMessages($out);
    }

    /**
     * Save the contact rows of $party: update by id, create new, delete the rest,
     * then flag the oldest row as the (internal) primary.
     */
    public static function sync(Model $party, string $addressClass, string $fk, array $contacts, string $cardPrefix): void
    {
        $existing = $addressClass::query()->where($fk, $party->id)->get()->keyBy('id');
        $keep = [];

        foreach ($contacts as $c) {
            $attrs = array_intersect_key($c, array_flip(self::FIELDS));
            $id = (int) ($c['id'] ?? 0);
            if (!($id > 0 && $existing->has($id))) {
                // No id (e.g. the old primary_address / locations payload): reuse the existing
                // row with the same email, else the same phone, so ids and business cards survive.
                $id = self::matchExisting($existing, $c, $contacts, $keep);
            }
            if ($id > 0 && $existing->has($id)) {
                $existing[$id]->update($attrs);
                $keep[] = $id;
            } else {
                $keep[] = $addressClass::create($attrs + [$fk => $party->id, 'is_primary' => false])->id;
            }
        }

        foreach ($existing as $id => $row) {
            if (in_array($id, $keep, true)) continue;
            self::deleteCard($row, $cardPrefix);
            $row->delete();
        }

        self::refreshPrimary($addressClass, $fk, (int) $party->id);
    }

    /** Existing row (not claimed by an id in the payload, not already reused) with the same email, else phone. */
    private static function matchExisting($existing, array $c, array $contacts, array $keep): int
    {
        $claimed = array_merge($keep, array_filter(array_map(fn ($r) => (int) ($r['id'] ?? 0), $contacts)));
        $free = $existing->reject(fn ($row, $id) => in_array((int) $id, $claimed, true));

        $email = strtolower(trim((string) ($c['cp_email'] ?? '')));
        if ($email !== '') {
            $hit = $free->first(fn ($row) => strtolower(trim((string) $row->cp_email)) === $email);
            if ($hit) return (int) $hit->id;
        }
        $phone = preg_replace('/[\s-]/', '', (string) ($c['cp_contact'] ?? ''));
        if ($phone !== '') {
            $hit = $free->first(fn ($row) => preg_replace('/[\s-]/', '', (string) $row->cp_contact) === $phone);
            if ($hit) return (int) $hit->id;
        }
        return 0;
    }

    public static function refreshPrimary(string $addressClass, string $fk, int $partyId): void
    {
        $first = $addressClass::query()->where($fk, $partyId)->min('id');
        $addressClass::query()->where($fk, $partyId)->where('is_primary', true)
            ->when($first, fn ($q) => $q->where('id', '!=', $first))
            ->update(['is_primary' => false]);
        if ($first) $addressClass::query()->whereKey($first)->update(['is_primary' => true]);
    }

    /** Only files under this party's own folder are deleted (a Same-as-Customer consignee may point at the customer's file). */
    public static function deleteCard(Model $row, string $cardPrefix): void
    {
        $path = (string) ($row->business_card_path ?? '');
        if ($path !== '' && str_starts_with($path, $cardPrefix)) {
            try { Storage::disk('public')->delete($path); } catch (\Throwable $e) {}
        }
    }

    public static function shape(Model $a): array
    {
        return [
            'id'                 => $a->id,
            'sr_no'              => null,
            'type'               => $a->type,
            'address_line'       => $a->address_line,
            'country'            => $a->country,
            'country_iso'        => \App\Models\Masters\Countries::isoFor($a->country),
            'state'              => $a->state,
            'state_code'         => $a->state_code,
            'city'               => $a->city,
            'pin'                => $a->pin,
            'cp_name'            => $a->cp_name,
            'cp_designation'     => $a->cp_designation,
            'cp_contact'         => $a->cp_contact,
            'cp_email'           => $a->cp_email,
            'cp_whatsapp'        => $a->cp_whatsapp,
            'business_card_name' => $a->business_card_name,
            'business_card_url'  => file_url($a->business_card_path),
            'created_at'         => optional($a->created_at)->toIso8601String(),
        ];
    }

    /** All contacts of a loaded `addresses` relation, oldest first, numbered. */
    public static function list($addresses): array
    {
        return $addresses->sortBy('id')->values()->map(function ($a, $i) {
            $s = self::shape($a);
            $s['sr_no'] = $i + 1;
            return $s;
        })->all();
    }
}
