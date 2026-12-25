<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmAuthority;
use App\Models\ClmTradeLicense;
use App\Support\ClmMasterAccess;
use App\Support\MasterVisibility;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use App\Support\ClmDocCode;

class ClmTradeLicenseController extends Controller
{
    use \App\Http\Controllers\Concerns\FiltersClmMasterList;

    use \App\Http\Controllers\Concerns\ChecksClmDocUsage;
    use \App\Http\Controllers\Concerns\ImportsClmDocMaster;

    public function import(Request $request)
    {
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($request->user(), 'clm.trade_licenses', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        return $this->importClmDocRows($request, ClmTradeLicense::class, 'TL', 'validity', 'trade licence');
    }

    /** The list's scope, filters and search. The list and the export both use it. */
    private function listQuery(Request $request, $user): \Illuminate\Database\Eloquent\Builder
    {
        $q = ClmTradeLicense::query()->with('creator:id,name')->orderByDesc('id');
        MasterVisibility::applyReadScope($q, $user, $request->integer('branch_id') ?: null);
        $this->filterClmStatus($q, $request);
        $this->filterClmCreatedBy($q, $request);
        $this->filterClmSortAndDates($q, $request);
        $this->filterClmAuthority($q, $request, 'authority');

        if ($search = trim((string) ($request->input('q') ?? $request->input('search', ''))) ) {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $clientId = (int) $user->client_id;
            $q->where(function ($w) use ($like, $search, $clientId) {
                $w->where('name', 'ilike', $like)->orWhere('code', 'ilike', $like)
                    ->orWhereHas('creator', fn ($c) => $c->where('name', 'ilike', $like));
                ClmAuthority::orWhereStoredNameMatches($w, 'authority', $clientId, $search);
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
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.trade_licenses', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $q = $this->listQuery($request, $user);
        $perPage = $request->filled('per_page')
            ? min(200, max(1, (int) $request->input('per_page')))
            : 10;
        $page  = max(1, (int) $request->input('page', 1));
        $total = null;
        if ($perPage) {
            $rows = (clone $q)->select('clm_trade_licenses.*')
                ->selectRaw('COUNT(*) OVER() AS __total')
                ->forPage($page, $perPage)
                ->get();
            $total = $rows->isNotEmpty()
                ? (int) $rows->first()->__total
                : ($page > 1 ? (clone $q)->reorder()->count() : 0);
            $rows->each(fn ($r) => $r->offsetUnset('__total'));
        } else {
            $rows = $q->get();
        }

        $map = ClmAuthority::idNameMap($user->client_id, ClmAuthority::idsReferencedIn($rows->pluck('authority')));
        $rows->each(fn ($r) => $r->authority_names = ClmAuthority::displayNames($r->authority, $map));

        // lite=1 (DCP popup) skips the usage scan and omits in_use, used_in and creator.
        if ($request->boolean('lite')) {
            $rows->each(fn ($r) => $r->unsetRelation('creator'));
        } else {
            $usage = $this->clmDocUsageSets((int) $user->client_id);
            $rows->each(function ($r) use ($usage) {
                $labels = $this->clmDocUsageLabels($usage, $r->code, $r->branch_id);
                $r->in_use  = !empty($labels);
                $r->used_in = $labels;
            });
        }

        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total ?? $rows->count(),
            'next_code' => $request->query('next_code') === '0' ? null : ClmDocCode::preview('TL', ClmTradeLicense::class, (int) $user->client_id, $user->branch_id),
        ]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.trade_licenses', 'add')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context for this user'], 403);

        $data = $request->validate([
            'name'      => 'required|string|max:255|regex:/^[^<>]*$/',
            'authority' => 'required|string|max:255',
            'validity'  => 'nullable|string|max:32',
            'status'    => ['nullable', Rule::in(ClmTradeLicense::STATUSES)],
        ]);

        $name = trim($data['name']);

        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);
        $row = $this->clmCreateLocked((int) $user->client_id,
            function () use ($user, $name, $saveBranch) {
                $dupe = $this->clmNameScope(ClmTradeLicense::class, (int) $user->client_id, $saveBranch)
                    ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)]);
                if ($dupe->exists()) {
                    $msg = "A trade licence named \"{$name}\" already exists.";
                    return response()->json(['status' => false, 'message' => $msg, 'errors' => ['name' => [$msg]]], 422);
                }
                return null;
            },
            function () use ($user, $data, $name, $saveBranch) {
                $authority = ClmAuthority::normalizeIds($data['authority'] ?? null, $user->client_id, ClmAuthority::scopeFor($user, $saveBranch));
                if ($authority === '') {
                    throw ValidationException::withMessages(['authority' => 'Select at least one valid authority.']);
                }
                return ClmTradeLicense::create([
                    'client_id'  => $user->client_id,
                    'branch_id'  => $saveBranch,
                    'code'       => $this->nextCode($user->client_id, $saveBranch),
                    'name'       => $name,
                    'authority'  => $authority,
                    'validity'    => $data['validity'] ?? 'N/A',
                    'status'     => $data['status'] ?? ClmTradeLicense::STATUS_ACTIVE,
                    'created_by' => $user->id,
                    'updated_by' => $user->id,
                ]);
            });
        if ($row instanceof \Illuminate\Http\JsonResponse) return $row;
        return response()->json(['status' => true, 'data' => $row], 201);
    }

    /** One reply with every filter in the popup and its count, over the list's scope. */
    public function filterOptions(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.trade_licenses', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $base = ClmTradeLicense::query();
        MasterVisibility::applyReadScope($base, $user, $request->integer('branch_id') ?: null);
        return response()->json(['status' => true] + $this->clmFilterOptions($base, [], 'authority', (int) $user->client_id));
    }

    /** Excel sample sheet for this master's import (headers and one example row). */
    public function importTemplate(Request $request)
    {
        if (!$request->user()) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($request->user(), 'clm.trade_licenses', 'import')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $names = $this->clmBranchAuthorityNames($request->user());
        $authMap = \App\Models\ClmAuthority::where('client_id', $request->user()->client_id)->pluck('name', 'id')->all();
        return $this->clmTemplateWithExisting(\App\Support\ClmImportTemplate::spec('trade-licenses', $names), $request->user(), \App\Models\ClmTradeLicense::class, ['Licence Code', 'Licence Name', 'Issuing Authority', 'Validity', 'Status'], function ($r) use ($authMap) {
            return [$r->code, $r->name, $this->clmAuthorityLabels($r->authority, $authMap), $r->validity, ucfirst((string) $r->status)];
        });
    }

    public function export(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'clm.trade_licenses', 'view')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $request->query->remove('per_page');
        $request->query->remove('page');
        $rows = $this->clmExportFromQuery($this->listQuery($request, $user), ['code', 'name', 'authority', 'validity', 'status']);
        $authMap = \App\Models\ClmAuthority::where('client_id', $user->client_id)->pluck('name', 'id')->all();
        $out = array_map(fn ($r) => [
            $r['code'], $r['name'], $this->clmAuthorityLabels($r['authority'] ?? '', $authMap), $r['validity'], ucfirst((string) $r['status']),
        ], $rows);
        return $this->clmExportFile((string) $request->input('format', 'xlsx'), 'CLM_Trade_Licenses', ['Licence Code', 'Licence Name', 'Issuing Authority', 'Validity', 'Status'], $out);
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmTradeLicense::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'edit', 'clm.trade_licenses')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $data = $request->validate([
            'name'      => 'sometimes|required|string|max:255|regex:/^[^<>]*$/',
            'authority' => 'sometimes|required|string|max:255',
            'validity'  => 'nullable|string|max:32',
            'status'    => ['nullable', Rule::in(ClmTradeLicense::STATUSES)],
        ]);

        if (isset($data['name'])) $data['name'] = trim($data['name']);
        if (isset($data['authority'])) {
            $data['authority'] = ClmAuthority::normalizeIds($data['authority'], $user->client_id, ClmAuthority::scopeFor($user, $row->branch_id === null ? null : (int) $row->branch_id));
            if ($data['authority'] === '') {
                throw ValidationException::withMessages(['authority' => 'Select at least one valid authority.']);
            }
        }

        if (isset($data['name'])) {
            $checkName = trim((string) $data['name']);
            $clash = ClmTradeLicense::query()->where('id', '!=', $row->id)
                ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($checkName)]);
            MasterVisibility::applyReadScope($clash, $user, $user->branch_id ?: null);
            if ($clash->exists()) {
                $msg = "Another trade licence named \"{$checkName}\" already exists.";
                return response()->json([
                    'status'  => false,
                    'message' => $msg,
                    'errors'  => ['name' => [$msg]],
                ], 422);
            }
        }

        $data['updated_by'] = $user->id;
        $row->update($data);

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lookup = ClmTradeLicense::query()->whereKey($id);
        MasterVisibility::applyReadScope($lookup, $user, $request->integer('branch_id') ?: null);
        $row = $lookup->firstOrFail();
        if ($msg = ClmMasterAccess::denial($user, $row, 'delete', 'clm.trade_licenses')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        // Read fresh, not from the 60-second cache: a document used a moment ago must still block delete.
        $usedIn = $this->clmDocUsageLabels($this->buildClmDocUsageSets($row->client_id), $row->code, $row->branch_id);
        if (!empty($usedIn)) {
            return response()->json([
                'status'  => false,
                'message' => 'This trade license is in use by ' . implode(', ', $usedIn) . '. Remove or reassign those records before deleting.',
                'used_in' => $usedIn,
            ], 409);
        }

        $row->delete();

        return response()->json(['status' => true, 'message' => 'Deleted']);
    }

    private function nextCode(int $clientId, ?int $branchId): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();

        return ClmDocCode::next('TL', ClmTradeLicense::class, $clientId, $branchId);
    }
}
