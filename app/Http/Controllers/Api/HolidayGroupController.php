<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\HolidayGroup;
use App\Models\Module;
use App\Models\Permission;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HolidayGroupController extends Controller
{
    use ScopesHolidayTenant;

    private const MODULE_SLUG = 'hr.holiday';

    public function index(Request $request)
    {
        $this->authorizeAction($request, 'can_view');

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

        $q->orderBy('code');

        /* The Masters page asks for a page (per_page / page) and reads the
           Laravel paginator shape (data + total). Every other caller (HR
           Holiday page, employee form, Control Center card) gets the full
           array as before. */
        if ($request->has('per_page') || $request->has('page')) {
            $perPage = (int) $request->query('per_page', 10);
            $perPage = ($perPage > 0 && $perPage <= 200) ? $perPage : 10;
            $page = max(1, (int) $request->query('page', 1));
            return response()->json($q->paginate($perPage, ['*'], 'page', $page));
        }

        return response()->json($q->get());
    }

    public function show(Request $request, $id)
    {
        $this->authorizeAction($request, 'can_view');
        $row = $this->resolveRow($request, (int) $id);
        return response()->json($row);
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

            return response()->json($row, 201);
        });
    }

    public function update(Request $request, $id)
    {
        $this->authorizeAction($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id);

        $data = $this->validatePayload($request, $row->id);
        $data['updated_by'] = $request->user()?->id;
        $row->update($data);

        return response()->json($row->fresh());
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

        $moduleId = Module::where('slug', self::MODULE_SLUG)->value('id');
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Holiday module not enabled.');
        }

        $allowed = Permission::where('user_id', $user->id)
            ->where('module_id', $moduleId)
            ->where($perm, true)
            ->exists();
        if (!$allowed) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
    }
}
