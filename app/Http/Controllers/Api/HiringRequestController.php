<?php

namespace App\Http\Controllers\Api;

use App\Support\RequestMemo;

use App\Http\Controllers\Controller;
use App\Mail\HiringRequestCreatedMail;
use App\Models\Branch;
use App\Models\Client;
use App\Models\Employee;
use App\Models\HiringRequest;
use App\Models\Module;
use App\Models\Permission;
use App\Models\User;
use App\Support\Settings;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HiringRequestController extends Controller
{
    private const WITH = [
        'client:id,org_name',
        'branch:id,name',
        'creator:id,name,user_type',
        'department:id,name,code',
    ];

    private const MODULE_SLUG = 'hr.recruitment';

    private const EMPLOYMENT_TYPES   = ['Full-time', 'Part-time', 'Contract', 'Intern'];
    private const WORK_MODES         = ['Onsite', 'Remote', 'Hybrid', 'Flexible'];
    private const URGENCIES          = ['Low', 'Medium', 'High', 'Critical'];
    private const REQUEST_TYPES      = ['New Position', 'Replacement Hiring', 'Backfill', 'Expansion Hiring', 'Intern Requirement', 'Urgent Temporary Support'];
    private const STATUSES           = ['Draft', 'Submitted', 'Under Review', 'Approved', 'Sent Back', 'Rejected'];

    private const TITLE_REGEX = 'regex:/^[A-Za-z0-9 .,\/&()+\-\x27\x{2019}%:;\x{2013}\x{2014}]+$/u';
    private const HAS_LETTER  = 'regex:/[A-Za-z]/';

    private const QUAL_REGEX = 'regex:/^[A-Za-z0-9 .,\/&()+\-\x27\x{2019}%:;\x{2013}\x{2014}#\[\]]+$/u';
    private const HAS_ALNUM = 'regex:/[A-Za-z0-9]/';

    public function index(Request $request)
    {
        $this->authorize($request, 'can_view');

        $branchFilter = $request->integer('branch_id') ?: null;
        $this->autoRejectOverdue($request->user(), $branchFilter);

        $q = HiringRequest::query()->with(self::WITH);
        $this->applyScope($q, $request->user(), $branchFilter);

        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('title', 'ilike', "%{$search}%")
                  ->orWhere('job_role', 'ilike', "%{$search}%")
                  ->orWhere('code', 'ilike', "%{$search}%");
            });
        }
        if ($status = $request->query('status')) {
            $q->where('status', $status);
        }
        if ($urgency = $request->query('urgency')) {
            $q->where('urgency', $urgency);
        }
        if ($dept = $request->query('department_id')) {
            $q->where('department_id', $dept);
        }

        return response()->json(\App\Support\FetchTogether::get($q->orderByDesc('id')));
    }

    /**
     * How many hiring requests index() would list that are not drafts: the
     * number on the recruitment page's Hiring Requests tile. Same permission,
     * same overdue sweep and same tenant/branch scope as index(); a request
     * with no status counts, as the page treats it as Submitted.
     */
    public function submittedCount(Request $request)
    {
        return response()->json(['count' => $this->submittedCountQuery($request)->count()]);
    }

    /**
     * submittedCount()'s permission check, overdue sweep and query, for the
     * recruitment overview, which reads the count in the same round trip as
     * its own rows.
     */
    public function submittedCountQuery(Request $request)
    {
        $this->authorize($request, 'can_view');

        $branchFilter = $request->integer('branch_id') ?: null;
        $this->autoRejectOverdue($request->user(), $branchFilter);

        $q = HiringRequest::query();
        $this->applyScope($q, $request->user(), $branchFilter);
        $q->where(fn ($w) => $w->whereNull('status')->orWhere('status', '')->orWhere('status', '!=', 'Draft'));

        return $q;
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

        return response()->json([
            'code'   => $this->peekNextCode($clientId, $branchId),
            'prefix' => 'HRQ-',
        ]);
    }

    public function store(Request $request)
    {
        $this->authorize($request, 'can_add');
        $data = $this->validatePayload($request);

        return DB::transaction(function () use ($request, $data) {
            $auth = $request->user();
            [$clientId, $branchId] = $this->resolveOwnership($request);

            $this->guardDuplicate($data, $clientId, $branchId, null);

            $payload = array_merge($data, [
                'client_id'  => $clientId,
                'branch_id'  => $branchId,
                'created_by' => $auth?->id,
                'code'       => $this->allocateCode($clientId, $branchId),
                'status'     => $data['status'] ?? 'Submitted',
                'urgency'    => $data['urgency'] ?? 'Medium',
            ]);
            $row = HiringRequest::create($payload);
            // The four names the response carries, in one round trip instead of four.
            \App\Support\FetchTogether::eager([$row], self::WITH);

            if ($row->status === 'Submitted') {
                $this->notifyManager($row, $auth);
            }

            return response()->json($row, 201);
        });
    }

    private function notifyManager(HiringRequest $hr, $auth): void
    {
        if (!$auth || !Settings::shouldSendMail()) return;

        try {
            $creatorEmp = Employee::find($auth->employee_id);
            if (!$creatorEmp || !$creatorEmp->reporting_manager_id) return;

            $manager = Employee::with('user:id,email,name')
                ->find($creatorEmp->reporting_manager_id);
            if (!$manager) return;

            $managerEmail = $manager->email ?: $manager->user?->email;
            if (!$managerEmail) {
                Log::info('Hiring request manager mail skipped — no email', [
                    'hiring_request_id' => $hr->id,
                    'manager_employee_id' => $manager->id,
                ]);
                return;
            }

            $managerName = $manager->display_name
                ?: trim(($manager->first_name ?? '') . ' ' . ($manager->last_name ?? ''))
                ?: ($manager->user?->name ?? 'Manager');

            $creatorName = $creatorEmp->display_name
                ?: trim(($creatorEmp->first_name ?? '') . ' ' . ($creatorEmp->last_name ?? ''))
                ?: ($auth->name ?? 'Employee');

            // store() has just loaded this client for the response; it is not read again.
            $orgName = ($hr->relationLoaded('client') ? $hr->client : Client::find($hr->client_id))?->org_name
                ?? config('mail.from.name', 'Cross Border Command');

            /* Queued, and afterCommit.
             *
             * store() runs inside DB::transaction, so sending inline did the
             * whole SMTP handshake with a database transaction open — the
             * requester waited for a third party, and so did every row the
             * transaction had locked.
             *
             * afterCommit() because the job is dispatched from inside that
             * transaction: without it a worker can pick the job up before the
             * commit, or after a rollback, and look for a hiring request that
             * does not exist (SerializesModels re-fetches $hr by id). */
            Mail::to($managerEmail)->queue(
                (new HiringRequestCreatedMail($hr, $managerName, $creatorName, $orgName))->afterCommit(),
            );
        } catch (\Throwable $e) {
            Log::warning('Hiring request manager mail failed', [
                'hiring_request_id' => $hr->id,
                'creator_user_id'   => $auth->id,
                'error'             => $e->getMessage(),
            ]);
        }
    }

    public function update(Request $request, $id)
    {
        $this->authorize($request, 'can_edit');
        $row = $this->resolveRow($request, (int) $id);

        $data = $this->validatePayload($request, $row->id);
        if (array_key_exists('urgency', $data) && empty($data['urgency'])) {
            $data['urgency'] = $row->urgency ?: 'Medium';
        }
        $this->guardDuplicate($data, $row->client_id, $row->branch_id, $row->id);

        $previousStatus = $row->status;
        $row->update($data);

        if ($previousStatus !== 'Submitted' && $row->status === 'Submitted') {
            $this->notifyManager($row->fresh(), $request->user());
        }

        $row->load(self::WITH);
        return response()->json($row);
    }

    private function guardDuplicate(array $data, $clientId, $branchId, ?int $excludeId): void
    {
        $title = trim((string) ($data['title'] ?? ''));
        $deptId = $data['department_id'] ?? null;
        if ($title === '' || $deptId === null) return;

        $q = HiringRequest::query()
            ->whereRaw('LOWER(title) = ?', [mb_strtolower($title)])
            ->where('department_id', $deptId);

        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        if ($excludeId !== null) $q->where('id', '!=', $excludeId);

        $existing = $q->first(['id', 'code']);
        if ($existing) {
            throw ValidationException::withMessages([
                'title' => [sprintf(
                    'A hiring request with this title already exists for the selected department (%s).',
                    $existing->code ?: ('#' . $existing->id),
                )],
            ]);
        }
    }

    public function destroy(Request $request, $id)
    {
        $this->authorize($request, 'can_delete');
        $row = $this->resolveRow($request, (int) $id);
        $this->guardHierarchicalAction($request->user(), $row, 'delete');

        $row->delete();
        return response()->json(['message' => 'Hiring request removed.']);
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

    /** The once-a-minute gate of autoRejectOverdue(). */
    public static function autoRejectGateKey($user, ?int $branchFilter = null): string
    {
        return 'hr-autoreject-gate:' . ($user->client_id ?? 0) . ':' . ($branchFilter ?? 'all');
    }

    private function autoRejectOverdue($user, ?int $branchFilter = null): void
    {
        /* A target date passing is a clock event, so this sweeps at most once
           a minute per tenant rather than writing on every list read — the
           recruitment overview calls this on every load and tab switch. */
        $gate = self::autoRejectGateKey($user, $branchFilter);
        // Already known to be held (the recruitment overview read both sweeps' gates at once): add() would refuse.
        if (\App\Support\RequestMemo::get("cache-gate-held:{$gate}") === true || !\Illuminate\Support\Facades\Cache::add($gate, 1, 60)) return;

        $q = HiringRequest::query();
        $this->applyScope($q, $user, $branchFilter);
        $q->whereNotNull('target_join_date')
          ->whereDate('target_join_date', '<', today())
          ->whereNotIn('status', ['Rejected', 'Draft'])
          ->whereNotExists(function ($sub) {
              $sub->selectRaw('1')
                  ->from('recruitments')
                  ->whereColumn('recruitments.hiring_request_id', 'hiring_requests.id')
                  ->whereNull('recruitments.deleted_at');
          })
          ->update(['status' => 'Rejected']);
    }

    private function resolveRow(Request $request, int $id): HiringRequest
    {
        $q = HiringRequest::query()->with(self::WITH);
        $this->applyScope($q, $request->user());
        return $q->findOrFail($id);
    }

    private function guardHierarchicalAction($user, HiringRequest $row, string $verb): void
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
            abort(403, "You cannot {$verb} this hiring request — created by a higher-privileged user.");
        }
    }

    private function validatePayload(Request $request, ?int $id = null): array
    {
        $isUpdate = $id !== null;
        $isDraft  = strtolower((string) $request->input('status')) === 'draft';

        $req = fn () => $isUpdate || $isDraft ? 'nullable' : 'required';

        return $request->validate([
            'title'             => [$isUpdate || $isDraft ? 'nullable' : 'required', 'string', 'max:191', self::TITLE_REGEX, self::HAS_LETTER],
            'job_role'          => [$isUpdate || $isDraft ? 'nullable' : 'required', 'string', 'max:191', self::TITLE_REGEX, self::HAS_LETTER],
            'department_id'     => [$isUpdate || $isDraft ? 'nullable' : 'required', 'integer', 'exists:master_departments,id'],
            'team'              => 'nullable|string|max:100',
            'requested_by_name' => 'nullable|string|max:150',
            'request_date'      => 'nullable|date',

            'openings'          => [$req(), 'integer', 'min:1', 'max:9999'],
            'employment_type'   => [$req(), Rule::in(self::EMPLOYMENT_TYPES)],
            'work_mode'         => [$req(), Rule::in(self::WORK_MODES)],
            'urgency'           => [$req(), Rule::in(self::URGENCIES)],

            'job_description'        => [$req(), 'string'],
            'daily_responsibilities' => 'nullable|string',
            'required_skills'        => [$req(), 'string', 'max:255'],
            'required_experience'    => [$req(), 'string', 'max:30'],
            'required_qualification' => ['nullable', 'string', 'max:100', self::QUAL_REGEX, self::HAS_ALNUM],
            'preferred_profile'      => 'nullable|string|max:191',

            'request_type'           => ['nullable', Rule::in(self::REQUEST_TYPES)],
            'business_justification' => 'nullable|string',
            'hiring_need_reason'     => 'nullable|string',
            'current_team_gap'       => 'nullable|string',
            'what_if_not_filled'     => 'nullable|string',

            'target_join_date' => 'nullable|date|after_or_equal:today',
            'status'           => ['nullable', Rule::in(self::STATUSES)],
        ], [
            'title.regex'    => 'Request title cannot contain special characters — use only letters, numbers, spaces and - . , /',
            'job_role.regex' => 'Job role cannot contain special characters — use only letters, numbers, spaces and - . , /',
        ]);
    }

    private function allocateCode($clientId, $branchId): string
    {
        $q = HiringRequest::query()->withTrashed()->lockForUpdate();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        return $this->buildNext($q->pluck('code'));
    }

    private function peekNextCode($clientId, $branchId): string
    {
        $q = HiringRequest::query()->withTrashed();
        $clientId === null ? $q->whereNull('client_id') : $q->where('client_id', $clientId);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);

        return $this->buildNext($q->pluck('code'));
    }

    private function buildNext($codes): string
    {
        $max = 0;
        foreach ($codes as $c) {
            if (preg_match('/^HRQ-(\d+)$/i', (string) $c, $m)) {
                $n = (int) $m[1];
                if ($n > $max) $max = $n;
            }
        }
        return 'HRQ-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
