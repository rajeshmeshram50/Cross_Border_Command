<?php

namespace App\Services\P2p\Supplier;

use App\Models\Masters\Countries;
use App\Models\Masters\RiskLevels;
use App\Models\Masters\Segments;
use App\Models\Masters\StateCodes;
use App\Models\Masters\States;
use App\Models\Masters\VendorBehaviour;
use App\Models\Masters\VendorTypes;
use App\Models\Vendor;
use App\Models\VendorAddress;
use App\Models\VendorBankAccount;
use App\Models\VendorGstScrutiny;
use App\Services\CredVault\VaultFile;
use App\Support\EmailGuard;
use App\Support\MasterVisibility;
use App\Support\SupplierCompliance;
use App\Support\SupplierPricing;
use Illuminate\Support\Facades\DB;

/**
 * Import Bulk Suppliers (Domestic / International) and supplier Excel exports.
 * Columns, lists and rules follow the Figma "Import Bulk Suppliers" template.
 *
 *   GET  /vendors/import/template?scope=domestic|international
 *   POST /vendors/import            file, scope, dry_run?, skip_invalid?
 *   GET  /vendors/export            list export (same filters as the list)
 *   GET  /vendors/{id}/export       one supplier: details, contacts, banks, GST, mapped products & services
 *
 * One row = one supplier. KYC / Due Diligence documents, GST scrutiny, extra
 * contacts and product / service mapping are added after the import from Edit
 * Supplier. Imported suppliers start as Non Compliant until KYC is complete.
 */
final class SupplierBulkSheet
{
    public const MAX_ROWS = 500;
    public const MAX_KB   = 5120;
    public const SHEET    = 'Suppliers';

    private const CATEGORY_KEYS = [
        'star supplier' => 'star', 'star' => 'star',
        'regular supplier' => 'general', 'regular' => 'general', 'general' => 'general',
        'high risk supplier' => 'high_risk', 'high risk' => 'high_risk',
        'blacklisted supplier' => 'blacklisted', 'blacklisted' => 'blacklisted',
    ];

    private array $maps = [];

    public function __construct(private string $scope, private $user)
    {
        $this->scope = $scope === 'international' ? 'international' : 'domestic';
    }

    private function intl(): bool
    {
        return $this->scope === 'international';
    }

    /** key => [header, required, list|null, width, note, section] */
    public function columns(): array
    {
        $I = $this->intl();
        $c = [
            'name'      => ['Company Name', true, null, 30, 'Trading name of the supplier — must not already exist in Supplier Management.', 'Basic Company Details'],
            'legal'     => ['Company Legal Name', true, null, 32, 'Registered legal name as on ' . ($I ? 'the tax registration.' : 'the GST certificate.'), 'Basic Company Details'],
            'type'      => ['Supplier Type', true, 'type', 22, 'Pick from the list. For more than one, add them comma-separated, e.g. Material/ Goods, Professional Services.', 'Basic Company Details'],
            'web'       => ['Company Website', false, null, 26, 'Optional. Must start with http:// or https://', 'Basic Company Details'],
            'segment'   => ['Supplier Segment', true, 'segment', 24, 'Pick from the list. For more than one, add them comma-separated.', 'Basic Company Details'],
            'risk'      => ['Risk Level', true, 'risk', 12, 'Low, Medium or High.', 'Basic Company Details'],
            'behaviour' => ['Supplier Behaviour', true, 'behaviour', 26, 'Pick from the list.', 'Basic Company Details'],
            'category'  => ['Supplier Category', false, 'category', 20, 'Optional. Defaults to Regular Supplier.', 'Basic Company Details'],
        ];
        $c += $I
            ? ['tin' => ['Tax Identification Number (TIN)', true, null, 24, 'Tax / VAT / company registration number in the supplier country (5–20 letters / digits).', 'Basic Company Details']]
            : ['gst' => ['GST Number', true, null, 20, '15-character GSTIN, e.g. 27AAAAA0000A1Z5. The first 2 digits must match the State Code.', 'Basic Company Details']];
        $c += [
            'addr'    => ['Registered Office Address', true, null, 40, 'Building / street / area / landmark' . ($I ? ', with postal code.' : ', with PIN code.'), 'Supplier Address Details'],
            'country' => ['Country', true, 'country', 16, $I ? 'Supplier country (not India).' : 'Always India for domestic suppliers.', 'Supplier Address Details'],
            'state'   => [$I ? 'State / Province' : 'State', true, 'state', 18, $I ? 'Pick the state, province or emirate of the supplier country.' : 'Pick the Indian state from the list.', 'Supplier Address Details'],
        ];
        if (!$I) {
            $c['stateCode'] = ['State Code', true, null, 12, '2-digit GST state code, e.g. 27 — must match the first 2 digits of the GST Number.', 'Supplier Address Details'];
        }
        $c += [
            'city'  => ['City', true, null, 16, 'City / town.', 'Supplier Address Details'],
            'map'   => ['Google Location Link', false, null, 30, 'Optional Google Maps share link (http:// or https://).', 'Supplier Address Details'],
            'cname' => ['Contact Person Name', true, null, 22, 'Primary point of contact.', 'Primary Contact Person'],
            'desig' => ['Designation', true, null, 18, 'Role of the contact person.', 'Primary Contact Person'],
            'phone' => ['Contact No', true, null, 18, $I ? 'With country code, e.g. +971 501234567.' : '10-digit Indian mobile number (starts with 6–9).', 'Primary Contact Person'],
            'email' => ['Email', true, null, 26, 'Valid email address, e.g. name@company.com.', 'Primary Contact Person'],
            'wa'    => ['WhatsApp Enabled', false, 'yesno', 12, 'Yes or No. Defaults to Yes.', 'Primary Contact Person'],
            'bank'  => ['Bank Name', false, null, 22, 'Optional — fill Bank Name, Account No and ' . ($I ? 'SWIFT' : 'IFSC') . ' together.', 'Supplier Bank Details'],
            'branch' => ['Branch', false, null, 18, 'Optional.', 'Supplier Bank Details'],
            'acc'   => [$I ? 'Account No / IBAN' : 'Account No', false, null, 22, 'Required when Bank Name is filled. ' . ($I ? '6–34 letters / digits.' : '9–18 digits.'), 'Supplier Bank Details'],
        ];
        $c += $I
            ? ['swift' => ['SWIFT / BIC Code', false, null, 16, 'Required when Bank Name is filled. 8 or 11 characters.', 'Supplier Bank Details']]
            : ['ifsc' => ['IFSC Code', false, null, 14, 'Required when Bank Name is filled. 11 characters, e.g. HDFC0001234 (4 letters, 0, then 6 letters / digits).', 'Supplier Bank Details']];
        $c['baddr'] = ['Branch Address', false, null, 30, 'Optional.', 'Supplier Bank Details'];

        return $c;
    }

