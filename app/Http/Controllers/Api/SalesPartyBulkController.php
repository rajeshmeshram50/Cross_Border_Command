<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\Customer;
use App\Services\Sales\ConsigneeForm;
use App\Services\Sales\CustomerForm;
use App\Services\Sales\PartyBulkSheet;
use App\Services\Sales\PartyListQuery;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Bulk Import / Export for Customers and Consignees (same contract as Products):
 *   GET  /{customers|consignees}/import/template
 *   POST /{customers|consignees}/import   multipart: file (.xlsx|.csv), dry_run?, skip_invalid?
 *        - dry_run=1      → validate only (errors + preview), nothing saved
 *        - default        → all-or-nothing: any invalid row → 422, nothing saved
 *        - skip_invalid=1 → saves the valid records, reports the invalid rows
 *   GET  /{customers|consignees}/export?format=xlsx|csv   (same filters as the list; ids[] for selected rows)
 */
class SalesPartyBulkController extends Controller
{
    private function party(Request $request): string
    {
        $p = $request->route('party');
        return in_array($p, ['customer', 'consignee'], true) ? $p : abort(404);
    }

    private function ownership($user): array
    {
        if (!$user || $user->user_type === 'super_admin') return [null, null];
        return [$user->client_id ?? ($user->branch?->client_id), $user->branch_id];
    }

    /** ?scope=domestic|international — that side's own template; omitted, the one mixed sheet. */
    private function scope(Request $request): ?string
    {
        $request->validate(['scope' => 'nullable|in:domestic,international']);
        return $request->input('scope') ?: null;
    }

    public function template(Request $request)
    {
        $party = $this->party($request);
        $scope = $this->scope($request);
        $body = (new PartyBulkSheet($party, $request->user(), $scope))->template();
        $name = ucfirst($party) . ($scope ? '_' . ucfirst($scope) : '') . '_Import_Template.xlsx';
        return $this->download($body, $name, 'xlsx');
    }

