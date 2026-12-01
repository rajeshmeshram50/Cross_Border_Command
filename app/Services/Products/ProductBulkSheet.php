<?php

namespace App\Services\Products;

use App\Models\Masters\Conditions;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\HazClass;
use App\Models\Masters\HsnCodes;
use App\Models\Masters\PackagingMaterial;
use App\Models\Masters\Segments;
use App\Models\Masters\Uom;
use App\Models\Product;
use App\Services\CredVault\VaultFile;
use App\Support\MasterVisibility;

/**
 * Bulk Product Import / Export sheet — the columns mirror the Add Product form
 * (Core + General + Cold Chain + Inventory shelf life + Sales). Used by:
 *   GET  /products/import/template  (template with dropdowns from the user's masters)
 *   POST /products/import           (validate / import rows)
 *   GET  /products/export           (current list, same filters as /products)
 */
class ProductBulkSheet
{
    public const MAX_ROWS = 500;
    public const MAX_KB   = 5120;
    private const TEMPLATE_ROWS = 500;   // rows that carry the dropdowns in the template

    public const HAZ     = 'Haz';
    public const NON_HAZ = 'Non-Haz';

    /**
     * key => [header, required, list-key|null, width, note]
     * The header text is the contract with the template; matching on import ignores
     * case, spaces and a trailing "*".
     */
    public const COLUMNS = [
        'name'                  => ['Product Name', true, null, 36, 'Unique product name (max 100 characters).'],
        'generic_name'          => ['Generic Name', true, null, 24, 'Common / generic name of the product.'],
        'description'           => ['Product Printable Description', true, null, 44, 'Printed on PO / invoice. "<" and ">" are not allowed.'],
        'brand'                 => ['Make / Brand / Specifications', true, null, 32, 'Make, brand or key specifications.'],
        'segment'               => ['Segment', true, 'segment', 20, 'Pick from the list (Segment master).'],
        'haz_type'              => ['Haz / Non-Haz', true, 'haz_type', 14, 'Haz or Non-Haz.'],
        'haz_class'             => ['Haz Class', false, 'haz_class', 26, 'Required when Haz / Non-Haz = Haz. Leave blank for Non-Haz.'],
        'uom'                   => ['UOM', true, 'uom', 14, 'Pick from the list (UOM master).'],
        'hsn'                   => ['HSN / SAC Code', true, 'hsn', 16, 'Must exist in the HSN master. Type it as text to keep leading zeros.'],
        'condition'             => ['Condition', true, 'condition', 16, 'Pick from the list (Condition master).'],
        'packaging_material'    => ['Packaging Material', true, 'packaging_material', 20, 'Pick from the list (Packaging Material master).'],
        'cold_chain'            => ['Cold Chain', true, 'yes_no', 12, 'Yes if the product must be temperature controlled.'],
        'cold_chain_temp_min'   => ['Min Temperature (°C)', false, null, 16, 'Required when Cold Chain = Yes. Between -100 and 100.'],
        'cold_chain_temp_max'   => ['Max Temperature (°C)', false, null, 16, 'Required when Cold Chain = Yes. Must not be below Min.'],
        'confidential_info'     => ['Confidential Info', false, null, 28, 'Internal notes — never printed. Max 2000 characters.'],
        'expires_after_days'    => ['Expires After (Days)', false, null, 16, 'Optional. Days after stock is received.'],
        'best_before_days'      => ['Best Before (Days)', false, null, 16, 'Optional. Days before expiry — must be less than Expires After.'],
        'scrap_alert_days'      => ['Scrap Alert (Days)', false, null, 16, 'Optional. Days before expiry — must be less than Expires After.'],
        'send_alert_days'       => ['Send Alert (Days)', false, null, 16, 'Optional. Days before expiry — must be less than Expires After.'],
        'base_price'            => ['Selling Price (Without GST)', false, null, 20, 'Optional. Base selling price, without GST.'],
        'gst'                   => ['GST %', true, 'gst', 10, 'Pick from the list (GST master). GST Amount and Total are calculated.'],
    ];

    /** Extra read-only columns on the export. */
    private const EXPORT_EXTRA = ['GST Amount', 'Total Price', 'Status', 'Mapped Suppliers', 'Product Owner', 'Created On'];

    private array $lists = [];   // list-key => [display values]
    private array $maps  = [];   // list-key => [normalised value => id]

