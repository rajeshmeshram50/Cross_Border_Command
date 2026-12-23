<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmAuthority;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ClmAuthorityController extends Controller
{
    use \App\Http\Controllers\Concerns\ClmImportSheet;

    /** Sheet headers and API keys, lowercase. Both forms are accepted. */
    private const IMPORT_HEADERS = [
      'status' => 'status',
      'name' => 'name', 'authority name' => 'name', 'description' => 'description',
  ];

    use \App\Http\Controllers\Concerns\FiltersClmMasterList;

    /** The list's scope, filters and search. The list and the export both use it. */
    private function listQuery(Request $request, $user): \Illuminate\Database\Eloquent\Builder
    {
        $q = ClmAuthority::query()->with('creator:id,name')->orderBy('id', 'desc');
        MasterVisibility::applyReadScope($q, $user, $request->integer('branch_id') ?: null);
        $this->filterClmStatus($q, $request);
        $this->filterClmCreatedBy($q, $request);
        $this->filterClmSortAndDates($q, $request);

        if ($search = trim((string) ($request->input('q') ?? $request->input('search', ''))) ) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $q->where(function ($w) use ($like) {
                $w->where('name', 'ilike', $like)
                    ->orWhere('code', 'ilike', $like)
                    ->orWhere('description', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
            });
        }

        return $q;
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $this->clmValidateList($request);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.authority', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $q = $this->listQuery($request, $user);
        if ($request->input('view') === 'options') {
            // Optional limit (max 500) for pickers; without it every row comes back, as before.
            $limit = $request->filled('limit') ? min(500, max(1, (int) $request->input('limit'))) : null;
            $base = $q->toBase();
            if ($limit) $base->limit($limit);
            return response()->json([
                'status' => true,
                // Plain rows (the model has no casts / appends, so the JSON is the same) - skips hydrating ~10k models.
                'data'   => $base->get(['id', 'code', 'name', 'status']),
            ]);
        }

        $perPage = $request->filled('per_page')
            ? min(200, max(1, (int) $request->input('per_page')))
            : 10;
        $page  = max(1, (int) $request->input('page', 1));
        $total = null;
        if ($perPage) {
            $rows = (clone $q)->select('clm_authorities.*')->forPage($page, $perPage)->get();
            $countBase = clone $q;
            $total = (int) $this->clmCached('auth:total:' . $user->id . ':' . (int) $request->integer('branch_id') . ':' . md5(json_encode($this->clmListParams($request))), (int) $user->client_id, fn () => (clone $countBase)->reorder()->count());
        } else {
            $rows = $q->get();
        }

        if ($rows->isNotEmpty()) {
            $usage = $this->cachedUsageSets((int) $user->client_id);
            $usedIds   = $usage['ids'];
            $usedNames = $usage['names'];
            $usedCodes = $usage['codes'];

            $rows->each(function ($r) use ($usedIds, $usedNames, $usedCodes) {
                $r->in_use = isset($usedIds[(string) $r->id])
                    || self::usageHas($usedNames, $r->branch_id, mb_strtolower(trim((string) $r->name)))
                    || self::usageHas($usedCodes, $r->branch_id, (string) $r->code);
            });
        }

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
            'next_code' => $request->query('next_code') === '0' ? null : $this->nextCodePreview((int) $user->client_id, $user->branch_id ?: null),
        ]);
    }

    /** Next AUTH-### code for the client and branch: one query for the highest number in use. */
    private function nextAuthorityCode(int $clientId, ?int $branchId): string
    {
        $max = (int) DB::table('clm_authorities')
            ->where('client_id', $clientId)
            ->when($branchId === null, fn ($w) => $w->whereNull('branch_id'), fn ($w) => $w->where('branch_id', $branchId))
            ->whereRaw("code ~ '^AUTH-[0-9]+\$'")
            ->selectRaw('coalesce(max(cast(substring(code from 6) as bigint)), 0) as m')
            ->value('m');
        return sprintf('AUTH-%03d', $max + 1);
    }

    private function nextCodePreview(int $clientId, ?int $branchId): string
    {
        return $this->nextAuthorityCode($clientId, $branchId);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.authority', 'add')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        $data = $request->validate([
            'name'        => ['required', 'string', 'max:255', 'regex:/^[^<>]*$/'],
            'description' => ['required', 'string', 'max:500', 'regex:/^[^<>]*$/'],
            'status'      => ['sometimes', Rule::in(ClmAuthority::STATUSES)],
        ], ['name.regex' => 'The name cannot contain < or >.', 'description.regex' => 'The description cannot contain < or >.']);

        $name = trim($data['name']);
        $row = $this->clmCreateLocked((int) $user->client_id,
            function () use ($user, $name, $saveBranch) {
                $dupe = $this->clmNameScope(ClmAuthority::class, (int) $user->client_id, $saveBranch)
                    ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)]);
                if ($dupe->exists()) {
                    throw ValidationException::withMessages(['name' => "An authority named \"{$name}\" already exists."]);
                }
                return null;
            },
            function () use ($user, $data, $name, $saveBranch) {
                return ClmAuthority::create([
                    'client_id'   => $user->client_id,
                    'branch_id'   => $saveBranch,
                    'code'        => $this->nextCode($user->client_id, $saveBranch),
                    'name'        => $name,
                    'description' => trim($data['description']),
                    'status'      => $data['status'] ?? ClmAuthority::STATUS_ACTIVE,
                    'created_by'  => $user->id,
                    'updated_by'  => $user->id,
                ]);
            });

        if ($row instanceof \Illuminate\Http\JsonResponse) return $row;
        return response()->json(['status' => true, 'data' => $row], 201);
    }

    public function import(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.authority', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        if ($early = $this->prepareImportRows($request, self::IMPORT_HEADERS)) return $early;

        $request->validate($this->importRowsRule(), $this->importRowsMessages());
        @set_time_limit(300);

        // Only the names in this file are checked, not every row of the master.
        $fileNames = collect(array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)))
            ->map(fn ($r) => mb_strtolower(trim((string) (is_array($r) ? ($r['name'] ?? '') : ''))))->unique()->filter()->values()->all();
        $existing = $this->clmNameScope(ClmAuthority::class, (int) $user->client_id, $user->branch_id ?: null)->whereIn(DB::raw('LOWER(TRIM(name))'), $fileNames);
        $seen = [];
        $key = fn($n) => mb_strtolower(trim((string) $n));
        foreach ($existing->get(['name']) as $e) $seen[$key($e->name)] = true;

        $imported = [];
        $failed   = [];
        $valid    = [];

        foreach (array_values($this->normaliseImportRows($request->input('rows'), self::IMPORT_HEADERS)) as $i => $r) {
            $rowNo = (int) (is_array($r) && isset($r['row']) ? $r['row'] : $i + 2);
            $name  = trim((string) (is_array($r) ? ($r['name'] ?? '') : ''));
            $desc  = trim((string) (is_array($r) ? ($r['description'] ?? '') : ''));

            $st = $this->importStatus(is_array($r) ? ($r['status'] ?? '') : '');

            $reason = null;
            if ($name === '')                        $reason = 'Authority name is required';
            elseif ($desc === '')                    $reason = 'Description is required';
            elseif (mb_strlen($name) > 255)          $reason = 'Authority name exceeds 255 characters';
            elseif (mb_strlen($desc) > 500)          $reason = 'Description exceeds 500 characters';
            elseif (isset($seen[$key($name)]))       $reason = 'An authority with this name already exists';

            if ($reason === null && $st === null) $reason = 'Status must be Active or Inactive';

            if ($reason) {
                $failed[] = ['row' => $rowNo, 'name' => $name, 'description' => $desc, 'reason' => $reason];
                continue;
            }

            $seen[$key($name)] = true;
            $valid[] = ['status' => $st, 'row' => $rowNo, 'name' => $name, 'description' => $desc];
        }

        if ($request->boolean('dry_run')) {

            return response()->json(['status' => true, 'dry_run' => true, 'summary' => ['rows' => count($request->input('rows', [])), 'valid' => count($valid), 'invalid' => count($failed)], 'failed' => $failed, 'preview' => array_slice($valid, 0, 20)]);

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
                    $q = ClmAuthority::where('client_id', $user->client_id);
                    $user->branch_id ? $q->where('branch_id', $user->branch_id) : $q->whereNull('branch_id');
                    $maxN = 0;
                    $taken = [];
                    foreach ($q->pluck('code') as $c) {
                        if (preg_match('/^AUTH-(\d+)$/', (string) $c, $m) && (int) $m[1] > $maxN) $maxN = (int) $m[1];
                        $taken[(string) $c] = true;
                    }

                    $now = now();
                    $n = $maxN;
                    foreach (array_chunk($valid, 500) as $chunk) {
                        $insert = [];
                        foreach ($chunk as $v) {
                            do {
                                $n++;
                                $code = sprintf('AUTH-%03d', $n);
                            } while (isset($taken[$code]));
                            $insert[] = [
                                'client_id'   => $user->client_id,
                                'branch_id'   => $user->branch_id,
                                'code'        => $code,
                                'name'        => $v['name'],
                                'description' => $v['description'],
                                'status'      => $v['status'],
                                'created_by'  => $user->id,
                                'updated_by'  => $user->id,
                                'created_at'  => $now,
                                'updated_at'  => $now,
                            ];
                            $imported[] = ['row' => $v['row'], 'code' => $code, 'name' => $v['name'], 'description' => $v['description']];
                        }
                        ClmAuthority::insert($insert);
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

        return response()->json([
            'status'   => true,
            'imported' => $imported,
            'failed'   => $failed,
        ]);
    }

    /** One reply with every filter in the popup and its count, over the list's scope. */
    public function filterOptions(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.authority', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $base = ClmAuthority::query();
        MasterVisibility::applyReadScope($base, $user, $request->integer('branch_id') ?: null);
        return response()->json(['status' => true] + $this->clmCached('opt:auth:' . $user->id . ':' . (int) $request->integer('branch_id'), (int) $user->client_id, fn () => $this->clmFilterOptions($base, [], null, (int) $user->client_id)));
    }

    /** Excel sample sheet for this master's import (headers and one example row). */
    public function importTemplate(Request $request)
    {
        if (!$request->user()) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($request->user(), 'clm.authority', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return $this->clmTemplateWithExisting(\App\Support\ClmImportTemplate::spec('authorities'), $request->user(), \App\Models\ClmAuthority::class, ['Authority Code', 'Authority Name', 'Description', 'Status'], function ($r) {
            return [$r->code, $r->name, $r->description, ucfirst((string) $r->status)];
        });
    }

    /** Export the list (same filters and branch scope), as .xlsx or .csv. */
    public function export(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = ClmMasterAccess::accessDenial($user, 'clm.authority', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $request->query->remove('per_page');
        $request->query->remove('page');
        $request->query->remove('view');
        $rows = $this->clmExportFromQuery($this->listQuery($request, $user), ['code', 'name', 'description', 'status']);
        $out = array_map(fn ($r) => [$r['code'], $r['name'], $r['description'], ucfirst((string) $r['status'])], $rows);
        return $this->clmExportFile((string) $request->input('format', 'xlsx'), 'CLM_Authorities', ['Authority Code', 'Authority Name', 'Description', 'Status'], $out);
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmAuthority::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'edit', 'clm.authority')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $data = $request->validate([
            'name'        => 'sometimes|required|string|max:255|regex:/^[^<>]*$/',
            'description' => 'sometimes|required|string|max:500|regex:/^[^<>]*$/',
            'status'      => ['sometimes', Rule::in(ClmAuthority::STATUSES)],
        ]);

        if (isset($data['name']))        $data['name']        = trim($data['name']);
        if (isset($data['description'])) $data['description'] = trim($data['description']);

        if (isset($data['name'])) {
            $newName = trim((string) $data['name']);
            $clash = $this->clmNameScope(ClmAuthority::class, (int) $row->client_id, $row->branch_id ?: null)
                ->where('id', '!=', $row->id)
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($newName)])
                ->exists();
            if ($clash) {
                throw ValidationException::withMessages([
                    'name' => "Another authority named \"{$newName}\" already exists.",
                ]);
            }
        }

        $oldName = $row->name;
        $wasStatus = $row->status;
        $data['updated_by'] = $user->id;

        // An authority in use cannot be switched off: the save is refused, not just flagged.
        if (($data['status'] ?? null) === 'inactive' && $wasStatus !== 'inactive') {
            $used = $this->authorityUseCount((int) $row->client_id, (int) $row->id);
            if ($used > 0) {
                return response()->json(['status' => false, 'message' => "This authority is used by {$used} document(s) (QC, KYC, DD or Trade Licence). Remove or reassign them before setting it inactive."], 409);
            }
        }

        DB::transaction(function () use ($row, $data, $oldName) {
            $row->update($data);
            if (array_key_exists('name', $data) && $data['name'] !== $oldName) {
                $this->cascadeRename((int) $row->client_id, $row->branch_id, $oldName, $data['name']);
            }
        });

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    /** How many QC, KYC, DD and Trade Licence rows reference the authority id. */
    private function authorityUseCount(int $clientId, int $id): int
    {
        $needle = '%,' . $id . ',%';
        $n = 0;
        foreach ([['clm_qc_documents', 'issued_by'], ['clm_kyc_documents', 'authority'], ['clm_dd_documents', 'authority'], ['clm_trade_licenses', 'authority']] as [$table, $col]) {
            $n += DB::table($table)->where('client_id', $clientId)
                ->whereRaw("(',' || replace({$col}, ' ', '') || ',') like ?", [$needle])->count();
        }
        return $n;
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmAuthority::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'delete', 'clm.authority')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $usedIn = $this->authorityUsage((int) $user->client_id, (int) $row->id, $row->name, $row->code, $row->branch_id);

        if (!empty($usedIn)) {
            return response()->json([
                'status'  => false,
                'message' => 'This authority is in use by ' . implode(', ', $usedIn) . '. Remove or reassign those records before deleting.',
                'used_in' => $usedIn,
            ], 409);
        }

        $row->delete();

        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private function idUsageTables(): array
    {
        return [
            ['table' => 'clm_kyc_documents',  'col' => 'authority', 'label' => 'KYC Documents'],
            ['table' => 'clm_dd_documents',   'col' => 'authority', 'label' => 'Due Diligence Documents'],
            ['table' => 'clm_trade_licenses', 'col' => 'authority', 'label' => 'Trade Licenses'],
            ['table' => 'clm_qc_documents',   'col' => 'issued_by', 'label' => 'Quality & Compliance Docs'],
        ];
    }

    private function nameUsageTables(): array
    {
        return [
            ['table' => 'vendor_documents',   'col' => 'issuing_authority', 'label' => 'Vendor Documents',   'owner' => 'vendors',   'fk' => 'vendor_id'],
            ['table' => 'customer_documents', 'col' => 'issuing_authority', 'label' => 'Customer Documents', 'owner' => 'customers', 'fk' => 'customer_id'],
            ['table' => 'vendor_owners',      'col' => 'issuing_authority', 'label' => 'Vendor Owners',      'owner' => 'vendors',   'fk' => 'vendor_id'],
        ];
    }

    private static function branchKey($branchId): string
    {
        return $branchId === null ? 'shared' : (string) (int) $branchId;
    }

    private static function usageHas(array $byBranch, $branchId, string $key): bool
    {
        if ($key === '') return false;
        if ($branchId === null) {
            foreach ($byBranch as $set) {
                if (isset($set[$key])) return true;
            }
            return false;
        }
        return isset($byBranch[self::branchKey($branchId)][$key])
            || isset($byBranch['shared'][$key]);
    }

    private function authorityUsage(int $clientId, int $id, string $name, ?string $code, ?int $branchId): array
    {
        $usedIn = [];

        foreach ($this->idUsageTables() as $t) {
            if (!$this->schemaHas($t["table"], $t["col"])) continue;
            $q = DB::table($t['table'])->where($t['col'], 'like', '%' . $id . '%');
            if ($this->schemaHas($t["table"], "client_id")) $q->where('client_id', $clientId);
            $hit = $q->pluck($t['col'])->contains(fn($v) => ClmAuthority::storedContainsId($v, $id));
            if ($hit) $usedIn[] = $t['label'];
        }

        foreach ($this->nameUsageTables() as $t) {
            if (!$this->legacyScopable($t)) continue;
            $q = DB::table($t['table'] . ' as d')
                ->join($t['owner'] . ' as o', 'o.id', '=', 'd.' . $t['fk'])
                ->where('o.client_id', $clientId)
                ->where('d.' . $t['col'], $name);
            if ($branchId !== null) {
                $q->where(fn ($w) => $w->where('o.branch_id', $branchId)->orWhereNull('o.branch_id'));
            }
            if ($q->exists()) $usedIn[] = $t['label'];
        }

        if ($code && $this->schemaHas('clm_segment_rules', 'auths_json')) {
            $rules = DB::table('clm_segment_rules');
            if ($this->schemaHas('clm_segment_rules', 'client_id')) {
                $rules->where('client_id', $clientId);
            }
            if ($branchId !== null && $this->schemaHas('clm_segment_rules', 'branch_id')) {
                $rules->where(fn($w) => $w->where('branch_id', $branchId)->orWhereNull('branch_id'));
            }
            foreach ($rules->pluck('auths_json') as $j) {
                if (in_array($code, self::codesInAuthsJson($j), true)) {
                    $usedIn[] = 'Segment Rules';
                    break;
                }
            }
        }

        return $usedIn;
    }

    private function cascadeRename(int $clientId, ?int $branchId, string $oldName, string $newName): void
    {
        if ($oldName === $newName) return;

        $ownNameBranches = $branchId === null
            ? ClmAuthority::query()
                ->where('client_id', $clientId)
                ->whereNotNull('branch_id')
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($oldName))])
                ->distinct()->pluck('branch_id')->all()
            : [];

        foreach ($this->nameUsageTables() as $t) {
            if (!$this->legacyScopable($t)) continue;

            $owners = function ($s) use ($t, $clientId, $branchId, $ownNameBranches) {
                $s->select('id')->from($t['owner'])->where('client_id', $clientId);
                if ($branchId !== null) {
                    $s->where('branch_id', $branchId);
                } elseif ($ownNameBranches) {
                    $s->where(fn ($w) => $w->whereNull('branch_id')->orWhereNotIn('branch_id', $ownNameBranches));
                }
            };

            DB::table($t['table'])
                ->where($t['col'], $oldName)
                ->whereIn($t['fk'], $owners)
                ->update([$t['col'] => $newName]);
        }
    }

    private function legacyScopable(array $t): bool
    {
        return $this->schemaHas($t['table'], $t['col'])
            && $this->schemaHas($t['table'], $t['fk'])
            && $this->schemaHas($t['owner'], 'client_id')
            && $this->schemaHas($t['owner'], 'branch_id');
    }

    private function cachedUsageSets(int $clientId): array
    {
        $build = fn() => [
            'ids'   => $this->usedIdSet($clientId),
            'names' => $this->usedNameSet($clientId),
            'codes' => $this->usedCodeSet($clientId),
        ];

        return $this->clmCached('auth:usage', $clientId, $build);
    }

    private function schemaHas(string $table, string $column): bool
    {
        static $map = null;

        if ($map === null) {
            $tables = array_values(array_unique(array_merge(
                array_column($this->idUsageTables(), 'table'),
                array_column($this->nameUsageTables(), 'table'),
                array_column($this->nameUsageTables(), 'owner'),
                ['clm_segment_rules']
            )));

            // Schema only changes on deploy, so the map is cached; a failed read is not cached.
            $key = 'clm:schema:map:' . md5(implode(',', $tables));
            $map = \Illuminate\Support\Facades\Cache::get($key);
            if ($map === null) {
                try {
                    $built = [];
                    $rows = DB::table('information_schema.columns')
                        ->whereRaw('table_schema = current_schema()')
                        ->whereIn('table_name', $tables)
                        ->get(['table_name', 'column_name']);
                    foreach ($rows as $r) {
                        $built[$r->table_name . '.' . $r->column_name] = true;
                    }
                    \Illuminate\Support\Facades\Cache::forever($key, $built);
                    $map = $built;
                } catch (\Throwable $e) {
                    $map = false;
                }
            }
        }

        if ($map === false) {
            return Schema::hasTable($table) && Schema::hasColumn($table, $column);
        }
        return isset($map[$table . '.' . $column]);
    }

    private function usedIdSet(?int $clientId): array
    {
        $used = [];
        foreach ($this->idUsageTables() as $t) {
            if (!$this->schemaHas($t["table"], $t["col"])) continue;
            $q = DB::table($t['table'])->whereNotNull($t['col']);
            if ($clientId && $this->schemaHas($t["table"], "client_id")) $q->where('client_id', $clientId);
            foreach ($q->pluck($t['col']) as $v) {
                foreach (explode(',', (string) $v) as $tok) {
                    $tok = trim($tok);
                    if ($tok !== '') $used[$tok] = true;
                }
            }
        }
        return $used;
    }

    private function usedNameSet(?int $clientId): array
    {
        $used = [];
        foreach ($this->nameUsageTables() as $t) {
            if (!$clientId || !$this->legacyScopable($t)) continue;
            $q = DB::table($t['table'] . ' as d')
                ->join($t['owner'] . ' as o', 'o.id', '=', 'd.' . $t['fk'])
                ->where('o.client_id', $clientId)
                ->whereNotNull('d.' . $t['col'])
                ->distinct();
            foreach ($q->get(['o.branch_id', 'd.' . $t['col'] . ' as v']) as $r) {
                $p = mb_strtolower(trim((string) $r->v));
                if ($p !== '') $used[self::branchKey($r->branch_id)][$p] = true;
            }
        }
        return $used;
    }

    private function usedCodeSet(?int $clientId): array
    {
        $used = [];
        if (!$this->schemaHas('clm_segment_rules', 'auths_json')) {
            return $used;
        }
        $q = DB::table('clm_segment_rules');
        if ($clientId && $this->schemaHas('clm_segment_rules', 'client_id')) {
            $q->where('client_id', $clientId);
        }
        $cols = $this->schemaHas('clm_segment_rules', 'branch_id') ? ['branch_id', 'auths_json'] : ['auths_json'];
        foreach ($q->get($cols) as $r) {
            $bk = self::branchKey($r->branch_id ?? null);
            foreach (self::codesInAuthsJson($r->auths_json) as $c) $used[$bk][$c] = true;
        }
        return $used;
    }

    private static function codesInAuthsJson($json): array
    {
        $arr = is_array($json) ? $json : (json_decode((string) $json, true) ?: []);
        if (!is_array($arr)) return [];

        $out = [];
        array_walk_recursive($arr, function ($v, $k) use (&$out) {
            foreach ([$v, $k] as $candidate) {
                if (is_string($candidate) && preg_match('/^AUTH-\d+$/', $candidate)) {
                    $out[$candidate] = true;
                }
            }
        });
        return array_keys($out);
    }

    private function nextCode(int $clientId, ?int $branchId): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        return $this->nextAuthorityCode($clientId, $branchId);
    }
}
