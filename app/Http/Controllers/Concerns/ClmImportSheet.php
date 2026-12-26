<?php

namespace App\Http\Controllers\Concerns;

/*
| Sheet-to-API mapping for the CLM master imports. The sample Excel sheet uses readable
| headers ("Segment Name", "Issued By (Authority)"); the API uses short keys (name, issued_by).
| Both are accepted, so a sheet can be posted as it is. Unknown headers are dropped.
*/
trait ClmImportSheet
{
    /** One import request holds at most this many rows. Bigger sheets are split by the user. */
    protected function importRowsRule(): array
    {
        return ['rows' => 'required|array|min:1|max:1000'];
    }

    protected function importRowsMessages(): array
    {
        return ['rows.max' => 'Import is limited to 1000 rows per file. Split the sheet and import it in parts.'];
    }

    /** $aliases: lowercase header => API key. Keys already in API form map to themselves. */
    protected function normaliseImportRows($rows, array $aliases): array
    {
        return array_map(function ($row) use ($aliases) {
            if (!is_array($row)) return [];
            $out = [];
            foreach ($row as $k => $v) {
                $key = mb_strtolower(trim((string) preg_replace('/\s+/', ' ', (string) $k)));
                if ($key === 'row') {
                    $out['row'] = $v;
                } elseif (isset($aliases[$key])) {
                    $out[$aliases[$key]] = $v;
                }
            }
            return $out;
        }, is_array($rows) ? $rows : []);
    }

    /** Status cell: blank means active; otherwise Active or Inactive (any case). Null = invalid. */
    protected function importStatus($raw): ?string
    {
        $v = mb_strtolower(trim((string) $raw));
        if ($v === '') return 'active';
        return in_array($v, ['active', 'inactive'], true) ? $v : null;
    }

    /** The .xlsx sample sheet(s) as a download. */
    protected function clmImportTemplateResponse(array $spec)
    {
        $bytes = \App\Support\ClmImportTemplate::xlsx([$spec, ...($spec['extra'] ?? [])]);
        return response($bytes, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="' . $spec['file'] . '"',
        ]);
    }
    /**
     * File upload (.xlsx or .csv) or JSON rows. A file is read here and its rows replace the
     * request rows, so the checks below run the same either way. Returns a response to stop early.
     */
    protected function prepareImportRows(\Illuminate\Http\Request $request, array $aliases)
    {
        if (!$request->hasFile('file')) return null;
        $request->validate(
            ['file' => 'required|file|max:2048|extensions:xlsx,csv'],
            ['file.extensions' => 'Upload the Excel (.xlsx) template or a .csv file.', 'file.max' => 'The file must be 2 MB or smaller.']
        );
        $file = $request->file('file');
        $fail = fn (string $msg) => response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        try {
            $rows = \App\Support\ClmSheetReader::read($file->getRealPath(), strtolower($file->getClientOriginalExtension()));
        } catch (\Throwable $e) {
            return $fail('The file could not be read. Use the sample sheet.');
        }
        if (!$rows) return $fail('The file has no rows. Fill the sheet from row 2.');
        if (count($rows) > 1000) return $fail('The file has ' . count($rows) . ' rows. Import up to 1000 rows at a time.');
        $known = array_map(fn ($h) => mb_strtolower(trim((string) preg_replace('/\s+/', ' ', (string) $h))), array_keys($rows[0]));
        if (!array_intersect($known, array_keys($aliases))) return $fail('Columns not recognised. Use the downloaded sample sheet.');
        $request->attributes->set('clm_file_import', true);
        $request->merge(['rows' => $rows]);
        return null;
    }
    /** Active authority names of the user's branch, for the sample-sheet dropdown. */
    protected function clmBranchAuthorityNames($user, ?int $branchFilter = null): array
    {
        return $this->clmVisibleAuthorities($user, $branchFilter)
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->orderBy('name')
            ->limit(1000)
            ->pluck('name')
            ->unique()
            ->values()
            ->all();
    }

    /** The authorities the user sees in the Authority list and pickers (same scope), so the sample
        file's dropdown and the import check match what the form offers. */
    protected function clmVisibleAuthorities($user, ?int $branchFilter = null): \Illuminate\Database\Eloquent\Builder
    {
        $q = \App\Models\ClmAuthority::query();
        \App\Support\MasterVisibility::applyReadScope($q, $user, $branchFilter);
        return $q;
    }

    /** Template with an "Existing Records" tab: the branch's current entries, for reference. */
    protected function clmTemplateWithExisting(array $spec, $user, string $modelClass, array $headers, \Closure $toRow)
    {
        $rows = $modelClass::query()
            ->where('client_id', $user->client_id)
            ->where(function ($q) use ($user, $modelClass) {
                if ($modelClass === \App\Models\ClmAuthority::class) {
                    $q->whereNull('branch_id');
                    if ($user->branch_id) $q->orWhere('branch_id', $user->branch_id);
                } elseif ($user->branch_id) {
                    $q->where('branch_id', $user->branch_id);
                } else {
                    $q->whereNull('branch_id');
                }
            })
            ->orderBy('code')
            ->limit(1000)
            ->get()
            ->map($toRow)
            ->values()
            ->all();
        $spec['extra'] = array_merge($spec['extra'] ?? [], [[
            'sheet' => 'Existing Records', 'headers' => $headers, 'rows' => $rows, 'dropdowns' => [],
        ]]);
        return $this->clmImportTemplateResponse($spec);
    }

    /** Authority ids stored as "1,3" -> "FSSAI, BIS" for display. */
    protected function clmAuthorityLabels($stored, array $map): string
    {
        return collect(explode(',', (string) $stored))
            ->map(fn ($t) => trim($t))
            ->filter()
            ->map(fn ($t) => $map[(int) $t] ?? $t)
            ->implode(', ');
    }

    /** Export file: .xlsx (default) or .csv, same headers as the import sheet. */
    protected function clmExportFile(string $format, string $base, array $headers, array $rows)
    {
        if (!in_array(strtolower($format), ['xlsx', 'csv'], true)) {
            return response()->json(['status' => false, 'message' => 'format must be xlsx or csv.', 'errors' => ['format' => ['Use xlsx or csv.']]], 422);
        }
        $stamp = now()->format('Ymd_His');
        if (strtolower($format) === 'csv') {
            $fh = fopen('php://temp', 'r+');
            fwrite($fh, "\xEF\xBB\xBF");
            fputcsv($fh, $headers);
            foreach ($rows as $r) fputcsv($fh, $r);
            rewind($fh);
            $body = stream_get_contents($fh);
            fclose($fh);
            return response($body, 200, [
                'Content-Type' => 'text/csv; charset=UTF-8',
                'Content-Disposition' => 'attachment; filename="' . $base . '_' . $stamp . '.csv"',
            ]);
        }
        $bytes = \App\Support\ClmImportTemplate::xlsx([['sheet' => 'Export', 'headers' => $headers, 'rows' => $rows, 'dropdowns' => []]]);
        return response($bytes, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="' . $base . '_' . $stamp . '.xlsx"',
        ]);
    }
}
