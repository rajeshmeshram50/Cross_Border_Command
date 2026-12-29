<?php

namespace App\Services\Sales;

use App\Models\ClmSegmentRule;
use App\Models\Consignee;
use App\Models\Customer;
use App\Models\Masters\AddressTypes;
use App\Models\Masters\Countries;
use App\Models\Masters\CustomerClassifications;
use App\Models\Masters\CustomerTypes;
use App\Models\Masters\RiskLevels;
use App\Models\Masters\Segments;
use App\Models\Masters\States;
use App\Services\CredVault\VaultFile;
use App\Support\Gst;
use App\Support\MasterVisibility;
use App\Support\SegmentGuard;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Validation\ValidationException;

/**
 * Bulk Customer / Consignee Import + Export — same columns as the Add form.
 *
 *   GET  /{customers|consignees}/import/template
 *   POST /{customers|consignees}/import          (file, dry_run?, skip_invalid?)
 *   GET  /{customers|consignees}/export          (same filters as the list)
 *
 * One row = one Address & Contact Person. Rows with the same "Company Legal Name"
 * are one record: the first row carries the company details, the next rows add
 * more contacts (their company columns may be left blank).
 */
final class PartyBulkSheet
{
    public const MAX_ROWS = 1000;
    public const MAX_KB   = 5120;
    private const TEMPLATE_ROWS = 1000;

    /** key => [header, required, list-key|null, width, note] */
    private const COMPANY = [
        'customer' => [
            'company_name'   => ['Company Name', true, null, 30, 'Display name of the customer (max 255).'],
            'legal_name'     => ['Company Legal Name', true, null, 34, 'Registered legal name — unique in your branch. Repeat it on the next rows to add more contacts to the same customer.'],
            'type'           => ['Customer Category', true, 'type', 22, 'Pick from the list (Customer Category master).'],
            'segment'        => ['Customer Segment', true, 'segment', 24, 'Pick from the list. For more than one, separate with commas.'],
            'classification' => ['Classification & Flags', true, 'classification', 22, 'Pick from the list (Classification & Flags master).'],
            'risk_level'     => ['Risk Level', true, 'risk_level', 12, 'Pick from the list (Risk Level master).'],
            'website'        => ['Company Website', false, null, 26, 'Optional, e.g. https://www.example.com'],
            'gst_number'     => ['GST Number', false, null, 20, 'Required when Country = India (15-character GSTIN). Leave blank for international.'],
            'tin'            => ['Tax Identification Number (TIN)', false, null, 24, 'Required when Country is outside India: 3 to 32 letters / digits, spaces, "/" and "-". Leave blank for India.'],
        ],
        'consignee' => [
            'customer_codes' => ['Customer Codes', true, null, 20, 'Customer code(s) this consignee receives goods for, e.g. C-001 or C-001, C-004. All must be on the same side of the India border as the consignee.'],
            'company_name'   => ['Company Name', true, null, 30, 'Display name of the consignee (max 255).'],
            'legal_name'     => ['Company Legal Name', true, null, 34, 'Registered legal name — unique in your branch. Repeat it on the next rows to add more contacts to the same consignee.'],
            'type'           => ['Consignee Category', false, 'type', 22, 'Optional. Pick from the list (Customer Category master).'],
            'classification' => ['Classification & Flags', false, 'classification', 22, 'Optional. Pick from the list.'],
            'risk_level'     => ['Risk Level', true, 'risk_level', 12, 'Pick from the list (Risk Level master).'],
            'website'        => ['Company Website', false, null, 26, 'Optional, e.g. https://www.example.com'],
            'gst_number'     => ['GST Number', false, null, 20, 'Required when Country = India (15-character GSTIN). Leave blank for international.'],
            'tin'            => ['Tax Identification Number (TIN)', false, null, 24, 'Required when Country is outside India: 3 to 32 letters / digits, spaces, "/" and "-". Leave blank for India.'],
        ],
    ];

