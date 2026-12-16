<?php

namespace App\Http\Controllers\Api;

use App\Support\RequestMemo;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Employee;
use App\Models\Module;
use App\Models\Permission;
use App\Models\Recruitment;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class RecruitmentController extends Controller
{
    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE     = 200;

    private const WITH = [
        'client:id,org_name',
        'branch:id,name',
        'creator:id,name,user_type',
        'department:id,name,code',
        'designation:id,name',
        'primaryRole:id,name',
        'hiringManager:id,emp_code,display_name,first_name,last_name,status,deleted_at',
        'assignedHr:id,emp_code,display_name,first_name,last_name,status,deleted_at',
    ];

    private const MODULE_SLUG = 'hr.recruitment';

    private const EMPLOYMENT_TYPES = ['Full Time', 'Part Time', 'Contract', 'Internship'];
    private const WORK_MODES       = ['On-site', 'Remote', 'Hybrid', 'Flexible'];
    private const PRIORITIES       = ['Critical', 'High', 'Medium', 'Low'];
    private const STATUSES         = ['In Progress', 'Completed', 'Cancelled', 'Expired'];

    private const TITLE_REGEX = 'regex:/^[A-Za-z0-9 .,\/&()+\-\x27\x{2019}%:;\x{2013}\x{2014}]+$/u';
    private const HAS_LETTER  = 'regex:/[A-Za-z]/';

    public function index(Request $request)
    {
        $q = $this->listQuery($request);

        if ($request->has('per_page') || $request->has('page')) {
            [$perPage, $pageNo] = $this->pageParams($request);
            // The overview bundle hands over the total when its tab counts already
            // hold it (same scope, status and search): the count is not asked again.
            $knownTotal = $request->attributes->get('known_total');
            $page = \App\Support\FetchTogether::paginate($q, $perPage, ['*'], 'page', $pageNo, is_int($knownTotal) ? $knownTotal : null);
            $this->primeEmployees($page->getCollection());
            return response()->json($page);
        }

        $rows = \App\Support\FetchTogether::get($q);
        $this->primeEmployees($rows);
        return response()->json($rows);
    }

    /**
     * The overview bundle's opening read (rows + tab counts, and the hiring
     * request count when asked for) in ONE round trip instead of three: the
     * same permission checks and sweeps run first, in the same order, then the
     * counts, the requested page of rows and the count are read together, and
     * the page is built as index() builds it with the counts' total. $count
     * prepares the hiring request count's query; if it throws, the count is 0,
     * as the bundle answers then. Null when anything else fails: the bundle
     * then asks the parts one by one, as before.
     *
     * @return array{recruitments: array, recruitment_stats: array, count: ?int}|null
     */
    public function openingOverview(Request $listReq, Request $statsReq, string $statusKey, ?callable $count): ?array
    {
        try {
            $statsQ = $this->statsQuery($statsReq);
            $rowsQ  = $this->listQuery($listReq);
            [$perPage, $pageNo] = $this->pageParams($listReq);
            $pageNo ??= \Illuminate\Pagination\Paginator::resolveCurrentPage('page');
        } catch (\Throwable $e) {
            return null;
        }

        $countQ = null;
        if ($count) {
            try { $countQ = $count(); } catch (\Throwable $e) { $countQ = null; }
        }

        try {
            $with = $rowsQ->getEagerLoads();
            $reads = [
                'stats' => $statsQ,
                'rows'  => (clone $rowsQ)->setEagerLoads([])->forPage($pageNo, $perPage),
            ];
            if ($countQ) $reads['count'] = (clone $countQ)->toBase()->selectRaw('count(*) as aggregate');
            $got = \App\Support\FetchTogether::run($reads);

            $stats = $this->statsArray((object) ($got['stats'][0] ?? []));
            if (!isset($stats[$statusKey])) return null;
            $total = (int) $stats[$statusKey];

            $rows = $total ? self::models(Recruitment::class, $got['rows']) : $rowsQ->getModel()->newCollection();
            \App\Support\FetchTogether::eager($rows, $with);
            $this->primeEmployees($rows);

            $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $perPage, $pageNo, [
                'path'     => \Illuminate\Pagination\Paginator::resolveCurrentPath(),
                'pageName' => 'page',
            ]);

            return [
                'recruitments'      => response()->json($page)->getData(true),
                'recruitment_stats' => response()->json($stats)->getData(true),
                'count'             => $count ? ($countQ ? (int) ($got['count'][0]['aggregate'] ?? 0) : 0) : null,
            ];
        } catch (\Throwable $e) {
            return null;
        }
    }

    /** Models from FetchTogether rows, timestamps put in PDO's form as FetchTogether::eager does. */
    private static function models(string $class, array $rows)
    {
        foreach ($rows as $i => $r) {
            foreach ($r as $col => $v) {
                if (is_string($v) && isset($v[18]) && $v[10] === 'T' && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/', $v)) {
                    $rows[$i][$col] = preg_replace('/([+-]\d\d):00$/', '$1', substr_replace($v, ' ', 10, 1));
                }
            }
        }
        return \App\Support\FetchTogether::hydrate($class, $rows);
    }

    /** @return array{0: int, 1: ?int} per page, page number (null: the paginator resolves it) */
    private function pageParams(Request $request): array
    {
        $requested = $request->query('per_page');
        $perPage = is_numeric($requested) && (int) $requested > 0
            ? min(self::MAX_PER_PAGE, (int) $requested)
            : self::DEFAULT_PER_PAGE;

        /* The page number is taken from THIS request. Left to the paginator it
           is read from the request the browser sent: the same thing for
           GET /recruitments and for the overview bundle, but not when a save
           answers with the refreshed overview, which would always have been
           page one. Anything that is not a whole number of one or more falls
           back to the paginator, as before. */
        $pageNo = filter_var($request->query('page'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) ?: null;

        return [$perPage, $pageNo];
    }

    /** index()'s query: permission, overdue sweep, scope, filters, order. */
    private function listQuery(Request $request)
    {
        $this->authorize($request, 'can_view');

        $branchFilter = $request->integer('branch_id') ?: null;
        $this->expireOverdue($request->user(), $branchFilter);

        $q = Recruitment::query()->with(self::WITH);
        $this->applyScope($q, $request->user(), $branchFilter);

        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('job_title', 'ilike', "%{$search}%")
                  ->orWhere('code', 'ilike', "%{$search}%");
            });
        }
        if ($status = $request->query('status')) {
            $q->where('status', $status);
        }
        if ($dept = $request->query('department_id')) {
            $q->where('department_id', $dept);
        }
        if ($priority = $request->query('priority')) {
            $q->where('priority', $priority);
        }
        if ($empType = $request->query('employment_type')) {
            $q->where('employment_type', $empType);
        }

        $q->orderByDesc('id');

        return $q;
    }

    /**
     * The hiring manager and assigned HR are shown by name and status only; the
     * list's only reader (the Recruitment page) never shows their photo, so
     * photo_url is not appended to them and their photos are not read (one
     * query on every list load). Their other appended fields are worked out
     * from the columns loaded here, which carry no asset or role ids, so they
     * read nothing either.
     */
    private function primeEmployees($rows): void
    {
        foreach ($rows as $r) {
            foreach (['hiringManager', 'assignedHr'] as $rel) {
                $e = $r->getRelation($rel);
                if ($e instanceof \App\Models\Employee) $e->setAppends(array_values(array_diff($e->getAppends(), ['photo_url'])));
            }
        }
    }

    public function stats(Request $request)
    {
        return response()->json($this->statsArray($this->statsQuery($request)->first()));
    }

    /** stats()'s query: permission, overdue sweep, scope, search, the counts. */
    private function statsQuery(Request $request)
    {
        $this->authorize($request, 'can_view');

        $branchFilter = $request->integer('branch_id') ?: null;
        $this->expireOverdue($request->user(), $branchFilter);

        $q = Recruitment::query();
        $this->applyScope($q, $request->user(), $branchFilter);

        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('job_title', 'ilike', "%{$search}%")
                  ->orWhere('code', 'ilike', "%{$search}%");
            });
        }

        return $q->selectRaw("
            COUNT(*)                                                          AS total,
            SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END)           AS in_progress,
            SUM(CASE WHEN status = 'Completed'   THEN 1 ELSE 0 END)           AS completed,
            SUM(CASE WHEN status = 'Cancelled'   THEN 1 ELSE 0 END)           AS cancelled,
            SUM(CASE WHEN status = 'Expired'     THEN 1 ELSE 0 END)           AS expired,
            COUNT(DISTINCT hiring_request_id)                                 AS converted
        ");
    }

    private function statsArray($row): array
    {
        return [
            'total'      => (int) ($row->total ?? 0),
            'inProgress' => (int) ($row->in_progress ?? 0),
            'completed'  => (int) ($row->completed ?? 0),
            'cancelled'  => (int) ($row->cancelled ?? 0),
            'expired'    => (int) ($row->expired ?? 0),
            'converted'  => (int) ($row->converted ?? 0),
        ];
    }

    public function linkedHiringRequests(Request $request)
    {
        $this->authorize($request, 'can_view');

        $q = Recruitment::query()->whereNotNull('hiring_request_id');
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        return response()->json(
            $q->distinct()
                ->pluck('hiring_request_id')
                ->map(fn ($v) => (int) $v)
                ->values(),
        );
    }

    public function show(Request $request, $id)
    {
        $this->authorize($request, 'can_view');
        $row = $this->resolveRow($request, (int) $id);
        return response()->json($row);
    }

    public function nextCode(Request $request)
    {
        $this->authorize($request, 'can_view');
        [$clientId, $branchId] = $this->resolveOwnership($request);

        $code = $this->peekNextCode($clientId, $branchId);
        return response()->json(['code' => $code, 'prefix' => 'REC-']);
    }

    public function store(Request $request)
    {
        $this->authorize($request, 'can_add');
        $data = $this->validatePayload($request);

        $fast = $this->createInOneStatement($request, $data);
        if ($fast) return $this->withOverview($request, $fast);

        return $this->withOverview($request, DB::transaction(function () use ($request, $data) {
            $auth = $request->user();
            [$clientId, $branchId] = $this->resolveOwnership($request);

            $this->guardDuplicate($data, $clientId, $branchId, null);

            $payload = array_merge($data, [
                'client_id'  => $clientId,
                'branch_id'  => $branchId,
                'created_by' => $auth?->id,
                'code'       => $this->allocateCode($clientId, $branchId),
                'status'     => $data['status'] ?? 'In Progress',
            ]);
            $row = Recruitment::create($payload);
            // No relations: see update(). 10 queries for a body nobody reads.

            return response()->json($row, 201);
        }));
    }

    /**
     * store() in one statement (PostgreSQL). The add was four round trips in a
     * transaction: BEGIN, the branch's codes read under FOR UPDATE, the insert,
     * COMMIT. Here the lock and the insert are one INSERT: a CTE takes the same
     * rows under the same lock (FOR UPDATE, deleted rows included), the code is
     * worked out from them as buildNext() does (highest REC-<n>, plus one,
     * padded to three), and the statement is its own transaction, so the lock
     * is held until the row is in, as before.
     *
     * The row is the model store() creates: filled the same way, stamped the
     * same way, the same model events fired in the same order (saving,
     * creating, created, saved), and the reply is the same JSON. When this
     * model has its own saving / creating listener (one that could stop the
     * save) or the database is not PostgreSQL, null: store() saves as before.
     */
    private function createInOneStatement(Request $request, array $data): ?\Illuminate\Http\JsonResponse
    {
        if (DB::connection()->getDriverName() !== 'pgsql' || DB::connection()->getTablePrefix() !== '') return null;
        $events = Recruitment::getEventDispatcher();
        $raw = $events ? $events->getRawListeners() : [];
        foreach (['saving', 'creating'] as $ev) {
            if (!empty($raw["eloquent.{$ev}: " . Recruitment::class])) return null;
        }

        $auth = $request->user();
        [$clientId, $branchId] = $this->resolveOwnership($request);
        $this->guardDuplicate($data, $clientId, $branchId, null);

        // 'code' keeps its place among the attributes; its value comes from the insert.
        $row = new Recruitment(array_merge($data, [
            'client_id'  => $clientId,
            'branch_id'  => $branchId,
            'created_by' => $auth?->id,
            'code'       => null,
            'status'     => $data['status'] ?? 'In Progress',
        ]));
        if ($events && ($events->until('eloquent.saving: ' . Recruitment::class, $row) === false
            || $events->until('eloquent.creating: ' . Recruitment::class, $row) === false)) {
            return null;
        }
        $row->updateTimestamps();

        $attrs = $row->getAttributes();
        unset($attrs['code']);
        $base    = $row->newQuery()->toBase();
        $grammar = $base->getGrammar();

        // allocateCode()'s read: this client's / branch's codes, deleted rows included, locked.
        $lock = Recruitment::query()->withTrashed()->select('code')->lockForUpdate();
        $clientId === null ? $lock->whereNull('client_id') : $lock->where('client_id', $clientId);
        $branchId === null ? $lock->whereNull('branch_id') : $lock->where('branch_id', $branchId);

        $code = "(select 'REC-' || case when length(n) >= 3 then n else lpad(n, 3, '0') end from ("
            . "select (coalesce(max(substring(code from '^[Rr][Ee][Cc]-([0-9]+)\n?$')::numeric), 0) + 1)::text as n from locked) m)";
        $cols = implode(', ', array_map(fn ($c) => $grammar->wrap($c), array_keys($attrs)));
        $vals = implode(', ', array_fill(0, count($attrs), '?'));
        $sql  = 'with locked as (' . $lock->toSql() . ') insert into ' . $grammar->wrapTable($row->getTable())
            . " ({$cols}, \"code\") values ({$vals}, {$code}) returning \"id\", \"code\"";

        $ret = DB::connection()->selectFromWriteConnection($sql, array_merge(
            $lock->getBindings(),
            $base->cleanBindings(array_values($attrs)),
        ))[0];

        $row->setAttribute('code', $ret->code);
        $row->setAttribute($row->getKeyName(), is_numeric($ret->id) ? (int) $ret->id : $ret->id);
        $row->exists = true;
        $row->wasRecentlyCreated = true;
        $events?->dispatch('eloquent.created: ' . Recruitment::class, $row);
        $events?->dispatch('eloquent.saved: ' . Recruitment::class, $row);
        $row->syncOriginal();

        return response()->json($row, 201);
    }

    public function update(Request $request, $id)
    {
        $this->authorize($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id, false);

        $data = $this->validatePayload($request, $row->id);
        $this->guardDuplicate($data, $row->client_id, $row->branch_id, $row->id, $row);
        $this->guardOpeningsReduction($row, $data);
        $this->guardStatusTransition($row, $data);
        $this->reconcileExpiryStatus($data, $row);

        $row->update($data);

        // No relations: the three callers read only code/id, and loading the
        // eight cost 10 queries, two of them employee_documents.
        return $this->withOverview($request, response()->json($row));
    }

    /**
     * `refresh`: the overview the page is showing, sent with a save.
     *
     * After every create or edit the page re-read GET /recruitments/overview
     * for the tab it was on, a second round trip before the list showed the
     * change. Given the same parameters, the save's reply carries that
     * overview under `overview`: exactly what the GET answers, read after the
     * save has been committed. Without `refresh`, or if the overview cannot be
     * read, the reply is unchanged.
     */
    private function withOverview(Request $request, \Illuminate\Http\JsonResponse $saved): \Illuminate\Http\JsonResponse
    {
        $refresh = $request->input('refresh');
        if (!is_array($refresh) || $saved->getStatusCode() >= 300) return $saved;

        $sub = Request::create('/api/recruitments/overview', 'GET', array_intersect_key(
            $refresh, array_flip(['page', 'per_page', 'status', 'search', 'only']),
        ));
        $sub->setUserResolver($request->getUserResolver());
        try {
            $overview = (new RecruitmentBundleController())->overview($sub)->getData(true);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
            return $saved;
        }

        return response()->json($saved->getData(true) + ['overview' => $overview], $saved->getStatusCode());
    }

    private function guardOpeningsReduction(Recruitment $row, array $data): void
    {
        if (!array_key_exists('openings', $data)) return;

        $new = ($data['openings'] === null || $data['openings'] === '') ? 0 : (int) $data['openings'];
        $current = (int) $row->openings;
        if ($new >= $current) return;

        $selected = \App\Models\Candidate::query()
            ->where('recruitment_id', $row->id)
            ->where('status', 'Selected')
            ->count();

        if ($new < $selected) {
            throw ValidationException::withMessages([
                'openings' => [sprintf(
                    'Openings cannot be reduced to %d — %d candidate(s) are already selected. Set it to at least %d.',
                    $new,
                    $selected,
                    $selected,
                )],
            ]);
        }
    }

    private function guardStatusTransition(Recruitment $row, array $data): void
    {
        $newStatus = $data['status'] ?? null;
        if ($newStatus === null || $newStatus === $row->status) return;

        if ($newStatus === 'Completed') {
            $selected = \App\Models\Candidate::query()
                ->where('recruitment_id', $row->id)
                ->where('status', 'Selected')
                ->count();
            $required = (int) $row->openings;
            if ($selected < $required) {
                throw ValidationException::withMessages([
                    'status' => [sprintf(
                        'Cannot mark as Completed — only %d of %d opening(s) filled. Select %d more candidate(s) first.',
                        $selected,
                        $required,
                        max(0, $required - $selected),
                    )],
                ]);
            }
        }
    }

    private function guardDuplicate(array $data, $clientId, $branchId, ?int $excludeId, ?Recruitment $existing = null): void
    {
        $val = function (string $key) use ($data, $existing) {
            if (array_key_exists($key, $data)) return $data[$key];
            return $existing?->{$key};
        };

        $q = $this->duplicateQuery($val, $clientId, $branchId, $excludeId);
        if (!$q) return;

        $asked = $this->storeDupe;
        $this->storeDupe = null;
        $dupe = ($asked !== null && $excludeId === null && $asked['sql'] === $q->toSql() && $asked['bindings'] === $q->getBindings())
            ? ($asked['row'] ? (object) $asked['row'] : null)
            : $q->first(['id', 'code']);
        if ($dupe) {
            throw ValidationException::withMessages([
                'job_title' => [sprintf(
                    'This recruitment already exists (%s) — every detail matches an existing entry. Change a date (start date / deadline) or any other field to post a separate opening.',
                    $dupe->code ?: ('#' . $dupe->id),
                )],
            ]);
        }
    }

    /** What validatePayload() already learned about a duplicate, for the add being saved: the query it ran and its answer. */
    private ?array $storeDupe = null;

    /** The "every detail matches an existing recruitment" query, or null when there is no title or department to match on. */
    private function duplicateQuery(callable $val, $clientId, $branchId, ?int $excludeId)
    {
        $title  = trim((string) ($val('job_title') ?? ''));
        $deptId = $val('department_id');
        if ($title === '' || $deptId === null) return null;

        $norm = fn ($v) => mb_strtolower(trim((string) ($v ?? '')));
        $numNorm = fn ($v) => ($v === null || $v === '') ? 0 : (int) $v;

        $q = Recruitment::query()
            ->whereRaw('LOWER(job_title) = ?', [mb_strtolower($title)])
            ->where('department_id', $deptId)
            ->whereRaw('COALESCE(designation_id, 0) = ?',  [$numNorm($val('designation_id'))])
            ->whereRaw('COALESCE(primary_role_id, 0) = ?', [$numNorm($val('primary_role_id'))])
            ->whereRaw('COALESCE(openings, 0) = ?',        [$numNorm($val('openings'))])
            ->whereRaw('COALESCE(hiring_manager_id, 0) = ?', [$numNorm($val('hiring_manager_id'))])
            ->whereRaw('COALESCE(assigned_hr_id, 0) = ?',  [$numNorm($val('assigned_hr_id'))])
            ->whereRaw("LOWER(COALESCE(employment_type, '')) = ?", [$norm($val('employment_type'))])
            ->whereRaw("LOWER(COALESCE(experience, '')) = ?",      [$norm($val('experience'))])
            ->whereRaw("LOWER(COALESCE(qualification, '')) = ?",   [$norm($val('qualification'))])
            ->whereRaw("LOWER(COALESCE(work_mode, '')) = ?",       [$norm($val('work_mode'))])
            ->whereRaw("LOWER(COALESCE(ctc_range, '')) = ?",       [$norm($val('ctc_range'))])
            ->whereRaw("LOWER(COALESCE(priority, '')) = ?",        [$norm($val('priority'))])
            ->whereRaw("LOWER(COALESCE(job_description, '')) = ?", [$norm($val('job_description'))])
            ->whereRaw("LOWER(COALESCE(requirements, '')) = ?",    [$norm($val('requirements'))]);

        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        if ($excludeId !== null) $q->where('id', '!=', $excludeId);

        return $q;
    }

    public function destroy(Request $request, $id)
    {
        $this->authorize($request, 'can_delete');
        $row = $this->resolveRow($request, (int) $id, false);
        $this->guardHierarchicalAction($request->user(), $row, 'delete');

        $row->delete();
        return response()->json(['message' => 'Recruitment removed.']);
    }

    private function authorize(Request $request, string $perm): void
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');
        if ($user->isSuperAdmin())     return;
        if ($user->isClientAdmin())    return;

        // Resolved once a request: the overview bundle asked this three times, 22 ms the first.
        $isReportingManager = RequestMemo::once("is-reporting-manager:{$user->id}", fn () => \App\Models\Employee::query()
            ->where(function ($q) use ($user) {
                $q->where('reporting_manager_user_id', $user->id)
                  ->orWhereIn('reporting_manager_id', function ($sub) use ($user) {
                      $sub->select('id')
                          ->from('employees')
                          ->where('user_id', $user->id);
                  });
            })
            ->exists());
        if ($isReportingManager) return;

        $moduleId = Module::idForSlug(self::MODULE_SLUG);
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Recruitment module not enabled.');
        }

        $allowed = Permission::where('user_id', $user->id)
            ->where('module_id', $moduleId)
            ->where($perm, true)
            ->exists();
        if (!$allowed) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
    }

    private function resolveOwnership(Request $request): array
    {
        $user = $request->user();
        if ($user && $user->user_type === 'super_admin') {
            return [$request->input('client_id'), $request->input('branch_id')];
        }
        if ($user && in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            return [$user->client_id, null];
        }
        if ($user && in_array($user->user_type, ['branch_user', 'employee'], true)) {
            return [$user->client_id, $user->branch_id];
        }
        return [null, null];
    }

    private function applyScope($q, $user, ?int $branchFilter = null): void
    {
        if (!$user) return;
        if ($user->user_type === 'super_admin') {
            if ($branchFilter !== null) $q->where('branch_id', $branchFilter);
            return;
        }

        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $q->where(function ($w) use ($user) {
                $w->whereNull('client_id')->orWhere('client_id', $user->client_id);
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
                      $ww->where('client_id', $clientId)->where(function ($wb) use ($branchId) {
                          $wb->whereNull('branch_id')->orWhere('branch_id', $branchId);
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

    /** $withRelations: only show() prints them; a write just needs the row. */
    private function resolveRow(Request $request, int $id, bool $withRelations = true): Recruitment
    {
        $q = Recruitment::query();
        if ($withRelations) $q->with(self::WITH);
        $this->applyScope($q, $request->user());
        $row = $q->findOrFail($id);
        return $this->maybeExpire($row);
    }

    /** The once-a-minute gate of expireOverdue(). */
    public static function expireGateKey($user, ?int $branchFilter = null): string
    {
        return 'rec-expire-gate:' . ($user->client_id ?? 0) . ':' . ($branchFilter ?? 'all');
    }

    private function expireOverdue($user, ?int $branchFilter = null): void
    {
        // Once a request: index() and stats() both call this, so the overview
        // bundle ran the same UPDATE twice on every load and every tab switch.
        RequestMemo::once('rec-expire:' . ($user->id ?? 0) . ':' . ($branchFilter ?? 'all'), function () use ($user, $branchFilter) {
            /* A deadline passing is a clock event, not a user action, so this
               runs at most once a minute per tenant instead of writing on
               every list load, tab switch, page change and keystroke.
               Cache::add is atomic, so concurrent requests sweep once. */
            $gate = self::expireGateKey($user, $branchFilter);
            // Already known to be held (the overview read both sweeps' gates at once): add() would refuse.
            if (RequestMemo::get("cache-gate-held:{$gate}") === true || !\Illuminate\Support\Facades\Cache::add($gate, 1, 60)) return 0;

            $q = Recruitment::query();
            $this->applyScope($q, $user, $branchFilter);

            return $q->where('status', 'In Progress')
              ->whereNotNull('deadline')
              ->whereDate('deadline', '<', today())
              ->update(['status' => 'Expired']);
        });
    }

    private function maybeExpire(Recruitment $row): Recruitment
    {
        if ($row->status === 'In Progress' && $row->deadline && $row->deadline->lt(today())) {
            $row->status = 'Expired';
            $row->save();
        }
        return $row;
    }

    private function reconcileExpiryStatus(array &$data, Recruitment $row): void
    {
        $effectiveStatus = $data['status'] ?? $row->status;
        if (!in_array($effectiveStatus, ['In Progress', 'Expired'], true)) return;

        $deadline = array_key_exists('deadline', $data) ? $data['deadline'] : $row->deadline;
        $overdue  = $deadline !== null
            && \Illuminate\Support\Carbon::parse($deadline)->lt(today());

        $data['status'] = $overdue ? 'Expired' : 'In Progress';
    }

    private function guardHierarchicalAction($user, Recruitment $row, string $verb): void
    {
        if (!$user || $user->user_type === 'super_admin' || !$row->created_by) return;
        if ($row->created_by === $user->id) return;

        $rank = fn (?string $t) => match ($t) {
            'super_admin'  => 4,
            'client_admin' => 3,
            'client_user'  => 3,
            'branch_user'  => 2,
            'employee'     => 1,
            default        => 0,
        };
        $creator = User::find($row->created_by);
        if ($creator && $rank($creator->user_type) > $rank($user->user_type)) {
            abort(403, "You cannot {$verb} this recruitment — created by a higher-privileged user.");
        }
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $isUpdate = $id !== null;
        $req = fn (string $extra = '') => ($isUpdate ? 'sometimes|' : '') . 'required' . ($extra ? "|{$extra}" : '');

        /* "Does this id exist" was one query per field (department, designation,
           role, hiring request, hiring manager, assigned HR) plus two more to
           read the hiring manager for the trainee check: up to eight round
           trips before anything is saved. They are asked together, in one.
           Only a plain whole-number id is answered this way; anything else
           keeps the ordinary rule, so the outcome and the messages are the
           ones the exists rule gives. */
        $refTables = [
            'department_id'     => 'master_departments',
            'designation_id'    => 'master_designations',
            'primary_role_id'   => 'master_roles',
            'hiring_request_id' => 'hiring_requests',
            'hiring_manager_id' => 'employees',
            'assigned_hr_id'    => 'employees',
        ];
        $lookups = [];
        foreach ($refTables as $field => $table) {
            $v = $request->input($field);
            if (is_int($v) || (is_string($v) && $v !== '' && strlen($v) <= 18 && ctype_digit($v))) {
                $lookups[$field] = DB::table($table)->select('id')->where('id', (int) $v)->limit(1);
            }
        }
        if (isset($lookups['hiring_manager_id'])) {
            // What isTrainee() reads, for a manager who is not soft-deleted
            // (the same row Employee::find() would return).
            $lookups['manager'] = DB::table('employees as e')
                ->leftJoin('master_designations as d', 'd.id', '=', 'e.designation_id')
                ->where('e.id', (int) $request->input('hiring_manager_id'))
                ->whereNull('e.deleted_at')
                ->select('e.id', 'e.employee_type', 'e.work_type', 'd.level as designation_level')
                ->limit(1);
        }
        /* Adding a recruitment then asked, in a second round trip, whether an
           identical one exists. On an add with plain values that question rides
           along here; guardDuplicate() uses the answer only if the query it
           would run is this exact query (same SQL, same values), and otherwise
           asks as before. */
        $this->storeDupe = null;
        $dupeQ = null;
        if (!$isUpdate) {
            $scalar = fn ($v) => $v === null || is_string($v) || is_int($v);
            $plain  = true;
            foreach (['job_title', 'designation_id', 'primary_role_id', 'openings', 'hiring_manager_id', 'assigned_hr_id', 'employment_type', 'experience',
                      'qualification', 'work_mode', 'ctc_range', 'priority', 'job_description', 'requirements'] as $k) {
                $plain = $plain && $scalar($request->input($k));
            }
            if ($plain && isset($lookups['department_id'])) {
                [$dupeClient, $dupeBranch] = $this->resolveOwnership($request);
                $dupeQ = $this->duplicateQuery(fn (string $k) => $request->input($k), $dupeClient, $dupeBranch, null);
                if ($dupeQ) $lookups['__duplicate'] = (clone $dupeQ)->select('id', 'code')->limit(1);
            }
        }
        $found = $lookups ? \App\Support\FetchTogether::run($lookups) : [];
        if ($dupeQ) {
            $this->storeDupe = ['sql' => $dupeQ->toSql(), 'bindings' => $dupeQ->getBindings(), 'row' => $found['__duplicate'][0] ?? null];
        }

        $exists = function (string $field) use ($found, $refTables) {
            if (!array_key_exists($field, $found)) return "exists:{$refTables[$field]},id";

            return function ($attr, $value, $fail) use ($found, $field) {
                if (empty($found[$field])) $fail('validation.exists')->translate();
            };
        };
        $managerIsTrainee = function ($attr, $value, $fail) use ($found) {
            if (array_key_exists('manager', $found)) {
                $m   = $found['manager'][0] ?? null;
                $emp = null;
                if ($m) {
                    $emp = (new Employee)->forceFill(['employee_type' => $m['employee_type'], 'work_type' => $m['work_type']]);
                    $emp->setRelation('designation', $m['designation_level'] === null
                        ? null
                        : (new \App\Models\Masters\Designations)->forceFill(['level' => $m['designation_level']]));
                }
            } else {
                $emp = Employee::with('designation:id,level')->find($value);
            }
            if (EmployeeController::isTrainee($emp)) {
                $fail('An intern or trainee cannot be set as the Hiring Manager.');
            }
        };

        return $request->validate([
            'job_title'         => array_values(array_filter([
                $isUpdate ? 'sometimes' : null, 'required', 'string', 'max:191',
                self::TITLE_REGEX, self::HAS_LETTER,
            ])),
            'department_id'     => array_merge($isUpdate ? ['sometimes'] : [], ['required', 'integer', $exists('department_id')]),
            'designation_id'    => array_merge($isUpdate ? ['sometimes'] : [], ['required', 'integer', $exists('designation_id')]),
            'primary_role_id'   => ['nullable', 'integer', $exists('primary_role_id')],
            'hiring_request_id' => ['nullable', 'integer', $exists('hiring_request_id')],

            'employment_type'   => ['nullable', Rule::in(self::EMPLOYMENT_TYPES)],
            'openings'          => 'nullable|integer|min:1|max:9999',
            'experience'        => 'nullable|string|max:30',
            'qualification'     => 'nullable|string|max:255',
            'work_mode'         => ['nullable', Rule::in(self::WORK_MODES)],
            'ctc_range'         => ['nullable', 'string', 'max:50', 'regex:/^\d+(\.\d+)?(\s*-\s*\d+(\.\d+)?)?$/'],
            'priority'          => ['nullable', Rule::in(self::PRIORITIES)],

            'hiring_manager_id' => ['nullable', 'integer', $exists('hiring_manager_id'), $managerIsTrainee],
            'assigned_hr_id'    => ['nullable', 'integer', $exists('assigned_hr_id')],
            'start_date'        => 'nullable|date',
            'deadline'          => 'nullable|date|after:start_date',

            'job_description'   => 'nullable|string',
            'requirements'      => 'nullable|string',

            'post_on_portal'        => 'nullable|boolean',
            'notify_team_leads'     => 'nullable|boolean',
            'enable_referral_bonus' => 'nullable|boolean',

            'status'        => ['nullable', Rule::in(self::STATUSES)],
            'cancel_reason' => 'nullable|string|max:100',
            'cancel_notes'  => 'nullable|string',
        ], [
            'job_title.regex' => 'Job title cannot contain special characters — use only letters, numbers, spaces and - . , /',
            'ctc_range.regex' => 'Enter a valid CTC range — a number or min-max, e.g. 8 or 8-12 (no multiple hyphens).',
        ]);
    }

    private function allocateCode($clientId, $branchId): string
    {
        $q = Recruitment::query()->withTrashed()->lockForUpdate();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        return $this->buildNext($q->pluck('code'));
    }

    private function peekNextCode($clientId, $branchId): string
    {
        $q = Recruitment::query()->withTrashed();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        return $this->buildNext($q->pluck('code'));
    }

    private function buildNext($codes): string
    {
        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^REC-(\d+)$/i', (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $max) $max = $n;
            }
        }
        return 'REC-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