    public function __construct(private $user)
    {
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

    private static function norm($v): string
    {
        return mb_strtolower(preg_replace('/\s+/', ' ', trim((string) $v)));
    }

    private function loadMasters(): void
    {
        if ($this->maps) return;

        $add = function (string $key, $rows, callable $display, ?callable $aliases = null) {
            $this->lists[$key] = [];
            $this->maps[$key]  = [];
            foreach ($rows as $r) {
                $label = trim((string) $display($r));
                if ($label === '') continue;
                foreach (array_merge([$label], $aliases ? $aliases($r) : []) as $alias) {
                    $n = self::norm($alias);
                    if ($n !== '' && !isset($this->maps[$key][$n])) $this->maps[$key][$n] = (int) $r->id;
                }
                if (!in_array($label, $this->lists[$key], true)) $this->lists[$key][] = $label;
            }
        };

        $add('segment', $this->active(Segments::class, ['name']), fn ($r) => $r->name);
        $add('haz_class', $this->active(HazClass::class, ['name']), fn ($r) => $r->name);
        $add('uom', $this->active(Uom::class, ['title', 'short_code']), fn ($r) => $r->title, fn ($r) => [$r->short_code]);
        $add('hsn', $this->active(HsnCodes::class, ['hsn_code']), fn ($r) => $r->hsn_code);
        $add('condition', $this->active(Conditions::class, ['title']), fn ($r) => $r->title);
        $add('packaging_material', $this->active(PackagingMaterial::class, ['title']), fn ($r) => $r->title);
        $add('gst', $this->active(GstPercentage::class, ['percentage']),
            fn ($r) => self::pct($r->percentage), fn ($r) => [self::pct($r->percentage) . '%']);

        $this->lists['haz_type'] = [self::NON_HAZ, self::HAZ];
        $this->lists['yes_no']   = ['No', 'Yes'];
    }

    private static function pct($v): string
    {
        $s = rtrim(rtrim(number_format((float) $v, 2, '.', ''), '0'), '.');
        return $s === '' ? '0' : $s;
    }

    public function gstPercentFor(int $gstId): float
    {
        return (float) (GstPercentage::find($gstId)->percentage ?? 0);
    }

    /* ─────────────────────────── template ─────────────────────────── */

    public function template(): string
    {
        $this->loadMasters();

        $keys    = array_keys(self::COLUMNS);
        $headers = array_map(fn ($c) => $c[0] . ($c[1] ? ' *' : ''), array_values(self::COLUMNS));
        $widths  = array_map(fn ($c) => $c[3], array_values(self::COLUMNS));

        // Lists sheet: one column per dropdown, referenced by the Products sheet.
        $listKeys = array_values(array_unique(array_filter(array_map(fn ($c) => $c[2], self::COLUMNS))));
        $listHead = array_map(fn ($k) => self::listTitle($k), $listKeys);
        $height   = max(array_map(fn ($k) => count($this->lists[$k] ?? []), $listKeys) ?: [0]);
        $listRows = [$listHead];
        for ($i = 0; $i < $height; $i++) {
            $listRows[] = array_map(fn ($k) => $this->lists[$k][$i] ?? '', $listKeys);
        }

        $validations = [];
        foreach ($keys as $ci => $key) {
            $listKey = self::COLUMNS[$key][2];
            if (!$listKey || empty($this->lists[$listKey])) continue;
            $lc = self::colLetter(array_search($listKey, $listKeys, true));
            $cl = self::colLetter($ci);
            $validations[] = [
                'sqref'   => "{$cl}2:{$cl}" . (self::TEMPLATE_ROWS + 1),
                'formula' => "Lists!\${$lc}\$2:\${$lc}\$" . (count($this->lists[$listKey]) + 1),
                'prompt'  => self::COLUMNS[$key][4],
            ];
        }

        $instructions = [['Column', 'Required', 'Rule']];
        foreach (self::COLUMNS as $c) $instructions[] = [$c[0], $c[1] ? 'Yes' : 'No', $c[4]];
        $instructions[] = ['', '', ''];
        $instructions[] = ['General', '', 'One product per row, starting from row 2 of the "Products" sheet. Up to ' . self::MAX_ROWS . ' rows and ' . (self::MAX_KB / 1024) . ' MB per file (.xlsx or .csv).'];
        $instructions[] = ['General', '', 'Product codes are generated automatically. Product names must be unique (in the file and in Product Management).'];
        $instructions[] = ['General', '', 'Images and attachments are not imported — add them from Edit Product after the import.'];
        $instructions[] = ['General', '', 'Dropdown values come from your masters at the time this template was downloaded. Download a fresh template after adding master values.'];

        // HSN / SAC codes carry leading zeros (e.g. 08062000); force those columns
        // to text so Google Sheets doesn't coerce them to numbers — otherwise the
        // dropdown value stops matching the HSN master and entry is rejected.
        // GST % values ("18", "0.25") get the same treatment: as numbers they no
        // longer match the text list, so Sheets rejects every pick from the dropdown.
        $textKeys = ['hsn', 'gst'];
        $textCols = array_values(array_filter(array_map(fn ($k) => array_search($k, $keys, true), $textKeys), fn ($i) => $i !== false));
        $textListCols = array_values(array_filter(array_map(fn ($k) => array_search($k, $listKeys, true), $textKeys), fn ($i) => $i !== false));

        return VaultFile::xlsx([
            ['name' => 'Products', 'rows' => [$headers], 'head' => true, 'freeze' => true, 'widths' => $widths, 'validations' => $validations, 'text_cols' => $textCols],
            ['name' => 'Instructions', 'rows' => $instructions, 'head' => true, 'widths' => [30, 10, 90]],
            ['name' => 'Lists', 'rows' => $listRows, 'head' => true, 'hidden' => true, 'text_cols' => $textListCols],
        ]);
    }

    private static function listTitle(string $k): string
    {
        return [
            'segment' => 'Segment', 'haz_type' => 'Haz / Non-Haz', 'haz_class' => 'Haz Class', 'uom' => 'UOM',
            'hsn' => 'HSN / SAC Code', 'condition' => 'Condition', 'packaging_material' => 'Packaging Material',
            'yes_no' => 'Yes / No', 'gst' => 'GST %',
        ][$k] ?? $k;
    }

    private static function colLetter(int $i): string
    {
        $s = '';
        for ($i++; $i > 0; $i = intdiv($i - 1, 26)) $s = chr(65 + ($i - 1) % 26) . $s;
        return $s;
    }

    /* ─────────────────────────── import ─────────────────────────── */

    /** Read the uploaded file into header-keyed rows (Products sheet, else the first sheet). */
    public function readFile(string $path, string $ext): array
    {
        if ($ext === 'xlsx') {
            [$name, $rows] = VaultFile::readXlsxSheet($path, fn ($n) => self::norm($n) === 'products');
            if ($name === '') [, $rows] = VaultFile::readXlsxSheet($path);
        } else {
            $rows = VaultFile::read($path, $ext);
        }

        return array_values(array_filter($rows, fn ($r) => implode('', array_map('strval', $r)) !== ''));
    }

    /** header text => column key, ignoring case / spacing / a trailing "*". */
    private static function headerKey(string $h): ?string
    {
        static $index = null;
        if ($index === null) {
            foreach (self::COLUMNS as $k => $c) $index[self::norm($c[0])] = $k;
        }
        return $index[self::norm(rtrim(trim($h), '* '))] ?? null;
    }

    /** @return string[] headers of required columns missing from the file */
    public function missingColumns(array $rows): array
    {
        $present = [];
        foreach (array_keys($rows[0] ?? []) as $h) {
            if ($k = self::headerKey((string) $h)) $present[$k] = true;
        }
        $missing = [];
        foreach (self::COLUMNS as $k => $c) {
            if ($c[1] && !isset($present[$k])) $missing[] = $c[0];
        }
        return $missing;
    }

    /**
     * Validate every row. Returns ['valid' => [rowNo => attrs], 'errors' => [[row, name, messages]]].
     * $existingNames: lower-cased names already in Product Management for this branch.
     */
    public function validate(array $rows, array $existingNames): array
    {
        $this->loadMasters();
        $valid  = [];
        $errors = [];
        $seen   = [];

        foreach ($rows as $i => $raw) {
            $rowNo = $i + 2;   // row 1 is the header
            $v = [];
            foreach ($raw as $h => $val) {
                if ($k = self::headerKey((string) $h)) $v[$k] = trim((string) $val);
            }
            [$attrs, $msgs] = $this->validateRow($v, $existingNames, $seen);

            if ($msgs) {
                $errors[] = ['row' => $rowNo, 'name' => $v['name'] ?? '', 'messages' => $msgs];
            } else {
                $valid[$rowNo] = $attrs;
            }
            if (($v['name'] ?? '') !== '') $seen[self::norm($v['name'])] = $rowNo;
        }

        return ['valid' => $valid, 'errors' => $errors];
    }

    private function validateRow(array $v, array $existingNames, array $seen): array
    {
        $m = [];
        $a = [];
        $get = fn ($k) => $v[$k] ?? '';

        foreach (self::COLUMNS as $k => $c) {
            if ($c[1] && $get($k) === '') $m[] = "{$c[0]} is required.";
        }

        // ── text fields ──
        $name = $get('name');
        if ($name !== '') {
            if (mb_strlen($name) > 100) $m[] = 'Product Name must be 100 characters or fewer.';
            $n = self::norm($name);
            if (isset($existingNames[$n])) $m[] = "Product Name \"{$name}\" already exists in Product Management.";
            elseif (isset($seen[$n])) $m[] = "Product Name \"{$name}\" is repeated (also on row {$seen[$n]}).";
        }
        if (mb_strlen($get('generic_name')) > 255) $m[] = 'Generic Name must be 255 characters or fewer.';
        $desc = $get('description');
        if (mb_strlen($desc) > 10000) $m[] = 'Product Printable Description must be 10,000 characters or fewer.';
        if (preg_match('/[<>]/', $desc)) $m[] = 'Product Printable Description cannot contain "<" or ">".';
        if (mb_strlen($get('confidential_info')) > 2000) $m[] = 'Confidential Info must be 2000 characters or fewer.';

        $a['name']              = $name;
        $a['generic_name']      = $get('generic_name') ?: null;
        $a['description']       = $desc !== '' ? str_replace(["\r\n", "\r"], "\n", $desc) : null;
        $a['brand']             = $get('brand') ?: null;
        $a['confidential_info'] = $get('confidential_info') ?: null;

        // ── master lookups ──
        $lookup = function (string $col, string $listKey, string $attr) use ($get, &$a, &$m) {
            $val = $get($col);
            if ($val === '') { $a[$attr] = null; return; }
            $id = $this->maps[$listKey][self::norm($val)] ?? null;
            if ($id === null && $listKey === 'hsn' && ctype_digit($val) && in_array(strlen($val), [3, 5, 7], true)) {
                $id = $this->maps['hsn']['0' . $val] ?? null;   // Excel dropped the leading zero
            }
            if ($id === null) $m[] = self::COLUMNS[$col][0] . " \"{$val}\" is not in the master list.";
            $a[$attr] = $id;
        };
        $lookup('segment', 'segment', 'segment_id');
        $lookup('uom', 'uom', 'uom_id');
        $lookup('hsn', 'hsn', 'hsn_id');
        $lookup('condition', 'condition', 'condition_id');
        $lookup('packaging_material', 'packaging_material', 'packaging_material_id');

        $gst = preg_replace('/\s*%$/', '', $get('gst'));
        if ($gst !== '') {
            $gst = is_numeric($gst) ? self::pct($gst) : $gst;
            $a['gst_id'] = $this->maps['gst'][self::norm($gst)] ?? null;
            if ($a['gst_id'] === null) $m[] = "GST % \"{$get('gst')}\" is not in the GST master.";
        }

        // ── hazard ──
        $haz = self::norm($get('haz_type'));
        $isHaz = null;
        if ($haz !== '') {
            if (in_array($haz, ['haz', 'hazardous', 'yes'], true)) $isHaz = true;
            elseif (in_array(str_replace(['-', ' '], '', $haz), ['nonhaz', 'nonhazardous', 'no'], true)) $isHaz = false;
            else $m[] = 'Haz / Non-Haz must be "Haz" or "Non-Haz".';
        }
        $a['haz_type'] = $isHaz === null ? null : ($isHaz ? self::HAZ : self::NON_HAZ);
        if ($isHaz === true) {
            if ($get('haz_class') === '') $m[] = 'Haz Class is required when Haz / Non-Haz is Haz.';
            else $lookup('haz_class', 'haz_class', 'haz_class_id');
        } else {
            $a['haz_class_id'] = null;   // a class on a Non-Haz product is ignored
        }

        // ── cold chain ──
        $cold = self::norm($get('cold_chain'));
        $a['cold_chain'] = false;
        $a['cold_chain_temp_min'] = $a['cold_chain_temp_max'] = null;
        if (in_array($cold, ['yes', 'y', 'true', '1'], true)) {
            $a['cold_chain'] = true;
            $lo = $get('cold_chain_temp_min');
            $hi = $get('cold_chain_temp_max');
            if ($lo === '' || $hi === '') {
                $m[] = 'Min and Max Temperature are required when Cold Chain is Yes.';
            } elseif (!is_numeric($lo) || !is_numeric($hi)) {
                $m[] = 'Temperatures must be numbers.';
            } elseif (abs((float) $lo) > 100 || abs((float) $hi) > 100) {
                $m[] = 'Temperatures must be between -100 and 100 °C.';
            } elseif ((float) $lo > (float) $hi) {
                $m[] = 'Min Temperature cannot be greater than Max Temperature.';
            } else {
                $a['cold_chain_temp_min'] = round((float) $lo, 2);
                $a['cold_chain_temp_max'] = round((float) $hi, 2);
            }
        } elseif ($cold !== '' && !in_array($cold, ['no', 'n', 'false', '0'], true)) {
            $m[] = 'Cold Chain must be "Yes" or "No".';
        }

        // ── shelf life ──
        $shelf = [];
        foreach (['expires_after_days', 'best_before_days', 'scrap_alert_days', 'send_alert_days'] as $k) {
            $val = $get($k);
            if ($val === '') { $shelf[$k] = null; continue; }
            if (!preg_match('/^\d+(\.0+)?$/', $val)) { $m[] = self::COLUMNS[$k][0] . ' must be a whole number of days.'; $shelf[$k] = null; continue; }
            $shelf[$k] = (int) $val;
        }
        foreach (Product::shelfLifeErrors($shelf) as $msg) $m[] = $msg;
        $a += $shelf;

        // ── price ──
        $price = str_replace([',', '₹', ' '], '', $get('base_price'));
        $a['base_price'] = null;
        if ($price !== '') {
            if (!is_numeric($price) || (float) $price < 0) $m[] = 'Selling Price must be a number of 0 or more.';
            else $a['base_price'] = round((float) $price, 2);
        }

        return [$a, $m];
    }

    /* ─────────────────────────── export ─────────────────────────── */

    public function exportBody(iterable $products, string $format, bool $hideSelling): string
    {
        $header = array_merge(['Product Code'], array_map(fn ($c) => $c[0], array_values(self::COLUMNS)), self::EXPORT_EXTRA);
        $rows = [];
        foreach ($products as $p) {
            $money = fn ($v) => $hideSelling || $v === null ? '' : number_format((float) $v, 2, '.', '');
            $rows[] = [
                $p->product_code, $p->name, $p->generic_name, $p->description, $p->brand,
                $p->segment->name ?? '', $p->haz_type, $p->hazClass->name ?? '', $p->uom->title ?? '',
                $p->hsn->hsn_code ?? '', $p->condition->title ?? '', $p->packagingMaterial->title ?? '',
                $p->cold_chain ? 'Yes' : 'No',
                $p->cold_chain ? $p->cold_chain_temp_min : '', $p->cold_chain ? $p->cold_chain_temp_max : '',
                $p->confidential_info,
                $p->expires_after_days, $p->best_before_days, $p->scrap_alert_days, $p->send_alert_days,
                $money($p->base_price),
                $p->gstPercentage ? self::pct($p->gstPercentage->percentage) : '',
                $money($p->gst_amount), $money($p->total_price),
                ucfirst((string) $p->status), (int) ($p->vendor_maps_count ?? 0),
                $p->creator->name ?? '', optional($p->created_at)->format('d/m/Y'),
            ];
        }

        if ($format === 'csv') return VaultFile::csv($header, $rows);

        return VaultFile::xlsx([[
            'name' => 'Products', 'rows' => array_merge([$header], $rows), 'head' => true, 'freeze' => true,
            'widths' => array_merge([12], array_map(fn ($c) => $c[3], array_values(self::COLUMNS)), [14, 14, 12, 16, 22, 14]),
        ]]);
    }
}
