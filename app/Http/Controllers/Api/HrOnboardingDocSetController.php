<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\HrDocumentSignature;
use App\Models\HrOnboardingDocSelection;
use App\Models\HrOnboardingDocsetLock;
use App\Support\HrTemplateMatch;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class HrOnboardingDocSetController extends Controller
{
    private function employeeFor(Request $request, int $employeeId): Employee
    {
        $user = $request->user();
        if (!$user) abort(401);
        /* Finalising, re-opening and saving a set each answer with show(), which
           asked for this employee and worked out the matching templates a second
           time in the same request. Neither changes while a set is saved, so
           both are read once; RequestMemo is cleared by the request middleware. */
        $emp = \App\Support\RequestMemo::once(
            "docset:employee:{$employeeId}",
            fn () => $this->readAhead($employeeId, $this->kindOf($request)),
        );
        if ($user->user_type !== 'super_admin' && (int) $emp->client_id !== (int) $user->client_id) {
            abort(404);
        }
        return $emp;
    }

    private function runsByTemplate(int $employeeId): array
    {
        $byTpl = [];
        foreach ($this->runRows($employeeId) as $r) {
            if ($r['template_id'] !== null) $byTpl[(int) $r['template_id']] = $r['status'];
        }
        return $byTpl;
    }

    /**
     * Everything these screens read that depends only on the employee, in ONE
     * round trip: the employee with department and designation, the department
     * chain and trigger points the template match walks, the set's lock and
     * selection, the employee's signature runs, and whether the exit is complete.
     * They were read one after another (eight to ten queries per request). Each
     * value is kept for the request and the code below reads it where it used to
     * query; anything not found here is read the usual way.
     */
    private function readAhead(int $employeeId, string $kind): Employee
    {
        $empQ = Employee::query()->whereKey($employeeId);
        $rows = \App\Support\FetchTogether::run([
            'emp'       => Employee::query()->whereKey($employeeId),
            'dept'      => (new \App\Models\Masters\Departments())->newQuery()->whereIn('id', (clone $empQ)->select('department_id')),
            'desig'     => (new \App\Models\Masters\Designations())->newQuery()->whereIn('id', (clone $empQ)->select('designation_id')),
            'chain'     => HrTemplateMatch::departmentChainQuery($employeeId),
            'trigger'   => HrTemplateMatch::triggerIdsQuery($kind),
            'lock'      => HrOnboardingDocsetLock::where('employee_id', $employeeId)->where('kind', $kind)->limit(1),
            'selection' => HrOnboardingDocSelection::where('employee_id', $employeeId)->where('kind', $kind)->select('template_id'),
            'runs'      => HrDocumentSignature::where('employee_id', $employeeId)->orderBy('id')->select(['id', 'template_id', 'status', 'code']),
            'sealed'    => DB::table('employee_exits')->where('employee_id', $employeeId)->whereNotNull('completed_at')->selectRaw('1 as sealed_one')->limit(1),
        ]);

        if (!$rows['emp']) {
            throw (new \Illuminate\Database\Eloquent\ModelNotFoundException())->setModel(Employee::class, $employeeId);
        }
        $one = fn (string $class, array $set) => $set ? \App\Support\FetchTogether::hydrate($class, [self::pdoTimes($set[0])])->first() : null;

        $emp = $one(Employee::class, $rows['emp']);
        $emp->setRelation('department', $emp->department_id !== null ? $one(\App\Models\Masters\Departments::class, $rows['dept']) : null);
        $emp->setRelation('designation', $emp->designation_id !== null ? $one(\App\Models\Masters\Designations::class, $rows['desig']) : null);
        HrTemplateMatch::primeDepartmentChain($rows['chain'], $emp->department_id !== null ? (int) $emp->department_id : null);
        HrTemplateMatch::primeTriggerIds($kind, $rows['trigger']);

        \App\Support\RequestMemo::put("docset:lock:{$employeeId}:{$kind}", $one(HrOnboardingDocsetLock::class, $rows['lock']));
        \App\Support\RequestMemo::put("docset:selection:{$employeeId}:{$kind}", array_map(fn ($r) => (int) $r['template_id'], $rows['selection']));
        \App\Support\RequestMemo::put("docset:runs:{$employeeId}", $rows['runs']);
        \App\Support\RequestMemo::put("docset:sealed-exit:{$employeeId}", (bool) $rows['sealed']);

        return $emp;
    }

    /** A row from JSON with its timestamps in the form PDO gives them. */
    private static function pdoTimes(array $row): array
    {
        foreach ($row as $col => $v) {
            if (is_string($v) && isset($v[18]) && $v[10] === 'T' && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/', $v)) {
                $row[$col] = preg_replace('/([+-]\d\d):00$/', '$1', substr_replace($v, ' ', 10, 1));
            }
        }
        return $row;
    }

    private function lockFor(int $employeeId, string $kind): ?HrOnboardingDocsetLock
    {
        return \App\Support\RequestMemo::once("docset:lock:{$employeeId}:{$kind}",
            fn () => HrOnboardingDocsetLock::where('employee_id', $employeeId)->where('kind', $kind)->first());
    }

    /** @return int[] */
    private function selectionFor(int $employeeId, string $kind): array
    {
        return \App\Support\RequestMemo::once("docset:selection:{$employeeId}:{$kind}",
            fn () => HrOnboardingDocSelection::where('employee_id', $employeeId)->where('kind', $kind)->pluck('template_id')->map(fn ($x) => (int) $x)->all());
    }

    /** @return array<int, array{id:int, template_id:?int, status:?string, code:?string}> */
    private function runRows(int $employeeId): array
    {
        return \App\Support\RequestMemo::once("docset:runs:{$employeeId}",
            fn () => HrDocumentSignature::where('employee_id', $employeeId)->orderBy('id')->get(['id', 'template_id', 'status', 'code'])
                ->map(fn ($r) => ['id' => $r->id, 'template_id' => $r->template_id, 'status' => $r->status, 'code' => $r->code])->all());
    }

    private function kindOf(Request $request): string
    {
        return strtolower((string) $request->query('kind')) === 'exit' ? 'exit' : 'onboarding';
    }

    private function templatesFor(Employee $emp, string $kind)
    {
        return \App\Support\RequestMemo::once("docset:templates:{$emp->id}:{$kind}", fn () => $this->templatesWithCompanion($emp, $kind) ?? ($kind === 'exit'
            ? HrTemplateMatch::exitTemplatesFor($emp)
            : HrTemplateMatch::onboardingTemplatesFor($emp))
            ->reject(fn ($t) => preg_match('/\b(leave|attendance)\b/i', (string) $t->name) === 1)
            ->values());
    }

    /**
     * The exit documents bundle hands over the template query its match will run
     * (RequestMemo 'docset:companion-templates'). Both go in one round trip: this
     * doc set's templates are returned, the match's rows are kept under that
     * query's key for the match to take. Null (read as before) when there is no
     * such query or either side has no trigger point.
     */
    private function templatesWithCompanion(Employee $emp, string $kind)
    {
        $companion = \App\Support\RequestMemo::get('docset:companion-templates');
        if (!$companion instanceof \Closure || ($kind !== 'exit' && $kind !== 'onboarding')) return null;
        $own   = HrTemplateMatch::templatesQueryForKeyword($emp, $kind);
        $other = $own ? $companion($emp) : null;
        if (!$other) return null;

        $rows = \App\Support\FetchTogether::run(['own' => $own, 'match' => $other]);
        $hydrate = fn (array $set) => \App\Support\FetchTogether::hydrate(\App\Models\HrDocumentTemplate::class, array_map([self::class, 'pdoTimes'], $set));
        \App\Support\RequestMemo::put(HrDocumentTemplateController::matchRowsKey($other), $hydrate($rows['match']));

        return $this->keepDocTemplates($hydrate($rows['own']));
    }

    /** What exitTemplatesFor() / onboardingTemplatesFor() and templatesFor() keep of the matched rows. */
    private function keepDocTemplates($rows)
    {
        return $rows->reject(fn ($t) => preg_match('/\b(leave|attendance)\b/i', (string) $t->name) === 1)->values()
            ->reject(fn ($t) => preg_match('/\b(leave|attendance)\b/i', (string) $t->name) === 1)->values();
    }

    private function sealed(Employee $emp, string $kind): bool
    {
        if ($kind === 'exit') {
            return \App\Support\RequestMemo::once("docset:sealed-exit:{$emp->id}",
                fn () => DB::table('employee_exits')->where('employee_id', $emp->id)->whereNotNull('completed_at')->exists());
        }
        return (int) ($emp->onboarding_stage_completed ?? 0) >= 6;
    }

    public function show(Request $request, int $employee): JsonResponse
    {
        $emp  = $this->employeeFor($request, $employee);
        $kind = $this->kindOf($request);
        $templates = $this->templatesFor($emp, $kind);

        $lock = $this->lockFor($emp->id, $kind);
        $finalized = $lock && $lock->finalized_at !== null;

        $saved = $this->selectionFor($emp->id, $kind);
        $hasSaved = count($saved) > 0;
        $selectedSet = $hasSaved ? array_flip($saved) : array_flip($templates->pluck('id')->map(fn ($x) => (int) $x)->all());

        $runs = $this->runsByTemplate($emp->id);

        $rows = $templates->map(function ($t) use ($selectedSet, $runs) {
            $status = $runs[(int) $t->id] ?? null;
            return [
                'template_id' => (int) $t->id,
                'code'        => $t->code,
                'name'        => $t->name,
                'selected'    => isset($selectedSet[(int) $t->id]),
                'run_status'  => $status,
                'signed'      => $status === 'Completed',
                'active'      => in_array($status, ['Pending', 'In Progress'], true),
            ];
        })->values();

        return response()->json([
            'kind'         => $kind,
            'finalized'    => $finalized,
            'finalized_at' => $lock?->finalized_at,
            'can_reopen'   => $finalized && !$this->sealed($emp, $kind),
            'templates'    => $rows,
        ]);
    }

    /**
     * Stage 5's three reads in ONE request: the doc set, the matching templates,
     * and the signature runs. They were three parallel calls on mount, each a
     * server round trip; bundled, the request floor is paid once. Per-key safe:
     * a piece that fails comes back null and the stage falls back to its own call.
     */
    public function stage5Bundle(Request $request, int $employee): JsonResponse
    {
        $sub = function (array $q) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $q + $request->query->all());
            $r->setUserResolver($request->getUserResolver());
            return $r;
        };
        $json = fn ($r) => $r instanceof JsonResponse ? $r->getData(true) : $r;
        $safe = function (callable $fn) use ($json) {
            try { return $json($fn()); } catch (\Throwable $e) { return null; }
        };

        return response()->json([
            'doc_set'    => $safe(fn () => $this->show($sub([]), $employee)),
            'templates'  => $safe(fn () => app(HrDocumentTemplateController::class)->matchForEmployee($sub([
                'employee_id' => $employee, 'trigger_keyword' => 'onboarding',
            ]))),
            'signatures' => $safe(fn () => app(HrDocumentSignatureController::class)->index($sub([
                'employee_id' => $employee,
            ]))),
        ]);
    }

    public function save(Request $request, int $employee): JsonResponse
    {
        $emp  = $this->employeeFor($request, $employee);
        $kind = $this->kindOf($request);
        $data = $request->validate([
            'template_ids'   => 'present|array',
            'template_ids.*' => 'integer',
        ]);

        $lock = $this->lockFor($emp->id, $kind);
        if ($lock && $lock->finalized_at !== null) {
            return response()->json(['status' => false, 'message' => 'The document set is finalised. Re-open it before changing the selection.'], 422);
        }

        $valid = $this->templatesFor($emp, $kind)->pluck('id')->map(fn ($x) => (int) $x)->all();
        $ids = array_values(array_unique(array_intersect(array_map('intval', $data['template_ids']), $valid)));

        // From the runs already read: same rows the query picked (status and template filter).
        $validSet = array_flip($valid);
        $inFlight = [];
        foreach ($this->runRows($emp->id) as $r) {
            if ($r['template_id'] !== null && isset($validSet[(int) $r['template_id']])
                && in_array($r['status'], ['Pending', 'In Progress', 'Completed'], true)) {
                $inFlight[] = (int) $r['template_id'];
            }
        }
        $ids = array_values(array_unique(array_merge($ids, $inFlight)));

        /* The delete and the insert of every template go to the database as ONE
           message: PostgreSQL runs the statements of a single message as one
           transaction, so the rows and the all-or-nothing outcome are those of the
           former transaction (delete, then one insert per template), for one round
           trip instead of one per statement. A message with several statements
           cannot carry bound parameters; every value here is an integer, null,
           the kind ('exit' / 'onboarding') or a timestamp string, written in by type.
           The model has no events on create (see finalize()). */
        $int  = fn ($v) => $v === null ? 'null' : (string) (int) $v;
        $pdo  = DB::connection()->getPdo();
        $kindSql = $pdo->quote($kind);
        $now  = $pdo->quote((new HrOnboardingDocSelection())->freshTimestampString());
        $by   = $int($request->user()?->id);
        $sql  = "delete from hr_onboarding_doc_selections where employee_id = {$int($emp->id)} and kind = {$kindSql};";
        if ($ids) {
            $rows = array_map(fn ($tid) => "({$int($emp->client_id)}, {$int($emp->branch_id)}, {$int($emp->id)}, {$kindSql}, {$int($tid)}, {$by}, {$now}, {$now})", $ids);
            $sql .= ' insert into hr_onboarding_doc_selections (client_id, branch_id, employee_id, kind, template_id, created_by, updated_at, created_at) values '
                . implode(', ', $rows) . ';';
        }
        DB::unprepared($sql);
        \App\Support\RequestMemo::put("docset:selection:{$emp->id}:{$kind}", $ids);

        return $this->show($request, $employee);
    }

    public function finalize(Request $request, int $employee): JsonResponse
    {
        $emp  = $this->employeeFor($request, $employee);
        $kind = $this->kindOf($request);

        if (!$this->selectionFor($emp->id, $kind)) {
            $ids = $this->templatesFor($emp, $kind)->pluck('id')->map(fn ($x) => (int) $x)->all();
            /* One insert, not one per template. Finalising a set of five wrote
               five rows in five round trips before anything else this request
               does. The model has no events on create, so a bulk insert is the
               same rows — timestamps are supplied here because insert() skips
               the ones Eloquent would have filled. (QA #118) */
            if ($ids) {
                $now = now();
                HrOnboardingDocSelection::insert(array_map(fn ($tid) => [
                    'client_id'   => $emp->client_id,
                    'branch_id'   => $emp->branch_id,
                    'employee_id' => $emp->id,
                    'kind'        => $kind,
                    'template_id' => $tid,
                    'created_by'  => $request->user()?->id,
                    'created_at'  => $now,
                    'updated_at'  => $now,
                ], $ids));
            }
            \App\Support\RequestMemo::put("docset:selection:{$emp->id}:{$kind}", $ids);
        }

        /* updateOrCreate(), with the row it would look up already read. */
        $lock = $this->lockFor($emp->id, $kind) ?? new HrOnboardingDocsetLock(['employee_id' => $emp->id, 'kind' => $kind]);
        $lock->fill([
            'client_id' => $emp->client_id, 'branch_id' => $emp->branch_id,
            'finalized_at' => now(), 'finalized_by' => $request->user()?->id,
        ])->save();
        // The reply shows the row as stored (the column keeps whole seconds): read
        // back together with the templates when those are still to be read.
        $tplQ = \App\Support\RequestMemo::has("docset:templates:{$emp->id}:{$kind}") ? null
            : ($kind === 'exit' || $kind === 'onboarding' ? HrTemplateMatch::templatesQueryForKeyword($emp, $kind) : null);
        $back = \App\Support\FetchTogether::run(array_filter([
            'lock' => HrOnboardingDocsetLock::where('employee_id', $emp->id)->where('kind', $kind)->limit(1),
            'tpl'  => $tplQ,
        ]));
        \App\Support\RequestMemo::put("docset:lock:{$emp->id}:{$kind}",
            $back['lock'] ? \App\Support\FetchTogether::hydrate(HrOnboardingDocsetLock::class, [self::pdoTimes($back['lock'][0])])->first() : null);
        if ($tplQ) {
            \App\Support\RequestMemo::put("docset:templates:{$emp->id}:{$kind}", $this->keepDocTemplates(
                \App\Support\FetchTogether::hydrate(\App\Models\HrDocumentTemplate::class, array_map([self::class, 'pdoTimes'], $back['tpl']))));
        }

        return $this->show($request, $employee);
    }

    public function reopen(Request $request, int $employee): JsonResponse
    {
        $emp  = $this->employeeFor($request, $employee);
        $kind = $this->kindOf($request);

        if ($this->sealed($emp, $kind)) {
            $what = $kind === 'exit' ? 'The exit is complete' : 'Onboarding is complete';
            return response()->json(['status' => false, 'message' => "{$what}, so the document set is locked and can no longer be re-opened."], 422);
        }

        HrOnboardingDocsetLock::where('employee_id', $emp->id)->where('kind', $kind)->update(['finalized_at' => null, 'finalized_by' => null]);
        /* The reply reads the lock only for finalized / finalized_at, which this
           update has just cleared: no need to read it back. */
        if ($lock = \App\Support\RequestMemo::get("docset:lock:{$emp->id}:{$kind}")) {
            $lock->setRawAttributes(array_merge($lock->getAttributes(), ['finalized_at' => null, 'finalized_by' => null]));
        }
        return $this->show($request, $employee);
    }
}
