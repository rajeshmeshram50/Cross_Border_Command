<?php

namespace App\Support;

use ZipArchive;

/*
| Excel sample sheets for the CLM master imports. Each sheet has the headers in row 1, one
| example row, and dropdowns (Excel data validation) on the columns that take a fixed value.
| Written as a minimal .xlsx package, so no spreadsheet library is needed.
*/
class ClmImportTemplate
{
    private const ROW_LIMIT = 1000;

    private const STATUS = ['Active', 'Inactive'];

    /** slug => sheet spec. Headers are the names the import accepts; dropdowns map header => options. */
    public static function spec(string $slug, array $authorityNames = []): array
    {
        $specs = self::specs($authorityNames);
        if (!isset($specs[$slug])) {
            throw new \InvalidArgumentException("No import sheet for [{$slug}].");
        }
        return $specs[$slug];
    }

    /** One workbook with a sheet per master (the combined sample file). */
    public static function combined(array $authorityNames = []): array
    {
        $sheets = [];
        foreach (self::specs($authorityNames) as $spec) {
            $sheets[] = $spec;
            foreach ($spec['extra'] ?? [] as $extra) {
                if (!in_array($extra['sheet'], array_column($sheets, 'sheet'), true)) $sheets[] = $extra;
            }
        }
        return $sheets;
    }

    public static function specs(array $authorityNames = []): array
    {
        $names = array_values(array_unique(array_filter(array_map(fn ($n) => trim((string) $n), $authorityNames), fn ($n) => $n !== '')));
        $listRef = 'Authorities!$A$2:$A$' . max(2, count($names) + 1);
        $authoritySheet = [
            'sheet' => 'Authorities',
            'headers' => ['Authority Name'],
            'rows' => array_map(fn ($n) => [$n], $names ?: ['']),
            'dropdowns' => [],
        ];
        return [
            'segments' => [
                'file' => 'CLM_Segment_Import_Template.xlsx', 'sheet' => 'Segment',
                'headers' => ['Segment Name', 'Regulatory Status', 'Customer ≠ Consignee', 'Status'],
                'example' => ['Sample Segment', 'High Regulatory', 'Allowed', 'Active'],
                'dropdowns' => [
                    'Regulatory Status' => ['High Regulatory', 'Low Regulatory'],
                    'Customer ≠ Consignee' => ['Allowed', 'Not Allowed'],
                    'Status' => self::STATUS,
                ],
            ],
            'authorities' => [
                'file' => 'CLM_Authority_Import_Template.xlsx', 'sheet' => 'Authority',
                'headers' => ['Authority Name', 'Description', 'Status'],
                'example' => ['Sample Authority', 'Describe what the authority certifies', 'Active'],
                'dropdowns' => ['Status' => self::STATUS],
            ],
            'qc-documents' => [
                'file' => 'CLM_QC_Import_Template.xlsx', 'sheet' => 'QC',
                'headers' => ['QC Certificate Name', 'Purpose', 'Issued By (Authority)', 'Document Type', 'QA Testing Parameters', 'Minimum Acceptance Criteria', 'Status'],
                'example' => ['Sample QC Certificate', 'Why the certificate is needed', 'FSSAI', 'Certificate', 'Parameter tested', 'Acceptance limit', 'Active'],
                'dropdowns' => [
                    'Document Type' => ['Certificate', 'Compliance'],
                    'Issued By (Authority)' => $listRef,
                    'Status' => self::STATUS,
                ],
                'extra' => [$authoritySheet],
            ],
            'kyc-documents' => [
                'file' => 'CLM_KYC_Import_Template.xlsx', 'sheet' => 'KYC',
                'headers' => ['KYC Document Name', 'Authority', 'Expiry', 'Status'],
                'example' => ['Sample KYC Document', 'FSSAI', 'N/A', 'Active'],
                'dropdowns' => ['Authority' => $listRef, 'Status' => self::STATUS],
                'extra' => [$authoritySheet],
            ],
            'dd-documents' => [
                'file' => 'CLM_DD_Import_Template.xlsx', 'sheet' => 'Due Diligence',
                'headers' => ['DD Document Name', 'Authority', 'Expiry', 'Status'],
                'example' => ['Sample DD Document', 'FSSAI', 'N/A', 'Active'],
                'dropdowns' => ['Authority' => $listRef, 'Status' => self::STATUS],
                'extra' => [$authoritySheet],
            ],
            'trade-licenses' => [
                'file' => 'CLM_Trade_Licence_Import_Template.xlsx', 'sheet' => 'Trade Licences',
                'headers' => ['Licence Name', 'Issuing Authority', 'Status'],
                'example' => ['Sample Trade Licence', 'FSSAI', 'Active'],
                'dropdowns' => ['Issuing Authority' => $listRef, 'Status' => self::STATUS],
                'extra' => [$authoritySheet],
            ],
        ];
    }

