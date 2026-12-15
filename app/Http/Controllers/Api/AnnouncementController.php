<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Announcement;
use App\Models\Branch;
use App\Models\Employee;
use App\Models\Module;
use App\Models\Permission;
use App\Models\User;
use App\Services\AnnouncementMailer;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AnnouncementController extends Controller
{
    public function __construct(private AnnouncementMailer $announcementMailer) {}

    /* `creator` feeds the "published by" line in the detail panel. client and
       branch were loaded for every row and read by nothing. (#84) */
    private const WITH = [
        'creator:id,name,user_type',
    ];

    private const MODULE_SLUG = 'hr.broadcast';

    private const TYPES        = ['General', 'Policy', 'Urgent'];
    private const PRIORITIES   = ['Normal', 'High', 'Critical'];
    private const AUDIENCES    = ['all_employees', 'roles', 'designations'];
    private const PUBLISH_TYPES = ['immediate', 'scheduled'];
    private const ACK_MODES    = ['Mandatory', 'Optional'];
    private const ACK_FREQS    = ['Daily', 'Weekly', 'Never'];
    private const STATUSES     = ['Draft', 'Scheduled', 'Active', 'Expired', 'Archived'];

    private const ATTACH_MAX_KB     = 20 * 1024;
    private const ATTACH_MIME_TYPES = 'png,jpg,jpeg,pdf';

    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE     = 200;

    public function index(Request $request)
    {
        $branchFilter = $request->integer('branch_id') ?: null;
        // The switcher's branch is checked in the same round trip as the permission.
        $branchBelongs = $this->authorize($request, 'can_view', $branchFilter);

        $this->refreshLifecycleStatuses($request->user());

        $q = Announcement::query()->with(self::WITH);
        $this->applyScope($q, $request->user(), $branchFilter, $branchBelongs);

        /* Cloned BEFORE the filters: the tiles count the whole tenant, not the
           current search or tab, which is what the separate /stats call did. */
        $statsBase = $request->boolean('with_stats') ? clone $q : null;

        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('title', 'ilike', "%{$search}%")
                  ->orWhere('code', 'ilike', "%{$search}%")
                  ->orWhere('description', 'ilike', "%{$search}%");
            });
        }
        if ($type = $request->query('type'))     $q->where('type', $type);
        if ($status = $request->query('status')) $q->where('status', $status);
        if ($priority = $request->query('priority')) $q->where('priority', $priority);

        $q->orderByDesc('id');

        if ($request->has('per_page') || $request->has('page')) {
            $requested = $request->query('per_page');
            $perPage = is_numeric($requested) && (int) $requested > 0
                ? min(self::MAX_PER_PAGE, (int) $requested)
                : self::DEFAULT_PER_PAGE;

            /* With no search and no filter the rows being paged are exactly the
               rows the tiles count, so the pager's total is the tiles' total:
               it is handed to the paginator instead of being counted again.
               (Opening the page was six queries against a limit of five.) */
            $unfiltered = !$request->query('search') && !$request->query('type')
                && !$request->query('status') && !$request->query('priority');

            /* Opening the page: the tiles, the page of rows and their creators
               are read in one round trip instead of three; same rows, same
               counts, same paginator. */
            if ($statsBase && $unfiltered) {
                return response()->json($this->openingPage($q, $statsBase, $perPage));
            }

            // Saves the page a second request; same numbers /stats returns. (#84)
            $stats = $statsBase ? $this->statsFor($statsBase) : null;

            $page =($stats !== null && $unfiltered)
                ? $q->paginate($perPage, ['*'], 'page', null, $stats['total'])
                : $q->paginate($perPage);

            return response()->json($stats !== null
                ? $page->toArray() + ['stats' => $stats]
                : $page);
        }

        return response()->json($q->get());
    }

    public function show(Request $request, $id)
    {
        $this->authorize($request, 'can_view');
        $row = $this->resolveRow($request, (int) $id);
        return response()->json($row);
    }

    public function attachment(Request $request, $id)
    {
        $row = Announcement::findOrFail((int) $id);
        $rel = $row->attachment_path;
        if (!$rel) abort(404);

        $norm = ltrim(str_replace('\\', '/', $rel), '/');
        if (str_starts_with($norm, 'storage/')) $norm = substr($norm, 8);
        if (str_starts_with($norm, 'public/'))  $norm = substr($norm, 7);
        if ($norm === '' || !Storage::disk('public')->exists($norm)) abort(404);

        $name = $row->attachment_original_name ?: basename($norm);
        return Storage::disk('public')->response($norm, $name);
    }

    public function nextCode(Request $request)
    {
        $this->authorize($request, 'can_view');
        [$clientId, $branchId] = $this->resolveOwnership($request);
        return response()->json([
            'code'   => $this->peekNextCode($clientId, $branchId),
            'prefix' => 'ANN-',
        ]);
    }

    public function stats(Request $request)
    {
        $this->authorize($request, 'can_view');

        $q = Announcement::query();
        $this->applyScope($q, $request->user(), $request->integer('branch_id') ?: null);

        return response()->json($this->statsFor($q));
    }

    /**
     * What index() returns with with_stats and no search or filter, read in ONE
     * round trip: the tile counts, the requested page of rows (the tiles' total
     * is the pager's total, as before) and their creators, i.e. the users whose
     * id is a created_by of that page, the columns with('creator:...') reads.
     * The paginator is built as Builder::paginate() builds it.
     */
    private function openingPage($q, $statsBase, int $perPage): array
    {
        $pageNo   = \Illuminate\Pagination\Paginator::resolveCurrentPage('page');
        $rowsQ    = (clone $q)->setEagerLoads([])->forPage($pageNo, $perPage);
        $creators = User::query()->select(['id', 'name', 'user_type'])
            ->whereIn('id', (clone $rowsQ)->toBase()->select('created_by'));

        $got = \App\Support\FetchTogether::run([
            'stats'    => $this->statsQuery($statsBase),
            'rows'     => $rowsQ,
            'creators' => $creators,
        ]);

        $stats = $this->statsFromRow((object) ($got['stats'][0] ?? []));
        $rows  = $stats['total'] ? self::models(Announcement::class, $got['rows']) : (new Announcement)->newCollection();
        $byId  = self::models(User::class, $got['creators'])->keyBy('id');
        foreach ($rows as $row) {
            $row->setRelation('creator', $row->created_by !== null ? ($byId[$row->created_by] ?? null) : null);
        }

        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $stats['total'], $perPage, $pageNo, [
            'path'     => \Illuminate\Pagination\Paginator::resolveCurrentPath(),
            'pageName' => 'page',
        ]);

        return $page->toArray() + ['stats' => $stats];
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

    /** The tile counts, in one pass. Shared with index()'s with_stats. (#84) */
    private function statsFor($q): array
    {
        return $this->statsFromRow($this->statsQuery($q)->first());
    }

    private function statsQuery($q)
    {
        return (clone $q)->reorder()->selectRaw("
            COUNT(*)                                     AS total,
            COUNT(*) FILTER (WHERE status = 'Active')    AS active,
            COUNT(*) FILTER (WHERE status = 'Scheduled') AS scheduled,
            COUNT(*) FILTER (WHERE status = 'Draft')     AS draft,
            COUNT(*) FILTER (WHERE status = 'Expired')   AS expired,
            COUNT(*) FILTER (WHERE status = 'Archived')  AS archived,
            COUNT(*) FILTER (WHERE priority = 'High')    AS high_priority
        ");
    }

    private function statsFromRow($agg): array
    {
        return [
            'total'         => (int) ($agg->total ?? 0),
            'active'        => (int) ($agg->active ?? 0),
            'scheduled'     => (int) ($agg->scheduled ?? 0),
            'draft'         => (int) ($agg->draft ?? 0),
            'expired'       => (int) ($agg->expired ?? 0),
            'archived'      => (int) ($agg->archived ?? 0),
            'high_priority' => (int) ($agg->high_priority ?? 0),
        ];
    }

    public function store(Request $request)
    {
        $this->authorize($request, 'can_add');
        $data = $this->validatePayload($request);

        return DB::transaction(function () use ($request, $data) {
            $auth = $request->user();
            [$clientId, $branchId] = $this->resolveOwnership($request);

            $data['audience_count'] = $this->computeAudienceCount(
                $data['audience_type'] ?? 'all_employees',
                $data['audience_role_ids'] ?? [],
                $data['audience_designation_ids'] ?? [],
                $data['exclude_employee_ids'] ?? [],
                $clientId,
                $branchId,
            );

            $payload = array_merge($data, [
                'client_id'  => $clientId,
                'branch_id'  => $branchId,
                'created_by' => $auth?->id,
                'updated_by' => $auth?->id,
                'code'       => $this->allocateCode($clientId, $branchId),
                'status'     => $this->resolveLifecycleStatus($data),
            ]);

            $row = Announcement::create($payload);
            if ($request->hasFile('attachment')) {
                [$path, $orig] = $this->storeAttachment($request->file('attachment'), $clientId, $row->id);
                $row->update(['attachment_path' => $path, 'attachment_original_name' => $orig]);
            }

            $row->load(self::WITH);

            if ($row->status === 'Active') {
                $mailer = $this->announcementMailer;
                defer(fn () => $mailer->sendForAnnouncement($row, $auth));
            }

            return response()->json($row, 201);
        });
    }

    public function update(Request $request, $id)
    {
        $this->authorize($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id);

        $data = $this->validatePayload($request, $row->id);

        if (
            array_key_exists('audience_type', $data) ||
            array_key_exists('audience_role_ids', $data) ||
            array_key_exists('audience_designation_ids', $data) ||
            array_key_exists('exclude_employee_ids', $data)
        ) {
            $data['audience_count'] = $this->computeAudienceCount(
                $data['audience_type'] ?? $row->audience_type,
                $data['audience_role_ids'] ?? $row->audience_role_ids ?? [],
                $data['audience_designation_ids'] ?? $row->audience_designation_ids ?? [],
                $data['exclude_employee_ids'] ?? $row->exclude_employee_ids ?? [],
                $row->client_id,
                $row->branch_id,
            );
        }

        $oldPath = $row->attachment_path;
        $dropAttachment = false;
        if ($request->hasFile('attachment')) {
            [$path, $orig] = $this->storeAttachment($request->file('attachment'), $row->client_id, $row->id);
            $data['attachment_path'] = $path;
            $data['attachment_original_name'] = $orig;
        } elseif ($request->boolean('remove_attachment')) {
            $data['attachment_path'] = null;
            $data['attachment_original_name'] = null;
            $dropAttachment = true;
        }

        $merged = array_merge($row->toArray(), $data);
        $merged['status'] = array_key_exists('status', $data) ? $data['status'] : $row->status;
        $data['status'] = $this->resolveLifecycleStatus($merged);
        $data['updated_by'] = $request->user()?->id;

        if ($row->status !== 'Active' && $data['status'] === 'Active') {
            $errors = [];
            if (trim((string) ($merged['title'] ?? '')) === '')       $errors['title'] = ['The title is required to publish.'];
            if (trim((string) ($merged['description'] ?? '')) === '')  $errors['description'] = ['The description is required to publish.'];
            if ($errors) {
                throw ValidationException::withMessages($errors);
            }
        }

        $previousStatus = $row->status;
        $row->update($data);

        if ($oldPath && ($dropAttachment
            || ($request->hasFile('attachment') && $oldPath !== ($data['attachment_path'] ?? null)))) {
            Storage::disk('public')->delete($oldPath);
        }

        $row->load(self::WITH);

        if ($previousStatus !== 'Active' && $row->status === 'Active') {
            $mailer = $this->announcementMailer;
            $publisher = $request->user();
            defer(fn () => $mailer->sendForAnnouncement($row, $publisher));
        }

        return response()->json($row);
    }

    public function destroy(Request $request, $id)
    {
        $this->authorize($request, 'can_delete');
        $row = $this->resolveRow($request, (int) $id);
        $this->guardHierarchicalAction($request->user(), $row, 'delete');

        $row->delete();

        return response()->json(['message' => 'Announcement removed.']);
    }

    /**
     * With $branchFilter (index only) the switcher-branch check applyScope would
     * make afterwards is read in the same round trip as the permission, and its
     * answer returned for applyScope; null when it was not read here.
     */
    private function authorize(Request $request, string $perm, ?int $branchFilter = null): ?bool
    {
        $user = $request->user();
        if (!$user) abort(401, 'Authentication required');
        if ($user->isSuperAdmin()) return null;

        $moduleId = Module::idForSlug(self::MODULE_SLUG);
        if (!$moduleId) {
            if (in_array($user->user_type, ['client_admin', 'branch_user'], true)) return null;
            abort(403, 'Broadcast Centre module not enabled.');
        }

        $permQ = Permission::where('user_id', $user->id)
            ->where('module_id', $moduleId)
            ->where($perm, true);

        $belongs = null;
        if ($branchFilter !== null && in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $got = \App\Support\FetchTogether::run([
                'perm'   => $permQ->selectRaw('1 as ok')->limit(1),
                'branch' => $this->branchBelongsQuery($user, $branchFilter)->selectRaw('1 as ok')->limit(1),
            ]);
            $allowed = !empty($got['perm']);
            $belongs = !empty($got['branch']);
        } else {
            $allowed = $permQ->exists();
        }
        if (!$allowed) abort(403, "Missing {$perm} on " . self::MODULE_SLUG);

        return $belongs;
    }

    private function branchBelongsQuery($user, int $branchFilter)
    {
        return Branch::where('id', $branchFilter)->where('client_id', $user->client_id);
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

    private function applyScope($q, $user, ?int $branchFilter = null, ?bool $branchBelongs = null): void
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
            $this->applySwitcherBranchFilter($q, $user, $branchFilter, $branchBelongs);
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

    private function applySwitcherBranchFilter($q, $user, ?int $branchFilter, ?bool $belongs = null): void
    {
        if ($branchFilter === null) return;
        $belongsToClient = $belongs ?? $this->branchBelongsQuery($user, $branchFilter)->exists();
        if (!$belongsToClient) return;
        $q->where('branch_id', $branchFilter);
    }

    private function resolveRow(Request $request, int $id): Announcement
    {
        $q = Announcement::query()->with(self::WITH);
        $this->applyScope($q, $request->user());
        return $q->findOrFail($id);
    }

    private function guardHierarchicalAction($user, Announcement $row, string $verb): void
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
            abort(403, "You cannot {$verb} this announcement — created by a higher-privileged user.");
        }
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $isUpdate = $id !== null;
        $isDraft = strtolower((string) $request->input('status')) === 'draft';
        $req = fn () => $isUpdate || $isDraft ? 'nullable' : 'required';

        foreach (['title', 'description'] as $field) {
            $value = $request->input($field);
            if (is_string($value)) {
                $request->merge([$field => preg_replace('/\r\n?/', "\n", $value)]);
            }
        }

        $validated = $request->validate([
            'title'       => [$req(), 'string', 'max:191'],
            'description' => [$req(), 'string', 'max:2000'],
            'type'        => ['nullable', Rule::in(self::TYPES)],
            'priority'    => ['nullable', Rule::in(self::PRIORITIES)],
            'attachment'  => 'nullable|file|mimes:' . self::ATTACH_MIME_TYPES . '|max:' . self::ATTACH_MAX_KB,
            'remove_attachment' => 'nullable|boolean',

            'audience_type'                => ['nullable', Rule::in(self::AUDIENCES)],
            'audience_role_ids'            => 'nullable|array',
            'audience_role_ids.*'          => 'integer',
            'audience_designation_ids'     => 'nullable|array',
            'audience_designation_ids.*'   => 'integer',
            'exclude_employee_ids'         => 'nullable|array',
            'exclude_employee_ids.*'       => 'integer',

            'publish_type'  => ['nullable', Rule::in(self::PUBLISH_TYPES)],
            'publish_at'    => 'nullable|date',
            'expires_at'    => 'nullable|date|after_or_equal:publish_at',

            'ack_required'           => 'nullable|boolean',
            'ack_mode'               => ['nullable', Rule::in(self::ACK_MODES)],
            'ack_reminder_frequency' => ['nullable', Rule::in(self::ACK_FREQS)],
            'ack_escalation_days'    => 'nullable|integer|min:0|max:365',

            'notify_email'    => 'nullable|boolean',
            'notify_in_app'   => 'nullable|boolean',
            'notify_sms'      => 'nullable|boolean',
            'notify_whatsapp' => 'nullable|boolean',

            'status' => ['nullable', Rule::in(self::STATUSES)],
        ]);

        foreach (['audience_role_ids', 'audience_designation_ids', 'exclude_employee_ids'] as $key) {
            if (array_key_exists($key, $validated) && is_array($validated[$key])) {
                $validated[$key] = array_values(array_map('intval', $validated[$key]));
            }
        }

        return $validated;
    }

    private function resolveLifecycleStatus(array $d): string
    {
        $status = $d['status'] ?? null;
        if ($status === 'Draft') return 'Draft';
        if ($status === 'Archived') return 'Archived';

        $expiresAt = !empty($d['expires_at']) ? strtotime((string) $d['expires_at']) : null;
        $publishAt = !empty($d['publish_at']) ? strtotime((string) $d['publish_at']) : null;
        $now = time();

        if ($expiresAt !== null && $expiresAt < $now) return 'Expired';
        $publishType = $d['publish_type'] ?? 'immediate';
        if ($publishType === 'scheduled' && $publishAt !== null && $publishAt > $now) {
            return 'Scheduled';
        }
        return 'Active';
    }

    private function refreshLifecycleStatuses($user): void
    {
        /* These transitions are purely time-based, so running them once a
           minute per tenant is enough. They used to fire two UPDATEs on every
           list load AND every debounced search keystroke. (#84, #85)
           Cache::add is atomic, so concurrent requests run it once. */
        $key = 'ann:lifecycle:' . ($user->client_id ?? 0) . ':' . ($user->branch_id ?? 0);
        if (!Cache::add($key, 1, 60)) return;

        $q = Announcement::query()
            ->whereIn('status', ['Active', 'Scheduled'])
            ->whereNotNull('expires_at')
            ->where('expires_at', '<', now());
        $this->applyScope($q, $user);
        $q->update(['status' => 'Expired']);

        $p = Announcement::query()
            ->where('status', 'Scheduled')
            ->whereNotNull('publish_at')
            ->where('publish_at', '<=', now());
        $this->applyScope($p, $user);
        $p->update(['status' => 'Active']);
    }

    private function computeAudienceCount(
        string $audienceType,
        array $roleIds,
        array $designationIds,
        array $excludeEmployeeIds,
        $clientId,
        $branchId,
    ): int {
        $q = Employee::query();
        if ($clientId === null) {
            $q->whereNull('client_id');
        } else {
            $q->where(function ($w) use ($clientId) {
                $w->whereNull('client_id')->orWhere('client_id', $clientId);
            });
        }
        if ($branchId !== null) {
            $q->where(function ($w) use ($branchId) {
                $w->whereNull('branch_id')->orWhere('branch_id', $branchId);
            });
        }

        $q->where('status', 'Active')
          ->where('onboarding_stage_completed', '>=', 6);

        if ($audienceType === 'roles' && !empty($roleIds)) {
            $q->where(function ($w) use ($roleIds) {
                $w->whereIn('primary_role_id', $roleIds)
                  ->orWhereIn('ancillary_role_id', $roleIds);
                foreach ($roleIds as $rid) {
                    $w->orWhereJsonContains('ancillary_role_ids', (int) $rid);
                }
            });
        } elseif ($audienceType === 'designations' && !empty($designationIds)) {
            $q->whereIn('designation_id', $designationIds);
        }

        if (!empty($excludeEmployeeIds)) {
            $q->whereNotIn('id', $excludeEmployeeIds);
        }

        return (int) $q->count();
    }

    private function storeAttachment($file, $clientId, $annId): array
    {
        $clientSlug = $clientId ? 'c' . $clientId : 'public';
        $folder = "announcements/{$clientSlug}/a{$annId}";
        $ext = strtolower($file->getClientOriginalExtension() ?: 'pdf');
        $filename = Str::random(16) . '.' . $ext;
        $path = $file->storeAs($folder, $filename, 'public');
        return [$path, $file->getClientOriginalName()];
    }

    private function allocateCode($clientId, $branchId): string
    {
        return \App\Support\DocumentNumber::next(
            \App\Models\Announcement::class,
            'code',
            'ANN',
            $clientId,
            $branchId,
            withTrashed: true,
        );
    }

    private function peekNextCode($clientId, $branchId): string
    {
        $q = Announcement::query()->withTrashed();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        return $this->buildNext($q->pluck('code'));
    }

    private function buildNext($codes): string
    {
        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^ANN-(\d+)$/i', (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $max) $max = $n;
            }
        }
        return 'ANN-' . str_pad((string) ($max + 1), 4, '0', STR_PAD_LEFT);
    }
}
