<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmAuthority;
use App\Models\ClmQcDocument;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use App\Support\ClmDocCode;

class ClmQcController extends Controller
{
    use \App\Http\Controllers\Concerns\ClmImportSheet;

    /** Sheet headers and API keys, lowercase. Both forms are accepted. */
    private const IMPORT_HEADERS = [
      'status' => 'status',
      'name' => 'name', 'qc certificate name' => 'name', 'purpose' => 'purpose',
      'issued_by' => 'issued_by', 'issued by (authority)' => 'issued_by', 'issued by' => 'issued_by',
      'doc_type' => 'doc_type', 'document type' => 'doc_type',
      'qa_params' => 'qa_params', 'qa testing parameters' => 'qa_params',
      'min_criteria' => 'min_criteria', 'minimum acceptance criteria' => 'min_criteria',
  ];

    use \App\Http\Controllers\Concerns\FiltersClmMasterList;

    use \App\Http\Controllers\Concerns\ChecksClmDocUsage;

    /** The list's scope, filters and search. The list and the export both use it. */
    private function listQuery(Request $request, $user): \Illuminate\Database\Eloquent\Builder
    {
        $q = ClmQcDocument::query()->with('creator:id,name')->orderByDesc('id');
        MasterVisibility::applyReadScope($q, $user, $request->integer('branch_id') ?: null);
        $this->filterClmStatus($q, $request);
        $this->filterClmCreatedBy($q, $request);
        $this->filterClmSortAndDates($q, $request);
        if ($dt = (string) $request->input('doc_type', '')) { if (in_array($dt, ClmQcDocument::TYPES, true)) $q->where('doc_type', $dt); }
        $this->filterClmAuthority($q, $request, 'issued_by');

        if ($search = trim((string) ($request->input('q') ?? $request->input('search', ''))) ) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $clientId = (int) $user->client_id;
            $q->where(function ($w) use ($like, $search, $clientId) {
                $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)->orWhere('purpose', 'ilike', $like)
                    ->orWhere('qa_params', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
                ClmAuthority::orWhereStoredNameMatches($w, 'issued_by', $clientId, $search);
                \App\Support\ClmDateSearch::orWhereDateMatches($w, $search);
            });
        }

        return $q;
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $this->clmValidateList($request);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $q = $this->listQuery($request, $user);
        $countsBase = clone $q;
        $counts = (object) $this->clmCached('qc:counts:' . $user->id . ':' . (int) $request->integer('branch_id') . ':' . md5(json_encode($this->clmListParams($request))), (int) $user->client_id, fn () => (array) (clone $countsBase)->selectRaw(
            'COUNT(*) AS all_c,'
            . ' COUNT(*) FILTER (WHERE doc_type = ?) AS cert_c,'
            . ' COUNT(*) FILTER (WHERE doc_type = ?) AS comp_c',
            [ClmQcDocument::TYPE_CERT, ClmQcDocument::TYPE_COMP]
        )->reorder()->toBase()->first());

        $perPage = $request->filled('per_page')
            ? min(200, max(1, (int) $request->input('per_page')))
            : 10;
        $page  = max(1, (int) $request->input('page', 1));
        $total = (int) ($counts->all_c ?? 0);

        $rows = $perPage ? $q->forPage($page, $perPage)->get() : $q->get();

        $map = ClmAuthority::idNameMap($user->client_id, ClmAuthority::idsReferencedIn($rows->pluck('issued_by')));
        $rows->each(fn ($r) => $r->issued_by_names = ClmAuthority::displayNames($r->issued_by, $map));