    private static function norm($v): string
    {
        return mb_strtolower(preg_replace('/\s+/', ' ', trim((string) $v)));
    }

    /** "Material/Goods", "material / goods" and "Material/ Goods" are the same name. */
    private static function key($v): string
    {
        return preg_replace('/[^a-z0-9]/', '', self::norm($v));
    }

    private function visible($modelClass)
    {
        return $modelClass::query()->whereRaw('LOWER(status) = ?', ['active'])
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $this->user));
    }

    private function loadMasters(): void
    {
        if ($this->maps) return;

        $map = function ($rows, string $label = 'name') {
            $out = [];
            foreach ($rows as $r) $out[self::key($r->{$label})] ??= $r;
            return $out;
        };

        $this->maps['type']      = $map($this->visible(VendorTypes::class)->orderBy('id')->get(['id', 'name', 'kind']));
        $this->maps['segment']   = $map($this->visible(Segments::class)->orderBy('name')->get(['id', 'name', 'regulatory_status']));
        $this->maps['risk']      = $map($this->visible(RiskLevels::class)->orderBy('id')->get(['id', 'name']));
        $this->maps['behaviour'] = $map($this->visible(VendorBehaviour::class)->orderBy('id')->get(['id', 'name']));
        $this->maps['country']   = $map($this->visible(Countries::class)->orderBy('name')->get(['id', 'name']));

        $india = $this->maps['country']['india'] ?? null;
        $this->maps['india_id'] = $india?->id;
        $this->maps['states'] = [];   // country_id => [key => state]
        foreach ($this->visible(States::class)->get(['id', 'name', 'country_id']) as $s) {
            $this->maps['states'][(int) $s->country_id][self::key($s->name)] ??= $s;
        }
        $this->maps['state_code'] = []; // state_id => '27'
        foreach ($this->visible(StateCodes::class)->get(['state_id', 'state_code']) as $sc) {
            $this->maps['state_code'][(int) $sc->state_id] ??= str_pad((string) $sc->state_code, 2, '0', STR_PAD_LEFT);
        }
    }

    /**
     * The International template's State reference list: the states / provinces of
     * every country except India, country by country (A-Z), each country's states
     * A-Z, each name once. The upload still checks a state against the row's country.
     */
    private function foreignStateNames(): array
    {
        $out = [];
        foreach ($this->maps['country'] as $country) {
            if ((int) $country->id === (int) $this->maps['india_id']) continue;
            $names = array_map(fn ($s) => $s->name, $this->maps['states'][(int) $country->id] ?? []);
            sort($names, SORT_NATURAL | SORT_FLAG_CASE);
            foreach ($names as $n) $out[$n] = true;
        }

        return array_keys($out);
    }

    private function lists(): array
    {
        $this->loadMasters();
        $names = fn (string $k) => array_values(array_map(fn ($r) => $r->name, $this->maps[$k]));
        $countries = $names('country');

        return [
            'type'      => $names('type'),
            'segment'   => $names('segment'),
            'risk'      => $names('risk'),
            'behaviour' => $names('behaviour'),
            'category'  => array_values(SupplierListQuery::CATEGORIES),
            'country'   => $this->intl() ? array_values(array_filter($countries, fn ($c) => self::norm($c) !== 'india')) : ['India'],
            'state'     => $this->intl() ? $this->foreignStateNames()
                : ($this->maps['india_id'] ? array_values(array_map(fn ($s) => $s->name, $this->maps['states'][(int) $this->maps['india_id']] ?? [])) : []),
            'yesno'     => ['Yes', 'No'],
        ];
    }

    /* ─────────────────────────── template ─────────────────────────── */

    public function template(): string
    {
        $cols = $this->columns();
        $lists = $this->lists();
        $keys = array_keys($cols);
        $listKeys = array_keys($lists);

        $headers = array_map(fn ($c) => $c[0] . ($c[1] ? ' *' : ''), array_values($cols));
        $widths = array_map(fn ($c) => $c[3], array_values($cols));

        $letter = function (int $i): string {
            $s = '';
            for ($i++; $i > 0; $i = intdiv($i - 1, 26)) $s = chr(65 + ($i - 1) % 26) . $s;
            return $s;
        };

        $validations = [];
        foreach ($keys as $ci => $k) {
            $list = $cols[$k][2];
            if (!$list || !($lists[$list] ?? [])) continue;
            $li = array_search($list, $listKeys, true);
            $col = $letter($ci);
            // Supplier Type / Segment are multi-value: the dropdown picks one, more are added
            // comma-separated (or with Google Sheets' "Allow multiple selections"), so the cell
            // must not reject "A, B". The upload still checks each value against the list.
            $multi = in_array($k, ['type', 'segment'], true);
            $validations[] = [
                'sqref'   => "{$col}2:{$col}" . (self::MAX_ROWS + 1),
                'formula' => 'Lists!$' . $letter($li) . '$2:$' . $letter($li) . '$' . (count($lists[$list]) + 1),
                'prompt'  => $cols[$k][4],
                'error'   => $multi ? 'Comma-separated values are allowed — each must be from the list.' : 'Pick a value from the list.',
                'strict'  => !$multi,
            ];
        }

        $max = max(array_map('count', $lists) ?: [0]);
        $listRows = [$listKeys];
        for ($i = 0; $i < $max; $i++) $listRows[] = array_map(fn ($k) => $lists[$k][$i] ?? '', $listKeys);

        $label = $this->intl() ? 'International' : 'Domestic';
        $instructions = [
            ["{$label} Supplier Bulk Import — Instructions"],
            ['Fill the "' . self::SHEET . '" sheet, one supplier per row (row 2 onwards). Do not rename or reorder the header row. Columns marked * are required. Up to ' . self::MAX_ROWS . ' rows per file (.xlsx or .csv).'],
            ['Supplier Type and Supplier Segment take more than one value: pick one from the dropdown, then add more comma-separated (e.g. Material/ Goods, Professional Services). In Google Sheets you can instead turn on "Allow multiple selections" for those two columns (Data → Data validation).'],
            ['KYC / Due Diligence documents, GST scrutiny, additional contacts and product / service mapping are added after import from Edit Supplier. Imported suppliers start as Non Compliant until KYC is completed.'],
            [],
            ['Column', 'Form Section', 'Required', 'Allowed values / format', 'Notes'],
        ];
        foreach ($cols as $k => $c) {
            $allowed = $c[2] ? implode(', ', array_slice($lists[$c[2]] ?? [], 0, 40)) : 'Text';
            $instructions[] = [$c[0], $c[5], $c[1] ? 'Yes' : (str_contains($c[4], 'Required when') ? 'Conditional' : 'No'), $allowed, $c[4]];
        }

        $textCols = array_values(array_filter(array_map(fn ($k) => array_search($k, $keys, true), ['gst', 'tin', 'stateCode', 'phone', 'acc', 'ifsc', 'swift']), fn ($i) => $i !== false));

        return VaultFile::xlsx([
            ['name' => self::SHEET, 'rows' => [$headers], 'head' => true, 'freeze' => true, 'widths' => $widths, 'validations' => $validations, 'text_cols' => $textCols],
            ['name' => 'Instructions', 'rows' => $instructions, 'head' => true, 'head_row' => 5, 'title' => true, 'widths' => [32, 26, 12, 60, 80]],
            ['name' => 'Lists', 'rows' => $listRows, 'head' => true, 'hidden' => true],
        ]);
    }

    /** The Figma example row (shown in the import preview; a pasted copy of it is skipped on import). */
    private function sample(): array
    {
        $d = $this->intl()
            ? ['name' => 'Rhine Valley Polymers', 'legal' => 'Rhine Valley Polymers GmbH', 'type' => 'Material/ Goods', 'web' => 'https://rhinepoly.de', 'segment' => '', 'risk' => 'Medium',
                'behaviour' => 'Cooperative & Responsive', 'category' => 'Regular Supplier', 'tin' => 'DE123456789', 'addr' => 'Industriestrasse 12, 60311 Frankfurt', 'country' => 'Germany',
                'state' => 'Hesse', 'city' => 'Frankfurt', 'map' => 'https://maps.google.com/?q=Frankfurt', 'cname' => 'Lukas Becker', 'desig' => 'Export Manager', 'phone' => '+4969123456789',
                'email' => 'lukas@rhinepoly.de', 'wa' => 'No', 'bank' => 'Deutsche Bank', 'branch' => 'Frankfurt Main', 'acc' => 'DE89370400440532013000', 'swift' => 'DEUTDEFF', 'baddr' => 'Taunusanlage 12, Frankfurt']
            : ['name' => 'Shakti Agro Traders', 'legal' => 'Shakti Agro Traders Pvt Ltd', 'type' => 'Material/ Goods', 'web' => 'https://shaktiagro.in', 'segment' => '', 'risk' => 'Low',
                'behaviour' => 'Genuine', 'category' => 'Regular Supplier', 'gst' => '27AAKCS4821M1Z5', 'addr' => 'Plot 14, MIDC Industrial Area, Nashik 422010', 'country' => 'India',
                'state' => 'Maharashtra', 'stateCode' => '27', 'city' => 'Nashik', 'map' => 'https://maps.google.com/?q=Nashik', 'cname' => 'Rahul Sharma', 'desig' => 'Sales Manager',
                'phone' => '9876543210', 'email' => 'rahul@shaktiagro.in', 'wa' => 'Yes', 'bank' => 'HDFC Bank', 'branch' => 'Nashik Road', 'acc' => '50200012345678', 'ifsc' => 'HDFC0001234', 'baddr' => 'Nashik Road, Nashik 422101'];
        $d['segment'] = array_values($this->lists()['segment'])[0] ?? '';

        return array_map(fn ($k) => $d[$k] ?? '', array_keys($this->columns()));
    }

    /* ─────────────────────────── import ─────────────────────────── */

    public function readFile(string $path, string $ext): array
    {
        if ($ext === 'xlsx') {
            [$name, $rows] = VaultFile::readXlsxSheet($path, fn ($n) => self::norm($n) === mb_strtolower(self::SHEET));
            if ($name === '') [, $rows] = VaultFile::readXlsxSheet($path);
        } else {
            $rows = VaultFile::read($path, $ext);
        }
        return array_values(array_filter($rows, fn ($r) => implode('', array_map('strval', $r)) !== ''));
    }

    private function headerKey(string $h): ?string
    {
        static $index = [];
        if (!isset($index[$this->scope])) {
            foreach ($this->columns() as $k => $c) $index[$this->scope][self::key($c[0])] = $k;
        }
        return $index[$this->scope][self::key(rtrim(trim($h), '* '))] ?? null;
    }

    /** [missing required columns, looks like the other scope's template] */
    public function missingColumns(array $rows): array
    {
        $present = [];
        $headers = array_map(fn ($h) => self::key(rtrim(trim((string) $h), '* ')), array_keys($rows[0] ?? []));
        foreach (array_keys($rows[0] ?? []) as $h) {
            if ($k = $this->headerKey((string) $h)) $present[$k] = true;
        }
        $missing = [];
        foreach ($this->columns() as $k => $c) {
            if ($c[1] && !isset($present[$k])) $missing[] = $c[0];
        }
        $other = $this->intl() ? in_array('gstnumber', $headers, true) : in_array(self::key('Tax Identification Number (TIN)'), $headers, true);

        return [$missing, $other && $missing];
    }

    /**
     * @return array{valid: array<int, array{row: int, data: array}>, errors: array<int, array{row:int, name:string, messages:string[]}>}
     */
    public function validate(array $rows, ?int $clientId): array
    {
        $this->loadMasters();
        $I = $this->intl();
        $cols = $this->columns();
        $sample = array_combine(array_keys($cols), $this->sample());

        $existingNames = [];
        foreach (Vendor::query()->where('client_id', $clientId)->pluck('company_name') as $n) $existingNames[self::norm($n)] = true;
        $seen = ['name' => [], 'tax' => [], 'email' => []];

        $valid = [];
        $errors = [];
        foreach ($rows as $i => $raw) {
            $rowNo = $i + 2;
            $v = [];
            foreach ($raw as $h => $val) {
                if ($k = $this->headerKey((string) $h)) $v[$k] = trim((string) $val);
            }
            foreach (array_keys($cols) as $k) $v[$k] ??= '';

            if ($v['name'] === $sample['name'] && $v['email'] === $sample['email']) continue;   // the example row

            $E = [];
            foreach ($cols as $k => $c) {
                if ($c[1] && $v[$k] === '') $E[] = "{$c[0]} is required.";
            }

            // Supplier Type / Segment (multi, comma-separated)
            $types = $this->multi('type', $v['type'], 'Supplier Type', $E);
            $segments = $this->multi('segment', $v['segment'], 'Supplier Segment', $E);

            $risk = $this->one('risk', $v['risk'], 'Risk Level', $E);
            $behaviour = $this->one('behaviour', $v['behaviour'], 'Supplier Behaviour', $E);

            $category = 'general';
            if ($v['category'] !== '') {
                $category = self::CATEGORY_KEYS[self::norm($v['category'])] ?? null;
                if (!$category) $E[] = 'Supplier Category "' . $v['category'] . '" is not in the list (' . implode(', ', SupplierListQuery::CATEGORIES) . ').';
            }

            // Country / State / State Code
            $country = $v['country'] === '' ? null : ($this->maps['country'][self::key($v['country'])] ?? null);
            if ($v['country'] !== '' && !$country) $E[] = 'Country "' . $v['country'] . '" is not in the list.';
            $isIndia = $country && (int) $country->id === (int) $this->maps['india_id'];
            if (!$I && $country && !$isIndia) $E[] = 'Country must be India for domestic suppliers — use the International template.';
            if ($I && $isIndia) $E[] = 'International suppliers cannot be in India — use the Domestic template.';

            $state = null;
            if ($country && $v['state'] !== '') {
                $state = $this->maps['states'][(int) $country->id][self::key($v['state'])] ?? null;
                if (!$state) $E[] = ($I ? 'State / Province' : 'State') . ' "' . $v['state'] . '" is not a state of ' . $country->name . '.';
            }

            $taxNo = null;
            $stateCode = null;
            if ($I) {
                $taxNo = strtoupper(preg_replace('/\s+/', '', $v['tin']));
                if ($taxNo !== '' && !preg_match('/^[A-Z0-9\-]{5,20}$/', $taxNo)) $E[] = 'TIN must be 5–20 letters / digits.';
            } else {
                $taxNo = strtoupper(preg_replace('/\s+/', '', $v['gst']));
                $stateCode = preg_replace('/\.0+$/', '', $v['stateCode']);
                if (preg_match('/^\d$/', $stateCode)) $stateCode = '0' . $stateCode;
                if ($taxNo !== '' && !preg_match('/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $taxNo)) $E[] = 'GST Number must be a valid 15-character GSTIN.';
                if ($stateCode !== '' && !preg_match('/^\d{2}$/', $stateCode)) $E[] = 'State Code must be 2 digits.';
                elseif ($taxNo !== '' && $stateCode !== '' && substr($taxNo, 0, 2) !== $stateCode) $E[] = "State Code {$stateCode} does not match GST (" . substr($taxNo, 0, 2) . ').';
                if ($state && $stateCode !== '' && ($expected = $this->maps['state_code'][(int) $state->id] ?? null) && $expected !== $stateCode) {
                    $E[] = "State Code {$stateCode} does not belong to {$state->name} (its code is {$expected}).";
                }
            }
            if ($taxNo !== '') {
                $label = $I ? 'TIN' : 'GST Number';
                if (isset($seen['tax'][$taxNo])) $E[] = "{$label} duplicates row {$seen['tax'][$taxNo]}.";
                elseif ($this->taxTaken($clientId, $taxNo)) $E[] = "{$label} {$taxNo} already belongs to an existing supplier.";
            }

            // Contact
            $phone = preg_replace('/[\s\-().]/', '', preg_replace('/\.0+$/', '', $v['phone']));
            if ($phone !== '') {
                if ($I) {
                    if (!preg_match('/^\+\d{8,15}$/', $phone)) $E[] = 'Contact No must start with + and the country code.';
                } else {
                    $phone = preg_replace('/^0(?=\d{10}$)/', '', preg_replace('/^(\+91|0091|91)(?=\d{10}$)/', '', $phone));
                    if (!preg_match('/^[6-9]\d{9}$/', $phone)) $E[] = 'Contact No must be a 10-digit mobile number.';
                }
            }
            $email = mb_strtolower($v['email']);
            if ($email !== '') {
                if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $E[] = 'Email is not valid.';
                elseif (isset($seen['email'][$email])) $E[] = "Email duplicates row {$seen['email'][$email]}.";
                elseif ($conflict = EmailGuard::conflict('vendor', $email, $clientId)) $E[] = EmailGuard::message($conflict);
                elseif ($msg = \App\Support\SupplierContactEmail::conflict(null, $clientId, $email)) $E[] = $msg;
            }
            foreach (['web' => 'Company Website', 'map' => 'Google Location Link'] as $k => $label) {
                if ($v[$k] !== '' && !preg_match('#^https?://\S+$#i', $v[$k])) $E[] = "{$label} must start with http:// or https://";
            }
            $wa = true;
            if ($v['wa'] !== '') {
                if (preg_match('/^y/i', $v['wa'])) $wa = true;
                elseif (preg_match('/^n/i', $v['wa'])) $wa = false;
                else $E[] = 'WhatsApp Enabled must be Yes or No.';
            }

            // Bank (optional, all-or-nothing)
            $code = $I ? 'swift' : 'ifsc';
            $acc = preg_replace('/\.0+$/', '', preg_replace('/\s+/', '', $v['acc']));
            $routing = strtoupper(preg_replace('/\s+/', '', $v[$code]));
            $bank = null;
            if ($v['bank'] !== '' || $v['branch'] !== '' || $acc !== '' || $routing !== '' || $v['baddr'] !== '') {
                $accLabel = $cols['acc'][0];
                $codeLabel = $cols[$code][0];
                if ($v['bank'] === '') $E[] = 'Bank Name is required when bank details are given.';
                if ($acc === '') $E[] = "{$accLabel} is required when bank details are given.";
                elseif ($I ? !preg_match('/^[A-Z0-9]{6,34}$/i', $acc) : !preg_match('/^\d{9,18}$/', $acc)) $E[] = $accLabel . ($I ? ' must be 6–34 letters / digits.' : ' must be 9–18 digits.');
                if ($routing === '') $E[] = "{$codeLabel} is required when bank details are given.";
                elseif ($I ? !preg_match('/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/', $routing) : !preg_match('/^[A-Z]{4}0[A-Z0-9]{6}$/', $routing)) $E[] = "{$codeLabel} is not valid.";
                $bank = ['bank_name' => $v['bank'], 'branch_name' => $v['branch'], 'account_number' => strtoupper($acc), 'ifsc' => $routing, 'branch_address' => $v['baddr'] ?: null];
            }

            // Company name unique (existing + file)
            if ($v['name'] !== '') {
                $nk = self::norm($v['name']);
                if (isset($existingNames[$nk])) $E[] = 'A supplier with this Company Name already exists.';
                elseif (isset($seen['name'][$nk])) $E[] = "Company Name duplicates row {$seen['name'][$nk]}.";
            }

            if ($E) {
                $errors[] = ['row' => $rowNo, 'name' => $v['name'], 'messages' => array_values(array_unique($E))];
                continue;
            }

            if ($v['name'] !== '') $seen['name'][self::norm($v['name'])] = $rowNo;
            if ($taxNo) $seen['tax'][$taxNo] = $rowNo;
            if ($email) $seen['email'][$email] = $rowNo;

            $valid[] = ['row' => $rowNo, 'data' => [
                'company_name'        => $v['name'],
                'legal_name'          => $v['legal'],
                'website'             => $v['web'] ?: null,
                'vendor_type_ids'     => array_map(fn ($t) => (int) $t->id, $types),
                'segment_ids'         => array_map(fn ($s) => (int) $s->id, $segments),
                'risk_level_id'       => $risk?->id,
                'vendor_behaviour_id' => $behaviour?->id,
                'supplier_category'   => $category,
                'gst_applicable'      => $I ? 'No' : 'Yes',
                'gst_number'          => $taxNo ?: null,
                'address'             => [
                    'address_line'    => $v['addr'],
                    'country_id'      => $country?->id,
                    'state_id'        => $state?->id,
                    'state_code'      => $I ? null : $stateCode,
                    'city'            => $v['city'],
                    'google_location' => $v['map'] ?: null,
                    'contact_name'    => $v['cname'],
                    'designation'     => $v['desig'],
                    'contact_no'      => $phone,
                    'email'           => $email,
                    'whatsapp_enabled' => $wa,
                ],
                'bank'                => $bank,
            ]];
        }

        return ['valid' => $valid, 'errors' => $errors];
    }

    private function one(string $list, string $value, string $label, array &$E)
    {
        if ($value === '') return null;
        $hit = $this->maps[$list][self::key($value)] ?? null;
        if (!$hit) $E[] = "{$label} \"{$value}\" is not in the list.";
        return $hit;
    }

    private function multi(string $list, string $value, string $label, array &$E): array
    {
        if ($value === '') return [];
        $out = [];
        $bad = [];
        foreach (preg_split('/\s*[,;]\s*/', $value, -1, PREG_SPLIT_NO_EMPTY) as $x) {
            $hit = $this->maps[$list][self::key($x)] ?? null;
            if ($hit) $out[(int) $hit->id] = $hit;
            else $bad[] = $x;
        }
        if ($bad) $E[] = "{$label} \"" . implode(', ', $bad) . '" not in the list.';
        return array_values($out);
    }

    private function taxTaken(?int $clientId, string $taxNo): bool
    {
        return Vendor::query()->where('client_id', $clientId)->whereRaw('UPPER(gst_number) = ?', [$taxNo])->exists()
            || VendorGstScrutiny::query()->where('gst_number', $taxNo)->whereHas('vendor', fn ($q) => $q->where('client_id', $clientId))->exists();
    }

    /** Create one supplier from a validated row (caller wraps the whole import in a transaction). */
    public function create(array $d): Vendor
    {
        $user = $this->user;
        $vendor = new Vendor([
            'company_name'        => $d['company_name'],
            'legal_name'          => $d['legal_name'],
            'website'             => $d['website'],
            'gst_applicable'      => $d['gst_applicable'],
            'gst_number'          => $d['gst_number'],
            'vendor_type_id'      => $d['vendor_type_ids'][0] ?? null,
            'segment_id'          => $d['segment_ids'][0] ?? null,
            'risk_level_id'       => $d['risk_level_id'],
            'vendor_behaviour_id' => $d['vendor_behaviour_id'],
            'supplier_category'   => $d['supplier_category'],
            'primary_email'       => $d['address']['email'] ?: null,
        ]);
        $vendor->client_id      = $user->client_id;
        $vendor->branch_id      = $user->branch_id;
        $vendor->created_by     = $user->id;
        $vendor->status         = 'draft';
        $vendor->step_completed = 1;
        $vendor->save();
        if ($user->client_id !== null) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
        }
        $vendor->vendor_code = SupplierCode::next($user->client_id, $user->branch_id);
        $vendor->save();

        $vendor->vendorTypes()->sync($d['vendor_type_ids']);
        $vendor->segments()->sync($d['segment_ids']);

        VendorAddress::create($d['address'] + [
            'vendor_id'    => $vendor->id,
            'address_type' => 'Registered Office',
            'is_primary'   => true,
        ]);

        if ($d['bank']) {
            VendorBankAccount::create($d['bank'] + ['vendor_id' => $vendor->id, 'created_by' => $user->id]);
        }

        return $vendor;
    }

    /* ─────────────────────────── export ─────────────────────────── */

    private const EXPORT_COLS = [
        'Supplier Code', 'Origin', 'Company Name', 'Company Legal Name', 'Supplier Type', 'Company Website', 'Supplier Segment',
        'Regulatory Level', 'Risk Level', 'Supplier Behaviour', 'Supplier Category', 'GST Number / TIN', 'Registered Office Address',
        'Country', 'State', 'State Code', 'City', 'PIN / ZIP Code', 'Google Location Link', 'Contact Person Name', 'Designation',
        'Contact No', 'Email', 'WhatsApp Enabled', 'Other Contacts', 'Bank Name', 'Branch', 'Account No / IBAN', 'IFSC / SWIFT',
        'Compliant Status', 'Mapped Products', 'Mapped Services', 'Status', 'Created On',
    ];

    public const EXPORT_WITH = [
        'primaryAddress.country:id,name', 'primaryAddress.state:id,name',
        'addresses:id,vendor_id,is_primary',
        'vendorType:id,name,kind', 'vendorTypes:id,name,kind',
        'segments:id,name,regulatory_status', 'segment:id,name,regulatory_status',
        'riskLevel:id,name', 'vendorBehaviour:id,name', 'bankAccounts',
    ];

    public function exportBody(iterable $vendors, string $format, array $compliance): string
    {
        $rows = [];
        foreach ($vendors as $v) {
            $p = $v->primaryAddress;
            $segs = $v->segments->isNotEmpty() ? $v->segments : collect($v->segment ? [$v->segment] : []);
            $reg = $segs->map(fn ($s) => SupplierListQuery::REGULATORY[SupplierListQuery::regKey($s->regulatory_status)] ?? null)->filter()->unique()->implode(', ');
            $bank = $v->bankAccounts->first();
            $origin = SupplierPricing::originOf($p?->country?->name ?: 'India');
            $services = (int) ($v->service_mappings_count ?? 0);
            $rows[] = [
                $v->vendor_code, ucfirst($origin), $v->company_name, $v->legal_name,
                $v->typeList()->pluck('name')->implode(', '), $v->website,
                $segs->pluck('name')->implode(', '), $reg,
                $v->riskLevel?->name, $v->vendorBehaviour?->name,
                SupplierListQuery::CATEGORIES[$v->supplier_category ?: 'general'] ?? $v->supplier_category,
                $v->gst_number, $p?->address_line, $p?->country?->name, $p?->state?->name,
                $origin === SupplierPricing::DOMESTIC ? $p?->state_code : '', $p?->city, $p?->pincode, $p?->google_location,
                $p?->contact_name, $p?->designation, $p?->contact_no, $p?->email ?: $v->primary_email,
                $p ? ($p->whatsapp_enabled ? 'Yes' : 'No') : '',
                max(0, $v->addresses->count() - 1),
                $bank?->bank_name, $bank?->branch_name, $bank?->account_number, $bank?->ifsc,
                $compliance[(int) $v->id] ?? SupplierCompliance::COMPLIANT,
                (int) ($v->product_mappings_count ?? 0), $services,
                ucfirst((string) $v->status), optional($v->created_at)->format('d/m/Y'),
            ];
        }

        if ($format === 'csv') return VaultFile::csv(self::EXPORT_COLS, $rows);

        return VaultFile::xlsx([[
            'name' => self::SHEET, 'rows' => array_merge([self::EXPORT_COLS], $rows), 'head' => true, 'freeze' => true,
            'widths' => array_map(fn ($h) => max(12, min(40, mb_strlen($h) + 6)), self::EXPORT_COLS),
            'text_cols' => [11, 15, 17, 21, 27, 28],
        ]]);
    }

    /** One supplier — Figma "Export to Excel" on View Supplier Details. */
    public function exportOne(Vendor $v, array $products, array $services, string $compliance): string
    {
        $p = $v->primaryAddress;
        $origin = SupplierPricing::originOf($p?->country?->name ?: 'India');
        $intl = $origin === SupplierPricing::INTERNATIONAL;
        $segs = $v->segments->isNotEmpty() ? $v->segments : collect($v->segment ? [$v->segment] : []);

        $details = [
            ['Field', 'Value'],
            ['Supplier Code', $v->vendor_code],
            ['Origin', $intl ? 'International Supplier' : 'Domestic Supplier'],
            ['Company Name', $v->company_name],
            ['Company Legal Name', $v->legal_name],
            ['Supplier Type', $v->typeList()->pluck('name')->implode(', ')],
            ['Supplier Segment', $segs->pluck('name')->implode(', ')],
            ['Company Website', $v->website],
            ['Risk Level', $v->riskLevel?->name],
            ['Supplier Behaviour', $v->vendorBehaviour?->name],
            ['Supplier Category', SupplierListQuery::CATEGORIES[$v->supplier_category ?: 'general'] ?? $v->supplier_category],
            [$intl ? 'Tax Identification Number (TIN)' : 'GST Number', $v->gst_number],
            ['Registered Office Address', $p?->address_line],
            ['Country', $p?->country?->name],
            [$intl ? 'State / Province' : 'State', $p?->state?->name],
        ];
        if (!$intl) $details[] = ['State Code', $p?->state_code];
        $details = array_merge($details, [
            ['City', $p?->city],
            [$intl ? 'ZIP Code' : 'PIN Code', $p?->pincode],
            ['Google Location Link', $p?->google_location],
            ['Compliant Status', $compliance],
            ['Status', ucfirst((string) $v->status)],
            ['Supplier Since', optional($v->created_at)->format('d/m/Y')],
        ]);

        $contacts = [['Sr. No', 'Name', 'Designation', 'Contact No', 'Email', 'WhatsApp', 'Primary']];
        foreach ($v->addresses as $i => $a) {
            $contacts[] = [$i + 1, $a->contact_name, $a->designation, $a->contact_no, $a->email, $a->whatsapp_enabled ? 'Yes' : 'No', $a->is_primary ? 'Yes' : 'No'];
        }
        $banks = [['Sr. No', 'Bank Name', 'Branch', $intl ? 'Account No / IBAN' : 'Account No', $intl ? 'SWIFT / BIC Code' : 'IFSC Code', 'Branch Address']];
        foreach ($v->bankAccounts as $i => $b) $banks[] = [$i + 1, $b->bank_name, $b->branch_name, $b->account_number, $b->ifsc, $b->branch_address];

        $prod = [['Sr. No', 'Product Code', 'Product Name', 'HSN Code', 'Segment', 'Currency', 'Purchase Price', 'Exchange Rate', 'GST %', 'GST Amount', 'Total Amount', 'INR Equivalent']];
        foreach ($products as $i => $m) {
            $prod[] = [$i + 1, $m['product_code'], $m['product_name'], $m['hsn_sac_code'], $m['segment'], $m['currency'], $m['purchase_price'],
                $m['exchange_rate'], $m['gst_percentage'], $m['gst_amount'], $m['total_amount'], $m['inr_amount']];
        }
        $svc = [['Sr. No', 'Service Code', 'Service Name', 'Service Type', 'Currency', 'Price', 'Exchange Rate', 'GST %', 'GST Amount', 'Total Amount', 'INR Equivalent', 'Status']];
        foreach ($services as $i => $m) {
            $svc[] = [$i + 1, $m['service_code'], $m['service_name'], $m['service_type_label'] ?? $m['service_type'], $m['currency'], $m['price'],
                $m['exchange_rate'], $m['gst_percentage'], $m['gst_amount'], $m['total_amount'], $m['inr_amount'], ucfirst((string) $m['status'])];
        }

        $sheets = [
            ['name' => 'Supplier Details', 'rows' => $details, 'head' => true, 'widths' => [30, 60]],
            ['name' => 'Contacts', 'rows' => $contacts, 'head' => true, 'widths' => [8, 26, 20, 18, 30, 10, 10], 'text_cols' => [3]],
            ['name' => 'Bank Accounts', 'rows' => $banks, 'head' => true, 'widths' => [8, 24, 20, 26, 16, 36], 'text_cols' => [3, 4]],
        ];
        if (!$intl) {
            $gst = [['Sr. No', 'Scrutiny Date', 'GST Number', 'GST Status', 'GST Last Filing Date', 'Previous Non-GST 2A Reflected Invoice', 'Red Flags']];
            foreach ($v->gstScrutiny as $i => $g) {
                $gst[] = [$i + 1, optional($g->created_at)->format('d/m/Y'), $g->gst_number, $g->status, optional($g->last_filing_date)->format('d/m/Y'), $g->prev_non_gst_2a_invoice, $g->red_flags];
            }
            $sheets[] = ['name' => 'GST Scrutiny', 'rows' => $gst, 'head' => true, 'widths' => [8, 14, 20, 12, 18, 30, 40], 'text_cols' => [2]];
        }
        $sheets[] = ['name' => 'Mapped Products', 'rows' => $prod, 'head' => true, 'widths' => [8, 14, 30, 12, 20, 10, 14, 12, 8, 12, 14, 14], 'text_cols' => [3]];
        $sheets[] = ['name' => 'Mapped Services', 'rows' => $svc, 'head' => true, 'widths' => [8, 14, 30, 24, 10, 14, 12, 8, 12, 14, 14, 10]];

        return VaultFile::xlsx($sheets);
    }
}
