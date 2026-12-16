<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Client;
use App\Models\Employee;
use App\Models\HolidayGroup;
use App\Models\Module;
use App\Models\Permission;
use App\Models\User;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HolidayGroupController extends Controller
{
    use ScopesHolidayTenant;

    private const MODULE_SLUG = 'hr.holiday';

    /* Who owns the row, for the Created By column. Same shape the generic
       Masters endpoint returns, because this master is drawn by the same page. */
    private const OWNERSHIP_WITH = [
        'client:id,org_name',
        'branch:id,name',
        'creator:id,name,user_type,branch_id',
    ];

    /** The list index() reads, before it is paged: for a caller that reads it ahead (see listRowsKey()). */
    public function listQuery(Request $request)
    {
        return $this->baseListQuery($request)->orderBy('code');
    }

    /** Request memo key under which rows already read for this exact query are handed to index(). */
    public static function listRowsKey($q): string
    {
        return 'holiday-groups:list-rows:' . md5($q->toSql() . '|' . json_encode($q->getBindings()));
    }

    private function baseListQuery(Request $request)
    {
        $q = HolidayGroup::query()->withCount(['holidays', 'employees']);
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        // `search` (HR pages) or `q` (the generic Masters page).
        if ($search = trim((string) ($request->query('search') ?? $request->query('q') ?? ''))) {
            $q->where(function ($w) use ($search) {
                $w->where('name', 'ilike', "%{$search}%")
                  ->orWhere('code', 'ilike', "%{$search}%")
                  ->orWhere('description', 'ilike', "%{$search}%");
            });
        }
        if ($status = $request->query('status')) {
            $q->where('status', $status);
        }

        return $q;
    }

    public function index(Request $request)
    {
        $this->authorizeAction($request, 'can_view');

        $q = $this->listQuery($request);

        /* The Masters page asks for a page (per_page / page) and reads the
           Laravel paginator shape (data + total). Every other caller (HR
           Holiday page, employee form, Control Center card) gets the full
           array as before. */
        if ($request->has('per_page') || $request->has('page')) {
            $perPage = (int) $request->query('per_page', 10);
            $perPage = ($perPage > 0 && $perPage <= 200) ? $perPage : 10;
            $page = max(1, (int) $request->query('page', 1));
            /* Paged only: id breaks ties. Branches reuse the same code
               (HGRP-0001), and tied rows came back in no fixed order, so a
               page boundary could repeat or skip one. The unpaged list other
               modules read keeps its query exactly as it was. */
            $q->orderBy('id');
            /* Total from a window count on the page query, not a separate
               COUNT. Only a page past the end, which has no row to carry the
               count, falls back to counting. */
            $items = (clone $q)->selectRaw('COUNT(*) OVER() AS __total')->forPage($page, $perPage)->get();
            $total = $items->isNotEmpty()
                ? (int) $items->first()->getAttribute('__total')
                : ($page > 1 ? (clone $q)->count() : 0);
            foreach ($items as $m) {
                $attrs = $m->getAttributes();
                unset($attrs['__total']);
                $m->setRawAttributes($attrs, true);
            }
            $paginator = new \Illuminate\Pagination\LengthAwarePaginator($items, $total, $perPage, $page, [
                'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
            ]);
            $this->loadOwnership($paginator->getCollection());
            return response()->json($paginator->through(fn ($row) => $this->withOwnership($row)));
        }

        // Rows the holiday list already read with its own lookups (GET /holidays?with_groups=1), else read here.
        $ahead = \App\Support\RequestMemo::get(self::listRowsKey($q));
        $rows = $ahead instanceof EloquentCollection ? $ahead : $q->get();
        $this->loadOwnership($rows);
        return response()->json($rows->map(fn ($row) => $this->withOwnership($row)));
    }

    private function loadOwnership(EloquentCollection $rows): void
    {
        if ($rows->isEmpty()) return;

        $present = fn ($c) => $c->filter(fn ($id) => $id !== null && $id !== '')->unique()->values();
        $clientIds  = $present($rows->pluck('client_id'));
        $branchIds  = $present($rows->pluck('branch_id'));
        $creatorIds = $present($rows->pluck('created_by'));

        $parts = [];
        if ($creatorIds->isNotEmpty()) {
            $parts[] = User::query()->whereIn('id', $creatorIds->all())
                ->select([DB::raw("'u' as k"), 'id', 'name as label', 'user_type', 'branch_id'])->toBase();
        }
        if ($clientIds->isNotEmpty()) {
            $parts[] = Client::query()->whereIn('id', $clientIds->all())
                ->select([DB::raw("'c' as k"), 'id', 'org_name as label', DB::raw('NULL as user_type'), DB::raw('NULL as branch_id')])->toBase();
        }
        if ($branchIds->isNotEmpty()) {
            $parts[] = Branch::query()->whereIn('id', $branchIds->all())
                ->select([DB::raw("'b' as k"), 'id', 'name as label', DB::raw('NULL as user_type'), DB::raw('NULL as branch_id')])->toBase();
        }

        $users = []; $clients = []; $branches = [];
        if ($parts) {
            $union = array_shift($parts);
            foreach ($parts as $part) $union->unionAll($part);
            foreach ($union->get() as $r) {
                if ($r->k === 'u') {
                    $users[(string) $r->id] = (new User)->newFromBuilder(['id' => $r->id, 'name' => $r->label, 'user_type' => $r->user_type, 'branch_id' => $r->branch_id]);
                } elseif ($r->k === 'c') {
                    $clients[(string) $r->id] = (new Client)->newFromBuilder(['id' => $r->id, 'org_name' => $r->label]);
                } else {
                    $branches[(string) $r->id] = (new Branch)->newFromBuilder(['id' => $r->id, 'name' => $r->label]);
                }
            }
        }

        $pick = fn (array $map, $id) => ($id === null || $id === '') ? null : ($map[(string) $id] ?? null);
        foreach ($rows as $row) {
            $row->setRelation('client', $pick($clients, $row->client_id));
            $row->setRelation('branch', $pick($branches, $row->branch_id));
            $row->setRelation('creator', $pick($users, $row->created_by));
        }
    }

    public function show(Request $request, $id)
    {
        $this->authorizeAction($request, 'can_view');
        $row = $this->resolveRow($request, (int) $id);
        return response()->json($this->withOwnership($row));
    }

    /**
     * The row plus who it belongs to. A branch's own group reports that branch,
     * so the Created By column names the branch instead of showing a dash.
     */
    private function withOwnership(HolidayGroup $row): array
    {
        $row->loadMissing(self::OWNERSHIP_WITH);

        return $row->toArray() + [
            'client_name'       => $row->client?->org_name,
            'branch_name'       => $row->branch?->name,
            'creator_name'      => $row->creator?->name,
            'creator_user_type' => $row->creator?->user_type,
        ];
    }

    public function store(Request $request)
    {
        $this->authorizeAction($request, 'can_add');
        $data = $this->validatePayload($request);

        return DB::transaction(function () use ($request, $data) {
            $auth = $request->user();
            [$clientId, $branchId] = $this->resolveOwnership($request);

            $row = HolidayGroup::create(array_merge($data, [
                'client_id'  => $clientId,
                'branch_id'  => $branchId,
                'created_by' => $auth?->id,
                'updated_by' => $auth?->id,
                'code'       => $this->allocateCode($clientId, $branchId),
            ]));

            // Bust the employee form-bundle cache so the new group shows at once.
            \App\Support\MasterBundleCache::bump();
            return response()->json($this->withOwnership($row), 201);
        });
    }

    public function update(Request $request, $id)
    {
        $this->authorizeAction($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id);

        $data = $this->validatePayload($request, $row->id);
        $data['updated_by'] = $request->user()?->id;
        $row->update($data);

        return response()->json($this->withOwnership($row->fresh()));
    }

    public function destroy(Request $request, $id)
    {
        $this->authorizeAction($request, 'can_delete');
        $row = $this->resolveRow($request, (int) $id);

        $assigned = Employee::where('holiday_group_id', $row->id)->count();
        if ($assigned > 0) {
            throw ValidationException::withMessages([
                'group' => "This holiday group is assigned to {$assigned} employee" . ($assigned === 1 ? '' : 's')
                    . '. Reassign them to another group before deleting it.',
            ]);
        }

        DB::transaction(function () use ($row) {
            DB::table('holidays')->where('holiday_group_id', $row->id)->update(['holiday_group_id' => null]);
            $row->delete();
        });

        return response()->json(['message' => 'Holiday group removed. Its holidays were kept but ungrouped.']);
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $data = $request->validate([
            'name'        => ['required', 'string', 'max:191', 'regex:/^(?=.*\pL)[\pL\pN \-]+$/u'],
            'description' => 'nullable|string|max:1000',
            'status'      => ['nullable', Rule::in(['Active', 'Inactive'])],
        ], [
            'name.regex' => 'Group name must include at least one letter — it can also contain numbers, spaces and hyphens, but not numbers alone.',
        ]);

        [$clientId, $branchId] = $this->resolveOwnership($request);
        $name = trim($data['name']);
        $data['name'] = $name;
        $duplicate = HolidayGroup::query()
            ->when($clientId === null, fn ($q) => $q->whereNull('client_id'), fn ($q) => $q->where('client_id', $clientId))
            ->when($branchId === null, fn ($q) => $q->whereNull('branch_id'), fn ($q) => $q->where('branch_id', $branchId))
            ->where('name', 'ilike', $name)
            ->when($id !== null, fn ($q) => $q->where('id', '!=', $id))
            ->exists();
        if ($duplicate) {
            throw ValidationException::withMessages([
                'name' => 'Holiday Group already exists.',
            ]);
        }

        return $data;
    }

    private function resolveRow(Request $request, int $id): HolidayGroup
    {
        $q = HolidayGroup::query()->where('id', $id);
        $this->applyScope($q, $request->user(), null);
        return $q->firstOrFail();
    }

    private function allocateCode($clientId, $branchId): string
    {
        return \App\Support\DocumentNumber::next(
            \App\Models\HolidayGroup::class,
            'code',
            'HGRP',
            $clientId,
            $branchId,
            withTrashed: true,
        );
    }

    private function authorizeAction(Request $request, string $perm): void
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');
        if (method_exists($user, 'isSuperAdmin') && $user->isSuperAdmin()) return;

        /* From the user's grants, read once per request with each row's module
           slug, instead of the module map read plus an EXISTS (two round
           trips). The module map is consulted only when the user holds no
           grant for this module, to keep the old outcomes for that case. */
        $grant = \App\Support\UserPermissions::forSlug((int) $user->id, self::MODULE_SLUG);
        if ($grant !== null) {
            if (!$grant->{$perm}) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
            return;
        }

        if (!Module::idForSlug(self::MODULE_SLUG)) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Holiday module not enabled.');
        }
        abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
    }
}