    private const CONTACT = [
        'type'           => ['Address Type', true, 'address_type', 22, 'Pick from the list. More than one Registered Office is allowed.'],
        'address_line'   => ['Address', true, null, 40, '4 to 75 characters.'],
        'country'        => ['Country', true, 'country', 20, 'India = domestic. All contacts of one record must be in India, or all outside it.'],
        'state'          => ['State', false, 'state', 20, 'Required when the Country has states in the list: pick one that belongs to the Country. Leave blank for countries with no states (e.g. Aland Islands).'],
        'city'           => ['City', true, null, 16, 'City name.'],
        'pin'            => ['PIN / ZIP Code', true, null, 14, 'India: exactly 6 digits. Other countries: up to 12 letters / digits.'],
        'cp_name'        => ['Contact Person Name', true, null, 24, 'Full name.'],
        'cp_designation' => ['Designation', true, null, 20, 'e.g. Purchase Manager.'],
        'cp_contact'     => ['Contact No', true, null, 16, '7 to 15 digits, + allowed (e.g. +91 9822011223).'],
        'cp_email'       => ['Email ID', true, null, 28, 'Unique per contact in the record.'],
        'cp_whatsapp'    => ['WhatsApp Enabled', false, 'yes_no', 14, 'Yes or No (blank = No).'],
    ];

    private array $lists = [];
    private array $maps  = [];
    private array $stateCountry = [];   // normalised state => [normalised country ids…]

    /**
     * $scope: 'domestic' (India only, GST Number) or 'international' (outside India, TIN) gives each
     * its own template and rejects rows from the other side; null keeps the one mixed sheet.
     */
    public function __construct(private string $party, private $user, private ?string $scope = null)
    {
        if (!isset(self::COMPANY[$party])) throw new \InvalidArgumentException("Unknown party {$party}");
        if ($scope !== null && !in_array($scope, ['domestic', 'international'], true)) throw new \InvalidArgumentException("Unknown scope {$scope}");
    }

    public function columns(): array
    {
        $drop = match ($this->scope) { 'domestic' => 'tin', 'international' => 'gst_number', default => null };
        $cols = [];
        foreach (self::COMPANY[$this->party] as $k => $c) if ($k !== $drop) $cols["co.{$k}"] = $c;
        // A side's own template: its tax number is required there (the import already refused
        // rows without it), so the header carries the * like every other required column.
        if ($this->scope === 'domestic' && isset($cols['co.gst_number'])) {
            $cols['co.gst_number'][1] = true;
            $cols['co.gst_number'][4] = 'Required: 15-character GSTIN, e.g. 27AADCI6120M1ZH.';
        } elseif ($this->scope === 'international' && isset($cols['co.tin'])) {
            $cols['co.tin'][1] = true;
            $cols['co.tin'][4] = 'Required: 3 to 32 letters / digits, spaces, "/" and "-".';
        }
        foreach (self::CONTACT as $k => $c) $cols["cp.{$k}"] = $c;
        if ($this->scope === 'domestic') {
            $cols['cp.country'][4] = 'India (this is the Domestic template).';
        } elseif ($this->scope === 'international') {
            $cols['cp.country'][4] = 'Any country except India (this is the International template).';
        }
        return $cols;
    }

    /** Domestic = India; null when the import has no scope. */
    private function scopeCountryError(string $country): ?string
    {
        $india = self::norm($country) === 'india';
        if ($this->scope === 'domestic' && !$india) {
            return "Country \"{$country}\" is outside India — this is the Domestic import. Use the International template for it.";
        }
        if ($this->scope === 'international' && $india) {
            return 'Country "India" is domestic — this is the International import. Use the Domestic template for it.';
        }
        return null;
    }

    /** A file made from the other scope's template (it has that side's tax column and not this side's). */
    public function wrongTemplate(array $rows): ?string
    {
        if ($this->scope === null) return null;
        $heads = array_map(fn ($h) => self::norm(rtrim(trim((string) $h), '* ')), array_keys($rows[0] ?? []));
        $gst = in_array(self::norm('GST Number'), $heads, true);
        $tin = in_array(self::norm('Tax Identification Number (TIN)'), $heads, true);
        $noun = ucfirst($this->party);
        if ($this->scope === 'domestic' && $tin && !$gst) {
            return "This is the International {$noun} template. Upload it on the International tab, or download the Domestic template.";
        }
        if ($this->scope === 'international' && $gst && !$tin) {
            return "This is the Domestic {$noun} template. Upload it on the Domestic tab, or download the International template.";
        }
        return null;
    }

