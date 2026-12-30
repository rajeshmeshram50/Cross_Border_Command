<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Employee;
use App\Models\LeaveRequest;
use App\Models\Masters\LeavePlanLeaveType;
use App\Models\Masters\LeavePlans;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class LeavePlanController extends Controller
{

    private const DETAIL_WITH = [
        'employees:id,first_name,last_name,display_name,emp_code,department_id,designation_id,reporting_manager_id,location',
        'employees.department:id,name',
        'employees.designation:id,name',
        'employees.reportingManager:id,first_name,last_name,display_name',
    ];

    private static function detailWith(): array
    {
        return array_merge(self::DETAIL_WITH, [
            'leaveTypes' => fn ($q) => $q->orderBy('master_leave_types.name'),
        ]);
    }

    /**
     * What the LIST needs: the assigned types, and nothing else.
     *
     * with_detail used to pull each plan's employees too — the roster, plus a
     * department, designation and reporting manager for every one of them.
     * Four of the endpoint's eleven queries and most of its payload, for data
     * the list only ever counted: every read of it on the screen is
     * `.length`, and `employees_count` already carries that. A single plan
     * still gets the roster through show(), which keeps detailWith().
     */
    private static function listDetailWith(): array
    {
        return ['leaveTypes' => fn ($q) => $q->orderBy('master_leave_types.name')];
    }

    /** Attach, per assigned leave type, the calendar years in which any employee
     *  has raised leave (pivot.raised_years). The config UI blocks removing a
     *  year that already has leave against it. */
    /** The (plan, type, year) rows attachRaisedYears() reads. */
    private static function raisedYearsQuery(array $planIds)
    {
        return DB::table('leave_requests')
            ->whereIn('leave_plan_id', $planIds)
            ->whereNotNull('from_date')
            ->selectRaw('leave_plan_id, leave_type_id, EXTRACT(YEAR FROM from_date)::int AS y')
            ->distinct();
    }

    /** @param \Illuminate\Support\Collection|null $rows the raisedYearsQuery() rows, when the caller already has them */
    private static function attachRaisedYears(iterable $plans, array $planIds, $rows = null): void
    {
        if (empty($planIds)) return;
        $map = ($rows ?? self::raisedYearsQuery($planIds)->get())
            ->groupBy(fn ($r) => $r->leave_plan_id . '::' . $r->leave_type_id);

        foreach ($plans as $plan) {
            if (!$plan->relationLoaded('leaveTypes')) continue;
            foreach ($plan->leaveTypes as $type) {
                if (!$type->pivot) continue;
                $rows = $map[$plan->id . '::' . $type->id] ?? collect();
                $type->pivot->raised_years = $rows->pluck('y')
                    ->map(fn ($v) => (int) $v)->unique()->sort()->values()->all();
            }
        }
    }

    private static function trimEmployeeAppends(iterable $plans): void
    {
        $hide = [
            'photo_url', 'face_registered', 'profile_completion', 'encrypted_id',
            'other_assets_resolved', 'ancillary_roles_resolved',
        ];
        foreach ($plans as $plan) {
            if (!$plan->relationLoaded('employees')) continue;
            foreach ($plan->employees as $e) {
                $e->makeHidden($hide);
                if ($e->relationLoaded('reportingManager')) $e->reportingManager?->makeHidden($hide);
            }
        }
    }
    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $branchFilter = $request->integer('branch_id') ?: null;

        $q = LeavePlans::query()
            ->with(['client:id,org_name', 'branch:id,name'])
            ->withCount(['employees', 'leaveTypes']);

        if ($request->boolean('with_detail')) {
            $q->with(self::listDetailWith());
        }

        $this->applyScope($q, $user, $branchFilter);

        if ($status = trim((string) $request->query('status', ''))) {
            $q->whereRaw('LOWER(status) = ?', [strtolower($status)]);
        }

        if ($search = trim((string) $request->query('search', ''))) {
            $q->where('plan_name', 'ilike', '%' . $search . '%');
        }

        // id tiebreaker keeps LIMIT/OFFSET paging stable when plan_name repeats.
        $q->orderByDesc('is_default')->orderBy('plan_name')->orderBy('id');

        $perPage = (int) $request->integer('per_page');
        $total   = null;
        if ($perPage > 0) {
            $perPage = min($perPage, 100);
            $page    = max(1, (int) $request->integer('page'));
            $countQuery = (clone $q)->reorder();
            $q->forPage($page, $perPage);
        }

        $cfgQuery = fn (array $planIds) => DB::table('leave_plan_leave_types')
            ->whereIn('leave_plan_id', $planIds)
            ->selectRaw('leave_plan_id, COUNT(*) as total, SUM(CASE WHEN is_setup THEN 1 ELSE 0 END) as configured')
            ->groupBy('leave_plan_id');

        /* After the page of plans, everything else this list reads depends only
           on it (or on nothing): the client and branch names, the total, how many
           of each plan's types are set up and the years leave was raised in. They
           went as three round trips; on pgsql they go as one, beside the
           relations. Leave types (many-to-many) still load on their own. */
        $raisedRows = null;
        $together   = null;
        if (DB::getDriverName() === 'pgsql') {
            $with = $q->getEagerLoads();
            $q->setEagerLoads([]);
            $rows    = $q->get();
            $planIds = $rows->pluck('id')->all();
            $also = [];
            if ($perPage > 0) $also['total'] = $countQuery->toBase()->cloneWithout(['columns'])->cloneWithoutBindings(['select'])->selectRaw('count(*) as aggregate');
            if ($planIds) {
                $also['cfg'] = $cfgQuery($planIds);
                if ($request->boolean('with_detail')) $also['raised'] = self::raisedYearsQuery($planIds);
            }
            $together = \App\Support\FetchTogether::eager($rows, $with, $also);
            if ($perPage > 0) $total = (int) ($together['total'][0]['aggregate'] ?? 0);
        } else {
            if ($perPage > 0) $total = $countQuery->count();
            $rows    = \App\Support\FetchTogether::get($q);
            $planIds = $rows->pluck('id')->all();
        }

        if (empty($planIds)) {
            $cfgStats = collect();
        } elseif ($together !== null) {
            $cfgStats = collect($together['cfg'])->map(fn ($r) => (object) $r)->keyBy('leave_plan_id');
            if ($request->boolean('with_detail')) $raisedRows = collect($together['raised'])->map(fn ($r) => (object) $r);
        } elseif ($request->boolean('with_detail')) {
            $both = \App\Support\FetchTogether::run(['cfg' => $cfgQuery($planIds), 'raised' => self::raisedYearsQuery($planIds)]);
            $cfgStats   = collect($both['cfg'])->map(fn ($r) => (object) $r)->keyBy('leave_plan_id');
            $raisedRows = collect($both['raised'])->map(fn ($r) => (object) $r);
        } else {
            $cfgStats = $cfgQuery($planIds)->get()->keyBy('leave_plan_id');
        }
        $rows->each(function ($plan) use ($cfgStats) {
            $stat = $cfgStats->get($plan->id);
            $total = $stat ? (int) $stat->total : 0;
            $configured = $stat ? (int) $stat->configured : 0;
            $plan->setup_complete = $total > 0 && $configured === $total;
        });

        self::trimEmployeeAppends($rows);
        if ($request->boolean('with_detail')) {
            self::attachRaisedYears($rows, $planIds, $raisedRows);
        }

        return response()->json(
            ['data' => $rows] + ($total !== null ? ['total' => $total] : [])
        );
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        $plan->load(array_merge(
            ['client:id,org_name', 'branch:id,name'],
            self::detailWith(),
        ));
        self::trimEmployeeAppends([$plan]);
        self::attachRaisedYears([$plan], [$plan->id]);

        return response()->json(['data' => $plan]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'plan_name' => ['required', 'string', 'max:255', 'regex:/^(?=.*\pL)[\pL\pN \-]+$/u'],
            'description' => ['nullable', 'string'],
            'from_month_type' => ['required', Rule::in(['Calendar', 'If Joining'])],
            'from_month' => ['nullable', Rule::in([
                'January','February','March','April','May','June',
                'July','August','September','October','November','December',
            ])],
            'calendar_year' => ['nullable', 'string', 'max:20'],
            'policy_explanation_mode' => ['nullable', Rule::in(['System', 'Custom'])],
            'policy_doc_path' => ['nullable', 'string', 'max:1024'],
            'status' => ['nullable', Rule::in(['Active', 'Inactive'])],
            'is_default' => ['nullable', 'boolean'],
        ], [
            'plan_name.regex' => 'Leave plan name must include at least one letter, and can only contain letters, numbers, spaces and hyphens.',
        ]);

        [$clientId, $branchId] = $this->resolveOwnership($user, $request);
        $this->assertUniquePlanName($clientId, $branchId, $data['plan_name'], null);

        $data['client_id'] = $clientId;
        $data['branch_id'] = $branchId;
        $data['created_by'] = $user->id;
        $data['status'] = $data['status'] ?? 'Active';
        $data['policy_explanation_mode'] = $data['policy_explanation_mode'] ?? 'System';
        $isDefault = (bool) ($data['is_default'] ?? false);
        $data['is_default'] = $isDefault;

        $plan = DB::transaction(function () use ($data, $isDefault, $clientId, $branchId) {
            if ($isDefault) {
                $this->clearDefaultForBranch($clientId, $branchId);
            }
            return LeavePlans::create($data);
        });

        // Bust the employee form-bundle cache so the new plan shows immediately.
        \App\Support\MasterBundleCache::bump();
        return response()->json(['data' => $plan], 201);
    }

    public function update(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        $this->assertPlanEditable($plan);

        $data = $request->validate([
            'plan_name' => ['sometimes', 'required', 'string', 'max:255', 'regex:/^(?=.*\pL)[\pL\pN \-]+$/u'],
            'description' => ['nullable', 'string'],
            'from_month_type' => ['sometimes', 'required', Rule::in(['Calendar', 'If Joining'])],
            'from_month' => ['nullable', Rule::in([
                'January','February','March','April','May','June',
                'July','August','September','October','November','December',
            ])],
            'calendar_year' => ['nullable', 'string', 'max:20'],
            'policy_explanation_mode' => ['nullable', Rule::in(['System', 'Custom'])],
            'policy_doc_path' => ['nullable', 'string', 'max:1024'],
            'status' => ['nullable', Rule::in(['Active', 'Inactive'])],
            'is_default' => ['nullable', 'boolean'],
        ], [
            'plan_name.regex' => 'Leave plan name must include at least one letter, and can only contain letters, numbers, spaces and hyphens.',
        ]);

        if (array_key_exists('plan_name', $data)) {
            $this->assertUniquePlanName($plan->client_id, $plan->branch_id, $data['plan_name'], $plan->id);
        }

        DB::transaction(function () use ($plan, $data) {
            if (array_key_exists('is_default', $data) && (bool) $data['is_default']) {
                $this->clearDefaultForBranch($plan->client_id, $plan->branch_id, exceptId: $plan->id);
            }
            $plan->fill($data)->save();
        });

        \App\Support\MasterBundleCache::bump();
        return response()->json(['data' => $plan->fresh()]);
    }

    public function destroy(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        if ($plan->is_default) {
            abort(422, 'Cannot delete the default leave plan. Set another plan as default first.');
        }

        $active = DB::table('leave_requests')
            ->where('leave_plan_id', $plan->id)
            ->whereIn('status', ['Pending', 'Approved'])
            ->count();
        if ($active > 0) {
            abort(422, "Cannot delete this plan — {$active} active (pending/approved) leave request(s) still reference it. Resolve or reassign them first.");
        }

        /* The plan and its two link tables go in ONE statement. It was a
           transaction of three deletes: five round trips (begin, three deletes,
           commit) for something a single statement does atomically, the
           database checking the foreign keys once all three are gone.
           The plan was removed through the model; should the model ever gain a
           deleting / deleted hook, the old step-by-step path below runs it. */
        $events = LeavePlans::getEventDispatcher();
        $hooked = fn (string $event) => $events
            && isset($events->getRawListeners()["eloquent.{$event}: " . LeavePlans::class]);

        if ($hooked('deleting') || $hooked('deleted')) {
            DB::transaction(function () use ($plan) {
                DB::table('leave_plan_employees')->where('leave_plan_id', $plan->id)->delete();
                DB::table('leave_plan_leave_types')->where('leave_plan_id', $plan->id)->delete();
                $plan->delete();
        \App\Support\MasterBundleCache::bump();
            });
        } else {
            DB::delete(
                'with e as (delete from leave_plan_employees where leave_plan_id = ?),
                      t as (delete from leave_plan_leave_types where leave_plan_id = ?)
                 delete from ' . $plan->getTable() . ' where id = ?',
                [$plan->id, $plan->id, $plan->id],
            );
        }

        return response()->json(['data' => ['deleted' => true]]);
    }

    public function clone(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $fast = $this->cloneInOneStatement($request, $user, $id);
        if ($fast !== null) return $fast;

        $source = $this->findPlanOrFail($user, $id);

        $newName = trim((string) $request->input('plan_name', $source->plan_name . ' (Copy)'));
        if ($newName === '') $newName = $source->plan_name . ' (Copy)';

        $clone = DB::transaction(function () use ($source, $newName, $user) {
            $copy = $source->replicate(['is_default']);
            $copy->plan_name = $newName;
            $copy->is_default = false;
            $copy->unlocked = true;
            $copy->created_by = $user->id;
            $copy->save();

            /* The plan's leave types are copied in one INSERT instead of one
               per type. Each copy is still built through the model, so its
               values are stored exactly as create() stored them (the config is
               encoded by the same cast) and any `saving` / `creating` listener
               still runs for it; only the write is collected. If the model
               ever gains a `created` / `saved` listener, they are saved one by
               one again. Same source rows, same order. */
            $events    = LeavePlanLeaveType::getEventDispatcher();
            $listening = fn (string $event) => $events
                && isset($events->getRawListeners()["eloquent.{$event}: " . LeavePlanLeaveType::class]);
            $collect   = !$listening('created') && !$listening('saved');
            $pending   = [];

            $rows = LeavePlanLeaveType::where('leave_plan_id', $source->id)->get();
            foreach ($rows as $row) {
                $attributes = [
                    'leave_plan_id' => $copy->id,
                    'leave_type_id' => $row->leave_type_id,
                    'config_json' => $row->config_json,
                    'quota_summary' => $row->quota_summary,
                    'eoy_summary' => $row->eoy_summary,
                    'is_setup' => $row->is_setup,
                ];
                if (!$collect) { LeavePlanLeaveType::create($attributes); continue; }

                $model  = new LeavePlanLeaveType($attributes);
                $halted = $events && ($events->until('eloquent.saving: ' . LeavePlanLeaveType::class, $model) === false
                    || $events->until('eloquent.creating: ' . LeavePlanLeaveType::class, $model) === false);
                if ($halted) continue;

                $values = $model->getAttributes();
                if ($model->usesTimestamps()) {
                    $stamp   = $model->fromDateTime($model->freshTimestamp());
                    $values += [$model->getUpdatedAtColumn() => $stamp, $model->getCreatedAtColumn() => $stamp];
                }
                $pending[] = $values;
            }
            if ($pending) LeavePlanLeaveType::query()->insert($pending);

            return $copy;
        });

        return response()->json(['data' => $clone], 201);
    }

    /**
     * clone() in three round trips instead of seven: the plan and its leave
     * types read together, then the copy and its types written by ONE insert
     * statement (atomic on its own, so no BEGIN / COMMIT). The rows written,
     * the model events and the reply are those of the path below it. Null when
     * that path must run: not PostgreSQL, a table prefix, or any listener
     * other than the wildcard ones on these two models' write events.
     */
    private function cloneInOneStatement(Request $request, $user, int $id)
    {
        if (DB::connection()->getDriverName() !== 'pgsql' || DB::connection()->getTablePrefix() !== '') return null;
        $events = LeavePlans::getEventDispatcher();
        if (!$events) return null;
        $raw = $events->getRawListeners();
        foreach ([LeavePlans::class, LeavePlanLeaveType::class] as $class) {
            foreach (['saving', 'creating', 'created', 'saved'] as $e) {
                if (isset($raw["eloquent.{$e}: {$class}"])) return null;
            }
        }

        $planQ = LeavePlans::query();
        $this->applyScope($planQ, $user, null);
        $read = \App\Support\FetchTogether::run([
            'plan'  => $planQ->where('id', $id)->limit(1),
            'types' => LeavePlanLeaveType::where('leave_plan_id', $id),
        ]);
        if (!$read['plan']) abort(404, 'Leave plan not found.');
        $source = \App\Support\FetchTogether::hydrate(LeavePlans::class, $read['plan'])->first();

        $newName = trim((string) $request->input('plan_name', $source->plan_name . ' (Copy)'));
        if ($newName === '') $newName = $source->plan_name . ' (Copy)';

        // The copy, built exactly as clone() builds it before save().
        $copy = $source->replicate(['is_default']);
        $copy->plan_name = $newName;
        $copy->is_default = false;
        $copy->unlocked = true;
        $copy->created_by = $user->id;
        if ($events->until('eloquent.saving: ' . LeavePlans::class, $copy) === false
            || $events->until('eloquent.creating: ' . LeavePlans::class, $copy) === false) {
            return null;
        }
        if ($copy->usesTimestamps()) $copy->updateTimestamps();
        $planValues = $copy->getAttributes();

        // Its leave types, built as clone() builds them (same casts, same timestamps).
        $typeRows = [];
        foreach (\App\Support\FetchTogether::hydrate(LeavePlanLeaveType::class, $read['types']) as $row) {
            $model = new LeavePlanLeaveType([
                'leave_plan_id' => 0,
                'leave_type_id' => $row->leave_type_id,
                'config_json' => $row->config_json,
                'quota_summary' => $row->quota_summary,
                'eoy_summary' => $row->eoy_summary,
                'is_setup' => $row->is_setup,
            ]);
            if ($events->until('eloquent.saving: ' . LeavePlanLeaveType::class, $model) === false
                || $events->until('eloquent.creating: ' . LeavePlanLeaveType::class, $model) === false) {
                continue;
            }
            $values = $model->getAttributes();
            unset($values['leave_plan_id']);
            if ($model->usesTimestamps()) {
                $stamp = $model->fromDateTime($model->freshTimestamp());
                $values += [$model->getUpdatedAtColumn() => $stamp, $model->getCreatedAtColumn() => $stamp];
            }
            $typeRows[] = $values;
        }

        $grammar = DB::connection()->getQueryGrammar();
        $wrapCols = fn (array $cols) => implode(', ', array_map([$grammar, 'wrap'], $cols));
        $bindings = array_values($planValues);
        $sql = 'with p as (insert into ' . $grammar->wrapTable($copy->getTable())
            . ' (' . $wrapCols(array_keys($planValues)) . ') values ('
            . implode(', ', array_fill(0, count($planValues), '?')) . ') returning ' . $grammar->wrap($copy->getKeyName()) . ')';
        if ($typeRows) {
            /* insert() writes every row with the columns of the first, sorted;
               the same here, plus the new plan's id. */
            $cols = array_keys($typeRows[0]);
            sort($cols);
            $tuples = [];
            foreach ($typeRows as $values) {
                $tuples[] = '(' . implode(', ', array_fill(0, count($cols), '?')) . ', (select ' . $grammar->wrap($copy->getKeyName()) . ' from p))';
                foreach ($cols as $c) $bindings[] = $values[$c] ?? null;
            }
            $sql .= ', t as (insert into ' . $grammar->wrapTable((new LeavePlanLeaveType)->getTable())
                . ' (' . $wrapCols($cols) . ', ' . $grammar->wrap('leave_plan_id') . ') values ' . implode(', ', $tuples) . ')';
        }
        $sql .= ' select ' . $grammar->wrap($copy->getKeyName()) . ' from p';

        $row = DB::selectFromWriteConnection($sql, $bindings)[0] ?? null;
        if (!$row) return null;

        $copy->setAttribute($copy->getKeyName(), (int) $row->{$copy->getKeyName()});
        $copy->exists = true;
        $copy->wasRecentlyCreated = true;
        $events->dispatch('eloquent.created: ' . LeavePlans::class, $copy);
        $events->dispatch('eloquent.saved: ' . LeavePlans::class, $copy);
        $copy->syncOriginal();

        return response()->json(['data' => $copy], 201);
    }

    public function makeDefault(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $fast = $this->makeDefaultInOneStatement($user, $id);
        if ($fast !== null) return $fast;

        $plan = $this->findPlanOrFail($user, $id);

        DB::transaction(function () use ($plan) {
            $this->clearDefaultForBranch($plan->client_id, $plan->branch_id, exceptId: $plan->id);
            $plan->is_default = true;
            $plan->save();
        });

        return response()->json(['data' => $plan->fresh()]);
    }

    /**
     * makeDefault() in one statement: find the plan in the user's scope, clear
     * the default of the other plans of its client and branch, mark this one
     * and read it back. It was a lookup, BEGIN, two UPDATEs, COMMIT and a
     * re-read: six round trips, now one. Same rows changed, same updated_at
     * rule (only rows whose value changes), same 404 and the same JSON.
     *
     * Null (the caller goes the original way) off pgsql, with a table prefix,
     * or when anything listens to the model's events.
     */
    private function makeDefaultInOneStatement($user, int $id)
    {
        if (DB::getDriverName() !== 'pgsql' || DB::getTablePrefix() !== '') return null;
        $events = LeavePlans::getEventDispatcher();
        if (!$events) return null;
        foreach (['retrieved', 'saving', 'updating', 'updated', 'saved'] as $e) {
            if ($events->hasListeners("eloquent.{$e}: " . LeavePlans::class)) return null;
        }

        $scoped = LeavePlans::query();
        $this->applyScope($scoped, $user, null);
        $scoped = $scoped->where('id', $id)->select(['id', 'client_id', 'branch_id'])->limit(1)->toBase();

        $now = (new LeavePlans)->freshTimestampString();
        $sql = 'with s as (' . $scoped->toSql() . '), '
            . 'c as (update "master_leave_plans" m set "is_default" = false, "updated_at" = ? from s'
            . ' where m."is_default" = true and m."client_id" is not distinct from s."client_id"'
            . ' and m."branch_id" is not distinct from s."branch_id" and m."id" <> s."id"), '
            . 'u as (update "master_leave_plans" m set "is_default" = true, "updated_at" = ? from s'
            . ' where m."id" = s."id" and m."is_default" is distinct from true returning m.*) '
            . 'select * from u union all select m.* from "master_leave_plans" m join s on m."id" = s."id"'
            . ' where not exists (select 1 from u)';
        $rows = DB::selectFromWriteConnection($sql, [...$scoped->getBindings(), $now, $now]);
        if (!$rows) abort(404, 'Leave plan not found.');

        return response()->json(['data' => LeavePlans::hydrate([(array) $rows[0]])->first()]);
    }

    public function assignTypes(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        $this->assertPlanEditable($plan);

        $data = $request->validate([
            'leave_type_ids' => ['required', 'array'],
            'leave_type_ids.*' => ['integer', 'exists:master_leave_types,id'],
            'mode' => ['nullable', Rule::in(['replace', 'append'])],
        ]);
        $mode = $data['mode'] ?? 'replace';
        $newIds = array_values(array_unique(array_map('intval', $data['leave_type_ids'])));

        DB::transaction(function () use ($plan, $newIds, $mode) {
            $existingIds = LeavePlanLeaveType::where('leave_plan_id', $plan->id)
                ->pluck('leave_type_id')->map(fn($v) => (int)$v)->all();

            $toAdd = array_diff($newIds, $existingIds);
            foreach ($toAdd as $typeId) {
                LeavePlanLeaveType::create([
                    'leave_plan_id' => $plan->id,
                    'leave_type_id' => $typeId,
                    'config_json' => null,
                    'is_setup' => false,
                ]);
            }

            if ($mode === 'replace') {
                $toRemove = array_diff($existingIds, $newIds);
                if (!empty($toRemove)) {
                    LeavePlanLeaveType::where('leave_plan_id', $plan->id)
                        ->whereIn('leave_type_id', $toRemove)
                        ->delete();
                }
            }
        });

        $plan->load('leaveTypes');
        return response()->json(['data' => $plan]);
    }

    public function removeType(Request $request, int $id, int $typeId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        $this->assertPlanEditable($plan);

        LeavePlanLeaveType::where('leave_plan_id', $plan->id)
            ->where('leave_type_id', $typeId)
            ->delete();

        return response()->json(['data' => ['removed' => true]]);
    }

    public function saveTypeConfig(Request $request, int $id, int $typeId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);
        $this->assertPlanEditable($plan);

        $data = $request->validate([
            'config' => ['required', 'array'],
            'config.accrual.yearlyQuota'      => ['nullable', 'numeric', 'min:0', 'max:365'],
            'config.accrual.attendanceDaysWorked' => ['exclude_unless:config.accrual.mode,attendance', 'nullable', 'numeric', 'min:0', 'max:31'],
            'config.accrual.employeeOverdraft.days' => ['nullable', 'numeric', 'min:0', 'max:365'],
            'config.yearEnd.carryForwardCap'  => ['nullable', 'numeric', 'min:0', 'max:365'],
            'quota_summary' => ['nullable', 'string', 'max:255'],
            'eoy_summary' => ['nullable', 'string', 'max:255'],
            'finalize' => ['sometimes', 'boolean'],
        ], [
            'config.accrual.yearlyQuota.min'     => 'Yearly leave quota cannot be negative.',
            'config.accrual.yearlyQuota.max'     => 'Yearly leave quota cannot exceed 365 days.',
            'config.accrual.yearlyQuota.numeric' => 'Yearly leave quota must be a number.',
            'config.accrual.attendanceDaysWorked.min'     => 'Days worked in a month cannot be negative.',
            'config.accrual.attendanceDaysWorked.max'     => 'Days worked in a month cannot exceed 31.',
            'config.accrual.attendanceDaysWorked.numeric' => 'Days worked in a month must be a number.',
            'config.accrual.employeeOverdraft.days.min'     => 'Extra leave cannot be negative.',
            'config.accrual.employeeOverdraft.days.max'     => 'Extra leave cannot exceed 365 days.',
            'config.accrual.employeeOverdraft.days.numeric' => 'Extra leave must be a number.',
            'config.yearEnd.carryForwardCap.min' => 'Carry-forward cap cannot be negative.',
            'config.yearEnd.carryForwardCap.max' => 'Carry-forward cap cannot exceed 365 days.',
        ]);

        $row = LeavePlanLeaveType::where('leave_plan_id', $plan->id)
            ->where('leave_type_id', $typeId)
            ->first();
        if (!$row) {
            abort(404, 'Leave type is not assigned to this plan.');
        }

        $row->config_json = $request->input('config');
        $row->quota_summary = $data['quota_summary'] ?? $row->quota_summary;
        $row->eoy_summary = $data['eoy_summary'] ?? $row->eoy_summary;
        if ($request->boolean('finalize', true)) {
            $row->is_setup = true;
        }
        $row->save();

        if ($plan->unlocked && $this->isPlanSetupComplete($plan->id)) {
            $plan->unlocked = false;
            $plan->save();
        }

        return response()->json(['data' => $row]);
    }

    public function assignEmployees(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);

        $data = $request->validate([
            'employee_ids' => ['required', 'array'],
            'employee_ids.*' => ['integer', 'exists:employees,id'],
        ]);
        $ids = array_values(array_unique(array_map('intval', $data['employee_ids'])));

        $allowed = Employee::whereIn('id', $ids)
            ->where('client_id', $plan->client_id)
            ->when($plan->branch_id !== null, function ($q) use ($plan) {
                $q->where(function ($w) use ($plan) {
                    $w->where('branch_id', $plan->branch_id)
                      ->orWhereNull('branch_id');
                });
            })
            ->pluck('id')->map(fn($v) => (int)$v)->all();

        if (count($allowed) !== count($ids)) {
            $missing = array_diff($ids, $allowed);
            abort(422, 'Some employees do not belong to this plan\'s tenant scope: ' . implode(',', $missing));
        }

        DB::transaction(function () use ($plan, $allowed, $user) {
            foreach ($allowed as $empId) {
                DB::table('leave_plan_employees')->updateOrInsert(
                    ['employee_id' => $empId],
                    [
                        'leave_plan_id' => $plan->id,
                        'assigned_at' => now(),
                        'assigned_by' => $user->id,
                        'updated_at' => now(),
                        'created_at' => now(),
                    ]
                );
            }
        });

        return response()->json(['data' => ['assigned' => count($allowed)]]);
    }

    public function employeeBalances(Request $request, int $employeeId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $employee = Employee::with(['department:id,name'])->find($employeeId);
        if (!$employee) abort(404, 'Employee not found.');

        if ($user->user_type !== 'super_admin'
            && (int) $employee->client_id !== (int) $user->client_id) {
            abort(403, 'You do not have access to this employee.');
        }

        $planId = DB::table('leave_plan_employees')
            ->where('employee_id', $employeeId)
            ->value('leave_plan_id');
        if (!$planId && is_numeric($employee->leave_plan)) {
            $planId = (int) $employee->leave_plan;
        }
        $planRow = $planId
            ? DB::table('master_leave_plans')
                ->where('id', $planId)
                ->select('id', 'plan_name', 'from_month', 'calendar_year')
                ->first()
            : null;

        if (!$planRow) {
            return response()->json([
                'data' => [
                    'employee' => [
                        'id' => $employee->id,
                        'name' => trim(($employee->display_name ?? '') ?: trim(($employee->first_name ?? '') . ' ' . ($employee->last_name ?? ''))),
                        'plan_id' => null,
                        'plan_name' => null,
                    ],
                    'types' => [],
                ],
            ]);
        }

        $planTypeRows = DB::table('leave_plan_leave_types as lplt')
            ->join('master_leave_types as lt', 'lt.id', '=', 'lplt.leave_type_id')
            ->where('lplt.leave_plan_id', $planRow->id)
            ->select(
                'lplt.leave_type_id',
                'lplt.config_json',
                'lplt.quota_summary',
                'lt.name as type_name',
                'lt.short_code',
                'lt.type as category',
                'lt.paid_unpaid'
            )->get();

        // Balances are per calendar year (quota resets each Jan). Default to the
        // current year; a ?year= selector lets the UI view any year's balance.
        $year = \App\Support\LeaveYear::sanitize($request->input('year', \App\Support\LeaveYear::current()));

        $requestsByType = LeaveRequest::query()
            ->where('employee_id', $employeeId)
            ->whereIn('leave_type_id', $planTypeRows->pluck('leave_type_id'))
            ->whereYear('from_date', $year)
            ->orderBy('from_date')
            ->get(['id', 'leave_type_id', 'from_date', 'to_date', 'days', 'status'])
            ->groupBy('leave_type_id');

        $types = $planTypeRows->map(function ($row) use ($requestsByType, $planRow, $year, $employeeId) {
            $cfg = $row->config_json ? json_decode($row->config_json, true) : null;
            $accrual = $cfg['accrual'] ?? null;
            $unlimited = \App\Support\LeaveCarry::isUnlimitedYear((array) ($accrual ?? []), $year);
            $quota = \App\Support\LeaveCarry::quotaForYear((array) ($accrual ?? []), $year);
            $overdraft = $accrual['employeeOverdraft'] ?? null;
            $extra = (!$unlimited && ($overdraft['enabled'] ?? false))
                ? (float) ($overdraft['days'] ?? 0)
                : 0.0;
            $reqs = $requestsByType[$row->leave_type_id] ?? collect();

            // Year-end rule: carry the previous years' leftover into this year's opening.
            $yearEnd   = $cfg['yearEnd'] ?? [];
            $carryIn   = (!$unlimited && $quota > 0)
                ? \App\Support\LeaveCarry::openingFor(
                    $employeeId, (int) $row->leave_type_id, $year,
                    (string) ($yearEnd['carryForward'] ?? 'reset'),
                    (float) ($yearEnd['carryForwardCap'] ?? 0),
                    (array) ($accrual ?? []),
                )
                : 0.0;

            $transactions = [];
            $balance = 0.0;
            if (!$unlimited && $quota > 0) {
                $yearStart = self::planYearStart($planRow->from_month, $planRow->calendar_year);
                if ($carryIn > 0) {
                    $balance += $carryIn;
                    $transactions[] = [
                        'date' => $yearStart->format('d M Y'),
                        'change' => "+ " . rtrim(rtrim(number_format($carryIn, 2), '0'), '.'),
                        'balance' => round($balance, 2),
                        'reason' => 'Carried forward from the previous year.',
                        'kind' => 'accrual',
                    ];
                }
                $balance += $quota;
                $transactions[] = [
                    'date' => $yearStart->format('d M Y'),
                    'change' => "+ " . rtrim(rtrim(number_format($quota, 2), '0'), '.'),
                    'balance' => round($balance, 2),
                    'reason' => 'Annual leave quota granted for the year.',
                    'kind' => 'accrual',
                ];
                if ($extra > 0) {
                    $balance += $extra;
                    $transactions[] = [
                        'date' => $yearStart->format('d M Y'),
                        'change' => "+ " . rtrim(rtrim(number_format($extra, 2), '0'), '.'),
                        'balance' => round($balance, 2),
                        'reason' => 'Extra leave allowance.',
                        'kind' => 'accrual',
                    ];
                }
            }

            $used = 0.0;
            foreach ($reqs as $r) {
                if ($r->status === 'Approved') {
                    $days = (float) $r->days;
                    $used += $days;
                    $balance = max(0, $balance - $days);
                    $transactions[] = [
                        'date' => optional($r->from_date)->format('d M Y') ?? '',
                        'change' => "- " . rtrim(rtrim(number_format($days, 2), '0'), '.'),
                        'balance' => round($balance, 2),
                        'reason' => 'Leave taken (' . optional($r->from_date)->format('d M') . ' – ' . optional($r->to_date)->format('d M') . ')',
                        'kind' => 'approved',
                    ];
                }
            }
            $used      = round($used, 2);
            $available = $unlimited ? null : round(max(0, ($quota + $extra + $carryIn) - $used), 2);

            // Pending (awaiting approval) days consume balance server-side too, so
            // the apply form must net them out — otherwise a type already spoken
            // for by an in-progress request still reads as free.
            $pending = round((float) $reqs->where('status', 'Pending')->sum('days'), 2);

            // Years this type is actually set up for (per-year quota + per-year
            // unlimited), always including the current year. The apply form limits
            // the date picker to these — a future year is applicable only once a
            // row for it exists in the Yearly Quota table.
            $acc = (array) ($accrual ?? []);
            $configYears = [];
            foreach (array_merge(
                is_array($acc['quotaByYear'] ?? null) ? array_keys($acc['quotaByYear']) : [],
                is_array($acc['unlimitedYears'] ?? null) ? $acc['unlimitedYears'] : [],
            ) as $y) {
                $y = (int) $y;
                if ($y >= 2000 && $y <= 2100) $configYears[] = $y;
            }
            $configYears[] = \App\Support\LeaveYear::current();
            $configYears = array_values(array_unique($configYears));
            sort($configYears);

            return [
                'leave_type_id' => (int) $row->leave_type_id,
                'name' => $row->type_name,
                'short_code' => $row->short_code,
                'category' => $row->category,
                'paid_unpaid' => $row->paid_unpaid,
                'quota' => $quota,
                'accrued' => $unlimited ? null : round($quota, 2),
                'extra' => $extra,
                'carried_in' => round($carryIn, 2),
                'used' => $used,
                'pending' => $pending,
                'available' => $available,
                'unlimited' => $unlimited,
                'allow_half_day' => (bool) ($cfg['leaveApp']['allowHalfDay'] ?? false),
                'config_years' => $configYears,
                'transactions' => $transactions,
            ];
        })->values();

        // Years the selector can offer: every year this employee has leave in,
        // plus the current year, newest first.
        $years = LeaveRequest::query()
            ->where('employee_id', $employeeId)
            ->whereIn('leave_type_id', $planTypeRows->pluck('leave_type_id'))
            ->selectRaw('DISTINCT EXTRACT(YEAR FROM from_date)::int AS y')
            ->pluck('y')->map(fn ($v) => (int) $v)->all();
        $years = array_values(array_unique(array_merge($years, [$year, \App\Support\LeaveYear::current()])));
        rsort($years);

        return response()->json([
            'data' => [
                'employee' => [
                    'id' => $employee->id,
                    'name' => trim(($employee->display_name ?? '') ?: trim(($employee->first_name ?? '') . ' ' . ($employee->last_name ?? ''))),
                    'department' => $employee->department?->name,
                    'plan_id' => (int) $planRow->id,
                    'plan_name' => $planRow->plan_name,
                ],
                'year' => $year,
                'years' => $years,
                'types' => $types,
            ],
        ]);
    }

    public function removeEmployee(Request $request, int $id, int $employeeId)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $plan = $this->findPlanOrFail($user, $id);

        DB::table('leave_plan_employees')
            ->where('leave_plan_id', $plan->id)
            ->where('employee_id', $employeeId)
            ->delete();

        return response()->json(['data' => ['removed' => true]]);
    }

    public static function planYearStart(?string $fromMonth, $calendarYear): \Illuminate\Support\Carbon
    {
        $startMonth = 1;
        if ($fromMonth) {
            try {
                $startMonth = \Illuminate\Support\Carbon::parse('01 ' . substr($fromMonth, 0, 3) . ' 2000')->month;
            } catch (\Throwable $e) {
                $startMonth = 1;
            }
        }
        $year = is_numeric($calendarYear) ? (int) $calendarYear : \Illuminate\Support\Carbon::now()->year;
        return \Illuminate\Support\Carbon::create($year, $startMonth, 1)->startOfDay();
    }

    public static function accrualEvents(array $accrual, ?string $fromMonth, $calendarYear, ?\Illuminate\Support\Carbon $asOf = null): array
    {
        $quota = (float) ($accrual['yearlyQuota'] ?? 0);
        if ($quota <= 0) return [];

        $asOf = $asOf ?: \Illuminate\Support\Carbon::now();

        $startMonth = 1;
        if ($fromMonth) {
            try {
                $startMonth = \Illuminate\Support\Carbon::parse('01 ' . substr($fromMonth, 0, 3) . ' 2000')->month;
            } catch (\Throwable $e) {
                $startMonth = 1;
            }
        }
        $year = is_numeric($calendarYear) ? (int) $calendarYear : $asOf->year;
        $yearStart = \Illuminate\Support\Carbon::create($year, $startMonth, 1)->startOfDay();
        if ($asOf->lt($yearStart)) return [];

        $mode = $accrual['mode'] ?? 'periodic';
        if ($mode !== 'periodic') {
            return [['date' => $yearStart, 'amount' => round($quota, 2)]];
        }

        $periodsPerYear = match ($accrual['frequency'] ?? 'monthly') {
            'monthly'     => 12,
            'quarterly'   => 4,
            'half_yearly' => 2,
            'yearly'      => 1,
            default       => 12,
        };
        $monthsPerPeriod = intdiv(12, $periodsPerYear);
        $rate = $quota / $periodsPerYear;
        $dayOfMonth = max(1, (int) ($accrual['dayOfMonth'] ?? 1));

        $events = [];
        $running = 0.0;
        for ($p = 0; $p < $periodsPerYear; $p++) {
            $d = $yearStart->copy()->addMonths($p * $monthsPerPeriod);
            $d->day = min($dayOfMonth, $d->daysInMonth);
            if ($d->gt($asOf)) break;
            $amount = min($rate, $quota - $running);
            if ($amount <= 0) break;
            $events[] = ['date' => $d->copy(), 'amount' => round($amount, 2)];
            $running += $amount;
        }
        return $events;
    }

    public static function accruedToDate(array $accrual, ?string $fromMonth, $calendarYear, ?\Illuminate\Support\Carbon $asOf = null): float
    {
        $sum = 0.0;
        foreach (self::accrualEvents($accrual, $fromMonth, $calendarYear, $asOf) as $e) {
            $sum += $e['amount'];
        }
        return round($sum, 2);
    }

    public function leaveBalances(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $branchFilter = $request->integer('branch_id') ?: null;
        // Roster balances are per calendar year; default current, ?year= to switch.
        $rosterYear = \App\Support\LeaveYear::sanitize($request->input('year', \App\Support\LeaveYear::current()));

        /* Two round trips instead of six.
         *
         * The plans, the page of employees, its count and the dropdowns' pairs
         * do not depend on one another once the plans' scope is a subquery
         * rather than a list of ids read first: they go together. The leave
         * types of those plans and the leave used by the page's employees
         * need what that read returned, and go together after it, as the
         * same queries as before. Same rows, same order, same answer. */
        $planQ = LeavePlans::query();
        $this->applyScope($planQ, $user, $branchFilter);
        $planIdsSub = (clone $planQ)->select('id');

        $empQ = Employee::query()
            ->select([
                'employees.id', 'employees.emp_code', 'employees.first_name', 'employees.last_name',
                'employees.display_name', 'employees.location', 'employees.department_id',
                'employees.designation_id', 'employees.client_id', 'employees.branch_id',
                'lpe.leave_plan_id',
                // Joined, not eager-loaded: two names per row did not justify
                // two more round trips to a remote database.
                'dept.name as department_name',
                'desig.name as designation_name',
            ])
            ->join('leave_plan_employees as lpe', 'lpe.employee_id', '=', 'employees.id')
            ->leftJoin('master_departments as dept', 'dept.id', '=', 'employees.department_id')
            ->leftJoin('master_designations as desig', 'desig.id', '=', 'employees.designation_id')
            ->whereIn('lpe.leave_plan_id', $planIdsSub)
            ->whereRaw('(employees.status IS NULL OR LOWER(employees.status) NOT IN (?, ?, ?, ?))', ['inactive', 'resigned', 'terminated', 'exited']);

        if ($departmentId = $request->integer('department_id')) {
            $empQ->where('employees.department_id', $departmentId);
        }
        /* By NAME as well as id: the roster's dropdown is built from the
           distinct names below, so that is what the client can send back. It
           filtered on the client before, which only worked because the whole
           roster was in the browser. */
        if ($departmentName = trim((string) $request->input('department', ''))) {
            if ($departmentName !== '' && $departmentName !== 'All') {
                $empQ->where('dept.name', $departmentName);
            }
        }
        if ($location = trim((string) $request->input('location', ''))) {
            if ($location !== '') $empQ->where('employees.location', $location);
        }
        if ($search = trim((string) $request->input('search', ''))) {
            if ($search !== '') {
                $like = '%' . $search . '%';
                $empQ->where(function ($w) use ($like) {
                    $w->where('employees.first_name', 'ilike', $like)
                      ->orWhere('employees.last_name', 'ilike', $like)
                      ->orWhere('employees.display_name', 'ilike', $like)
                      ->orWhere('employees.emp_code', 'ilike', $like);
                });
            }
        }

        /* One page, not the whole roster.
         *
         * The grid shows ten rows, and this returned every employee assigned
         * to any plan — each one's balances computed and serialised — so a
         * client with a few hundred staff paid for all of them on every open,
         * every year change, every refresh and every search keystroke. Paging
         * here is what the other leave tabs already do. (#173 / #184-186)
         *
         * per_page=0 keeps the old whole-roster answer, for any caller that
         * genuinely wants it (an export) and so a client that has not been
         * rebuilt yet does not silently lose rows. */
        $empQ->orderBy('employees.id');
        $perPage = $request->has('per_page') ? (int) $request->integer('per_page') : 0;

        $first = ['plans' => (clone $planQ)->select(['id', 'plan_name', 'from_month', 'calendar_year'])];
        if ($perPage > 0) {
            $perPage = min($perPage, 200);
            $page    = max(1, (int) $request->integer('page'));
            // What getCountForPagination() asks: the same filters, counted.
            $first['count'] = (clone $empQ)->reorder()->toBase()
                ->cloneWithout(['columns', 'orders', 'limit', 'offset'])
                ->cloneWithoutBindings(['select', 'order'])
                ->selectRaw('count(*) as aggregate');
            $first['employees'] = (clone $empQ)->forPage($page, $perPage);
        } else {
            $first['employees'] = clone $empQ;
        }
        /* ONE distinct read for both dropdowns.
         *
         * They were built by loading the whole assigned roster a SECOND time
         * — every Employee model hydrated, plus its department relation —
         * only to collect distinct names and throw the rows away. The pair is
         * selected distinct in the database instead: at most one row per
         * department-and-location combination, split in PHP. (#173 / #184-186) */
        $first['pairs'] = Employee::query()
            ->select(['d.name as department_name', 'employees.location'])
            ->join('leave_plan_employees as lpe2', 'lpe2.employee_id', '=', 'employees.id')
            ->leftJoin('master_departments as d', 'd.id', '=', 'employees.department_id')
            ->whereIn('lpe2.leave_plan_id', $planIdsSub)
            ->whereRaw('(employees.status IS NULL OR LOWER(employees.status) NOT IN (?, ?, ?, ?))', ['inactive', 'resigned', 'terminated', 'exited'])
            ->distinct();
        $read = \App\Support\FetchTogether::run($first);

        $plans     = collect($read['plans'])->map(fn ($r) => (object) $r);
        $planIds   = $plans->pluck('id')->all();
        $planNames = $plans->pluck('plan_name', 'id')->all();
        $employees = \App\Support\FetchTogether::hydrate(Employee::class, $read['employees']);
        $totalEmployees = $perPage > 0 ? (int) ($read['count'][0]['aggregate'] ?? 0) : null;
        $pairs = empty($planIds) ? collect() : collect($read['pairs'])->map(fn ($r) => (object) $r);

        $empIds = $employees->pluck('id')->all();
        $second = [];
        if (!empty($planIds)) {
            $second['types'] = DB::table('leave_plan_leave_types as lplt')
                ->join('master_leave_types as lt', 'lt.id', '=', 'lplt.leave_type_id')
                ->whereIn('lplt.leave_plan_id', $planIds)
                ->select(
                    'lplt.leave_plan_id',
                    'lplt.leave_type_id',
                    // As text, as PDO hands a json column over; decoded below as before.
                    DB::raw('lplt.config_json::text as config_json'),
                    'lplt.quota_summary',
                    'lt.name as type_name',
                    'lt.short_code',
                    'lt.type as category',
                    'lt.paid_unpaid'
                );
        }
        if (!empty($empIds)) {
            $second['used'] = DB::table('leave_requests')
                ->whereIn('employee_id', $empIds)
                ->where('status', 'Approved')
                ->whereYear('from_date', $rosterYear)
                ->groupBy('employee_id', 'leave_type_id')
                ->select('employee_id', 'leave_type_id', DB::raw('SUM(days) as used_days'));
        }
        $read2 = $second ? \App\Support\FetchTogether::run($second) : [];
        $planTypeRows = collect($read2['types'] ?? [])->map(fn ($r) => (object) $r);

        $columns = $planTypeRows
            ->unique('leave_type_id')
            ->sortBy('type_name')
            ->values()
            ->map(fn($r) => [
                'leave_type_id' => (int) $r->leave_type_id,
                'name' => $r->type_name,
                'short_code' => $r->short_code,
                'category' => $r->category,
                'paid_unpaid' => $r->paid_unpaid,
            ])->all();

        $quotaByPlanType = [];
        foreach ($planTypeRows as $row) {
            $cfg = $row->config_json ? json_decode($row->config_json, true) : null;
            $accrual = $cfg['accrual'] ?? null;
            $unlimited = \App\Support\LeaveCarry::isUnlimitedYear((array) ($accrual ?? []), $rosterYear);
            $quota = \App\Support\LeaveCarry::quotaForYear((array) ($accrual ?? []), $rosterYear);
            $overdraft = $accrual['employeeOverdraft'] ?? null;
            $extra = (!$unlimited && ($overdraft['enabled'] ?? false))
                ? (float) ($overdraft['days'] ?? 0)
                : 0.0;
            $quotaByPlanType[$row->leave_plan_id][$row->leave_type_id] = [
                'quota' => $quota,
                'accrued' => $quota,
                'extra' => $extra,
                'unlimited' => $unlimited,
            ];
        }

        $usedByEmpType = [];
        foreach ($read2['used'] ?? [] as $r) {
            $usedByEmpType[(int) $r['employee_id']][(int) $r['leave_type_id']] = (float) $r['used_days'];
        }

        $rows = $employees->map(function ($e) use ($columns, $quotaByPlanType, $planNames, $usedByEmpType) {
            $planId = (int) $e->leave_plan_id;
            $planQuotas = $quotaByPlanType[$planId] ?? [];
            $empUsed = $usedByEmpType[$e->id] ?? [];
            $balances = [];
            foreach ($columns as $col) {
                $entry = $planQuotas[$col['leave_type_id']] ?? null;
                if (!$entry) {
                    $balances[] = [
                        'leave_type_id' => $col['leave_type_id'],
                        'applies' => false,
                        'unlimited' => false,
                        'quota' => 0,
                        'used' => 0,
                        'available' => 0,
                    ];
                    continue;
                }
                $used = round((float) ($empUsed[$col['leave_type_id']] ?? 0), 2);
                $balances[] = [
                    'leave_type_id' => $col['leave_type_id'],
                    'applies' => true,
                    'unlimited' => $entry['unlimited'],
                    'quota' => $entry['quota'],
                    'used' => $used,
                    'available' => $entry['unlimited'] ? null : round(max(0, ($entry['quota'] + ($entry['extra'] ?? 0)) - $used), 2),
                ];
            }

            $fullName = trim($e->display_name ?: trim(($e->first_name ?? '') . ' ' . ($e->last_name ?? '')));
            return [
                'id' => $e->id,
                'emp_code' => $e->emp_code,
                'name' => $fullName,
                'department' => $e->department_name,
                'designation' => $e->designation_name,
                'location' => $e->location,
                'plan_id' => $planId,
                'plan_name' => $planNames[$planId] ?? null,
                'balances' => $balances,
            ];
        });

        $departments = $pairs->pluck('department_name')->filter()->unique()->sort()->values()->all();
        $locations   = $pairs->pluck('location')->filter()->unique()->sort()->values()->all();

        return response()->json([
            'data' => [
                'year' => $rosterYear,
                'columns' => $columns,
                'employees' => $rows,
                // Null when the caller asked for everything, so the client can
                // tell "no paging" from "one page that happens to be all of it".
                'total' => $totalEmployees,
                'filters' => [
                    'departments' => $departments,
                    'locations' => $locations,
                ],
            ],
        ]);
    }

    private function findPlanOrFail($user, int $id): LeavePlans
    {
        $q = LeavePlans::query();
        $this->applyScope($q, $user, null);
        $plan = $q->where('id', $id)->first();
        if (!$plan) abort(404, 'Leave plan not found.');
        return $plan;
    }

    private function isPlanSetupComplete(int $planId): bool
    {
        $stat = DB::table('leave_plan_leave_types')
            ->where('leave_plan_id', $planId)
            ->selectRaw('COUNT(*) as total, SUM(CASE WHEN is_setup THEN 1 ELSE 0 END) as configured')
            ->first();
        $total = (int) ($stat->total ?? 0);
        $configured = (int) ($stat->configured ?? 0);
        return $total > 0 && $configured === $total;
    }

    /**
     * A configured plan is no longer frozen.
     *
     * The lock only ever caught a plan nobody was mapped to, because a live
     * plan has to stay editable for per-year quota (add next year, set a future
     * quota). So the plan in use could be changed while the unused one had to
     * be cloned first — protection exactly where there was nothing to protect.
     * What guards real balances is the per-year rule the UI already applies:
     * current, past and raised rows are frozen, only future years change.
     */
    private function assertPlanEditable(LeavePlans $plan): void
    {
        // Intentionally no-op; kept so the call sites still read as a guard
        // point if a narrower rule (e.g. leave already taken) is added later.
    }

    private function clearDefaultForBranch(?int $clientId, ?int $branchId, ?int $exceptId = null): void
    {
        $q = LeavePlans::query()->where('is_default', true);
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        if ($exceptId !== null) $q->where('id', '!=', $exceptId);
        $q->update(['is_default' => false]);
    }

    private function assertUniquePlanName(?int $clientId, ?int $branchId, string $name, ?int $exceptId): void
    {
        $exists = LeavePlans::query()
            ->where(fn ($q) => $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId))
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->when($exceptId, fn ($q) => $q->where('id', '!=', $exceptId))
            ->whereRaw('LOWER(plan_name) = LOWER(?)', [trim($name)])
            ->exists();
        if ($exists) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'plan_name' => ['A leave plan with this name already exists.'],
            ]);
        }
    }

    private function resolveOwnership($user, Request $request): array
    {
        if ($user->user_type === 'super_admin') {
            $clientId = $request->integer('client_id') ?: null;
            $branchId = $request->integer('branch_id') ?: null;
            return [$clientId, $branchId];
        }
        $clientId = $user->client_id;
        $branchId = $user->branch_id;
        return [$clientId, $branchId];
    }

    private function applyScope($q, $user, ?int $branchFilter = null): void
    {
        if (!$user) return;
        if ($user->user_type === 'super_admin') {
            if ($branchFilter !== null) $q->where('branch_id', $branchFilter);
            return;
        }

        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $clientId = $user->client_id;
            $q->where(function ($w) use ($clientId) {
                $w->whereNull('client_id')->orWhere('client_id', $clientId);
            });
            $this->applySwitcherBranchFilter($q, $user, $branchFilter);
            return;
        }

        if (in_array($user->user_type, ['branch_user', 'employee'], true)) {
            $clientId = $user->client_id;
            $branchId = $user->branch_id;

            $q->where(function ($w) use ($clientId, $branchId) {
                $w->whereNull('client_id')
                  ->orWhere(function ($ww) use ($clientId, $branchId) {
                      $ww->where('client_id', $clientId)
                         ->where(function ($wb) use ($branchId) {
                             $wb->whereNull('branch_id')
                                ->orWhere('branch_id', $branchId);
                         });
                  });
            });
            return;
        }

        $q->whereRaw('1 = 0');
    }

    private function applySwitcherBranchFilter($q, $user, ?int $branchFilter): void
    {
        if ($branchFilter === null) return;
        $belongsToClient = Branch::where('id', $branchFilter)
            ->where('client_id', $user->client_id)
            ->exists();
        if (!$belongsToClient) return;
        $q->where('branch_id', $branchFilter);
    }
}
