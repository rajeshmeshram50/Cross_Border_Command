<?php

namespace App\Services\CredVault;

use RuntimeException;
use ZipArchive;

class VaultFile
{
    public const MAX_ROWS = 2000;

    private const OLE2 = "\xD0\xCF\x11\xE0";
    private const OLE2_MESSAGE = 'This Excel file is password-protected or in the old .xls format. Open it in Excel (with the backup password if it is a locked backup), remove the password under File > Info > Protect Workbook > Encrypt with Password, and Save As .xlsx — then upload again.';

    public static function read(string $path, string $ext): array
    {
        $raw = (string) file_get_contents($path);

        if (str_starts_with($raw, self::OLE2)) throw new RuntimeException(self::OLE2_MESSAGE);

        $rows = match (true) {
            str_starts_with($raw, 'PK')                      => self::readXlsx($path),
            $ext === 'json'                                  => self::readJson($raw),
            in_array($ext, ['xml', 'xls'], true)             => self::readXmlSheet($raw),
            $ext === 'tsv' || ($ext === 'txt' && str_contains($raw, "\t")) => self::readDelimited($raw, "\t"),
            default                                          => self::readDelimited($raw, ','),
        };

        if (count($rows) > self::MAX_ROWS) {
            throw new RuntimeException('The file has ' . count($rows) . ' rows. Import up to ' . self::MAX_ROWS . ' at a time.');
        }

        return $rows;
    }

    private static function readDelimited(string $raw, string $sep): array
    {
        $raw = preg_replace('/^\xEF\xBB\xBF/', '', $raw);
        $fh  = fopen('php://temp', 'r+');
        fwrite($fh, $raw);
        rewind($fh);

        $head = null;
        $rows = [];
        while (($cells = fgetcsv($fh, 0, $sep, '"', '')) !== false) {
            if ($cells === [null]) continue;
            if ($head === null) { $head = array_map(fn ($h) => trim((string) $h), $cells); continue; }
            $cells = array_map(fn ($v) => is_string($v) && preg_match("/^'+[=+\\-@\t\r]/", $v) ? substr($v, 1) : $v, $cells);
            $rows[] = self::combine($head, $cells);
        }
        fclose($fh);

        return $rows;
    }

    private static function readJson(string $raw): array
    {
        $data = json_decode(preg_replace('/^\xEF\xBB\xBF/', '', $raw), true);
        if (!is_array($data)) throw new RuntimeException('The JSON file could not be read.');

        foreach (['credentials', 'items', 'data', 'logins'] as $k) {
            if (isset($data[$k]) && is_array($data[$k])) { $data = $data[$k]; break; }
        }
        if (!array_is_list($data)) throw new RuntimeException('The JSON file has no list of credentials in it.');

        return array_map(fn ($r) => is_array($r) ? self::flatten($r) : [], $data);
    }

    private static function flatten(array $r, string $prefix = ''): array
    {
        $out = [];
        foreach ($r as $k => $v) {
            $key = $prefix . $k;
            if (is_array($v) && !array_is_list($v)) {
                $out += self::flatten($v, $key . '.');
            } elseif (is_array($v)) {
                $first = $v[0] ?? null;
                if (is_array($first)) $out += self::flatten($first, $key . '.');
                elseif ($first !== null) $out[$key] = (string) $first;
            } else {
                $out[$key] = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
            }
        }
        return $out;
    }

    public static function xlsxSheets(string $path): array
    {
        if ((string) @file_get_contents($path, false, null, 0, 4) === self::OLE2) throw new RuntimeException(self::OLE2_MESSAGE);
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) throw new RuntimeException('The Excel file could not be opened.');
        $wb   = $zip->getFromName('xl/workbook.xml');
        $rels = $zip->getFromName('xl/_rels/workbook.xml.rels');
        $zip->close();
        if ($wb === false) return [];