    private function sheetName(): string
    {
        return $this->party === 'customer' ? 'Customers' : 'Consignees';
    }

    private static function norm($v): string
    {
        return mb_strtolower(preg_replace('/\s+/', ' ', trim((string) $v)));
    }

    /* ─────────────────────────── masters ─────────────────────────── */

    private function active(string $model, array $cols)
    {
        return $model::query()
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $this->user))
            ->orderBy('id')
            ->get(array_merge(['id'], $cols));
    }

    private function loadMasters(): void
    {
        if ($this->maps) return;
        $add = function (string $key, $rows, callable $display) {
            $this->lists[$key] = [];
            $this->maps[$key] = [];
            foreach ($rows as $r) {
                $label = trim((string) $display($r));
                if ($label === '') continue;
                $this->maps[$key][self::norm($label)] ??= ['id' => (int) $r->id, 'label' => $label];
                if (!in_array($label, $this->lists[$key], true)) $this->lists[$key][] = $label;
            }
        };

        $add('type', $this->active(CustomerTypes::class, ['name']), fn ($r) => $r->name);
        $add('classification', $this->active(CustomerClassifications::class, ['name']), fn ($r) => $r->name);
        $add('risk_level', $this->active(RiskLevels::class, ['name']), fn ($r) => $r->name);
        $add('address_type', $this->active(AddressTypes::class, ['name']), fn ($r) => $r->name);
        $countries = $this->active(Countries::class, ['name']);
        $add('country', $countries, fn ($r) => $r->name);
        $states = $this->active(States::class, ['name', 'country_id']);
        $add('state', $states, fn ($r) => $r->name);
        $countryName = $countries->pluck('name', 'id')->map(fn ($n) => self::norm($n))->all();
        foreach ($states as $s) {
            $this->stateCountry[self::norm($s->name)][] = $countryName[$s->country_id] ?? null;
        }

        // Same segment list as the Add Customer form: active segments that have document rules.
        $rules = ClmSegmentRule::query()->whereRaw('(COALESCE(mandatory_count, 0) + COALESCE(optional_count, 0)) > 0');
        MasterVisibility::applyReadScope($rules, $this->user);
        $codes = $rules->distinct()->pluck('segment_code')->filter()->all();
        $add('segment', Segments::query()->whereRaw('LOWER(status) = ?', ['active'])
            ->tap(fn ($q) => MasterVisibility::applyReadScope($q, $this->user))
            ->whereIn('code', $codes ?: [''])->orderBy('id')->get(['id', 'name']), fn ($r) => $r->name);

        $this->lists['yes_no'] = ['Yes', 'No'];
    }

    private static function listTitle(string $k): string
    {
        return [
            'type' => 'Customer Category', 'classification' => 'Classification & Flags', 'risk_level' => 'Risk Level',
            'address_type' => 'Address Type', 'country' => 'Country', 'state' => 'State', 'segment' => 'Segment', 'yes_no' => 'Yes / No',
        ][$k] ?? $k;
    }

    private static function colLetter(int $i): string
    {
        $s = '';
        for ($i++; $i > 0; $i = intdiv($i - 1, 26)) $s = chr(65 + ($i - 1) % 26) . $s;
        return $s;
    }

    /* ─────────────────────────── template ─────────────────────────── */

    public function template(): string
    {
        $this->loadMasters();
        // Each scope's template offers only its own side: India (and its states) or everything else.
        if ($this->scope !== null) {
            $dom = $this->scope === 'domestic';
            $this->lists['country'] = array_values(array_filter($this->lists['country'] ?? [], fn ($c) => (self::norm($c) === 'india') === $dom));
            $this->lists['state'] = array_values(array_filter($this->lists['state'] ?? [], function ($st) use ($dom) {
                $countries = $this->stateCountry[self::norm($st)] ?? [];
                return $dom ? in_array('india', $countries, true) : (bool) array_diff($countries, ['india']);
            }));
        }
        $cols    = $this->columns();
        $keys    = array_keys($cols);
        $headers = array_map(fn ($c) => $c[0] . ($c[1] ? ' *' : ''), array_values($cols));
        $widths  = array_map(fn ($c) => $c[3], array_values($cols));

        $listKeys = array_values(array_unique(array_filter(array_map(fn ($c) => $c[2], $cols))));
        $height   = max(array_map(fn ($k) => count($this->lists[$k] ?? []), $listKeys) ?: [0]);
        $listRows = [array_map(fn ($k) => self::listTitle($k), $listKeys)];
        for ($i = 0; $i < $height; $i++) $listRows[] = array_map(fn ($k) => $this->lists[$k][$i] ?? '', $listKeys);

        $validations = [];
        foreach ($keys as $ci => $key) {
            $listKey = $cols[$key][2];
            if (!$listKey || empty($this->lists[$listKey])) continue;
            $lc = self::colLetter(array_search($listKey, $listKeys, true));
            $cl = self::colLetter($ci);
            // Segment is multi-value: the dropdown picks one, more are added comma-separated (or with
            // Google Sheets' "Allow multiple selections"), so the cell must not reject "A, B". The
            // upload still checks each value against the list (same as the supplier template).
            $multi = $listKey === 'segment';
            $validations[] = [
                'sqref'   => "{$cl}2:{$cl}" . (self::TEMPLATE_ROWS + 1),
                'formula' => "Lists!\${$lc}\$2:\${$lc}\$" . (count($this->lists[$listKey]) + 1),
                'prompt'  => $cols[$key][4],
                'error'   => $multi ? 'Comma-separated values are allowed — each must be from the list.' : 'Pick a value from the list.',
                'strict'  => !$multi,
            ];
        }

        $label = $this->party;
        $instructions = [['Column', 'Required', 'Rule']];
        foreach ($cols as $c) $instructions[] = [$c[0], $c[1] ? 'Yes' : 'No', $c[4]];
        $instructions[] = ['', '', ''];
        $instructions[] = ['General', '', "One row per address & contact person, from row 2 of the \"{$this->sheetName()}\" sheet. Up to " . self::MAX_ROWS . ' rows and ' . (self::MAX_KB / 1024) . ' MB per file (.xlsx or .csv).'];
        $instructions[] = ['General', '', "Rows with the same Company Legal Name are one {$label}: the first row's company details are used, the next rows add more contacts."];
        $instructions[] = ['General', '', ucfirst($label) . ' codes are generated automatically. Legal name, GST number and the first contact\'s email / phone must be unique in your branch.'];
        $instructions[] = ['General', '', match ($this->scope) {
            'domestic'      => 'Domestic template: every contact must be in India and GST Number is required. Use the International template for other countries.',
            'international' => 'International template: every contact must be outside India and Tax Identification Number (TIN) is required. Use the Domestic template for India.',
            default         => 'Domestic vs International comes from the Country (India = domestic). GST Number is required for India only; Tax Identification Number (TIN) for other countries only.',
        }];
        if ($this->party === 'consignee') {
            $instructions[] = ['General', '', 'Segments are taken from the mapped customers. Same-as-Customer consignees are not imported — create them from Add Consignee.'];
        }
        $instructions[] = ['General', '', 'Documents, bank details, GST scrutiny and business cards are not imported — add them from Edit after the import.'];

        $textCols = array_values(array_filter(array_map(fn ($k) => array_search($k, $keys, true), ['cp.pin', 'cp.cp_contact', 'co.gst_number', 'co.tin']), fn ($i) => $i !== false));

        return VaultFile::xlsx([
            ['name' => $this->sheetName(), 'rows' => [$headers], 'head' => true, 'freeze' => true, 'widths' => $widths, 'validations' => $validations, 'text_cols' => $textCols],
            ['name' => 'Instructions', 'rows' => $instructions, 'head' => true, 'widths' => [26, 10, 100]],
            ['name' => 'Lists', 'rows' => $listRows, 'head' => true, 'hidden' => true],
        ]);
    }

    /* ─────────────────────────── import ─────────────────────────── */

    public function readFile(string $path, string $ext): array
    {
        if ($ext === 'xlsx') {
            $want = self::norm($this->sheetName());
            [$name, $rows] = VaultFile::readXlsxSheet($path, fn ($n) => self::norm($n) === $want);
            if ($name === '') [, $rows] = VaultFile::readXlsxSheet($path);
        } else {
            $rows = VaultFile::read($path, $ext);
        }
        return array_values(array_filter($rows, fn ($r) => implode('', array_map('strval', $r)) !== ''));
    }

    private function headerKey(string $h): ?string
    {
        static $index = [];
        $ix = $this->party . ':' . ($this->scope ?? 'all');
        if (!isset($index[$ix])) {
            foreach ($this->columns() as $k => $c) $index[$ix][self::norm($c[0])] = $k;
        }
        return $index[$ix][self::norm(rtrim(trim($h), '* '))] ?? null;
    }

    public function missingColumns(array $rows): array
    {
        $present = [];
        foreach (array_keys($rows[0] ?? []) as $h) {
            if ($k = $this->headerKey((string) $h)) $present[$k] = true;
        }
        $missing = [];
        foreach ($this->columns() as $k => $c) {
            if ($c[1] && !isset($present[$k])) $missing[] = $c[0];
        }
        return $missing;
    }

    /** Group rows by legal name → [['rows' => [rowNo…], 'co' => [...], 'contacts' => [[...]…]]] */
    private function group(array $rows): array
    {
        $groups = [];
        $byName = [];
        foreach ($rows as $i => $raw) {
            $rowNo = $i + 2;
            $v = ['co' => [], 'cp' => []];
            foreach ($raw as $h => $val) {
                if ($k = $this->headerKey((string) $h)) {
                    [$part, $field] = explode('.', $k, 2);
                    $v[$part][$field] = trim((string) $val);
                }
            }
            $key = self::norm($v['co']['legal_name'] ?? '');
            if ($key === '' || !isset($byName[$key])) {
                $byName[$key ?: '#' . $rowNo] = count($groups);
                $groups[] = ['rows' => [$rowNo], 'co' => $v['co'], 'contacts' => [$v['cp']]];
            } else {
                $g = &$groups[$byName[$key]];
                $g['rows'][] = $rowNo;
                $g['contacts'][] = $v['cp'];
                foreach ($v['co'] as $f => $val) {
                    if (($g['co'][$f] ?? '') === '' && $val !== '') $g['co'][$f] = $val;
                }
                unset($g);
            }
        }
        return $groups;
    }

    /**
     * @return array{valid: array<int, array{rows: int[], data: array}>, errors: array}
     *         `data` is ready for CustomerForm::create / ConsigneeForm::create.
     */
    public function validate(array $rows, $clientId, $branchId): array
    {
        $this->loadMasters();
        $groups = $this->group($rows);

        // The branch's legal names / GST / emails / phones that the file uses, in four queries
        // (PartyBulkIndex), and a consignee file's customers in one: the per-row checks read memory.
        $vals = ['legal' => [], 'gst' => [], 'email' => [], 'phone' => []];
        $codes = [];
        foreach ($groups as $g) {
            $vals['legal'][] = $g['co']['legal_name'] ?? '';
            $vals['gst'][]   = $g['co']['gst_number'] ?? '';
            foreach ($g['contacts'] as $cp) {
                $vals['email'][] = $cp['cp_email'] ?? '';
                $vals['phone'][] = $cp['cp_contact'] ?? '';
            }
            if ($this->party === 'consignee') {
                foreach (explode(',', $g['co']['customer_codes'] ?? '') as $c) if (trim($c) !== '') $codes[] = strtoupper(trim($c));
            }
        }
        $this->customersByCode = $this->party === 'consignee' ? $this->loadCustomers(array_values(array_unique($codes)), $clientId, $branchId) : [];

        return PartyBulkIndex::with($this->party, $clientId, $branchId, $vals, fn () => $this->validateGroups($groups, $clientId, $branchId));
    }

    /** code => [id, name, country (main contact), emails (lower-cased, all contacts)] of the branch's customers. */
    private array $customersByCode = [];
    private ?array $customersById = null;
    private ?array $segmentNames = null;

    private function loadCustomers(array $codes, $clientId, $branchId): array
    {
        if (!$codes) return [];
        $out = [];
        // Codes repeat across branches (C-001 in every branch): look only in the importing branch.
        Customer::query()->forUser($this->user)
            ->where(fn ($w) => $clientId === null ? $w->whereNull('client_id') : $w->where('client_id', $clientId))
            ->where(fn ($w) => $branchId === null ? $w->whereNull('branch_id') : $w->where('branch_id', $branchId))
            ->whereIn('customer_code', $codes)
            ->with('addresses:id,customer_id,country,cp_email,is_primary')
            ->get(['id', 'customer_code', 'company_name'])
            ->each(function ($c) use (&$out) {
                $main = $c->addresses->firstWhere('is_primary', true);
                $emails = [];
                foreach ($c->addresses as $a) if (trim((string) $a->cp_email) !== '') $emails[mb_strtolower(trim($a->cp_email))] = true;
                $out[strtoupper((string) $c->customer_code)] = ['id' => (int) $c->id, 'name' => (string) $c->company_name, 'country' => $main?->country, 'emails' => $emails];
            });
        return $out;
    }

    private function validateGroups(array $groups, $clientId, $branchId): array
    {
        $valid = [];
        $errors = [];
        $seen = ['gst' => [], 'email' => [], 'phone' => []];

        foreach ($groups as $g) {
            [$data, $msgs, $byRow] = $this->validateGroup($g, $clientId, $branchId, $seen);
            if ($msgs || $byRow) {
                foreach ($byRow + [$g['rows'][0] => []] as $rowNo => $m) {
                    $m = $rowNo === $g['rows'][0] ? array_merge($msgs, $m) : $m;
                    if ($m) $errors[] = ['row' => $rowNo, 'name' => $g['co']['legal_name'] ?? ($g['co']['company_name'] ?? ''), 'messages' => array_values(array_unique($m))];
                }
                continue;
            }
            $valid[] = ['rows' => $g['rows'], 'data' => $data];
            if ($data['gst_number'] ?? null) $seen['gst'][$data['gst_number']] = $g['rows'][0];
            $seen['email'][strtolower($data['primary_address']['cp_email'])] = $g['rows'][0];
            $seen['phone'][preg_replace('/[\s-]/', '', $data['primary_address']['cp_contact'])] = $g['rows'][0];
        }
        usort($errors, fn ($a, $b) => $a['row'] <=> $b['row']);

        return ['valid' => $valid, 'errors' => $errors];
    }

    private function lookup(string $list, string $value, string $label, array &$m): ?string
    {
        if ($value === '') return null;
        $hit = $this->maps[$list][self::norm($value)] ?? null;
        if (!$hit) { $m[] = "{$label} \"{$value}\" is not in the master list."; return null; }
        return $hit['label'];
    }

    private function validateGroup(array $g, $clientId, $branchId, array $seen): array
    {
        $co = $g['co'];
        $m = [];
        $byRow = [];

        foreach (self::COMPANY[$this->party] as $k => $c) {
            if ($c[1] && ($co[$k] ?? '') === '') $m[] = "{$c[0]} is required.";
        }

        $input = [
            'company_name' => $co['company_name'] ?? '',
            'legal_name'   => $co['legal_name'] ?? '',
            'risk_level'   => $this->lookup('risk_level', $co['risk_level'] ?? '', 'Risk Level', $m),
            'classification' => $this->lookup('classification', $co['classification'] ?? '', 'Classification & Flags', $m),
            'website'      => ($co['website'] ?? '') ?: null,
            'gst_number'   => ($co['gst_number'] ?? '') ?: null,
            'tin'          => ($co['tin'] ?? '') ?: null,
            'status'       => 'Active',
        ];

        if ($this->party === 'customer') {
            $input['type'] = $this->lookup('type', $co['type'] ?? '', 'Customer Category', $m);
            $segIds = [];
            foreach (array_filter(array_map('trim', explode(',', $co['segment'] ?? ''))) as $name) {
                $hit = $this->maps['segment'][self::norm($name)] ?? null;
                $hit ? $segIds[] = $hit['id'] : $m[] = "Customer Segment \"{$name}\" is not in the segment list.";
            }
            $input['segment_ids'] = array_values(array_unique($segIds)) ?: null;
        } else {
            $codes = array_values(array_unique(array_filter(array_map(fn ($c) => strtoupper(trim($c)), explode(',', $co['customer_codes'] ?? '')))));
            // Read once for the whole file (loadCustomers), in the importing branch only.
            $found = array_map(fn ($c) => $c['id'], array_intersect_key($this->customersByCode, array_flip($codes)));
            foreach (array_diff($codes, array_keys($found)) as $miss) $m[] = "Customer \"{$miss}\" was not found in this branch.";
            // Keep the order typed in the sheet — the first code is the consignee's own customer.
            $input['customer_ids'] = array_values(array_map(fn ($c) => (int) $found[$c], array_filter($codes, fn ($c) => isset($found[$c]))));
            $input['same_as_customer'] = false;
            if (($co['type'] ?? '') !== '') $input['type'] = $this->lookup('type', $co['type'], 'Consignee Category', $m);
        }

        $input['contacts'] = [];
        foreach ($g['contacts'] as $i => $cp) {
            $rowNo = $g['rows'][$i];
            $rm = [];
            $country = $this->lookup('country', $cp['country'] ?? '', 'Country', $rm);
            if ($country && ($wrongSide = $this->scopeCountryError($country))) $rm[] = $wrongSide;
            $state = $this->lookup('state', $cp['state'] ?? '', 'State', $rm);
            if ($country && $state && !in_array(self::norm($country), $this->stateCountry[self::norm($state)] ?? [], true)) {
                $rm[] = "State \"{$state}\" does not belong to {$country}.";
            }
            $input['contacts'][] = [
                'type'           => $this->lookup('address_type', $cp['type'] ?? '', 'Address Type', $rm),
                'address_line'   => $cp['address_line'] ?? '',
                'country'        => $country,
                'state'          => $state,
                'city'           => $cp['city'] ?? '',
                'pin'            => $cp['pin'] ?? '',
                'cp_name'        => $cp['cp_name'] ?? '',
                'cp_designation' => $cp['cp_designation'] ?? '',
                'cp_contact'     => $cp['cp_contact'] ?? '',
                'cp_email'       => $cp['cp_email'] ?? '',
                'cp_whatsapp'    => ($cp['cp_whatsapp'] ?? '') === '' ? 'no' : $cp['cp_whatsapp'],
            ];
            if ($rm) $byRow[$rowNo] = $rm;
        }

        if ($m || $byRow) return [null, $m, $byRow];

        // Same field rules as the Add form.
        try {
            $data = $this->party === 'customer'
                ? CustomerForm::validate($input, null, $clientId, $branchId)
                : ConsigneeForm::validate($input, null, $clientId, $branchId);
            if ($this->party === 'consignee') {
                $this->customersById ??= array_column($this->customersByCode, null, 'id');
                ConsigneeForm::assertLinkage($this->user, $data, null, $this->customersById);
            }
        } catch (ValidationException $e) {
            foreach ($e->errors() as $key => $msgs) {
                if (preg_match('/^contacts\.(\d+)\./', $key, $x) && isset($g['rows'][(int) $x[1]])) {
                    $byRow[$g['rows'][(int) $x[1]]] = array_merge($byRow[$g['rows'][(int) $x[1]]] ?? [], $msgs);
                } else {
                    $m = array_merge($m, $msgs);
                }
            }
            return [null, $m, $byRow];
        } catch (HttpResponseException $e) {
            $m[] = (string) ($e->getResponse()->getData(true)['message'] ?? 'Invalid customer mapping.');
            return [null, $m, $byRow];
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) {
            $m[] = $e->getMessage() ?: 'Invalid customer mapping.';
            return [null, $m, $byRow];
        }

        // Repeats inside the file.
        if (($gst = $data['gst_number'] ?? null) && isset($seen['gst'][$gst])) $m[] = "GST Number {$gst} is repeated (also on row {$seen['gst'][$gst]}).";
        $email = strtolower($data['primary_address']['cp_email']);
        if (isset($seen['email'][$email])) $m[] = "Email {$email} is repeated (also on row {$seen['email'][$email]}).";
        $phone = preg_replace('/[\s-]/', '', $data['primary_address']['cp_contact']);
        if (isset($seen['phone'][$phone])) $m[] = "Contact No {$data['primary_address']['cp_contact']} is repeated (also on row {$seen['phone'][$phone]}).";
        if ($m) return [null, $m, $byRow];

        if ($this->party === 'customer') {
            // The ids came from the segment master list loaded above: names from it, not a query per row.
            $this->segmentNames ??= array_column($this->maps['segment'] ?? [], 'label', 'id');
            $ids = $data['segment_ids'] ?? [];
            $names = array_diff_key(array_flip(array_map('intval', $ids)), $this->segmentNames)
                ? SegmentGuard::namesFor($ids)
                : implode(', ', array_map(fn ($id) => trim((string) $this->segmentNames[(int) $id]), $ids));
            $data['segment'] = $names !== '' ? $names : null;
        }

        return [$data, [], []];
    }

    /* ─────────────────────────── export ─────────────────────────── */

    public function exportBody(iterable $records, string $format): string
    {
        $cols = $this->columns();
        $first = $this->party === 'customer' ? 'Customer Code' : 'Consignee Code';
        $extra = $this->party === 'customer'
            ? ['Customer Type', 'Mapped Consignees', 'Status', 'Created On']
            : ['Consignee Type', 'Same as Customer', 'Mapped Customers', 'Status', 'Created On'];
        $header = array_merge([$first], array_map(fn ($c) => $c[0], array_values($cols)), $extra);

        $rows = [];
        foreach ($records as $r) {
            $contacts = $r->addresses->sortBy('id')->values();
            if ($contacts->isEmpty()) $contacts = collect([null]);
            $main = $contacts->first();
            $origin = Gst::isDomestic($main?->country) ? 'Domestic' : 'International';

            foreach ($contacts as $a) {
                $co = $this->party === 'customer'
                    ? [$r->customer_code, $r->company_name, $r->legal_name, $r->type, $r->segment, $r->classification, $r->risk_level, $r->website, $r->gst_number, $r->tin]
                    : [$r->consignee_code, $r->customers->pluck('customer_code')->filter()->implode(', '), $r->company_name, $r->legal_name, $r->type, $r->classification, $r->risk_level, $r->website, $r->gst_number, $r->tin];
                $cp = [
                    $a?->type, $a?->address_line, $a?->country, $a?->state, $a?->city, $a?->pin,
                    $a?->cp_name, $a?->cp_designation, $a?->cp_contact, $a?->cp_email,
                    $a ? ($a->cp_whatsapp === 'yes' ? 'Yes' : 'No') : '',
                ];
                $ex = $this->party === 'customer'
                    ? [$origin, (int) ($r->consignees_count ?? 0), $r->status, optional($r->created_at)->format('d/m/Y')]
                    : [$origin, $r->same_as_customer ? 'Yes' : 'No', $r->customers->count(), $r->status, optional($r->created_at)->format('d/m/Y')];
                $rows[] = array_merge($co, $cp, $ex);
            }
        }

        if ($format === 'csv') return VaultFile::csv($header, $rows);

        return VaultFile::xlsx([[
            'name' => $this->sheetName(), 'rows' => array_merge([$header], $rows), 'head' => true, 'freeze' => true,
            'widths' => array_merge([14], array_map(fn ($c) => $c[3], array_values($cols)), array_fill(0, count($extra), 16)),
        ]]);
    }
}
