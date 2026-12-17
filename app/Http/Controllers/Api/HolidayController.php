<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\Holiday;
use App\Models\HolidayGroup;
use App\Models\Module;
use App\Models\Permission;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HolidayController extends Controller
{
    use ScopesHolidayTenant;

    private const MODULE_SLUG = 'hr.holiday';


    private const TYPES = ['Public', 'Restricted', 'Company', 'Regional', 'Optional'];

    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE = 200;

    public function index(Request $request)
    {
        // With the groups the user's grants are read anyway (their check), so this one is answered from them.
        $this->authorizeAction($request, 'can_view', $request->boolean('with_groups'));

        $q = Holiday::query()->with(['group:id,name']);
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        if ($request->filled('holiday_group_id')) {
            $ids = array_values(array_filter(array_map('intval', explode(',', (string) $request->query('holiday_group_id')))));
            $q->whereIn('holiday_group_id', $ids ?: [0]);
        }
        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('name', 'ilike', "%{$search}%")
                    ->orWhere('code', 'ilike', "%{$search}%")
                    ->orWhere('description', 'ilike', "%{$search}%");
            });
        }
        /* By NAME as well as id: the filter sheet is built from the distinct
           group names returned in `facets`, so names are what the client can
           send back. Filtering them in the browser would drop rows out of a
           page the server had already counted. */
        if ($group = trim((string) $request->query('group', ''))) {
            $names = array_values(array_filter(array_map('trim', explode(',', $group))));
            if ($names) $q->whereHas('group', fn ($g) => $g->whereIn('name', $names));
        }
        if ($type = $request->query('type')) {
            $types = array_values(array_filter(array_map('trim', explode(',', (string) $type))));
            if ($types) $q->whereIn('type', $types);
        }
        if ($year = $request->query('year')) {
            $years = array_values(array_filter(array_map('intval', explode(',', (string) $year))));
            if ($years) {
                $q->where(function ($w) use ($years) {
                    foreach ($years as $y) $w->orWhereYear('date', $y);
                });
            }
        }

        $q->orderBy('date')->orderBy('id');

        if ($request->has('per_page') || $request->has('page')) {
            $requested = $request->query('per_page');
            $perPage = is_numeric($requested) && (int) $requested > 0
                ? min(self::MAX_PER_PAGE, (int) $requested)
                : self::DEFAULT_PER_PAGE;

            /* On the page's first load the list's row count and the year options
               were two round trips; they are asked together, and the count is
               handed to the paginator in place of the one it would run. It is
               the paginator's own count: this query, without its ordering. */
            /* The page number is taken from THIS request. Left to the paginator it
               is read from the request the browser sent, which is the same thing
               for GET /holidays but not when the import answers with a refreshed
               list: that list would always have been page one. Anything that is
               not a whole number of one or more falls back to the paginator, as
               before. */
            $pageNo = filter_var($request->query('page'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) ?: null;

            $years = null;
            $total = null;
            $groupsSub = null;
            $groupNames = null;
            $pageRows = null;
            if (!$request->boolean('skip_years')) {
                /* The year options were read as every distinct date of the
                   calendar, each parsed for its year in PHP; with a few thousand
                   holidays that was most of the reply's work. The years
                   themselves are asked instead: the same set. */
                $parts = [
                    'total' => $q->clone()->reorder()->toBase()->selectRaw('count(*) as aggregate'),
                    'years' => $this->yearDatesQuery($request)->toBase()->cloneWithout(['columns', 'distinct'])
                        ->selectRaw('distinct extract(year from date)::int as y'),
                ];
                /* ?with_groups=1: the groups list (as GET /holiday-groups reads it)
                   and the names of the groups this calendar uses (what the rows'
                   `group` relation reads for a page) come in the same round trip. */
                $groupsQuery = null;
                if ($request->boolean('with_groups')) {
                    $groupsSub = $this->holidayGroupsRequest($request);
                    $groupsQuery = (new HolidayGroupController())->listQuery($groupsSub);
                    $parts['groups'] = $groupsQuery;
                    $parts['group_names'] = HolidayGroup::query()
                        ->whereIn('id', $q->clone()->reorder()->toBase()->select('holidays.holiday_group_id'))
                        ->select(['id', 'name']);
                    /* The page itself depends on nothing above either (the
                       group relation is set from group_names): it comes in the
                       same round trip, as paginate() would read it. */
                    $parts['page'] = $q->clone()->forPage($pageNo ?: \Illuminate\Pagination\Paginator::resolveCurrentPage('page'), $perPage);
                }
                $read = \App\Support\FetchTogether::run($parts);
                $total = (int) ($read['total'][0]['aggregate'] ?? 0);
                $years = array_column($read['years'], 'y');
                if (array_key_exists('page', $read)) {
                    // As PDO hands the columns over: timestamps with a space, not ISO's 'T'.
                    $pageRows = Holiday::hydrate(array_map(function ($r) {
                        foreach (['created_at', 'updated_at', 'deleted_at'] as $c) {
                            if (isset($r[$c]) && is_string($r[$c]) && ($r[$c][10] ?? '') === 'T') $r[$c][10] = ' ';
                        }
                        return $r;
                    }, $read['page']));
                }
                if ($groupsQuery !== null) {
                    \App\Support\RequestMemo::put(
                        HolidayGroupController::listRowsKey($groupsQuery),
                        \App\Support\FetchTogether::hydrate(HolidayGroup::class, $read['groups']),
                    );
                    $groupNames = \App\Support\FetchTogether::hydrate(HolidayGroup::class, $read['group_names'])->keyBy('id');
                    $q->setEagerLoads(array_diff_key($q->getEagerLoads(), ['group' => true]));
                }
            }

            if ($pageRows !== null) {
                // What paginate() builds from these rows and this total.
                $resolved = $pageNo ?: \Illuminate\Pagination\Paginator::resolveCurrentPage('page');
                $page = app()->makeWith(\Illuminate\Pagination\LengthAwarePaginator::class, [
                    'items'       => $total ? $pageRows : $q->getModel()->newCollection(),
                    'total'       => $total,
                    'perPage'     => $perPage,
                    'currentPage' => $resolved,
                    'options'     => ['path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page'],
                ]);
            } else {
                $page = $q->paginate($perPage, ['*'], 'page', $pageNo, $total);
            }
            if ($groupNames !== null) {
                // `group` as with() would match it: by holiday_group_id, none when unset or not found.
                foreach ($page->items() as $row) {
                    $row->setRelation('group', $row->holiday_group_id !== null ? $groupNames->get($row->holiday_group_id) : null);
                }
            }
            $this->stripGroupCounts($page->items());

            $payload = $page->toArray();
            /* The year options cover the whole calendar, whatever is filtered,
               so they are the same on every page turn, filter and search. A
               page that already has them says so (?skip_years=1) and they are
               not read again; without the flag they are returned as before. */
            if (!$request->boolean('skip_years')) {
                $payload['years'] = $years !== null
                    ? collect($years)->map(fn ($y) => $y === null ? null : (int) $y)->filter()->unique()->sortDesc()->values()->all()
                    : $this->yearOptions($request);
            }
            /* The filter sheet's options and counts, on request only.
             *
             * They were tallied in the browser from the whole calendar, which
             * only worked while the whole calendar was sent. Computed here
             * they stay exact once the list pages — and gated behind the flag
             * so turning a page does not re-pay for a sheet that has not
             * changed. (#172) */
            if ($request->boolean('with_facets')) {
                $payload['facets'] = $this->facetOptions($request);
            }
            /* ?with_groups=1: the holiday groups, as GET /holiday-groups answers
               them for the same branch, in the same reply. Opening the page asked
               for both at the same moment; over HTTP/1.1 the second needed a
               connection of its own. Left out if the caller may not read them,
               and the page then asks for them separately, as before. */
            if ($request->boolean('with_groups')) {
                $sub = $groupsSub ?? $this->holidayGroupsRequest($request);
                try {
                    $groups = (new HolidayGroupController())->index($sub);
                    if ($groups->getStatusCode() === 200) $payload['groups'] = $groups->getData(true);
                } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
                    // not readable for this user: the page asks GET /holiday-groups itself
                }
            }

            return response()->json($payload);
        }

        $rows = $q->get();
        $this->stripGroupCounts($rows);

        return response()->json($rows);
    }

    /**
     * Group / type / year counts for the filter sheet, in one grouped read.
     *
     * Tallied over the WHOLE calendar, not the page and not the facets already
     * chosen — picking a group must not make the other groups vanish from the
     * sheet, which is how it behaved when the client held every row.
     */
    private function facetOptions(Request $request): array
    {
        $q = Holiday::query();
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        /* Each group's name comes back on the grouped row (a primary-key
           subselect, skipping deleted groups as the model does) instead of a
           second query for the names. */
        $rows = $q->selectRaw('holiday_group_id, type, EXTRACT(YEAR FROM date)::int AS y, COUNT(*) AS c')
            ->selectSub(
                DB::table('holiday_groups as g')->select('g.name')
                    ->whereColumn('g.id', 'holidays.holiday_group_id')
                    ->whereNull('g.deleted_at')->limit(1),
                'group_name',
            )
            ->groupBy('holiday_group_id', 'type', DB::raw('EXTRACT(YEAR FROM date)'))
            ->get();

        $tally = function (callable $key) use ($rows): array {
            $m = [];
            foreach ($rows as $r) {
                $v = $key($r);
                if ($v === null || $v === '') continue;
                $m[$v] = ($m[$v] ?? 0) + (int) $r->c;
            }
            return $m;
        };

        $shape = function (array $m, bool $desc = false): array {
            $desc ? krsort($m) : ksort($m);
            return array_map(fn ($v, $c) => ['value' => (string) $v, 'count' => $c], array_keys($m), $m);
        };

        return [
            'group' => $shape($tally(fn ($r) => $r->group_name)),
            'type'  => $shape($tally(fn ($r) => $r->type)),
            'year'  => $shape($tally(fn ($r) => (string) $r->y)),
        ];
    }

    /** Every distinct holiday date in the caller's scope: what the year options are cut from. */
    /** GET /holiday-groups as ?with_groups=1 asks it: for the same branch, as the same user. */
    private function holidayGroupsRequest(Request $request): Request
    {
        $sub = Request::create('/api/holiday-groups', 'GET',
            $request->query('branch_id') !== null ? ['branch_id' => $request->query('branch_id')] : []);
        $sub->setUserResolver($request->getUserResolver());
        return $sub;
    }

    private function yearDatesQuery(Request $request)
    {
        $q = Holiday::query();
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        return $q->distinct()->select('date');
    }

    /** $dates: the distinct dates when the caller has already read them. */
    private function yearOptions(Request $request, ?array $dates = null): array
    {
        return ($dates !== null ? collect($dates) : $this->yearDatesQuery($request)->pluck('date'))
            ->map(fn($d) => $d ? (int) Carbon::parse($d)->year : null)
            ->filter()
            ->unique()
            ->sortDesc()
            ->values()
            ->all();
    }

    private function stripGroupCounts(iterable $rows): void
    {
        foreach ($rows as $row) {
            $row->group?->setAppends([]);
        }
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

            $row = Holiday::create(array_merge($data, [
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
        $this->assertGroupNotInUse($row, 'removed');

        $row->delete();

        return response()->json(['message' => 'Holiday removed.']);
    }

    public function import(Request $request)
    {
        $this->authorizeAction($request, 'can_add');

        $payload = $request->validate([
            'rows'             => 'required|array|min:1|max:1000',
            'rows.*'           => 'array',
            'holiday_group_id' => 'nullable|integer',
        ]);

        $auth = $request->user();
        [$clientId, $branchId] = $this->resolveOwnership($request);
        $created = 0;
        $skipped = 0;
        $errors  = [];
        $today = Carbon::now()->toDateString();

        /* The groups this user may use and the holidays already on file, asked
           together: they were two round trips, plus a third to check that the
           chosen group is one of those same groups. */
        $groupMapQ = \App\Models\HolidayGroup::query()->select('id', 'name');
        $this->applyScope($groupMapQ, $auth, null);
        $read = \App\Support\FetchTogether::run([
            'groups'   => $groupMapQ,
            'holidays' => Holiday::query()->select('holiday_group_id', 'date')
                ->when($clientId === null, fn($q) => $q->whereNull('client_id'), fn($q) => $q->where('client_id', $clientId))
                ->when($branchId !== null, fn($q) => $q->where('branch_id', $branchId)),
        ]);

        $groupMap = [];
        $groupIds = [];
        foreach ($read['groups'] as $g) {
            $groupMap[mb_strtolower(trim((string) $g['name']))] = (int) $g['id'];
            $groupIds[(int) $g['id']] = true;
        }
        // resolveGroupId() asks whether this id is among the groups above, by
        // the same scope: the list already holds the answer.
        $rawGroupId = $request->input('holiday_group_id');
        $groupId = ($rawGroupId && isset($groupIds[(int) $rawGroupId])) ? (int) $rawGroupId : null;

        $existing = [];
        foreach ($read['holidays'] as $h) {
            $existing[($h['holiday_group_id'] ?? 'null') . '|' . Carbon::parse($h['date'])->toDateString()] = true;
        }

        DB::transaction(function () use ($payload, $clientId, $branchId, $groupId, $groupMap, $auth, &$created, &$skipped, &$errors, $existing, $today) {
            $seenInBatch = [];
            // Read the code sequence once, under the transaction's lock.
            $nextCode = $this->codeAllocator($clientId, $branchId);
            // Collected and written in one statement at the end, rather than
            // an INSERT per row — on a database a network hop away the round
            // trips were the import, not the work.
            $toInsert = [];
            $now = now();

            foreach ($payload['rows'] as $i => $raw) {
                $line = $i + 1;
                $name = trim((string) ($raw['name'] ?? ''));
                $rawDate = trim((string) ($raw['date'] ?? ''));

                if ($name === '' || $rawDate === '') {
                    $errors[] = ['row' => $line, 'message' => 'Name and date are required.'];
                    continue;
                }

                if (!preg_match('/^(?=.*\pL)[\pL\pN .\'\-]+$/u', $name)) {
                    $errors[] = ['row' => $line, 'message' => "Invalid holiday name \"{$name}\" — a name must include at least one letter."];
                    continue;
                }

                $date = $this->parseImportDate($rawDate);
                if (!$date) {
                    $errors[] = ['row' => $line, 'message' => "Invalid date \"{$rawDate}\" (use YYYY-MM-DD or DD-MM-YYYY)."];
                    continue;
                }

                $recurring = filter_var($raw['is_recurring'] ?? false, FILTER_VALIDATE_BOOLEAN);

                if ($date <= $today) {
                    $errors[] = ['row' => $line, 'message' => "Date \"{$rawDate}\" is today or in the past — a holiday must be a future date."];
                    continue;
                }

                $rowGroupName = trim((string) ($raw['group'] ?? ''));
                if ($rowGroupName !== '') {
                    $rowGroupId = $groupMap[mb_strtolower($rowGroupName)] ?? null;
                    if ($rowGroupId === null) {
                        $errors[] = ['row' => $line, 'message' => "Group \"{$rowGroupName}\" does not exist. Create it under Groups first, then re-import."];
                        continue;
                    }
                } else {
                    $rowGroupId = $groupId;
                }
                if ($rowGroupId === null) {
                    $errors[] = ['row' => $line, 'message' => 'No holiday group — set the Group column to an existing group, or pick a group before importing.'];
                    continue;
                }

                $dupeKey = ($rowGroupId ?? 'null') . '|' . $date;
                if (isset($existing[$dupeKey]) || isset($seenInBatch[$dupeKey])) {
                    $skipped++;
                    continue;
                }

                $type = ucfirst(strtolower(trim((string) ($raw['type'] ?? 'Public'))));
                if (!in_array($type, self::TYPES, true)) $type = 'Public';

                $toInsert[] = [
                    'client_id'        => $clientId,
                    'branch_id'        => $branchId,
                    'holiday_group_id' => $rowGroupId,
                    'created_by'       => $auth?->id,
                    'updated_by'       => $auth?->id,
                    'code'             => $nextCode(),
                    'name'         => mb_substr($name, 0, 191),
                    'date'         => $date,
                    'type'         => $type,
                    'is_recurring' => $recurring,
                    'description'  => ($d = trim((string) ($raw['description'] ?? ''))) !== '' ? $d : null,
                    // insert() bypasses Eloquent, so the timestamps it would
                    // have filled in are set here.
                    'created_at'   => $now,
                    'updated_at'   => $now,
                ];

                $seenInBatch[$dupeKey] = true;
                $created++;
            }

            /* One statement for the file. It went in chunks of 200 rows (five
               round trips for 1000) to keep the bound parameters down, but
               PostgreSQL takes up to 65,535 of them and a full 1000-row file is
               ~13,000; chunks are kept only for a file that would pass that. */
            $perRow = $toInsert ? count($toInsert[0]) : 1;
            foreach (array_chunk($toInsert, max(200, intdiv(60000, max(1, $perRow)))) as $chunk) {
                Holiday::insert($chunk);
            }
        });

        $reply = [
            'message' => "Imported {$created} holiday(s), skipped {$skipped} duplicate(s).",
            'created' => $created,
            'skipped' => $skipped,
            'errors'  => $errors,
        ];

        /* `refresh`: the list the page is showing, as it would ask for it. After
           an import the page re-read the holidays and the groups in two further
           requests, so the new rows appeared a second round trip after the
           import had finished. Given its list parameters, the refreshed page and
           the groups come back with the import itself: each is exactly what
           GET /holidays and GET /holiday-groups answer. The import is already
           committed here; if the caller may not read the list, the two keys are
           simply left out. Without `refresh` the reply is unchanged. */
        if (is_array($request->input('refresh'))) {
            $listQuery = array_intersect_key($request->input('refresh'), array_flip(
                ['page', 'per_page', 'search', 'type', 'year', 'holiday_group_id', 'branch_id'],
            ));
            $sub = function (array $query) use ($request): Request {
                $r = Request::create($request->getPathInfo(), 'GET', $query);
                $r->setUserResolver($request->getUserResolver());
                return $r;
            };
            try {
                /* Asked with_groups: the list then reads the groups (the same
                   GET /holiday-groups for the same branch) in its own first round
                   trip and answers them under `groups`, which is moved out of
                   the list here; the groups were four more round trips after it.
                   A list that does not carry them (unpaged, or the user may not
                   read the groups) leaves them to be asked as before. */
                $paged = array_key_exists('page', $listQuery) || array_key_exists('per_page', $listQuery);
                $list = $paged ? $this->index($sub($listQuery + ['with_groups' => 1]))->getData(true) : null;
                if (is_array($list) && array_key_exists('groups', $list) && array_key_exists('data', $list)) {
                    $groups = $list['groups'];
                    unset($list['groups']);
                } else {
                    $list   = $this->index($sub($listQuery))->getData(true);
                    $groups = (new HolidayGroupController())->index(
                        $sub(array_intersect_key($listQuery, ['branch_id' => true])),
                    )->getData(true);
                }
                $reply['holidays'] = $list;
                $reply['groups']   = $groups;
            } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
                unset($reply['holidays'], $reply['groups']);
            }
        }

        return response()->json($reply);
    }

    public function my(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');

        $employee = Employee::find($user->employee_id);
        $groupId = $employee?->holiday_group_id;
        if (!$groupId) {
            return response()->json([]);
        }

        $year = (int) ($request->query('year') ?: Carbon::now()->year);
        $holidays = Holiday::where('holiday_group_id', $groupId)
            ->with('group:id,name')
            ->orderBy('date')
            ->get()
            ->map(function (Holiday $h) use ($year) {
                $arr = $h->toArray();
                if ($h->is_recurring && $h->date) {
                    $d = Carbon::parse($h->date);
                    $arr['date'] = Carbon::create($year, $d->month, $d->day)->toDateString();
                }
                return $arr;
            })
            ->filter(fn($h) => (int) substr((string) $h['date'], 0, 4) === $year)
            ->sortBy('date')
            ->values();

        return response()->json($holidays);
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $data = $request->validate([
            'name'             => ['required', 'string', 'max:191', 'regex:/^(?=.*\pL)[\pL\pN .\'\-]+$/u'],
            'date'             => 'required|date',
            'type'             => ['nullable', Rule::in(self::TYPES)],
            'is_recurring'     => 'nullable|boolean',
            'description'      => 'nullable|string|max:1000',
            'holiday_group_id' => 'nullable|integer',
        ], [
            'name.regex' => 'Holiday name must include at least one letter — it can also contain numbers, spaces, dots, apostrophes and hyphens, but not numbers alone.',
        ]);

        $data['name'] = trim($data['name']);

        $data['date'] = Carbon::parse($data['date'])->toDateString();
        $data['type'] = $data['type'] ?? 'Public';
        $data['is_recurring'] = filter_var($request->input('is_recurring', false), FILTER_VALIDATE_BOOLEAN);
        $data['holiday_group_id'] = $this->resolveGroupId($request, $request->input('holiday_group_id'));

        [$clientId, $branchId] = $this->resolveOwnership($request);
        $duplicate = Holiday::query()
            ->when($clientId === null, fn($q) => $q->whereNull('client_id'), fn($q) => $q->where('client_id', $clientId))
            ->when($branchId !== null, fn($q) => $q->where('branch_id', $branchId))
            ->when(
                $data['holiday_group_id'] === null,
                fn($q) => $q->whereNull('holiday_group_id'),
                fn($q) => $q->where('holiday_group_id', $data['holiday_group_id']),
            )
            ->whereDate('date', $data['date'])
            ->when($id !== null, fn($q) => $q->where('id', '!=', $id))
            ->exists();
        if ($duplicate) {
            throw ValidationException::withMessages([
                'date' => 'Holiday already exists for the selected date.',
            ]);
        }

        return $data;
    }

    private function parseImportDate(string $raw): ?string
    {
        $raw = trim($raw);

        if (preg_match('/^\d{5}$/', $raw)) {
            return Carbon::create(1899, 12, 30)->addDays((int) $raw)->toDateString();
        }

        foreach (['Y-m-d', 'd-m-Y', 'd/m/Y', 'm/d/Y', 'd.m.Y', 'd M Y', 'd-M-Y', 'j M Y'] as $fmt) {
            try {
                $d = Carbon::createFromFormat($fmt, $raw);
                if ($d !== false) return $d->toDateString();
            } catch (\Throwable $e) {
            }
        }

        try {
            return Carbon::parse($raw)->toDateString();
        } catch (\Throwable $e) {
            return null;
        }
    }

    private function assertGroupNotInUse(Holiday $row, string $verb): void
    {
        if (!$row->holiday_group_id) return;

        $assigned = Employee::where('holiday_group_id', $row->holiday_group_id)->count();
        if ($assigned > 0) {
            throw ValidationException::withMessages([
                'holiday_group_id' => "This holiday's group is assigned to {$assigned} employee"
                    . ($assigned === 1 ? '' : 's')
                    . ", so its holidays can't be {$verb}. Reassign those employees to another group first.",
            ]);
        }
    }

    private function resolveRow(Request $request, int $id): Holiday
    {
        $q = Holiday::query()->where('id', $id);
        $this->applyScope($q, $request->user(), null);
        return $q->firstOrFail();
    }

    private function resolveGroupId(Request $request, $rawId): ?int
    {
        if (!$rawId) return null;
        $q = \App\Models\HolidayGroup::query()->where('id', (int) $rawId);
        $this->applyScope($q, $request->user(), null);
        return $q->exists() ? (int) $rawId : null;
    }

    /** $fromGrants: answer from the user's grants read once for the request (one row per user and module, unique). */
    private function authorizeAction(Request $request, string $perm, bool $fromGrants = false): void
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');
        if (method_exists($user, 'isSuperAdmin') && $user->isSuperAdmin()) return;

        $moduleId = Module::idForSlug(self::MODULE_SLUG);
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return;
            abort(403, 'Holiday module not enabled.');
        }

        $allowed = $fromGrants
            ? \App\Support\UserPermissions::allows((int) $user->id, (int) $moduleId, $perm)
            : Permission::where('user_id', $user->id)
                ->where('module_id', $moduleId)
                ->where($perm, true)
                ->exists();
        if (!$allowed) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);
    }

    /**
     * A code sequence read once, then handed out from memory.
     *
     * allocateCode() below re-reads EVERY code for the tenant — with a row
     * lock — and scans them in PHP to find the highest. Called once per row of
     * an import that is N full locked table scans plus N inserts, so the cost
     * grows with the file AND with the calendar already on file. That is the
     * eight seconds. (#167)
     *
     * Must be built INSIDE the transaction: the lock it takes is what stops a
     * second import allocating the same numbers, and it has to be held until
     * the inserts land.
     */
    private function codeAllocator($clientId, $branchId): \Closure
    {
        $q = Holiday::query()->withTrashed()->lockForUpdate();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        $max = 0;
        foreach ($q->pluck('code') as $c) {
            if (preg_match('/^HOL-(\d+)$/i', (string) $c, $m)) {
                $max = max($max, (int) $m[1]);
            }
        }

        return function () use (&$max): string {
            $max++;
            return 'HOL-' . str_pad((string) $max, 3, '0', STR_PAD_LEFT);
        };
    }

    private function allocateCode($clientId, $branchId): string
    {
        $q = Holiday::query()->withTrashed()->lockForUpdate();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        $max = 0;
        foreach ($q->pluck('code') as $c) {
            if (preg_match('/^HOL-(\d+)$/i', (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $max) $max = $n;
            }
        }
        return 'HOL-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
