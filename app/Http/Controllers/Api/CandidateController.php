<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Candidate;
use App\Models\Employee;
use App\Models\Module;
use App\Models\Recruitment;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class CandidateController extends Controller
{
    private const WITH = [
        'recruitment:id,code,job_title',
    ];

    private const MODULE_SLUG = 'hr.recruitment';

    private const STATUSES = [
        'Applied', 'Shortlisted', 'In Interview', 'Final Interview',
        'Selected', 'Offered', 'Rejected', 'On Hold',
    ];
    private const SOURCES = [
        'LinkedIn', 'Naukri', 'Indeed', 'Referral', 'Company Website',
        'Walk-in', 'Recruitment Agency', 'Internal', 'Other',
    ];
    private const NOTICE_PERIODS = [
        'Immediate', '15 Days', '30 Days', '45 Days', '60 Days', '90 Days',
    ];
    private const TRANSPORT_MODES = [
        'Walk', 'Bicycle', 'Two-wheeler', 'Four-wheeler', 'Public Transport', 'Other',
    ];

    private const EMAIL_RULES = [
        'nullable',
        'email:rfc',
        'max:191',
        // Leading (?=…) requires a letter/number before @ — rejects "-----@gmail.com" (QA #79).
        'regex:/^(?=[^@]*[A-Za-z0-9])[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/',
        'not_regex:/\.\./',
    ];

    private const STATUS_GROUPS = [
        'all'      => ['Applied', 'Shortlisted', 'In Interview', 'Final Interview', 'On Hold'],
        'final'    => ['Final Interview'],
        'selected' => ['Selected', 'Offered'],
        'rejected' => ['Rejected'],
    ];

    private const CV_MAX_KB     = 2048;
    private const CV_MIME_TYPES = 'pdf,doc,docx';

    public function index(Request $request)
    {
        $this->authorize($request, 'can_view');

        $q = $this->listQuery($request);
        if ($q instanceof \Illuminate\Http\JsonResponse) return $q;

        if ($request->filled('per_page')) {
            $perPage = max(1, min(200, (int) $request->query('per_page')));
            $pageNo  = max(1, (int) $request->query('page', 1));

            /* Set only by recruitmentOverview() on its own sub-request (never
               from the client): the total it already counted beside the header,
               and the recruitment it already loaded, which is every row's
               recruitment here (the list is filtered to it). */
            $pre = $request->attributes->get('cand.list_pre');
            if (is_array($pre)) {
                $q->setEagerLoads([]);
                $page = $q->paginate($perPage, ['*'], 'page', $pageNo, (int) $pre['total']);
                $rec  = $pre['recruitment'];
                $rows = $page->getCollection();
                if ($rows->every(fn ($c) => (int) $c->recruitment_id === (int) $rec->getRawOriginal('id'))) {
                    foreach ($rows as $c) {
                        $c->setRelation('recruitment', (new Recruitment)->newFromBuilder([
                            'id'        => $rec->getRawOriginal('id'),
                            'code'      => $rec->getRawOriginal('code'),
                            'job_title' => $rec->getRawOriginal('job_title'),
                        ]));
                    }
                } else {
                    $rows->load(self::WITH);
                }
            } else {
                $page = $q->paginate($perPage, ['*'], 'page', $pageNo);
            }

            return response()->json([
                'data'         => collect($page->items())->map(fn ($c) => $this->serialize($c))->values(),
                'total'        => $page->total(),
                'per_page'     => $page->perPage(),
                'current_page' => $page->currentPage(),
                'last_page'    => $page->lastPage(),
            ]);
        }

        return response()->json($q->get()->map(fn ($c) => $this->serialize($c)));
    }

    /** The list index() reads (filters, scope, order), or the 422 it answers for a bad filter. */
    private function listQuery(Request $request)
    {
        $q = Candidate::query()->with(self::WITH);
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        if ($recId = $request->query('recruitment_id')) {
            $q->where('recruitment_id', $recId);
        }
        if ($status = $request->query('status')) {
            if (!in_array($status, self::STATUSES, true)) {
                return response()->json(['message' => 'Invalid status filter.'], 422);
            }
            $q->where('status', $status);
        }
        if ($source = $request->query('source')) {
            if (!in_array($source, self::SOURCES, true)) {
                return response()->json(['message' => 'Invalid source filter.'], 422);
            }
            $q->where('source', $source);
        }
        if ($group = $request->query('status_group')) {
            $bucket = self::STATUS_GROUPS[$group] ?? null;
            if ($bucket === null) {
                return response()->json(['message' => 'Invalid status_group filter.'], 422);
            }
            $q->whereIn('status', $bucket);
        }
        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('name', 'ilike', "%{$search}%")
                  ->orWhere('email', 'ilike', "%{$search}%")
                  ->orWhere('mobile', 'ilike', "%{$search}%");
            });
        }

        $q->orderByDesc('id');

        return $q;
    }

    public function show(Request $request, $id)
    {
        $this->authorize($request, 'can_view');
        $row = $this->resolveRow($request, (int) $id);
        return response()->json($this->serialize($row));
    }

    public function stats(Request $request)
    {
        $this->authorize($request, 'can_view');

        // Set only by recruitmentOverview(): these rows, read beside the header.
        $pre = $request->attributes->get('cand.stats_rows');
        $rows = is_array($pre)
            ? collect($pre)->pluck('c', 'status')
            : $this->statsQuery($request)->pluck('c', 'status');

        $get = fn (string $s) => (int) ($rows[$s] ?? 0);

        return response()->json([
            'total'           => (int) $rows->sum(),
            'applied'         => $get('Applied'),
            'shortlisted'     => $get('Shortlisted'),
            'in_interview'    => $get('In Interview'),
            'final_interview' => $get('Final Interview'),
            'selected'        => $get('Selected'),
            'offered'         => $get('Offered'),
            'rejected'        => $get('Rejected'),
            'on_hold'         => $get('On Hold'),
        ]);
    }

    /** The per-status counts stats() reads. */
    private function statsQuery(Request $request)
    {
        $q = Candidate::query();
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);
        if ($recId = $request->query('recruitment_id')) {
            $q->where('recruitment_id', $recId);
        }

        return $q->selectRaw('status, COUNT(*) as c')->groupBy('status');
    }

    /**
     * Summary + stats in one trip.
     *
     * Opening a recruitment fired three requests - summary, the candidate list
     * and stats - against a cap of two. Summary and stats both depend only on
     * the recruitment id, so they travel together; the list stays separate
     * because it refetches on every tab, page and search change.
     */
    public function recruitmentOverview(Request $request, $recruitmentId)
    {
        $request->query->set('recruitment_id', $recruitmentId);

        /* After the recruitment, its names went in one round trip, then the
           status counts, the list's total and the list's recruitment one each.
           The counts and the total depend on nothing the names do, so they go
           in the names' round trip; the list then takes the total as counted
           and the recruitment as loaded. Same queries, same answers. */
        $together = DB::getDriverName() === 'pgsql';
        $listSub  = null;
        $also     = [];
        if ($together) {
            $also['stats'] = $this->statsQuery($request);
            if ($request->boolean('with_list')) {
                $listSub = $this->candidateListRequest($request, (int) $recruitmentId, $this->overviewListParams($request));
                $lq = $this->listQuery($listSub);
                if (!($lq instanceof \Illuminate\Http\JsonResponse) && $listSub->filled('per_page')) {
                    $also['list_total'] = $lq->toBase()
                        ->cloneWithout(['columns', 'orders', 'limit', 'offset'])
                        ->cloneWithoutBindings(['select', 'order'])
                        ->selectRaw('count(*) as aggregate');
                }
            }
            $request->attributes->set('cand.summary_also', $also);
        }

        $summary = $this->recruitmentSummary($request, $recruitmentId)->getData(true)['recruitment'] ?? null;
        $pre = $request->attributes->get('cand.summary_rows', []);
        $rec = $request->attributes->get('cand.summary_rec');
        $request->attributes->remove('cand.summary_also');
        $request->attributes->remove('cand.summary_rows');
        $request->attributes->remove('cand.summary_rec');

        if (array_key_exists('stats', $pre)) $request->attributes->set('cand.stats_rows', $pre['stats']);
        $out = [
            'recruitment' => $summary,
            'stats'       => $this->stats($request)->getData(true),
        ];
        $request->attributes->remove('cand.stats_rows');

        if ($listSub !== null && array_key_exists('list_total', $pre) && $rec instanceof Recruitment) {
            $listSub->attributes->set('cand.list_pre', [
                'total'       => (int) ($pre['list_total'][0]['aggregate'] ?? 0),
                'recruitment' => $rec,
            ]);
        }

        /* ?with_list=1: the page of candidates under the header, in the same
           reply. Opening the screen sent this and GET /candidates at the same
           moment; over HTTP/1.1 the second needed a connection of its own. The
           list's own parameters come prefixed (list_page, list_per_page,
           list_status_group, list_search) so they cannot change the counts
           above; the list is exactly what GET /candidates answers for them. */
        if ($request->boolean('with_list')) {
            $list = $this->candidateListFor($request, (int) $recruitmentId, $this->overviewListParams($request), $listSub);
            // A list the endpoint would refuse is left out: the page then asks
            // GET /candidates itself and gets that refusal, as it always did.
            if ($list !== null) $out['list'] = $list;
        }

        return response()->json($out);
    }

    /** GET /candidates for one recruitment, as a sub-request: same scope, branch and filters. Null when it would not answer 200. */
    private function candidateListFor(Request $request, int $recruitmentId, array $params, ?Request $sub = null): ?array
    {
        $sub ??= $this->candidateListRequest($request, $recruitmentId, $params);

        try {
            $res = $this->index($sub);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface | \Illuminate\Validation\ValidationException $e) {
            return null;
        }

        return $res->getStatusCode() === 200 ? $res->getData(true) : null;
    }

    /** The list's own parameters of an overview request (list_*), as GET /candidates takes them. */
    private function overviewListParams(Request $request): array
    {
        return [
            'page'         => $request->query('list_page'),
            'per_page'     => $request->query('list_per_page'),
            'status_group' => $request->query('list_status_group'),
            'search'       => $request->query('list_search'),
        ];
    }

    /** The GET /candidates sub-request candidateListFor() answers. */
    private function candidateListRequest(Request $request, int $recruitmentId, array $params): Request
    {
        $query = array_filter($params, fn ($v) => $v !== null && $v !== '') + ['recruitment_id' => $recruitmentId];
        if ($request->query('branch_id') !== null) $query['branch_id'] = $request->query('branch_id');
        $sub = Request::create('/api/candidates', 'GET', $query);
        $sub->setUserResolver($request->getUserResolver());

        return $sub;
    }

    public function recruitmentSummary(Request $request, $recruitmentId)
    {
        $this->authorize($request, 'can_view');

        $rec = Recruitment::with([
            'department:id,name',
            'designation:id,name',
            'hiringManager:id,emp_code,display_name,first_name,last_name',
            'assignedHr:id,emp_code,display_name,first_name,last_name',
        ]);
        $this->applyRecruitmentScope($rec, $request->user());
        // The four names in one round trip instead of one query each.
        $also = $request->attributes->get('cand.summary_also');
        if (is_array($also) && $also) {
            // recruitmentOverview(): its counts go in the names' round trip.
            $with = $rec->getEagerLoads();
            $rec->setEagerLoads([]);
            $rec = $rec->whereKey((int) $recruitmentId)->first()
                ?? throw (new \Illuminate\Database\Eloquent\ModelNotFoundException)->setModel(Recruitment::class, [(int) $recruitmentId]);
            $request->attributes->set('cand.summary_rows', \App\Support\FetchTogether::eager([$rec], $with, $also));
            $request->attributes->set('cand.summary_rec', $rec);
        } else {
            $rec = \App\Support\FetchTogether::first($rec->whereKey((int) $recruitmentId))
                ?? throw (new \Illuminate\Database\Eloquent\ModelNotFoundException)->setModel(Recruitment::class, [(int) $recruitmentId]);
        }

        $mgrName = $rec->hiringManager?->display_name
            ?: trim(($rec->hiringManager?->first_name ?? '') . ' ' . ($rec->hiringManager?->last_name ?? ''));
        $hrName  = $rec->assignedHr?->display_name
            ?: trim(($rec->assignedHr?->first_name ?? '') . ' ' . ($rec->assignedHr?->last_name ?? ''));

        return response()->json([
            'recruitment' => [
                'id'               => (string) $rec->id,
                'code'             => $rec->code,
                'jobTitle'         => $rec->job_title,
                'department'       => $rec->department?->name,
                'designation'      => $rec->designation?->name,
                'employmentType'   => $rec->employment_type,
                'openings'         => (int) $rec->openings,
                'experience'       => $rec->experience,
                'qualification'    => $rec->qualification,
                'workMode'         => $rec->work_mode,
                'priority'         => $rec->priority,
                'hiringManagerRaw' => $mgrName ?: null,
                'assignedHrName'   => $hrName ?: null,
                'startDate'        => optional($rec->start_date)->toDateString(),
                'deadline'         => optional($rec->deadline)->toDateString(),
                'status'           => $rec->status,
            ],
        ]);
    }

    public function store(Request $request)
    {
        $this->authorize($request, 'can_add');
        $this->askStoreChecksTogether($request);
        $data = $this->validatePayload($request);
        $this->normaliseReferral($data);

        $created = DB::transaction(function () use ($request, $data) {
            $auth = $request->user();
            $parent = $this->loadParentRecruitment($request, (int) $data['recruitment_id']);
            $this->guardRecruitmentOpen($parent);

            /* The two address checks an add makes (already an employee of this
               branch, in guardDuplicate(); already a candidate or invite, in the
               model's saving hook) were four queries, one per source. Asked here
               together, with the same arguments both make, in one round trip;
               they then read the answers. Same order of checks, same messages. */
            $email = trim((string) ($data['email'] ?? ''));
            if ($email !== '' && $parent->client_id) {
                /* The saving hook asks the candidate question with the address's
                   rows in other recruitments ignored (sameEmailOwnerRows()); when
                   askStoreChecksTogether() read those, ask it the same way, or the
                   answer kept here is not the one the hook looks up. */
                $owners = $this->storeChecks['owners:' . (int) $data['recruitment_id'] . ':' . mb_strtolower($email)] ?? [];
                \App\Support\EmailGuard::warmTogether([
                    ['employee', $email, (int) $parent->client_id, [], $parent->branch_id === null ? null : (int) $parent->branch_id],
                    ['candidate', $email, $parent->client_id, $owners, $parent->branch_id],
                    ['login', $email, (int) $parent->client_id, [], $parent->branch_id === null ? null : (int) $parent->branch_id],
                ]);
            }

            $this->guardDuplicate($data, (int) $data['recruitment_id'], null, $parent);
            // A brand-new candidate may be created straight as Selected — honour
            // the openings-full rule here too.
            $this->assertOpeningAvailable((int) $parent->id, $data['status'] ?? null, null, null, $this->storeChecks['opening:' . (int) $parent->id] ?? null);

            $payload = array_merge($data, [
                'client_id'  => $parent->client_id,
                'branch_id'  => $parent->branch_id,
                'created_by' => $auth?->id,
            ]);

            if ($request->hasFile('cv')) {
                [$path, $original] = $this->storeCv($request->file('cv'), $parent->client_id, $parent->id);
                $payload['cv_path']          = $path;
                $payload['cv_original_name'] = $original;
            }

            $row = Candidate::create($payload);
            /* self::WITH is the recruitment's id, code and job_title, and that
               recruitment is $parent, read a moment ago in this transaction:
               the same three values are attached instead of fetched again. */
            $row->setRelation('recruitment', (new Recruitment)->newFromBuilder([
                'id'        => $parent->getRawOriginal('id'),
                'code'      => $parent->getRawOriginal('code'),
                'job_title' => $parent->getRawOriginal('job_title'),
            ]));

            return response()->json($this->serialize($row), 201);
        });

        return $this->withOverviewAfterCreate($request, $created, (int) $data['recruitment_id']);
    }

    /**
     * with_overview=1 on an add: the screen re-reads the recruitment's header,
     * tile counts and current page of candidates straight after every add (GET
     * /recruitments/{id}/candidates/overview?with_list=1...), a second round
     * trip from the browser. The add answers it too, once its row is committed,
     * under `overview`: exactly what that GET answers for the same user, with
     * the parameters the screen would send it (overview_list_page,
     * overview_list_per_page, overview_list_status_group, overview_list_search,
     * overview_branch_id). Without the flag, or if the overview would not
     * answer 200, the reply is the add's own, unchanged.
     */
    private function withOverviewAfterCreate(Request $request, $created, int $recruitmentId, int $okStatus = 201)
    {
        if (!$request->boolean('with_overview') || $created->getStatusCode() !== $okStatus) return $created;

        $query = ['with_list' => 1];
        foreach (['list_page', 'list_per_page', 'list_status_group', 'list_search', 'branch_id'] as $k) {
            $v = $request->input('overview_' . $k);
            if ($v !== null && $v !== '') $query[$k] = $v;
        }
        $sub = Request::create("/api/recruitments/{$recruitmentId}/candidates/overview", 'GET', $query);
        $sub->setUserResolver($request->getUserResolver());

        try {
            $overview = $this->recruitmentOverview($sub, $recruitmentId);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface | \Illuminate\Validation\ValidationException | \Illuminate\Database\Eloquent\ModelNotFoundException $e) {
            return $created;
        }

        $own  = (string) $created->getContent();
        $side = (string) $overview->getContent();
        if ($overview->getStatusCode() !== 200 || !str_starts_with($own, '{') || !str_ends_with($own, '}') || !str_starts_with($side, '{')) return $created;

        return $created->setJson(substr($own, 0, -1) . ($own === '{}' ? '' : ',') . '"overview":' . $side . '}');
    }

    public function update(Request $request, $id)
    {
        $this->authorize($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id);

        $data = $this->validatePayload($request, $row->id);
        $this->normaliseReferral($data);
        $this->guardDuplicate($data, $row->recruitment_id, $row->id);

        // Editing the candidate must honour the same openings-full rule as the
        // list-view "mark Selected" action — selecting here was bypassing it.
        $this->assertOpeningAvailable($row->recruitment_id, $data['status'] ?? null, $row->id, $row->status);

        $oldPath = $row->cv_path;
        if ($request->hasFile('cv')) {
            [$path, $original] = $this->storeCv($request->file('cv'), $row->client_id, $row->recruitment_id);
            $data['cv_path']          = $path;
            $data['cv_original_name'] = $original;
        }

        $row->update($data);

        if ($request->hasFile('cv') && $oldPath && $oldPath !== ($data['cv_path'] ?? null)) {
            Storage::disk('public')->delete($oldPath);
        }

        /* resolveRow() read the recruitment with the candidate, and the save
           wrote nothing to recruitments: unless the candidate moved to another
           one, the relation it holds is what reading it again returns. */
        if ($row->wasChanged('recruitment_id') || !$row->relationLoaded('recruitment')) {
            $row->load(self::WITH);
        }
        return response()->json($this->serialize($row));
    }

    public function destroy(Request $request, $id)
    {
        $this->authorize($request, 'can_delete');
        $row = $this->resolveRow($request, (int) $id);
        $this->guardHierarchicalAction($request->user(), $row, 'delete');

        $row->delete();
        return response()->json(['message' => 'Candidate removed.']);
    }

    public function downloadCv(Request $request, $id)
    {
        $this->authenticateFromQueryToken($request);
        $this->authorize($request, 'can_view');

        /* Same tenant/branch scope as resolveRow(), without the recruitment it
           also loads: a download needs the file's path and name, nothing else. */
        $q = Candidate::query();
        $this->applyScope($q, $request->user());
        $row = $q->findOrFail((int) $id, ['id', 'cv_path', 'cv_original_name']);
        if (empty($row->cv_path)) {
            abort(404, 'No CV uploaded for this candidate.');
        }

        $disk = Storage::disk('public');
        $filename = $row->cv_original_name ?: basename($row->cv_path);

        /* On Azure, exists(), then the Content-Type and the Content-Length
           download() asks for, were three calls to the blob service for the
           same blob properties, each a network round trip, before the file
           itself was fetched. They are read once here and handed to
           download(), which then asks for neither: the same headers, in the
           same order. A missing blob is the same 404; any other failure is the
           exception exists() threw. Other disks as before. */
        $adapter = method_exists($disk, 'getAdapter') ? $disk->getAdapter() : null;
        if ($adapter instanceof \League\Flysystem\AzureBlobStorage\AzureBlobStorageAdapter) {
            $path = (new \League\Flysystem\WhitespacePathNormalizer())->normalizePath($row->cv_path);
            try {
                $attrs = $adapter->fileSize($path);
            } catch (\League\Flysystem\UnableToRetrieveMetadata $e) {
                $cause = $e->getPrevious();
                if ($cause instanceof \MicrosoftAzure\Storage\Common\Exceptions\ServiceException && $cause->getCode() === 404) {
                    abort(404, 'CV file is missing on the server.');
                }
                throw \League\Flysystem\UnableToCheckFileExistence::forLocation($path, $cause ?? $e);
            }
            return $disk->download($row->cv_path, $filename, [
                'Content-Type'   => $attrs->mimeType(),
                'Content-Length' => $attrs->fileSize(),
            ]);
        }

        if (!$disk->exists($row->cv_path)) {
            abort(404, 'CV file is missing on the server.');
        }

        return $disk->download($row->cv_path, $filename);
    }

    private function authenticateFromQueryToken(Request $request): void
    {
        if (!$request->user() && $request->bearerToken()) {
            $token = \Laravel\Sanctum\PersonalAccessToken::findToken($request->bearerToken());
            if ($token) {
                $request->setUserResolver(fn () => $token->tokenable);
            }
        }
        if (!$request->user() && $request->query('token')) {
            $token = \Laravel\Sanctum\PersonalAccessToken::findToken($request->query('token'));
            if ($token) {
                $request->setUserResolver(fn () => $token->tokenable);
            } else {
                abort(401, 'Invalid token');
            }
        }
        if (!$request->user()) {
            abort(401, 'Unauthorized');
        }
    }

    /**
     * Block putting a candidate into an opening-occupying status (Selected /
     * Offered) once every opening on the recruitment is already filled.
     * Shared by store(), update() and updateStatus() so no path can bypass it.
     * $excludeId / $currentStatus are null when creating a brand-new candidate.
     */
    private const OCCUPYING = ['Selected', 'Offered'];

    /** Whether assertOpeningAvailable() has anything to check for this change. */
    private static function claimsOpening(?string $newStatus, ?string $currentStatus): bool
    {
        // Only guards a transition INTO an occupying status; re-saving a
        // candidate that is already Selected/Offered is fine.
        return $newStatus && in_array($newStatus, self::OCCUPYING, true) && !in_array($currentStatus, self::OCCUPYING, true);
    }

    /** The two reads assertOpeningAvailable() makes, for a caller sending them with others. */
    private static function openingQueries(int $recruitmentId, ?int $excludeId): array
    {
        $query = Candidate::query()
            ->where('recruitment_id', $recruitmentId)
            ->whereIn('status', self::OCCUPYING);
        if ($excludeId) {
            $query->where('id', '!=', $excludeId);
        }
        return [
            'opening_rec'    => Recruitment::query()->whereKey($recruitmentId)->select(['id', 'code', 'openings'])->limit(1),
            'opening_filled' => $query->toBase()->selectRaw('count(*) as aggregate'),
        ];
    }

    /** @param array|null $pre openingQueries()' rows, when the caller already read them */
    private function assertOpeningAvailable(int $recruitmentId, ?string $newStatus, ?int $excludeId = null, ?string $currentStatus = null, ?array $pre = null): void
    {
        if (!self::claimsOpening($newStatus, $currentStatus)) {
            return;
        }
        if ($pre !== null) {
            $rec    = isset($pre['opening_rec'][0]) ? (object) $pre['opening_rec'][0] : null;
            $filled = (int) ($pre['opening_filled'][0]['aggregate'] ?? 0);
            if (!$rec) {
                return;
            }
        } else {
            $rec = Recruitment::find($recruitmentId);
            if (!$rec) {
                return;
            }
            $q = self::openingQueries($recruitmentId, $excludeId);
            $filled = $q['opening_filled']->count();
        }
        if ($filled >= (int) $rec->openings) {
            throw ValidationException::withMessages([
                'status' => [sprintf(
                    'All %d opening(s) for %s are already filled — cannot select more candidates. Reject one of the existing selections first.',
                    (int) $rec->openings,
                    $rec->code ?: ('#' . $rec->id),
                )],
            ]);
        }
    }

    public function updateStatus(Request $request, $id)
    {
        $this->authorize($request, 'can_edit');
        $q = Candidate::query();
        $this->applyScope($q, $request->user());
        $row = $q->findOrFail((int) $id);

        $data = $request->validate([
            'status'           => ['required', Rule::in(self::STATUSES)],
            'rejection_reason' => 'nullable|string|max:100',
            'status_notes'     => 'nullable|string',
        ]);

        /* After the candidate, this used to read its recruitment, then the
           recruitment again and the selected count for the openings check, then
           the client's name for the decision mail: one round trip each. They
           depend only on the candidate, so they go together, beside the
           recruitment relation; the checks and the mail use what was read. */
        $also = [];
        if (self::claimsOpening($data['status'], $row->status)) {
            $also += self::openingQueries((int) $row->recruitment_id, $row->id);
        }
        $mails = ($data['status'] === 'Selected' && $row->status !== 'Selected')
            || ($data['status'] === 'Rejected' && $row->status !== 'Rejected');
        if ($mails) {
            $also['org'] = \App\Models\Client::query()->whereKey($row->client_id)->select('org_name')->limit(1);
        }
        $pre = \App\Support\FetchTogether::eager([$row], self::WITH, $also);
        $org = $mails ? ['org_name' => $pre['org'][0]['org_name'] ?? null] : null;

        $this->assertOpeningAvailable($row->recruitment_id, $data['status'], $row->id, $row->status, $also ? $pre : null);

        $previousStatus = $row->status;
        $row->update($data);

        /* $row is the candidate as just saved, with its recruitment already
           attached by resolveRow(). It was read again from the table for the
           mail (fresh()), its recruitment fetched a second time there, and a
           third time for the response below: three queries for values this
           request already holds. The queued mail stores the candidate's id
           and loads it again when it is sent, so what is mailed is the same. */
        if ($data['status'] === 'Selected' && $previousStatus !== 'Selected') {
            $this->notifyCandidateDecision($row, 'selected', $data['status_notes'] ?? null, null, $org);
        } elseif ($data['status'] === 'Rejected' && $previousStatus !== 'Rejected') {
            $this->notifyCandidateDecision($row, 'rejected', $data['status_notes'] ?? null, $data['rejection_reason'] ?? null, $org);
        }

        $row->loadMissing(self::WITH);
        /* with_overview: the screen reloads its header and list page right after
           a status change; that read is answered here, after the save, under
           `overview`, as it is for an add. Without the flag the reply is unchanged. */
        return $this->withOverviewAfterCreate($request, response()->json($this->serialize($row)), (int) $row->recruitment_id, 200);
    }

    /** @param array|null $client ['org_name' => ...] of the candidate's client, when the caller already read it */
    private function notifyCandidateDecision(Candidate $candidate, string $decision, ?string $notes = null, ?string $reason = null, ?array $client = null): void
    {
        if (!\App\Support\Settings::shouldSendMail()) return;
        $email = trim((string) ($candidate->email ?? ''));
        if ($email === '') return;

        try {
            $candidate->loadMissing('recruitment:id,code,job_title');
            $orgName = ($client !== null ? $client['org_name'] : \App\Models\Client::find($candidate->client_id)?->org_name)
                ?? config('mail.from.name', 'Cross Border Command');
            $jobTitle = $candidate->recruitment?->job_title;

            $mailable = $decision === 'selected'
                ? new \App\Mail\CandidateSelectedMail($candidate, $orgName, $jobTitle, $notes)
                : new \App\Mail\CandidateRejectedMail($candidate, $orgName, $jobTitle, $reason, $notes);

            /* Queued, not sent. Measured on this endpoint: the status change
               itself is 81ms, and the SMTP round trip took it to 690ms — the
               decision is recorded either way and the catch below only logs,
               so nobody was waiting on it for a reason. (#145/#146) */
            \Illuminate\Support\Facades\Mail::to($email)->queue($mailable);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Candidate decision mail failed', [
                'candidate_id' => $candidate->id,
                'decision'     => $decision,
                'error'        => $e->getMessage(),
            ]);
        }
    }

    private function normaliseReferral(array &$data): void
    {
        if (!array_key_exists('source', $data)) return;
        if (($data['source'] ?? null) !== 'Referral') {
            $data['referred_by_id']   = null;
            $data['referred_by_name'] = null;
        }
    }

    private const CSV_COLUMNS = [
        'Name', 'Email', 'Mobile', 'Experience', 'Qualification',
        'Current Salary', 'Expected Salary',
        'Notice Period', 'Source', 'Status',
    ];

    private const IMPORT_STATUS_MAP = [
        'final round selected' => 'Final Interview',
        'final interview'      => 'Final Interview',
        'selected'             => 'Selected',
    ];

    public function sample(Request $request)
    {
        $this->authorize($request, 'can_view');

        $sampleRow = [
            'Priya Sharma', 'priya.s@example.com', '+91 9812345678', '5', 'B.Tech',
            '15', '22', '30 Days', 'LinkedIn', 'Final Round Selected',
        ];

        return $this->csvResponse('candidates_sample.csv', [
            self::CSV_COLUMNS,
            $sampleRow,
        ]);
    }

    public function import(Request $request)
    {
        $this->authorize($request, 'can_add');

        $request->validate([
            'recruitment_id' => 'required|integer|exists:recruitments,id',
            'file'           => 'required|file|mimes:csv,txt,xlsx,xls|max:10240',
        ]);

        $parent = $this->loadParentRecruitment($request, (int) $request->input('recruitment_id'));
        $this->guardRecruitmentOpen($parent);

        $rows = $this->parseUpload($request->file('file'));
        if ($rows === null) {
            throw ValidationException::withMessages([
                'file' => ['Could not read the file. Please upload a CSV or .xlsx exported from the Sample template.'],
            ]);
        }
        if (count($rows) <= 1) {
            throw ValidationException::withMessages([
                'file' => ['The file is empty — only a header row was found.'],
            ]);
        }

        $header = array_map(fn ($v) => $this->normaliseHeader($v), $rows[0]);
        $dataRows = array_slice($rows, 1);

        $colIdx = [];
        foreach (self::CSV_COLUMNS as $expected) {
            $key = $this->normaliseHeader($expected);
            $idx = array_search($key, $header, true);
            if ($idx !== false) $colIdx[$expected] = $idx;
        }
        if (!isset($colIdx['Name'])) {
            throw ValidationException::withMessages([
                'file' => ['Required column "Name" was not found in the file.'],
            ]);
        }

        $created = 0;
        $skipped = 0;
        $errors  = [];
        $auth    = $request->user();

        $openings      = (int) $parent->openings;
        $selectedCount = Candidate::query()
            ->where('recruitment_id', $parent->id)
            ->whereIn('status', ['Selected', 'Offered'])
            ->count();

        /* Resolve every address in the file in one pass per source.
           Candidate uses EnforcesUniqueEmail, so saving a row asks
           EmailGuard::conflict() — one query per source, per row. A 152-row
           file was 456 queries and 49s on the server. The same client_id and
           branch_id go on each row below, so these are the exact lookups the
           saving hook is about to make. (#145/#146 import) */
        $fileEmails = array_map(fn ($row) => $this->mapImportRow($row, $colIdx)['email'] ?? null, $dataRows);

        /* The saving hook first asks Candidate::sameEmailOwnerRows() which
           candidates hold the address in OTHER recruitments (one query per
           row), then asks the guard with those rows ignored, a key warm() below
           does not cover when there are any (an address already used in another
           recruitment: one more query per source, per row). A 258-row file
           re-imported into a second recruitment was ~28s. Both are answered
           here for the whole file: the owners in one query, the guard questions
           that carry them in one round trip. Same queries' answers, same order
           of checks; the hook reads them instead of asking. */
        $existingEmails = Candidate::query()
            ->where('recruitment_id', $parent->id)
            ->whereNotNull('email')
            ->pluck('email')
            ->map(fn ($e) => mb_strtolower(trim((string) $e)))
            ->filter()
            ->flip();

        // An address this recruitment already has is turned away as a duplicate
        // before any save, so nothing will ask about it.
        $needles = [];
        foreach ($fileEmails as $e) {
            $n = \App\Support\EmailGuard::normalise($e);
            if ($n !== '' && !isset($existingEmails[$n])) $needles[$n] = [];
        }
        if ($needles) {
            $ownerRows = Candidate::query()
                ->whereIn(DB::raw('LOWER(email)'), array_map('strval', array_keys($needles)))
                ->where('recruitment_id', '!=', $parent->id)
                ->toBase()
                ->get(['id', DB::raw('LOWER(email) as eg_needle')]);
            foreach ($ownerRows as $r) {
                if (array_key_exists((string) $r->eg_needle, $needles)) {
                    $needles[(string) $r->eg_needle][] = ['table' => 'candidates', 'id' => (int) $r->id];
                }
            }
            $asks = [];
            foreach ($needles as $n => $owners) {
                \App\Support\RequestMemo::put(Candidate::emailOwnersMemoKey((int) $parent->id, (string) $n), $owners);
                if ($owners) $asks[] = ['candidate', (string) $n, $parent->client_id, $owners, $parent->branch_id];
            }
            if ($asks) \App\Support\EmailGuard::warmTogether($asks);
        }

        \App\Support\EmailGuard::warm(
            'candidate',
            array_values(array_filter(array_keys($needles), fn ($n) => !$needles[$n])),
            $parent->client_id,
            [],
            $parent->branch_id,
        );

        /* One INSERT for the file instead of one per row. Against a database on
           another machine each row's own INSERT was a round trip, and that was
           the whole cost of an import: a 5 kB file is ~60 of them.
           Every row still goes through the model first, so nothing about a row
           changes: its fill rules and the email mutator shape the values, and
           the model's `saving` / `creating` listeners (the unique-email guard)
           run for it and can reject the file exactly as they did. Only the
           write is collected. If the model ever gains a `created` / `saved`
           listener (an observer that must run per row), rows are saved one by
           one again, as before. */
        $events    = Candidate::getEventDispatcher();
        $listening = fn (string $event) => $events
            && isset($events->getRawListeners()["eloquent.{$event}: " . Candidate::class]);
        $collect   = !$listening('created') && !$listening('saved');
        $pending   = [];

        DB::beginTransaction();
        try {
        foreach ($dataRows as $i => $row) {
            $rowNum = $i + 2;
            $isEmpty = true;
            foreach ($row as $cell) { if (trim((string) $cell) !== '') { $isEmpty = false; break; } }
            if ($isEmpty) continue;

            $payload = $this->mapImportRow($row, $colIdx);

            $validator = \Illuminate\Support\Facades\Validator::make($payload, [
                'name'                => ['required', 'string', 'max:150', "regex:/^[A-Za-z][A-Za-z .'\\-]*$/"],
                'email'               => self::EMAIL_RULES,
                'mobile'              => 'nullable|string|max:30',
                'experience_years'    => 'nullable|numeric|min:0|max:99.99',
                'qualification'       => 'nullable|string|max:191',
                'current_salary_lpa'  => 'nullable|numeric|min:0|max:9999.99',
                'expected_salary_lpa' => 'nullable|numeric|min:0|max:9999.99',
                'notice_period'       => ['nullable', Rule::in(self::NOTICE_PERIODS)],
                'source'              => ['nullable', Rule::in(self::SOURCES)],
            ], [
                'name.required' => 'Name is required.',
                'name.regex'    => "Name may only contain letters, spaces and . ' - (no special characters or blank names).",
            ]);
            if ($validator->fails()) {
                $skipped++;
                $errors[] = ['row' => $rowNum, 'message' => $validator->errors()->first()];
                continue;
            }

            $rawStatus = mb_strtolower(trim((string) ($payload['status'] ?? '')));
            $mappedStatus = self::IMPORT_STATUS_MAP[$rawStatus] ?? null;
            if ($mappedStatus === null) {
                $skipped++;
                $errors[] = ['row' => $rowNum, 'message' => 'Status must be "Final Round Selected" or "Selected" — this row was not imported.'];
                continue;
            }
            $payload['status'] = $mappedStatus;

            if (!empty($payload['email'])) {
                $emailKey = mb_strtolower(trim((string) $payload['email']));
                $exists   = isset($existingEmails[$emailKey]);
                if ($exists) {
                    $skipped++;
                    $errors[] = ['row' => $rowNum, 'message' => "Duplicate email — already linked to this recruitment."];
                    continue;
                }
            }

            if ($mappedStatus === 'Selected' && $selectedCount >= $openings) {
                $skipped++;
                $errors[] = ['row' => $rowNum, 'message' => sprintf(
                    'All %d opening(s) are already filled — this Selected candidate was not imported.',
                    $openings,
                )];
                continue;
            }

            $attributes = array_merge($payload, [
                'client_id'      => $parent->client_id,
                'branch_id'      => $parent->branch_id,
                'created_by'     => $auth?->id,
                'recruitment_id' => $parent->id,
            ]);
            if ($collect) {
                $model = new Candidate($attributes);
                // What save() does before it writes; a listener answering
                // false means "do not save this one", as it does there.
                $halted = $events && ($events->until('eloquent.saving: ' . Candidate::class, $model) === false
                    || $events->until('eloquent.creating: ' . Candidate::class, $model) === false);
                if (!$halted) {
                    $stamp     = $model->fromDateTime($model->freshTimestamp());
                    $pending[] = $model->getAttributes() + ['updated_at' => $stamp, 'created_at' => $stamp];
                }
            } else {
                Candidate::create($attributes);
            }
            $created++;
            if (!empty($payload['email'])) {
                $existingEmails[mb_strtolower(trim((string) $payload['email']))] = true;
            }
            if ($mappedStatus === 'Selected') $selectedCount++;
        }

        // Rows built from the same columns go together; in file order.
        $bySignature = [];
        foreach ($pending as $attrs) $bySignature[implode(',', array_keys($attrs))][] = $attrs;
        foreach ($bySignature as $group) {
            foreach (array_chunk($group, 500) as $chunk) Candidate::query()->insert($chunk);
        }

        DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        }

        return response()->json([
            'created' => $created,
            'skipped' => $skipped,
            'errors'  => $errors,
        ]);
    }

    public function export(Request $request)
    {
        $this->authorize($request, 'can_view');

        $q = Candidate::query();
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        if ($recId = $request->query('recruitment_id'))    $q->where('recruitment_id', $recId);
        if ($status = $request->query('status'))           $q->where('status', $status);
        if ($source = $request->query('source'))           $q->where('source', $source);
        if ($group = $request->query('status_group')) {
            $bucket = self::STATUS_GROUPS[$group] ?? null;
            if ($bucket === null) {
                return response()->json(['message' => 'Invalid status_group filter.'], 422);
            }
            $q->whereIn('status', $bucket);
        }
        if ($ids = $request->query('ids')) {
            $idList = array_filter(array_map('intval', explode(',', $ids)));
            if (!empty($idList)) $q->whereIn('id', $idList);
        }
        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('name', 'ilike', "%{$search}%")
                  ->orWhere('email', 'ilike', "%{$search}%")
                  ->orWhere('mobile', 'ilike', "%{$search}%");
            });
        }

        /* The file is eleven plain columns. Every column of every candidate
           was read (notes, address, CV paths, ...) and built into a model, and
           the recruitment codes fetched in a second query, to print ten of
           them. The ten are read as plain rows, with the code on the same row.
           Same filters, same order, same soft-delete rule on both tables. */
        $rows = $q->toBase()
            ->select([
                'name', 'email', 'mobile', 'experience_years', 'qualification',
                'current_salary_lpa', 'expected_salary_lpa', 'notice_period', 'source', 'status',
            ])
            ->selectSub(
                DB::table('recruitments')->select('code')
                    ->whereColumn('recruitments.id', 'candidates.recruitment_id')
                    ->whereNull('recruitments.deleted_at')->limit(1),
                'recruitment_code',
            )
            ->orderByDesc('id')
            ->get();

        $exportHeader = [
            'Name', 'Email', 'Mobile', 'Experience', 'Qualification',
            'Current Salary', 'Expected Salary', 'Notice Period',
            'Source', 'Status', 'Recruitment ID',
        ];
        $data = $rows->map(function ($c) {
            return [
                $c->name,
                $c->email ?? '',
                $c->mobile ?? '',
                $c->experience_years !== null ? (string) (float) $c->experience_years : '',
                $c->qualification ?? '',
                $c->current_salary_lpa  !== null ? (string) (float) $c->current_salary_lpa  : '',
                $c->expected_salary_lpa !== null ? (string) (float) $c->expected_salary_lpa : '',
                $c->notice_period ?? '',
                $c->source ?? '',
                $c->status,
                $c->recruitment_code ?? '',
            ];
        })->all();

        $rows = array_merge([$exportHeader], $data);

        /* The server compresses JSON but not text/csv, so the file went out
           whole: ~30 kB for a few hundred candidates, more than the first TCP
           window, which cost the download an extra round trip (~230ms on dev).
           When the client accepts gzip (every browser does), the same CSV bytes
           go compressed; the browser unpacks them, so the file saved is byte
           for byte what it was. Otherwise it streams exactly as before. */
        if (in_array('gzip', $request->getEncodings(), true) && function_exists('gzencode')) {
            $fh = fopen('php://temp', 'w+');
            fwrite($fh, "\xEF\xBB\xBF");
            foreach ($rows as $row) {
                fputcsv($fh, $row);
            }
            rewind($fh);
            $csv = stream_get_contents($fh);
            fclose($fh);

            return response(gzencode($csv, 6), 200, [
                'Content-Type'        => 'text/csv; charset=UTF-8',
                'Content-Disposition' => \Symfony\Component\HttpFoundation\HeaderUtils::makeDisposition('attachment', 'candidates_export.csv', 'candidates_export.csv'),
                'Content-Encoding'    => 'gzip',
                'Vary'                => 'Accept-Encoding',
            ]);
        }

        return $this->csvResponse('candidates_export.csv', $rows);
    }

    private function csvResponse(string $filename, array $rows): \Symfony\Component\HttpFoundation\StreamedResponse
    {
        return response()->streamDownload(function () use ($rows) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            foreach ($rows as $row) {
                fputcsv($out, $row);
            }
            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    private function parseUpload($uploaded): ?array
    {
        $path = $uploaded?->getRealPath();
        if (!$path || !is_readable($path)) return null;

        $sig = (string) file_get_contents($path, false, null, 0, 8);

        if (str_starts_with($sig, "PK\x03\x04")) {
            return $this->parseXlsx($uploaded);
        }
        if (str_starts_with($sig, "\xD0\xCF\x11\xE0")) {
            throw ValidationException::withMessages([
                'file' => ['Legacy .xls files aren\'t supported — open the file and "Save As" .xlsx or .csv, then re-upload.'],
            ]);
        }
        return $this->parseCsv($uploaded);
    }

    private function parseXlsx($uploaded): ?array
    {
        $path = $uploaded?->getRealPath();
        if (!$path || !is_readable($path)) return null;

        $zip = new \ZipArchive();
        if ($zip->open($path) !== true) return null;

        try {
            $shared = [];
            $ssXml = $zip->getFromName('xl/sharedStrings.xml');
            if ($ssXml !== false) {
                $sst = $this->loadXlsxXml($ssXml);
                if ($sst !== null) {
                    foreach ($sst->si as $si) {
                        $text = '';
                        foreach ($si->xpath('.//t') as $t) { $text .= (string) $t; }
                        $shared[] = $text;
                    }
                }
            }

            $sheetEntry = null;
            if ($zip->locateName('xl/worksheets/sheet1.xml') !== false) {
                $sheetEntry = 'xl/worksheets/sheet1.xml';
            } else {
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    $name = $zip->getNameIndex($i);
                    if ($name !== false && preg_match('#^xl/worksheets/sheet\d+\.xml$#', $name)) {
                        if ($sheetEntry === null || strcmp($name, $sheetEntry) < 0) $sheetEntry = $name;
                    }
                }
            }
            if ($sheetEntry === null) return null;

            $sheetXml = $zip->getFromName($sheetEntry);
            if ($sheetXml === false) return null;
            $sheet = $this->loadXlsxXml($sheetXml);
            if ($sheet === null || !isset($sheet->sheetData)) return [];

            $rows = [];
            foreach ($sheet->sheetData->row as $row) {
                $cells = [];
                $maxIdx = -1;
                foreach ($row->c as $c) {
                    $colIdx = $this->xlsxColumnIndex((string) $c['r']);
                    $type   = (string) $c['t'];
                    if ($type === 's') {
                        $val = $shared[(int) $c->v] ?? '';
                    } elseif ($type === 'inlineStr') {
                        $val = '';
                        foreach ($c->is->xpath('.//t') as $t) { $val .= (string) $t; }
                    } elseif ($type === 'b') {
                        $val = ((string) $c->v === '1') ? 'TRUE' : 'FALSE';
                    } else {
                        $val = (string) $c->v;
                    }
                    $cells[$colIdx] = $val;
                    if ($colIdx > $maxIdx) $maxIdx = $colIdx;
                }
                $rowArr = [];
                for ($k = 0; $k <= $maxIdx; $k++) {
                    $rowArr[] = $cells[$k] ?? '';
                }
                $rows[] = $rowArr;
            }
            return $rows;
        } finally {
            $zip->close();
        }
    }

    private function loadXlsxXml(string $xml): ?\SimpleXMLElement
    {
        $xml = preg_replace('/\sxmlns="[^"]*"/', '', $xml, 1);
        $prev = libxml_use_internal_errors(true);
        $node = simplexml_load_string($xml);
        libxml_use_internal_errors($prev);
        return $node === false ? null : $node;
    }

    private function xlsxColumnIndex(string $ref): int
    {
        if (!preg_match('/^([A-Za-z]+)/', $ref, $m)) return 0;
        $letters = strtoupper($m[1]);
        $idx = 0;
        for ($i = 0, $len = strlen($letters); $i < $len; $i++) {
            $idx = $idx * 26 + (ord($letters[$i]) - 64);
        }
        return $idx - 1;
    }

    private function parseCsv($uploaded): ?array
    {
        $path = $uploaded->getRealPath();
        if (!$path || !is_readable($path)) return null;

        $contents = file_get_contents($path);
        if ($contents === false) return null;

        if (str_starts_with($contents, "\xEF\xBB\xBF")) {
            $contents = substr($contents, 3);
        }

        $delimiter = $this->detectDelimiter($contents);

        $rows = [];
        $fh = fopen('php://memory', 'r+');
        if ($fh === false) return null;
        fwrite($fh, $contents);
        rewind($fh);
        while (($row = fgetcsv($fh, 0, $delimiter)) !== false) {
            $rows[] = $row;
        }
        fclose($fh);
        return $rows;
    }

    private function detectDelimiter(string $contents): string
    {
        $firstLine = strtok($contents, "\r\n");
        if ($firstLine === false) return ',';

        $best = ',';
        $bestCount = 0;
        foreach ([',', ';', "\t"] as $candidate) {
            $count = count(str_getcsv($firstLine, $candidate));
            if ($count > $bestCount) {
                $bestCount = $count;
                $best = $candidate;
            }
        }
        return $best;
    }

    private function normaliseHeader($v): string
    {
        $v = strtolower(trim((string) $v));
        $v = trim($v, "\xEF\xBB\xBF\"' ");
        return preg_replace('/\s+/', ' ', $v);
    }

    private function mapImportRow(array $row, array $colIdx): array
    {
        $val = function (string $col) use ($row, $colIdx) {
            $i = $colIdx[$col] ?? null;
            if ($i === null || !array_key_exists($i, $row)) return null;
            $v = trim((string) $row[$i]);
            return $v === '' ? null : $v;
        };

        return [
            'name'                => $val('Name'),
            'email'               => $val('Email'),
            'mobile'              => $val('Mobile'),
            'experience_years'    => $val('Experience'),
            'qualification'       => $val('Qualification'),
            'current_salary_lpa'  => $val('Current Salary'),
            'expected_salary_lpa' => $val('Expected Salary'),
            'notice_period'       => $val('Notice Period'),
            'source'              => $val('Source'),
            'status'              => $val('Status'),
        ];
    }

    private function authorize(Request $request, string $perm): void
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');
        if ($user->isSuperAdmin()) return;

        $moduleId = Module::idForSlug(self::MODULE_SLUG);
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Recruitment module not enabled.');
        }

        // Read once per request: the candidates overview runs two handlers
        // (summary and stats), and each asked this again.
        $allowed = \App\Support\UserPermissions::allows($user->id, $moduleId, $perm);
        if (!$allowed) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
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

    private function applyRecruitmentScope($q, $user, ?int $branchFilter = null): void
    {
        $this->applyScope($q, $user, $branchFilter);
    }

    private function resolveRow(Request $request, int $id): Candidate
    {
        $q = Candidate::query()->with(self::WITH);
        $this->applyScope($q, $request->user());
        return $q->findOrFail($id);
    }

    private function loadParentRecruitment(Request $request, int $recruitmentId): Recruitment
    {
        $q = Recruitment::query();
        $this->applyRecruitmentScope($q, $request->user());
        return $q->findOrFail($recruitmentId);
    }

    private function guardRecruitmentOpen(Recruitment $parent): void
    {
        $overdue = $parent->deadline && $parent->deadline->lt(today());
        $closed  = in_array($parent->status, ['Completed', 'Cancelled', 'Expired'], true);

        if ($closed || ($parent->status === 'In Progress' && $overdue)) {
            throw ValidationException::withMessages([
                'recruitment_id' => [
                    'This recruitment is closed or past its deadline — reopen it (extend the deadline) before adding candidates.',
                ],
            ]);
        }
    }

    private function guardHierarchicalAction($user, Candidate $row, string $verb): void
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
            abort(403, "You cannot {$verb} this candidate — created by a higher-privileged user.");
        }
    }

    private function guardDuplicate(array $data, int $recruitmentId, ?int $excludeId, ?Recruitment $parent = null): void
    {
        $email = trim((string) ($data['email'] ?? ''));
        if ($email !== '') {
            $q = Candidate::query()
                ->where('recruitment_id', $recruitmentId)
                ->whereRaw('LOWER(email) = ?', [mb_strtolower($email)]);
            if ($excludeId !== null) $q->where('id', '!=', $excludeId);

            $asked = $excludeId === null ? "email:{$recruitmentId}:" . mb_strtolower($email) : null;
            $existing = ($asked !== null && array_key_exists($asked, $this->storeChecks))
                ? ($this->storeChecks[$asked] ? (object) $this->storeChecks[$asked] : null)
                : $q->first(['id', 'name']);
            if ($existing) {
                throw ValidationException::withMessages([
                    'email' => [sprintf(
                        'A candidate with this email is already linked to this recruitment (%s).',
                        $existing->name,
                    )],
                ]);
            }

            // The email must not already belong to an employee of this recruitment's
            // branch — that person is on the roster, not a candidate.
            // store() has just loaded this recruitment; it is not read again for
            // the two ids needed here.
            $rec = $parent ?? Recruitment::find($recruitmentId, ['id', 'client_id', 'branch_id']);
            if ($rec && $rec->client_id) {
                $conflict = \App\Support\EmailGuard::conflict(
                    'employee',
                    $email,
                    (int) $rec->client_id,
                    [],
                    $rec->branch_id === null ? null : (int) $rec->branch_id,
                );
                if ($conflict) {
                    throw ValidationException::withMessages([
                        'email' => ['This email is already taken by an employee ' . $conflict['where'] . '.'],
                    ]);
                }

                // ...and must not already be a USER login in this branch — a branch
                // admin / HR user who is not on the employee roster. (QA #82)
                $userConflict = \App\Support\EmailGuard::conflict(
                    'login',
                    $email,
                    (int) $rec->client_id,
                    [],
                    $rec->branch_id === null ? null : (int) $rec->branch_id,
                );
                if ($userConflict) {
                    throw ValidationException::withMessages([
                        'email' => ['This email is already registered to a user ' . $userConflict['where'] . '.'],
                    ]);
                }
            }
        }

        $mobileDigits = preg_replace('/\D/', '', (string) ($data['mobile'] ?? ''));
        if ($mobileDigits !== '') {
            $q = Candidate::query()
                ->where('recruitment_id', $recruitmentId)
                ->whereRaw("regexp_replace(COALESCE(mobile, ''), '\\D', '', 'g') = ?", [$mobileDigits]);
            if ($excludeId !== null) $q->where('id', '!=', $excludeId);

            $asked = $excludeId === null ? "mobile:{$recruitmentId}:" . $mobileDigits : null;
            $existing = ($asked !== null && array_key_exists($asked, $this->storeChecks))
                ? ($this->storeChecks[$asked] ? (object) $this->storeChecks[$asked] : null)
                : $q->first(['id', 'name']);
            if ($existing) {
                throw ValidationException::withMessages([
                    'mobile' => [sprintf(
                        'A candidate with this mobile number is already linked to this recruitment (%s).',
                        $existing->name,
                    )],
                ]);
            }
        }
    }

    /** What askStoreChecksTogether() learned, by key; empty on every other path. */
    private array $storeChecks = [];

    /**
     * Adding a candidate asked four separate questions before saving: does the
     * recruitment exist, does the referring employee exist, is the email already
     * on this recruitment, is the mobile already on it. Against the remote
     * database each is a round trip; they are sent as one. The queries are the
     * ones the exists rules and guardDuplicate() run, and each answer is used at
     * the same point as before, so the order of the checks and their messages do
     * not change. Only a plain whole-number id is asked this way; anything else
     * is left to the ordinary rule.
     */
    private function askStoreChecksTogether(Request $request): void
    {
        $this->storeChecks = [];
        $plainId = fn ($v) => is_int($v) ? $v >= 0 : (is_string($v) && $v !== '' && strlen($v) <= 18 && ctype_digit($v));

        $q = [];
        $recId = $request->input('recruitment_id');
        if ($plainId($recId)) {
            $recId = (int) $recId;
            $q['exists:recruitment_id'] = DB::table('recruitments')->select('id')->where('id', $recId)->limit(1);

            $email = $request->input('email');
            if (is_string($email) && trim($email) !== '') {
                $email = mb_strtolower(trim($email));
                $q["email:{$recId}:{$email}"] = Candidate::query()->select('id', 'name')
                    ->where('recruitment_id', $recId)
                    ->whereRaw('LOWER(email) = ?', [$email])
                    ->limit(1);
                // What Candidate::sameEmailOwnerRows() asks when the row is saved.
                $q['owners'] = Candidate::query()->select('id')
                    ->whereRaw('LOWER(email) = ?', [$email])
                    ->where('recruitment_id', '!=', $recId);
                $ownersFor = [$recId, $email];
            }
            // The openings check of an add straight into Selected / Offered.
            $status = $request->input('status');
            if (is_string($status) && self::claimsOpening($status, null)) {
                $q += self::openingQueries($recId, null);
                $openingFor = $recId;
            }
            $mobile = $request->input('mobile');
            if (is_string($mobile) && ($digits = preg_replace('/\D/', '', $mobile)) !== '') {
                $q["mobile:{$recId}:{$digits}"] = Candidate::query()->select('id', 'name')
                    ->where('recruitment_id', $recId)
                    ->whereRaw("regexp_replace(COALESCE(mobile, ''), '\\D', '', 'g') = ?", [$digits])
                    ->limit(1);
            }
        }
        $refId = $request->input('referred_by_id');
        if ($plainId($refId)) {
            $q['exists:referred_by_id'] = DB::table('employees')->select('id')->where('id', (int) $refId)->limit(1);
        }
        if (count($q) < 2) return;

        foreach (\App\Support\FetchTogether::run($q) as $key => $rows) {
            if ($key === 'owners') {
                // Left where the model's saving hook reads it, in the order it would read it.
                $owners = array_map(fn ($r) => ['table' => 'candidates', 'id' => (int) $r['id']], $rows);
                \App\Support\RequestMemo::put(Candidate::emailOwnersMemoKey($ownersFor[0], $ownersFor[1]), $owners);
                $this->storeChecks["owners:{$ownersFor[0]}:{$ownersFor[1]}"] = $owners;
                continue;
            }
            if ($key === 'opening_rec' || $key === 'opening_filled') {
                $this->storeChecks["opening:{$openingFor}"][$key] = $rows;
                continue;
            }
            $this->storeChecks[$key] = $rows[0] ?? null;
        }
    }

    /** The exists rule, answered from askStoreChecksTogether() when it asked. */
    private function existsRule(string $field, string $rule)
    {
        if (!array_key_exists("exists:{$field}", $this->storeChecks)) return $rule;

        return function ($attr, $value, $fail) use ($field) {
            if ($this->storeChecks["exists:{$field}"] === null) $fail('validation.exists')->translate();
        };
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $isUpdate = $id !== null;
        // Answers belong to the add they were asked for, never to an edit.
        if ($isUpdate) $this->storeChecks = [];

        return $request->validate([
            'recruitment_id'      => [$isUpdate ? 'sometimes' : 'required', 'integer', $this->existsRule('recruitment_id', 'exists:recruitments,id')],

            'name'                => [$isUpdate ? 'sometimes' : 'required', 'string', 'max:150', "regex:/^[A-Za-z][A-Za-z .'\\-]*$/"],
            'email'               => self::EMAIL_RULES,
            'mobile'              => ['nullable', 'string', 'max:20', 'regex:/^\+?[\d\s\-]*$/', function ($attr, $val, $fail) {
                $digits = preg_replace('/\D/', '', (string) $val);
                if ($digits === '') return;
                $len = strlen($digits);
                if ($len < 7 || $len > 15) $fail('Mobile must be 7–15 digits.');
            }],
            'current_address'     => 'nullable|string|max:500',
            'qualification'       => ['nullable', 'string', 'max:191', 'regex:/^[A-Za-z0-9 .,\/&()+\-]*$/', 'regex:/[A-Za-z]/'],
            'experience_years'    => 'nullable|numeric|min:0|max:99.99',
            'mode_of_transport'   => ['nullable', Rule::in(self::TRANSPORT_MODES)],
            'distance_km'         => 'nullable|numeric|min:0|max:99999.99',

            'current_salary_lpa'  => 'nullable|numeric|min:0|max:9999.99',
            'expected_salary_lpa' => 'nullable|numeric|min:0|max:9999.99',
            'notice_period'       => ['nullable', Rule::in(self::NOTICE_PERIODS)],

            'source'              => ['nullable', Rule::in(self::SOURCES)],
            'referred_by_id'      => ['nullable', 'integer', $this->existsRule('referred_by_id', 'exists:employees,id')],
            'referred_by_name'    => 'nullable|string|max:150',

            'cv'                  => 'nullable|file|mimes:' . self::CV_MIME_TYPES . '|max:' . self::CV_MAX_KB,

            'status'              => ['nullable', Rule::in(self::STATUSES)],
            'rejection_reason'    => 'nullable|string|max:100',
            'status_notes'        => 'nullable|string',
        ]);
    }

    private function storeCv($file, $clientId, $recruitmentId): array
    {
        $clientSlug = $clientId ? 'c' . $clientId : 'public';
        $folder = "candidates/{$clientSlug}/r{$recruitmentId}";

        $ext = strtolower($file->getClientOriginalExtension() ?: 'pdf');
        $filename = Str::random(16) . '.' . $ext;

        $path = $file->storeAs($folder, $filename, 'public');
        return [$path, $file->getClientOriginalName()];
    }

    private function serialize(Candidate $row): array
    {
        $arr = $row->toArray();
        $arr['recruitment_code']  = $row->recruitment?->code;
        $arr['recruitment_title'] = $row->recruitment?->job_title;
        $arr['experience_years'] = $row->experience_years !== null ? (float) $row->experience_years : 0;
        return $arr;
    }
}
