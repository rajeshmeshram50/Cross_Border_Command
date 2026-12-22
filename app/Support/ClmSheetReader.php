<?php

namespace App\Support;

use ZipArchive;

/*
| Reads the first sheet of an .xlsx (or a .csv) into rows keyed by the header row.
| Built on ZipArchive and SimpleXML, so no spreadsheet library is needed.
*/
class ClmSheetReader
{
    /** @return array<int, array<string, string>> each row keyed by header, with 'row' = sheet row number */
    public static function read(string $path, string $ext): array
    {
        $grid = strtolower($ext) === 'csv' ? self::csvGrid($path) : self::xlsxGrid($path);
        if (!$grid) return [];

        $headers = array_map(fn ($h) => trim((string) $h), $grid[0]);
        $out = [];
        foreach (array_slice($grid, 1) as $i => $cells) {
            $row = ['row' => $i + 2];
            $blank = true;
            foreach ($headers as $c => $h) {
                if ($h === '') continue;
                $v = trim((string) ($cells[$c] ?? ''));
                if ($v !== '') $blank = false;
                $row[$h] = $v;
            }
            if (!$blank) $out[] = $row;
        }
        return $out;
    }

    private static function csvGrid(string $path): array
    {
        $fh = fopen($path, 'rb');
        if (!$fh) return [];
        $grid = [];
        $first = true;
        while (($cells = fgetcsv($fh)) !== false) {
            if ($first) {
                $cells[0] = preg_replace('/^\xEF\xBB\xBF/', '', (string) ($cells[0] ?? ''));
                $first = false;
            }
            $grid[] = $cells;
        }
        fclose($fh);
        return $grid;
    }

    private static function xlsxGrid(string $path): array
    {
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) return [];

        $shared = [];
        if (($xml = $zip->getFromName('xl/sharedStrings.xml')) !== false) {
            $sst = @simplexml_load_string($xml);
            foreach ($sst->si ?? [] as $si) {
                $shared[] = self::richText($si);
            }
        }

        // First sheet, via the workbook's relationship to its file.
        $sheetPath = 'xl/worksheets/sheet1.xml';
        $wb = $zip->getFromName('xl/workbook.xml');
        $rels = $zip->getFromName('xl/_rels/workbook.xml.rels');
        if ($wb !== false && $rels !== false) {
            $wbx = @simplexml_load_string($wb);
            $rx = @simplexml_load_string($rels);
            $rid = null;
            foreach ($wbx->sheets->sheet ?? [] as $sh) {
                $rid = (string) $sh->attributes('r', true)->id;
                break;
            }
            foreach ($rx->Relationship ?? [] as $r) {
                if ($rid !== null && (string) $r['Id'] === $rid) {
                    $target = ltrim((string) $r['Target'], '/');
                    $sheetPath = str_starts_with($target, 'xl/') ? $target : 'xl/' . $target;
                    break;
                }
            }
        }

        $sheetXml = $zip->getFromName($sheetPath);
        $zip->close();
        if ($sheetXml === false) return [];

        $sheet = @simplexml_load_string($sheetXml);
        $grid = [];
        foreach ($sheet->sheetData->row ?? [] as $row) {
            $cells = [];
            foreach ($row->c as $c) {
                $col = self::columnIndex((string) $c['r']);
                $type = (string) $c['t'];
                if ($type === 'inlineStr') {
                    $val = self::richText($c->is);
                } elseif ($type === 's') {
                    $val = $shared[(int) $c->v] ?? '';
                } else {
                    $val = (string) $c->v;
                }
                $cells[$col] = $val;
            }
            if ($cells) {
                $width = max(array_keys($cells)) + 1;
                $line = [];
                for ($i = 0; $i < $width; $i++) $line[$i] = $cells[$i] ?? '';
                $grid[] = $line;
            }
        }
        return $grid;
    }

    private static function richText($node): string
    {
        $text = '';
        foreach ($node->t ?? [] as $t) $text .= (string) $t;
        foreach ($node->r ?? [] as $r) $text .= (string) $r->t;
        return $text;
    }

    /** "C5" -> 2 */
    private static function columnIndex(string $ref): int
    {
        preg_match('/^([A-Z]+)/', $ref, $m);
        $letters = $m[1] ?? 'A';
        $n = 0;
        foreach (str_split($letters) as $ch) {
            $n = $n * 26 + (ord($ch) - 64);
        }
        return $n - 1;
    }
}