        $targets = [];
        if ($rels !== false && ($rx = self::parseXml($rels))) {
            foreach ($rx->Relationship ?? [] as $r) $targets[(string) $r['Id']] = ltrim(str_replace('/xl/', '', (string) $r['Target']), '/');
        }
        $sx = self::parseXml($wb);
        if (!$sx || !isset($sx->sheets->sheet)) throw new RuntimeException('The Excel file could not be read. Open it in Excel or Google Sheets and save / download it again as .xlsx, then upload.');
        $out = [];
        $i = 0;
        foreach ($sx->sheets->sheet as $s) {
            $i++;
            // r:id — Transitional and Strict files use different namespace URIs for it.
            $rid = '';
            foreach ($sx->getDocNamespaces(true, true) as $ns) {
                if ($ns !== '' && isset($s->attributes($ns)['id'])) { $rid = (string) $s->attributes($ns)['id']; break; }
            }
            $out[(string) $s['name']] = 'xl/' . ($targets[$rid] ?? "worksheets/sheet{$i}.xml");
        }
        return $out;
    }

    /**
     * Parse a part of an .xlsx. Some writers (the .NET Open XML SDK, several converters)
     * prefix every tag (<x:sheet>, <x:row>); SimpleXML then finds no ->sheets / ->row.
     * Element prefixes are dropped so both forms read the same; attributes are untouched.
     */
    private static function parseXml(string $raw): \SimpleXMLElement|false
    {
        $raw = preg_replace('/<(\/?)[A-Za-z_][\w.\-]*:(?=[A-Za-z_])/', '<$1', $raw);
        return @simplexml_load_string($raw);
    }

    public static function readXlsxSheet(string $path, ?callable $match = null): array
    {
        $sheets = self::xlsxSheets($path);
        $name = null;
        foreach ($sheets as $n => $part) { if ($match === null || $match($n)) { $name = $n; break; } }
        if ($name === null) return ['', []];

        $rows = self::readXlsx($path, $sheets[$name]);
        if (count($rows) > self::MAX_ROWS) throw new RuntimeException('The sheet has ' . count($rows) . ' rows. Import up to ' . self::MAX_ROWS . ' at a time.');

        return [$name, $rows];
    }

    private static function readXlsx(string $path, string $part = 'xl/worksheets/sheet1.xml'): array
    {
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) throw new RuntimeException('The Excel file could not be opened.');

        $shared = [];
        if (($xml = $zip->getFromName('xl/sharedStrings.xml')) !== false && ($sx = self::parseXml($xml))) {
            foreach ($sx->si ?? [] as $si) {
                $text = (string) $si->t;
                foreach ($si->r as $run) $text .= (string) $run->t;
                $shared[] = $text;
            }
        }

        $sheet = $zip->getFromName($part);
        $zip->close();
        if ($sheet === false) throw new RuntimeException('The Excel file has no first sheet.');

        $sx = self::parseXml($sheet);
        if (!$sx) throw new RuntimeException('The Excel sheet could not be read. Save it again as .xlsx and upload.');
        $grid = [];
        foreach ($sx->sheetData->row ?? [] as $row) {
            $any = false;
            foreach ($row->c as $c) if (trim((string) $c->v . (string) $c->is->t) !== '') { $any = true; break; }
            if (!$any) continue;
            $cells = [];
            $next = 0;
            foreach ($row->c as $c) {
                $ref = preg_replace('/\d+/', '', (string) $c['r']);
                $col = $ref !== '' ? self::colIndex($ref) : $next;
                $next = $col + 1;
                $t   = (string) $c['t'];
                $val = match ($t) {
                    's'         => $shared[(int) $c->v] ?? '',
                    'inlineStr' => (string) $c->is->t,
                    default     => (string) $c->v,
                };
                $cells[$col] = $val;
            }
            if ($cells) {
                $max  = max(array_keys($cells));
                $grid[] = array_map(fn ($i) => $cells[$i] ?? '', range(0, $max));
            }
        }

        $head = array_map('trim', array_shift($grid) ?? []);
        return array_map(fn ($cells) => self::combine($head, $cells), $grid);
    }

    private static function readXmlSheet(string $raw): array
    {
        $sx = @simplexml_load_string($raw);
        if (!$sx) throw new RuntimeException('The file could not be read as an Excel XML sheet.');

        $sx->registerXPathNamespace('ss', 'urn:schemas-microsoft-com:office:spreadsheet');
        $grid = [];
        foreach ($sx->xpath('//ss:Worksheet[1]//ss:Row') as $row) {
            $row->registerXPathNamespace('ss', 'urn:schemas-microsoft-com:office:spreadsheet');
            $grid[] = array_map(fn ($d) => (string) $d, $row->xpath('ss:Cell/ss:Data'));
        }

        $head = array_map('trim', array_shift($grid) ?? []);
        return array_map(fn ($cells) => self::combine($head, $cells), $grid);
    }

    private static function combine(array $head, array $cells): array
    {
        $out = [];
        foreach ($head as $i => $h) {
            if ($h === '') continue;
            $out[$h] = trim((string) ($cells[$i] ?? ''));
        }
        return $out;
    }

    private static function colIndex(string $letters): int
    {
        $n = 0;
        foreach (str_split(strtoupper($letters)) as $ch) $n = $n * 26 + (ord($ch) - 64);
        return $n - 1;
    }

    public static function build(array $columns, array $rows, string $format, ?array $jsonEnvelope = null): string
    {
        $records = array_map(fn ($r) => array_combine($columns, array_map(fn ($c) => $r[$c] ?? '', $columns)), $rows);

        return match ($format) {
            'json'  => json_encode($jsonEnvelope === null ? $records : $jsonEnvelope + ['credentials' => $records],
                JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            'xlsx'  => self::xlsx([['name' => 'Credentials', 'rows' => array_merge([$columns], array_map('array_values', $records)), 'head' => true, 'freeze' => true]]),
            default => self::csv($columns, array_map('array_values', $records)),
        };
    }

    public static function csv(array $header, array $rows): string
    {
        $q = function ($v): string {
            $v = (string) $v;
            return preg_match('/[",\r\n]/', $v) ? '"' . str_replace('"', '""', $v) . '"' : $v;
        };
        $lines = [implode(',', array_map($q, $header))];
        foreach ($rows as $r) $lines[] = implode(',', array_map(fn ($v) => $q(self::safeCell($v)), $r));

        return "\xEF\xBB\xBF" . implode("\r\n", $lines);
    }

    private static function safeCell($v): string
    {
        $v = (string) $v;
        return preg_match("/^'*[=+\\-@\t\r]/", $v) ? "'" . $v : $v;
    }

    public static function xlsx(array $sheets): string
    {
        $esc  = fn ($v) => htmlspecialchars((string) $v, ENT_XML1 | ENT_QUOTES, 'UTF-8');
        // s="2" = text number format (@), so leading-zero codes (e.g. HSN
        // 08062000) aren't coerced to numbers on import into Google Sheets.
        $cell = fn ($v, bool $head, bool $text = false) => '<c t="inlineStr"'
            . ($head ? ' s="1"' : ($text ? ' s="2"' : '')) . '><is><t xml:space="preserve">' . $esc($v) . '</t></is></c>';
        $ns   = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
        $rel  = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

        $parts = [];
        $over = $sheetTags = $rels = '';
        foreach (array_values($sheets) as $i => $s) {
            $n = $i + 1;
            $textCols = array_flip($s['text_cols'] ?? []);   // 0-based column indexes forced to text
            $xmlRows = '';
            // 'head_row' (0-based, default 0) picks the styled header row; 'title' => true styles
            // row 0 as a sheet title (bold, 15pt, teal) when the header sits lower down.
            $headRow = (int) ($s['head_row'] ?? 0);
            $title   = !empty($s['title']) && $headRow > 0;
            foreach ($s['rows'] as $ri => $row) {
                $head = $ri === $headRow && !empty($s['head']);
                $cells = '';
                foreach (array_values($row) as $ci => $v) {
                    $cells .= $title && $ri === 0
                        ? '<c t="inlineStr" s="3"><is><t xml:space="preserve">' . $esc($v) . '</t></is></c>'
                        : $cell($v, $head, isset($textCols[$ci]));
                }
                $xmlRows .= ($title && $ri === 0 ? '<row ht="24" customHeight="1">' : '<row>') . $cells . '</row>';
            }
            // A text column also styles its (empty) cells so user-typed / dropdown
            // values stay text — the <col style> carries the format down the column.
            $cols = !empty($s['widths'])
                ? '<cols>' . implode('', array_map(
                    fn ($w, $ci) => '<col min="' . ($ci + 1) . '" max="' . ($ci + 1) . '" width="' . $w . '" customWidth="1"'
                        . (isset($textCols[$ci]) ? ' style="2"' : '') . '/>',
                    $s['widths'], array_keys($s['widths']))) . '</cols>'
                : '';
            $view = !empty($s['freeze']) ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
            // Optional in-cell dropdowns: [['sqref' => 'C2:C501', 'formula' => 'Lists!$A$2:$A$20', 'prompt' => '...', 'strict' => true], ...]
            // 'strict' => false keeps the dropdown but lets a typed value through (e.g. "A, B" in a
            // multi-value column); the upload checks every value against the list instead.
            $dv = '';
            if (!empty($s['validations'])) {
                $dv = '<dataValidations count="' . count($s['validations']) . '">';
                foreach ($s['validations'] as $v) {
                    $strict = $v['strict'] ?? true;
                    $dv .= '<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="' . ($strict ? '1' : '0') . '"'
                        . ' errorTitle="Invalid value" error="' . $esc($v['error'] ?? 'Pick a value from the list.') . '"'
                        . (!empty($v['prompt']) ? ' prompt="' . $esc(mb_substr($v['prompt'], 0, 255)) . '"' : '')
                        . ' sqref="' . $esc($v['sqref']) . '"><formula1>' . $esc($v['formula']) . '</formula1></dataValidation>';
                }
                $dv .= '</dataValidations>';
            }
            $parts["xl/worksheets/sheet{$n}.xml"] = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="' . $ns . '">' . $view . $cols . '<sheetData>' . $xmlRows . '</sheetData>' . $dv . '</worksheet>';
            $over .= '<Override PartName="/xl/worksheets/sheet' . $n . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
            $sheetTags .= '<sheet name="' . $esc(mb_substr($s['name'], 0, 31)) . '" sheetId="' . $n . '"' . (!empty($s['hidden']) ? ' state="hidden"' : '') . ' r:id="rId' . $n . '"/>';
            $rels .= '<Relationship Id="rId' . $n . '" Type="' . $rel . '/worksheet" Target="worksheets/sheet' . $n . '.xml"/>';
        }
        $styleId = count($sheets) + 1;

        $parts += [
            '[Content_Types].xml' => '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' . $over . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
            '_rels/.rels' => '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' . $rel . '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
            'xl/workbook.xml' => '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="' . $ns . '" xmlns:r="' . $rel . '"><sheets>' . $sheetTags . '</sheets></workbook>',
            'xl/_rels/workbook.xml.rels' => '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' . $rels . '<Relationship Id="rId' . $styleId . '" Type="' . $rel . '/styles" Target="styles.xml"/></Relationships>',
            'xl/styles.xml' => '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="' . $ns . '"><numFmts count="1"><numFmt numFmtId="164" formatCode="@"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF0E7490"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0E7490"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="2" applyFont="1"/></cellXfs></styleSheet>',
        ];

        return self::zip($parts);
    }

    public static function bundle(array $files): string
    {
        return self::zip($files);
    }

    private static function zip(array $parts): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'cvz');
        $zip = new ZipArchive();
        $zip->open($tmp, ZipArchive::OVERWRITE);
        foreach ($parts as $name => $body) $zip->addFromString($name, $body);
        $zip->close();

        $out = (string) file_get_contents($tmp);
        @unlink($tmp);

        return $out;
    }
}