        // lite=1 (DCP popup) skips the usage scan and omits in_use, used_in and creator.
        if ($request->boolean('lite')) {
            $rows->each(fn ($r) => $r->unsetRelation('creator'));
        } else {
            $sets = $this->usageSets((int) $user->client_id);
            $rows->each(function ($r) use ($sets) {
                $labels = $this->qcUsageLabels($sets, $r);
                $r->in_use  = !empty($labels);
                $r->used_in = $labels;
            });
        }

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'total'  => $total,
            'counts' => [
                'all'  => $total,
                'cert' => (int) ($counts->cert_c ?? 0),
                'comp' => (int) ($counts->comp_c ?? 0),
            ],
            'next_code' => $request->query('next_code') === '0' ? null : ClmDocCode::preview('QC', ClmQcDocument::class, (int) $user->client_id, $user->branch_id),
        ]);
    }

    private function usageSets(int $clientId): array
    {
        $build = fn (): array => $this->buildUsageSets($clientId);

        return $this->clmCached('qc:usage', $clientId, $build);
    }

    private function buildUsageSets(int $clientId): array
    {
        $sets = $this->clmDocUsageSets($clientId);

        $products = [];
        if (Schema::hasTable('product_qc_records') && Schema::hasColumn('product_qc_records', 'qc_name')) {
            foreach (DB::table('product_qc_records')
                       ->join('products', 'products.id', '=', 'product_qc_records.product_id')
                       ->where('products.client_id', $clientId)
                       ->whereNotNull('product_qc_records.qc_name')
                       ->distinct()->get(['products.branch_id', 'product_qc_records.qc_name']) as $r) {
                $products[self::clmBranchKey($r->branch_id)][mb_strtolower(trim((string) $r->qc_name))] = true;
            }
        }

        return $sets + ['products' => $products];
    }

    private function qcUsageLabels(array $sets, ClmQcDocument $row): array
    {
        $labels = $this->clmDocUsageLabels($sets, $row->code, $row->branch_id);
        $name = mb_strtolower(trim((string) $row->name));
        if ($name !== '' && self::clmUsageHas($sets['products'], $row->branch_id, $name)) {
            $labels[] = 'Product QC Records';
        }
        return $labels;
    }

    public function store(Request $request)
    {
        $user = $request->user();
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'add')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        $data = $request->validate([
            'name'         => ['required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'purpose'      => ['required', 'string', 'max:500', 'regex:/^[^<>]*$/'],
            'issued_by'    => 'required|string|max:255',
            'doc_type'     => ['sometimes', Rule::in(ClmQcDocument::TYPES)],
            'qa_params'    => ['nullable', 'string', 'max:256', 'regex:/^[^<>]*$/'],
            'min_criteria' => 'nullable|string|max:256',
            'status'       => ['sometimes', Rule::in(ClmQcDocument::STATUSES)],
        ], ['name.regex' => 'The name cannot contain < or >.', 'purpose.regex' => 'The purpose cannot contain < or >.', 'qa_params.regex' => 'The QA parameters cannot contain < or >.']);

        $name = trim($data['name']);
        $row = $this->clmCreateLocked((int) $user->client_id,
            function () use ($user, $name, $saveBranch) {
                $dupe = $this->clmNameScope(ClmQcDocument::class, (int) $user->client_id, $saveBranch)
                    ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)]);
                if ($dupe->exists()) {
                    $msg = "A QC document named \"{$name}\" already exists. Pick a different name.";
                    return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
                }
                return null;
            },
            function () use ($user, $data, $name, $saveBranch) {
                $issuedBy = $this->checkIssuedBy((string) ($data['issued_by'] ?? ''), $user, $saveBranch);
                return ClmQcDocument::create([
                    'client_id'    => $user->client_id,
                    'branch_id'    => $saveBranch,
                    'code'         => $this->nextCode($user->client_id, $saveBranch),
                    'name'         => $name,
                    'purpose'      => trim($data['purpose']),
                    'issued_by'    => $issuedBy,
                    'doc_type'     => $data['doc_type'] ?? ClmQcDocument::TYPE_CERT,
                    'qa_params'    => $data['qa_params']    ?? null,
                    'min_criteria' => $data['min_criteria'] ?? null,
                    'status'       => $data['status'] ?? ClmQcDocument::STATUS_ACTIVE,
                    'created_by'   => $user->id,
                    'updated_by'   => $user->id,
                ]);
            });
        if ($row instanceof \Illuminate\Http\JsonResponse) return $row;

        return response()->json(['status' => true, 'data' => $row], 201);
    }

    /** Bulk import: rows = [{row, name, purpose, issued_by, doc_type, qa_params, min_criteria}]. */
    public function import(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        if ($early = $this->prepareImportRows($request, self::IMPORT_HEADERS)) return $early;

        $request->validate($this->importRowsRule(), $this->importRowsMessages());
        @set_time_limit(300);

        // Only the names in this file are checked, not every row of the master.
        $fileNames = collect(array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)))
            ->map(fn ($r) => mb_strtolower(trim((string) (is_array($r) ? ($r['name'] ?? '') : ''))))->unique()->filter()->values()->all();
        $existing = $this->clmNameScope(ClmQcDocument::class, (int) $user->client_id, $user->branch_id ?: null)->whereIn(DB::raw('LOWER(TRIM(name))'), $fileNames);
        $seen = [];
        $key  = fn ($n) => mb_strtolower(trim((string) $n));
        foreach ($existing->get(['name']) as $e) $seen[$key($e->name)] = true;

        $typeMap = ['cert' => ClmQcDocument::TYPE_CERT, 'certificate' => ClmQcDocument::TYPE_CERT,
                    'comp' => ClmQcDocument::TYPE_COMP, 'compliance' => ClmQcDocument::TYPE_COMP];

        $imported = [];
        $failed   = [];
        $warnings = [];
        $valid    = [];

        // Preload the scoped authorities once: the per-row lookup was one query per row.
        $authRows = ClmAuthority::where('client_id', $user->client_id)
            ->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $user->branch_id ?: 0))
            ->get(['id', 'name', 'status']);
        $authById = []; $authByName = [];
        foreach ($authRows as $a) { $authById[(string) $a->id] = $a; $authByName[mb_strtolower(trim((string) $a->name))] = $a; }
        $resolveAuth = function (?string $raw) use ($authById, $authByName): array {
            $hits = [];
            foreach (array_filter(array_map('trim', explode(',', (string) $raw)), fn ($t) => $t !== '') as $tok) {
                $a = (ctype_digit($tok) ? ($authById[$tok] ?? null) : null) ?? $authByName[mb_strtolower($tok)] ?? null;
                if ($a) $hits[(string) $a->id] = $a;
            }
            return $hits;
        };

        foreach (array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)) as $i => $r) {
            $get   = fn ($k) => is_array($r) ? trim((string) ($r[$k] ?? '')) : '';
            $rowNo = (int) (is_array($r) && isset($r['row']) ? $r['row'] : $i + 2);
            $name  = $get('name');
            $purp  = $get('purpose');
            $type  = $get('doc_type') === '' ? ClmQcDocument::TYPE_CERT : ($typeMap[mb_strtolower($get('doc_type'))] ?? null);
            $authHits = $resolveAuth($get('issued_by') ?: null);
            $auth = implode(', ', array_keys($authHits));
            $inactiveNow = array_values(array_map(fn ($a) => $a->name, array_filter($authHits, fn ($a) => $a->status === 'inactive')));
            if ($auth !== '' && $inactiveNow) {
                $warnings[] = ['row' => (int) (is_array($r) && isset($r['row']) ? $r['row'] : $i + 2), 'name' => $name, 'message' => 'Authority is inactive: ' . implode(', ', $inactiveNow)];
            }

            $st = $this->importStatus(is_array($r) ? ($r['status'] ?? '') : '');

            $reason = null;
            if ($name === '')                        $reason = 'QC certificate name is required';
            elseif (mb_strlen($name) > 255)          $reason = 'QC certificate name exceeds 255 characters';
            elseif ($purp === '')                    $reason = 'Purpose is required';
            elseif (mb_strlen($purp) > 500)          $reason = 'Purpose exceeds 500 characters';
            elseif ($auth === '')                    $reason = 'Issued by must be an existing authority';
            elseif ($type === null)                  $reason = 'Document type must be Certificate or Compliance';
            elseif (isset($seen[$key($name)]))       $reason = 'A QC document with this name already exists';

            if ($reason === null && $st === null) $reason = 'Status must be Active or Inactive';

            if ($reason) {
                $failed[] = ['row' => $rowNo, 'name' => $name, 'reason' => $reason];
                continue;
            }

            $seen[$key($name)] = true;
            $valid[] = ['status' => $st, 
                'row' => $rowNo, 'name' => $name, 'purpose' => $purp, 'issued_by' => $auth, 'doc_type' => $type,
                'qa_params' => $get('qa_params') ?: null, 'min_criteria' => $get('min_criteria') ?: null,
            ];
        }

        if ($request->boolean('dry_run')) {

            return response()->json(['status' => true, 'dry_run' => true, 'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)], 'warnings' => $warnings, 'failed' => $failed, 'preview' => array_slice($valid, 0, 20)]);

        }

                if ($request->attributes->get('clm_file_import') && $failed && !$request->boolean('skip_invalid')) {
            return response()->json([
                'message' => count($failed) . ' of ' . count($request->input('rows', [])) . ' rows have errors. Nothing was saved. Fix the rows and upload again, or send skip_invalid=1 to save only the valid rows.',
                'errors'  => ['rows' => ['Nothing was saved.']],
                'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)],
                'failed'  => $failed,
            ], 422);
        }


        if ($valid) {
            try {
                DB::transaction(function () use ($user, $valid, &$imported) {
                    DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
                    $codes = ClmDocCode::allocate('QC', ClmQcDocument::class, (int) $user->client_id, $user->branch_id, count($valid));

                    $now = now();
                    foreach (array_chunk($valid, 500, true) as $chunkKeys => $chunk) {
                        $insert = [];
                        foreach ($chunk as $idx => $v) {
                            $code = $codes[$idx];
                            $insert[] = [
                                'client_id'    => $user->client_id,
                                'branch_id'    => $user->branch_id,
                                'code'         => $code,
                                'name'         => $v['name'],
                                'purpose'      => $v['purpose'],
                                'issued_by'    => $v['issued_by'],
                                'doc_type'     => $v['doc_type'],
                                'qa_params'    => $v['qa_params'],
                                'min_criteria' => $v['min_criteria'],
                                'status'       => $v['status'],
                                'created_by'   => $user->id,
                                'updated_by'   => $user->id,
                                'created_at'   => $now,
                                'updated_at'   => $now,
                            ];
                            $imported[] = ['row' => $v['row'], 'code' => $code, 'name' => $v['name']];
                        }
                        ClmQcDocument::insert($insert);
                    }
                });
            } catch (\Throwable $e) {
                report($e);
                $imported = [];
                foreach ($valid as $v) {
                    $failed[] = $v + ['reason' => 'Could not save — import rolled back'];
                }
            }
        }

        return response()->json(['status' => true, 'imported' => $imported, 'failed' => $failed, 'warnings' => $warnings]);
    }

    /** One reply with every filter in the popup and its count, over the list's scope. */
    public function filterOptions(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $base = ClmQcDocument::query();
        MasterVisibility::applyReadScope($base, $user, $request->integer('branch_id') ?: null);
        return response()->json(['status' => true] + $this->clmCached('opt:qc:' . $user->id . ':' . (int) $request->integer('branch_id'), (int) $user->client_id, fn () => $this->clmFilterOptions($base, ['doc_type' => ['cert' => 'Certificate', 'comp' => 'Compliance']], 'issued_by', (int) $user->client_id)));
    }

    /** Excel sample sheet for this master's import (headers and one example row). */
    public function importTemplate(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $names = $this->clmBranchAuthorityNames($user);
        $authMap = \App\Models\ClmAuthority::where('client_id', $user->client_id)->pluck('name', 'id')->all();
        return $this->clmTemplateWithExisting(\App\Support\ClmImportTemplate::spec('qc-documents', $names), $user, \App\Models\ClmQcDocument::class, ['QC Code', 'QC Certificate Name', 'Purpose', 'Issued By (Authority)', 'Document Type', 'Status'], function ($r) use ($authMap) {
            return [$r->code, $r->name, $r->purpose, $this->clmAuthorityLabels($r->issued_by, $authMap), $r->doc_type === 'cert' ? 'Certificate' : 'Compliance', ucfirst((string) $r->status)];
        });
    }

    /** Export the list (same filters and branch scope), as .xlsx or .csv. */
    public function export(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.quality_docs', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $request->query->remove('per_page');
        $request->query->remove('page');
        $rows = $this->clmExportFromQuery($this->listQuery($request, $user), ['code', 'name', 'purpose', 'issued_by', 'doc_type', 'qa_params', 'min_criteria', 'status']);
        $authMap = ClmAuthority::where('client_id', $request->user()->client_id)->pluck('name', 'id')->all();
        $type = ['cert' => 'Certificate', 'comp' => 'Compliance'];
        $out = array_map(fn ($r) => [
            $r['code'], $r['name'], $r['purpose'], $this->clmAuthorityLabels($r['issued_by'] ?? '', $authMap), $type[$r['doc_type']] ?? $r['doc_type'],
            $r['qa_params'] ?? '', $r['min_criteria'] ?? '', ucfirst((string) $r['status']),
        ], $rows);
        return $this->clmExportFile((string) $request->input('format', 'xlsx'), 'CLM_QC_Documents', ['QC Code', 'QC Certificate Name', 'Purpose', 'Issued By (Authority)', 'Document Type', 'QA Testing Parameters', 'Minimum Acceptance Criteria', 'Status'], $out);
    }

    /** Rejects unknown or inactive authorities instead of saving only the valid ones. */
    private function checkIssuedBy(string $raw, $user, ?int $branch = null): string
    {
        $unknown = [];
        foreach (array_filter(array_map('trim', explode(',', $raw)), fn ($t) => $t !== '') as $tok) {
            if (ClmAuthority::normalizeIds($tok, $user->client_id, $branch ?? $user->branch_id) === '') $unknown[] = $tok;
        }
        if ($unknown) {
            throw ValidationException::withMessages(['issued_by' => 'Authority not found: ' . implode(', ', $unknown)]);
        }
        $ids = ClmAuthority::normalizeIds($raw, $user->client_id, $branch ?? $user->branch_id);
        if ($ids === '') {
            throw ValidationException::withMessages(['issued_by' => 'Select a valid authority.']);
        }
        $inactive = ClmAuthority::inactiveNames($ids, (int) $user->client_id);
        if ($inactive) {
            throw ValidationException::withMessages(['issued_by' => 'Authority is inactive: ' . implode(', ', $inactive)]);
        }
        return $ids;
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmQcDocument::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'edit', 'clm.quality_docs')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $data = $request->validate([
            'name'         => 'sometimes|required|string|max:255|regex:/^[^<>]*$/',
            'purpose'      => 'sometimes|required|string|max:500|regex:/^[^<>]*$/',
            'issued_by'    => 'sometimes|required|string|max:255',
            'doc_type'     => ['sometimes', Rule::in(ClmQcDocument::TYPES)],
            'qa_params'    => 'nullable|string|max:256',
            'min_criteria' => 'nullable|string|max:256',
            'status'       => ['sometimes', Rule::in(ClmQcDocument::STATUSES)],
        ]);

        foreach (['name','purpose'] as $k) if (isset($data[$k])) $data[$k] = trim($data[$k]);
        if (isset($data['issued_by'])) {
            // Unchanged authorities are kept as they are, so an authority set Inactive later does not block the edit.
            $same = ClmAuthority::canonicalIds(ClmAuthority::normalizeIds((string) $data['issued_by'], $user->client_id, $user->branch_id))
                === ClmAuthority::canonicalIds((string) $row->issued_by);
            if (!$same) $data['issued_by'] = $this->checkIssuedBy((string) $data['issued_by'], $user);
            else unset($data['issued_by']);
        }

        if (isset($data['name']) && strcasecmp($data['name'], (string) $row->name) !== 0) {
            // Product QC records link to a QC document by name, so a rename would break them.
            $usedIn = $this->qcUsageLabels($this->buildUsageSets((int) $user->client_id), $row);
            if ($usedIn) {
                $msg = 'This QC document is in use by ' . implode(', ', $usedIn) . '. Its name cannot be changed.';
                return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 409);
            }
        }

        if (isset($data['name'])) {
            $clash = $this->clmNameScope(ClmQcDocument::class, (int) $row->client_id, $row->branch_id ?: null)
                ->where('id', '!=', $row->id)
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($data['name'])]);
            if ($clash->exists()) {
                $msg = "Another QC document named \"{$data['name']}\" already exists. Pick a different name.";
                return response()->json([
                    'status'  => false,
                    'message' => $msg,
                    'errors'  => ['name' => [$msg]],
                ], 422);
            }
        }

        $data['updated_by'] = $user->id;
        try {
            $row->update($data);
        } catch (\Illuminate\Database\QueryException $e) {
            // A concurrent rename hit the unique name index; answer 409 instead of a 500.
            if ((string) $e->getCode() === '23505') {
                return response()->json(['status' => false, 'message' => 'Another QC document with this name was saved at the same time. Refresh and try again.'], 409);
            }
            throw $e;
        }

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmQcDocument::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'delete', 'clm.quality_docs')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $usedIn = $this->qcUsageLabels($this->buildUsageSets((int) $user->client_id), $row);
        if (!empty($usedIn)) {
            return response()->json([
                'status'  => false,
                'message' => 'This QC document is in use by ' . implode(', ', $usedIn) . '. Remove or reassign those records before deleting.',
                'used_in' => $usedIn,
            ], 409);
        }

        $row->delete();

        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private function nextCode(int $clientId, ?int $branchId): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();

        return ClmDocCode::next('QC', ClmQcDocument::class, $clientId, $branchId);
    }
}