    /** $sheets: [ ['sheet' => name, 'headers' => [...], 'example' => [...], 'dropdowns' => [...]], ... ] */
    public static function xlsx(array $sheets): string
    {
        $files = [];
        $sheetEntries = '';
        $sheetRels = '';
        $contentOverrides = '';
        foreach (array_values($sheets) as $i => $sheet) {
            $n = $i + 1;
            $files["xl/worksheets/sheet{$n}.xml"] = self::sheetXml($sheet);
            $sheetEntries .= '<sheet name="' . htmlspecialchars(self::sheetName($sheet['sheet'] ?? 'Import'), ENT_XML1) . '" sheetId="' . $n . '" r:id="rId' . $n . '"/>';
            $sheetRels .= '<Relationship Id="rId' . $n . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $n . '.xml"/>';
            $contentOverrides .= '<Override PartName="/xl/worksheets/sheet' . $n . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
        }

        $files['[Content_Types].xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            . $contentOverrides . '</Types>';
        $files['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            . '</Relationships>';
        $files['xl/workbook.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            . '<sheets>' . $sheetEntries . '</sheets></workbook>';
        $files['xl/_rels/workbook.xml.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' . $sheetRels
            . '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            . '</Relationships>';
        $files['xl/styles.xml'] = self::stylesXml();

        $tmp = tempnam(sys_get_temp_dir(), 'clmtpl');
        $zip = new ZipArchive();
        if ($zip->open($tmp, ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException('Could not build the template file.');
        }
        foreach ($files as $name => $body) {
            $zip->addFromString($name, $body);
        }
        $zip->close();
        $bytes = (string) file_get_contents($tmp);
        @unlink($tmp);
        return $bytes;
    }

    private static function sheetXml(array $sheet): string
    {
        $headers = $sheet['headers'];
        $example = $sheet['example'] ?? [];
        $dropdowns = $sheet['dropdowns'] ?? [];
        $lastCol = self::column(count($headers) - 1);

        $rows = '';
        foreach (array_merge([$headers], $sheet['rows'] ?? [$example]) as $r => $cells) {
            $xml = '';
            foreach (array_values($cells) as $c => $text) {
                // Row 1 is the header: style 1 (bold white on teal), see stylesXml().
                $xml .= '<c r="' . self::column($c) . ($r + 1) . '"' . ($r === 0 ? ' s="1"' : '') . ' t="inlineStr"><is><t>' . htmlspecialchars((string) $text, ENT_XML1) . '</t></is></c>';
            }
            $rows .= '<row r="' . ($r + 1) . '">' . $xml . '</row>';
        }

        $validations = '';
        $count = 0;
        foreach ($headers as $c => $header) {
            if (!isset($dropdowns[$header])) continue;
            $list = is_array($dropdowns[$header]) ? implode(',', $dropdowns[$header]) : $dropdowns[$header];
            $col = self::column($c);
            $validations .= '<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" '
                . (is_array($dropdowns[$header]) ? 'errorTitle="Invalid value" error="Pick a value from the list." ' : 'errorStyle="warning" errorTitle="Check the authority" error="You can type several authorities separated by commas." ')
                . 'sqref="' . $col . '2:' . $col . (self::ROW_LIMIT + 1) . '">'
                . '<formula1>' . (is_array($dropdowns[$header]) ? '"' . htmlspecialchars($list, ENT_XML1) . '"' : htmlspecialchars($list, ENT_XML1)) . '</formula1></dataValidation>';
            $count++;
        }
        $dv = $count ? '<dataValidations count="' . $count . '">' . $validations . '</dataValidations>' : '';

        // Column widths from the longest text in each column (header included), so nothing is cut off.
        $cols = '';
        foreach (array_values($headers) as $c => $header) {
            $len = mb_strlen((string) $header);
            foreach ($sheet['rows'] ?? [$example] as $cells) {
                $len = max($len, mb_strlen((string) (array_values($cells)[$c] ?? '')));
            }
            $n = $c + 1;
            $cols .= '<col min="' . $n . '" max="' . $n . '" width="' . min(60, max(12, $len + 3)) . '" customWidth="1"/>';
        }

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<dimension ref="A1:' . $lastCol . (count($sheet['rows'] ?? [$example]) + 1) . '"/>'
            // The header row stays in view while scrolling.
            . '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
            . '<cols>' . $cols . '</cols>'
            . '<sheetData>' . $rows . '</sheetData>' . $dv . '</worksheet>';
    }

    /** Style 0: plain. Style 1: the header row, bold white text on teal with a thin border. */
    private static function stylesXml(): string
    {
        $edge = '<color rgb="FFC9D6DA"/>';
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
            . '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
            . '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
            . '<fill><patternFill patternType="solid"><fgColor rgb="FF0E6E7E"/><bgColor indexed="64"/></patternFill></fill></fills>'
            . '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
            . '<border><left style="thin">' . $edge . '</left><right style="thin">' . $edge . '</right><top style="thin">' . $edge . '</top><bottom style="thin">' . $edge . '</bottom><diagonal/></border></borders>'
            . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            . '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            . '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs>'
            . '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
            . '</styleSheet>';
    }

    /** Excel sheet names: max 31 characters, no []:*?/\ . */
    private static function sheetName(string $name): string
    {
        return mb_substr(str_replace(['[', ']', ':', '*', '?', '/', '\\'], ' ', $name), 0, 31);
    }

    private static function column(int $index): string
    {
        $letters = '';
        $index++;
        while ($index > 0) {
            $mod = ($index - 1) % 26;
            $letters = chr(65 + $mod) . $letters;
            $index = intdiv($index - 1, 26);
        }
        return $letters;
    }
}