    public function import(Request $request)
    {
        $party = $this->party($request);
        $label = $party === 'customer' ? 'customer' : 'consignee';

        $request->validate([
            'file'         => 'required|file|max:' . PartyBulkSheet::MAX_KB . '|extensions:xlsx,csv',
            'dry_run'      => 'nullable|boolean',
            'skip_invalid' => 'nullable|boolean',
        ], [
            'file.extensions' => 'Upload the Excel (.xlsx) template or a .csv file.',
            'file.max'        => 'The file must be ' . (PartyBulkSheet::MAX_KB / 1024) . ' MB or smaller.',
        ]);

        $user  = $request->user();
        $sheet = new PartyBulkSheet($party, $user, $this->scope($request));
        $file  = $request->file('file');

        try {
            $rows = $sheet->readFile($file->getRealPath(), strtolower($file->getClientOriginalExtension()));
        } catch (\RuntimeException $e) {
            return response()->json(['message' => $e->getMessage(), 'errors' => ['file' => [$e->getMessage()]]], 422);
        }

        $fail = fn (string $msg) => response()->json(['message' => $msg, 'errors' => ['file' => [$msg]]], 422);
        if (!$rows) return $fail("The file has no {$label} rows. Fill the sheet from row 2.");
        if (count($rows) > PartyBulkSheet::MAX_ROWS) return $fail('The file has ' . count($rows) . ' rows. Import up to ' . PartyBulkSheet::MAX_ROWS . ' rows at a time.');
        if ($wrong = $sheet->wrongTemplate($rows)) return $fail($wrong);
        if ($missing = $sheet->missingColumns($rows)) return $fail('Required column(s) missing: ' . implode(', ', $missing) . '. Use the downloaded template.');

        [$clientId, $branchId] = $this->ownership($user);
        $result = $sheet->validate($rows, $clientId, $branchId);

        $badRows = count(array_unique(array_column($result['errors'], 'row')));
        $summary = [
            'rows'            => count($rows),
            'valid_records'   => count($result['valid']),
            'invalid_records' => count(array_unique(array_column($result['errors'], 'name'))),
            'invalid_rows'    => $badRows,
        ];

        if ($request->boolean('dry_run')) {
            return response()->json([
                'message' => $badRows ? "{$badRows} of {$summary['rows']} rows have errors." : "All {$summary['rows']} rows are valid.",
                'summary' => $summary,
                'errors'  => $result['errors'],
                'preview' => array_slice(array_map(fn ($v) => [
                    'rows'     => $v['rows'],
                    'name'     => $v['data']['company_name'],
                    'legal_name' => $v['data']['legal_name'],
                    'origin'   => $v['data']['origin'],
                    'contacts' => count($v['data']['contacts']),
                ], $result['valid']), 0, 50),
            ]);
        }

        if ($result['errors'] && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => "{$badRows} of {$summary['rows']} rows have errors — nothing was imported. Fix them or import with skip_invalid=1.",
                'summary' => $summary,
                'errors'  => $result['errors'],
            ], 422);
        }

        // One batch save (createMany): a few statements per 200 records instead of ~11 per record.
        $datas = array_column($result['valid'], 'data');
        $saved = $party === 'customer'
            ? CustomerForm::createMany($datas, $user, $clientId, $branchId)
            : ConsigneeForm::createMany($datas, $user, $clientId, $branchId);
        $created = [];
        foreach ($saved as $i => $row) {
            $created[] = [
                'rows' => $result['valid'][$i]['rows'],
                'id'   => $row['id'],
                'code' => $party === 'customer' ? $row['customer_code'] : $row['consignee_code'],
                'name' => $row['company_name'],
            ];
        }

        return response()->json([
            'message'  => count($created) . " {$label}(s) imported" . ($result['errors'] ? ", {$badRows} row(s) skipped." : '.'),
            'summary'  => $summary + ['imported' => count($created)],
            'imported' => $created,
            'errors'   => $result['errors'],
        ], 201);
    }

    public function export(Request $request)
    {
        $party  = $this->party($request);
        $format = $request->query('format', 'xlsx') === 'csv' ? 'csv' : 'xlsx';
        $user   = $request->user();

        if ($party === 'customer') {
            $q = Customer::query()->forUser($user, $request->integer('branch_id') ?: null)->with('addresses')->withCount('consignees');
            PartyListQuery::customers($q, $request);
            $tab = $request->query('tab');
            $hasLead = fn ($w) => $w->select(DB::raw(1))->from('leads')->whereColumn('leads.customer_id', 'customers.id')->whereNull('leads.deleted_at');
            if ($tab === 'recurring') $q->whereExists($hasLead);
            elseif ($tab === 'fresh') $q->whereNotExists($hasLead);
        } else {
            $q = Consignee::query()->forUser($user, $request->integer('branch_id') ?: null)->with(['addresses', 'customers:id,customer_code']);
            PartyListQuery::consignees($q, $request);
        }
        PartyListQuery::origin($q, $request->query('origin'));
        PartyListQuery::sort($q, $request->query('sort'), $party === 'customer' ? 'customer_code' : 'consignee_code');

        // 2,000 rows a round trip (was 500): a 2,000-customer export is one or two queries, not four.
        $body = (new PartyBulkSheet($party, $user))->exportBody($q->lazy(2000), $format);
        $name = ($party === 'customer' ? 'Customers_' : 'Consignees_') . now()->format('Y-m-d_His') . '.' . $format;

        return $this->download($body, $name, $format);
    }

    private function download(string $body, string $name, string $format)
    {
        return response($body, 200, [
            'Content-Type'                  => $format === 'csv' ? 'text/csv; charset=UTF-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition'           => 'attachment; filename="' . $name . '"',
            'Content-Length'                => strlen($body),
            'Cache-Control'                 => 'no-store',
            'Access-Control-Expose-Headers' => 'Content-Disposition',
        ]);
    }
}
