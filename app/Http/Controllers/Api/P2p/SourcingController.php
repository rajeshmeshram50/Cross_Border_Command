<?php

namespace App\Http\Controllers\Api\P2p;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Employee;
use App\Models\Masters\Countries;
use App\Models\Masters\Currencies;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\Segments;
use App\Models\Masters\StateCodes;
use App\Models\Masters\States;
use App\Models\P2p\SourcingProduct;
use App\Models\P2p\SourcingProductSupplier;
use App\Models\P2p\SourcingTarget;
use App\Models\P2p\Supplier as P2pSupplier;
use App\Models\Product;
use App\Models\ProductVendorMap;
use App\Models\User;
use App\Models\Vendor;
use App\Support\ClmDateSearch;
use App\Support\MasterVisibility;
use App\Support\SupplierPricing;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class SourcingController extends Controller
{
    /** What a sourcing screen shows of a Product Master product. */
    private const PRODUCT_COLUMNS = ['id', 'client_id', 'branch_id', 'product_code', 'name', 'generic_name', 'primary_image', 'segment_id', 'hsn_id', 'gst_id', 'uom_id'];

    private const PRODUCT_RELATIONS = ['segment:id,code,name,regulatory_status', 'hsn:id,hsn_code', 'gstPercentage:id,percentage', 'uom:id,title,short_code'];

    /** Clarity attachments may also be Word / Excel files and larger; a business card may not. */
    private const UPLOAD_TYPES = [
        'clarity' => ['ext' => ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx', 'xls', 'xlsx'], 'kb' => 10240, 'label' => 'PDF, JPG, PNG, WEBP, Word or Excel file'],
        'card' => ['ext' => ['pdf', 'jpg', 'jpeg', 'png', 'webp'], 'kb' => 5120, 'label' => 'PDF, JPG, PNG, or WEBP'],
    ];

    /** Today for the people using the app (India). The server clock is UTC, which is still yesterday until 05:30 IST. */
    private function today(): string
    {
        return now(ClmDateSearch::timezone())->toDateString();
    }

    /** Price Valid Till: today or later. An edit may also keep the date already saved, even once it has passed. */
    private function validTillRule(?SourcingProductSupplier $row = null): array
    {
        $saved = $row?->price_valid_till?->format('Y-m-d');

        return ['bail', 'nullable', 'date', function ($attribute, $value, $fail) use ($saved) {
            $day = Carbon::parse($value)->toDateString();
            if ($day !== $saved && $day < $this->today()) {
                $fail('Price Valid Till cannot be in the past.');
            }
        }];
    }

    private function ok($data)
    {
        return response()->json(['status' => true, 'data' => $data]);
    }

    /** One page of a list: 10 rows by default, at most 200 per page. */
    private function paged(Request $request, $rows)
    {
        $request->validate([
            'page' => 'nullable|integer|min:1',
            'per_page' => 'nullable|integer|min:1|max:200',
        ]);

        $perPage = (int) ($request->integer('per_page') ?: 10);
        $page = max(1, (int) $request->integer('page') ?: 1);
        $all = collect($rows)->values();
        $total = $all->count();

        return response()->json([
            'status' => true,
            'data' => $all->forPage($page, $perPage)->values(),
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    private function target(Request $request, string $code): SourcingTarget
    {
        return SourcingTarget::where('client_id', $request->user()->client_id)
            ->where('code', $code)
            ->first() ?? abort(404, 'Sourcing target not found.');
    }

    private function viewDenial(Request $request, SourcingTarget $t)
    {
        $user = $request->user();
        if (in_array($user->user_type, ['super_admin', 'client_admin'], true)
            || (int) $t->created_by === (int) $user->id
            || (int) $t->assignee_id === (int) $user->id) {
            return null;
        }

        return response()->json([
            'status' => false,
            'message' => 'Only the creator, the assignee or the client admin can open this sourcing target.',
        ], 403);
    }

    private function assigneeAllowed($clientId, $assigneeId): bool
    {
        return $assigneeId && User::where('client_id', $clientId)->whereKey($assigneeId)
            ->where('user_type', '!=', 'super_admin')->whereRaw('LOWER(status) = ?', ['active'])->exists();
    }

    private function sourceLabel(?string $s): string
    {
        return $s === 'manual' ? 'Manual Entry' : 'Product Master';
    }

    private function padCode(?string $code): ?string
    {
        if (! $code) {
            return $code;
        }

        return preg_replace_callback(
            '/(\d+)$/',
            fn ($m) => str_pad($m[1], 3, '0', STR_PAD_LEFT),
            $code,
        );
    }

    private function row(SourcingTarget $t): array
    {
        $total = $t->products->count();
        $done = $t->products->where('status', 'Completed')->count();

        $present = $t->products->pluck('source')->filter()->unique();
        $sources = [];
        if ($present->contains('master')) {
            $sources[] = 'Product Master';
        }
        if ($present->contains('manual')) {
            $sources[] = 'Manual Entry';
        }
        if (empty($sources)) {
            $sources[] = $this->sourceLabel($t->source);
        }

        $isComplete = $total > 0 && $done >= $total;
        $overdue = ! $isComplete
            && $t->due_date
            && $t->due_date->toDateString() < $this->today();

        $first = $t->products->sortBy('id')->first();
        $progress = $total > 0 ? (int) round($done * 100 / $total) : 0;

        return [
            'id' => $t->code,
            'source' => $this->sourceLabel($t->source),
            'sources' => $sources,
            'start' => optional($t->start_date)->format('Y-m-d') ?? '',
            'due' => optional($t->due_date)->format('Y-m-d') ?? '',
            'createdBy' => $t->created_by_name ?: '—',
            'assignee' => $t->assignee_name ?: '—',
            'products' => $total,
            'completed' => $done,
            'overdue' => $overdue,

            'createdById' => $t->created_by ? (string) $t->created_by : null,
            'assigneeId' => $t->assignee_id ? (string) $t->assignee_id : null,
            'firstProduct' => $first->name ?? null,
            'moreProducts' => max(0, $total - 1),
            'pending' => $total - $done,
            'progress' => $progress,
            'progressPercent' => $progress.'%',
            'totalProducts' => $total,
            'completedProducts' => $done,
            'mappedSuppliers' => (int) $t->products->sum(fn ($p) => (int) ($p->suppliers_count ?? 0)),
            'progressStatus' => $isComplete ? 'Completed' : 'In Progress',
        ];
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (! $user || ! $user->client_id) {
            return $this->ok($request->filled('tab')
                ? ['rows' => [], 'counts' => ['all' => 0, 'created' => 0, 'assigned' => 0], 'pagination' => ['page' => 1, 'per_page' => 10, 'total' => 0, 'last_page' => 1]]
                : ['assigned' => [], 'created' => []]);
        }

        if ($request->filled('tab')) {
            return $this->ok($this->trackerList($request, (int) $user->client_id, (int) $user->id));
        }

        $rows = fn (string $column) => $this->withListProducts(SourcingTarget::where('client_id', $user->client_id)->where($column, $user->id))
            ->latest()->get()->map(fn ($t) => $this->row($t))->values();

        return $this->ok(['assigned' => $rows('assignee_id'), 'created' => $rows('created_by')]);
    }

    private function withListProducts($query)
    {
        return $query->with(['products' => fn ($q) => $q->select('id', 'sourcing_target_id', 'status', 'source', 'name')->withCount('suppliers')]);
    }

    /** One page of a tab. Filtering, counting and paging run in SQL; only the page's own targets are loaded. */
    private function trackerList(Request $request, int $clientId, int $userId): array
    {
        $request->validate([
            'tab' => 'required|in:all,created,assigned',
            'q' => 'nullable|string|max:100',
            'status' => 'nullable|in:In Progress,Completed,Overdue',
            'page' => 'nullable|integer|min:1',
            'per_page' => 'nullable|integer|min:1|max:200',
        ]);

        $counts = SourcingTarget::where('client_id', $clientId)
            ->where(fn ($q) => $q->where('created_by', $userId)->orWhere('assignee_id', $userId))
            ->toBase()
            ->selectRaw('COUNT(*) AS total, SUM(CASE WHEN created_by = ? THEN 1 ELSE 0 END) AS created, SUM(CASE WHEN assignee_id = ? THEN 1 ELSE 0 END) AS assigned', [$userId, $userId])
            ->first();
        $counts = ['all' => (int) $counts->total, 'created' => (int) $counts->created, 'assigned' => (int) $counts->assigned];

        $tab = $request->query('tab');
        $query = SourcingTarget::where('client_id', $clientId)->where(match ($tab) {
            'created' => fn ($q) => $q->where('created_by', $userId),
            'assigned' => fn ($q) => $q->where('assignee_id', $userId),
            default => fn ($q) => $q->where('created_by', $userId)->orWhere('assignee_id', $userId),
        });

        $search = mb_strtolower(trim((string) $request->query('q', '')));
        $status = $request->query('status');
        if ($search !== '') {
            $this->searchTargets($query, $search);
        }
        if ($status) {
            $this->whereProgress($query, $status);
        }

        $perPage = (int) $request->query('per_page', 10);
        $total = $search === '' && ! $status ? $counts[$tab] : (clone $query)->count();
        $last = max(1, (int) ceil($total / $perPage));
        $page = min((int) $request->query('page', 1), $last);

        $targets = $this->withListProducts($query)->orderByDesc('id')->forPage($page, $perPage)->get();
        $roles = $this->peopleRoles($clientId, $targets->pluck('created_by')->merge($targets->pluck('assignee_id')));

        return [
            'rows' => $targets->map(fn ($t) => $this->row($t) + [
                'createdByRole' => $roles[(int) $t->created_by] ?? null,
                'assigneeRole' => $roles[(int) $t->assignee_id] ?? null,
            ])->values(),
            'counts' => $counts,
            'pagination' => ['page' => $page, 'per_page' => $perPage, 'total' => $total, 'last_page' => $last],
        ];
    }

    /** User id => designation (the employee's, else the user's), or the account type when there is none. */
    private function peopleRoles(int $clientId, $userIds)
    {
        return User::where('client_id', $clientId)
            ->whereIn('id', $userIds->filter()->unique()->values())
            ->with(['employee:id,user_id,designation_id', 'employee.designation:id,name'])
            ->get(['id', 'user_type', 'designation'])
            ->mapWithKeys(fn ($u) => [(int) $u->id => $u->employee?->designation?->name
                ?: ($u->designation ?: ucwords(str_replace('_', ' ', (string) $u->user_type)))]);
    }

    /** Matches what the list shows: ID, people, product names, dates (29-Dec-2026 as shown, dd/mm/yyyy, ISO), source, TAT and progress words. */
    private function searchTargets($query, string $search): void
    {
        $like = '%'.addcslashes($search, '%_\\').'%';
        // A word needs 3 letters, so "in" does not match every "In Progress" target.
        $says = fn (string ...$words) => mb_strlen($search) >= 3
            && collect($words)->contains(fn ($w) => str_contains($w, $search));

        $query->where(function ($q) use ($like, $says) {
            $dates = 'YYYY-MM-DD DD/MM/YYYY DD-MM-YYYY DD-Mon-YYYY DD Mon YYYY DD FMMonth YYYY';
            $q->whereRaw('LOWER(code) LIKE ?', [$like])
                ->orWhereRaw('LOWER(created_by_name) LIKE ?', [$like])
                ->orWhereRaw('LOWER(assignee_name) LIKE ?', [$like])
                ->orWhereRaw("LOWER(TO_CHAR(due_date, '{$dates}')) LIKE ?", [$like])
                ->orWhereRaw("LOWER(TO_CHAR(start_date, '{$dates}')) LIKE ?", [$like])
                ->orWhereHas('products', fn ($p) => $p->whereRaw('LOWER(name) LIKE ?', [$like]));
            if ($says('product master')) {
                $q->orWhereHas('products', fn ($p) => $p->where('source', 'master'));
            }
            if ($says('manual entry')) {
                $q->orWhereHas('products', fn ($p) => $p->where('source', 'manual'));
            }
            if ($says('mixed', 'master + manual')) {
                $q->orWhere(fn ($w) => $w->whereHas('products', fn ($p) => $p->where('source', 'master'))
                    ->whereHas('products', fn ($p) => $p->where('source', 'manual')));
            }
            foreach (['Completed', 'In Progress', 'Not Started', 'Overdue', 'Due Soon', 'On Track'] as $state) {
                if ($says(mb_strtolower($state))) {
                    $q->orWhere(fn ($w) => $this->whereProgress($w, $state));
                }
            }
        });
    }

    /** The same rules as row() and the list's badges: complete = has products and all of them Completed; Due Soon = within 7 days. */
    private function whereProgress($query, string $state): void
    {
        $open = fn ($p) => $p->whereRaw("COALESCE(status, '') <> 'Completed'");
        if ($state === 'Completed') {
            $query->whereHas('products')->whereDoesntHave('products', $open);

            return;
        }
        $query->where(fn ($q) => $q->whereDoesntHave('products')->orWhereHas('products', $open));
        $today = $this->today();
        $soon = Carbon::parse($today)->addDays(7)->toDateString();
        match ($state) {
            'Not Started' => $query->whereDoesntHave('products', fn ($p) => $p->where('status', 'Completed')),
            'Overdue' => $query->where('due_date', '<', $today),
            'Due Soon' => $query->whereBetween('due_date', [$today, $soon]),
            'On Track' => $query->where(fn ($q) => $q->whereNull('due_date')->orWhere('due_date', '>', $soon)),
            default => null,
        };
    }

    public function products(Request $request)
    {
        $user = $request->user();

        $branch = \App\Support\BranchScope::forRequest($user, $request);
        $products = Product::where('client_id', $user->client_id)
            ->when($branch, fn ($q) => $q->where('branch_id', $branch))
            ->select([...self::PRODUCT_COLUMNS, 'status'])->with(self::PRODUCT_RELATIONS)
            ->orderByRaw("NULLIF(regexp_replace(product_code, '[^0-9]', '', 'g'), '')::int ASC NULLS LAST")
            ->orderBy('product_code')
            ->get();

        // Active suppliers mapped to each product, counted in one query for the whole list.
        $supplierCounts = ProductVendorMap::query()
            ->join('vendors as v', 'v.id', '=', 'product_vendor_maps.vendor_id')
            ->whereNull('v.deleted_at')
            ->whereRaw('LOWER(v.status) = ?', ['active'])
            ->whereIn('product_vendor_maps.product_id', $products->pluck('id'))
            ->groupBy('product_vendor_maps.product_id')
            ->selectRaw('product_vendor_maps.product_id, COUNT(DISTINCT product_vendor_maps.vendor_id) AS c')
            ->pluck('c', 'product_id');

        $rows = $products->map(fn ($p) => ['id' => $p->id, 'code' => $this->padCode($p->product_code), 'name' => $p->name, 'status' => strtolower((string) $p->status), 'supplierCount' => (int) ($supplierCounts[$p->id] ?? 0)] + $this->productInfo($p));
        return $this->ok($rows);
    }

    public function teamMembers(Request $request)
    {
        $user = $request->user();
        $branch = \App\Support\BranchScope::forRequest($user, $request);

        // Every department now, not just Sales/Purchase — carry the department
        // name so the picker can badge each person.
        $eligibleEmployees = Employee::where('client_id', $user->client_id)
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->where('onboarding_stage_completed', '>=', 6)
            ->whereNotNull('user_id')
            ->with(['designation:id,name', 'department:id,name', 'primaryRole:id,name'])
            ->get(['id', 'user_id', 'designation_id', 'department_id', 'primary_role_id', 'emp_code']);

        $eligibleUserIds = $eligibleEmployees->pluck('user_id');
        $designationByUser = $eligibleEmployees
            ->mapWithKeys(fn ($e) => [(int) $e->user_id => ($e->designation->name ?? null)]);
        $codeByUser = $eligibleEmployees
            ->mapWithKeys(fn ($e) => [(int) $e->user_id => ($e->emp_code ?: null)]);
        $deptByUser = $eligibleEmployees
            ->mapWithKeys(fn ($e) => [(int) $e->user_id => ($e->department->name ?? null)]);
        $roleByUser = $eligibleEmployees
            ->mapWithKeys(fn ($e) => [(int) $e->user_id => ($e->primaryRole->name ?? null)]);

        $rows = User::where('client_id', $user->client_id)
            // Onboarded employees of any department, plus branch users and the
            // signed-in creator so a branch user can self-assign.
            ->where(function ($q) use ($eligibleUserIds, $user) {
                $q->whereIn('id', $eligibleUserIds)
                  ->orWhere('user_type', 'branch_user')
                  ->orWhere('id', $user->id);
            })
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->when($branch, fn ($q) => $q->where('branch_id', $branch))
            ->where('user_type', '!=', 'super_admin')
            ->orderBy('name')
            ->get(['id', 'name', 'user_type', 'designation'])
            ->map(fn ($u) => [
                'id' => (string) $u->id,
                'name' => $u->name,
                'code' => $codeByUser[(int) $u->id] ?? null,
                'department' => ($deptByUser[(int) $u->id] ?? null)
                    ?: ($u->user_type === 'branch_user' ? 'Branch Admin' : null),
                'designation' => ($designationByUser[(int) $u->id] ?? null) ?: ($u->designation ?: null),
                'primaryRole' => $roleByUser[(int) $u->id] ?? null,
                // Bulk Sourcing shows this one: the designation, or the account type.
                'role' => ($designationByUser[(int) $u->id] ?? null)
                    ?: ($u->designation ?: ucwords(str_replace('_', ' ', (string) $u->user_type))),
            ]);

        return $this->ok($rows);
    }

    public function formMasters(Request $request)
    {
        $user = $request->user();
        $scope = fn ($q) => MasterVisibility::applyReadScope($q, $user);
        $active = fn ($q) => $q->whereRaw('LOWER(status) = ?', ['active']);

        return $this->ok([
            'segments' => Segments::query()->tap($scope)->tap($active)->orderBy('name')->get(['id', 'name', 'regulatory_status']),
            'countries' => Countries::query()->tap($scope)->tap($active)->orderBy('name')->get(['id', 'name']),
            // Plain rows (States has no casts / appends, so the JSON is the same) - skips hydrating ~5,000 models per call.
            'states' => States::query()->tap($scope)->tap($active)->orderBy('name')->toBase()->get(['id', 'country_id', 'name']),
            'stateCodes' => StateCodes::query()->tap($scope)->tap($active)->statutoryFirst()->get(['id', 'state_id', 'state_code']),

            'supplierOrigins' => [
                ['value' => SupplierPricing::DOMESTIC,      'label' => 'Domestic Supplier',      'note' => 'Supplier based in India — price in ₹ with GST applied'],
                ['value' => SupplierPricing::INTERNATIONAL, 'label' => 'International Supplier', 'note' => 'Overseas supplier — price in its currency, no GST'],
            ],
            'gstRates' => GstPercentage::query()->tap($scope)->tap($active)->orderBy('percentage')->pluck('percentage')
                ->map(fn ($g) => (float) $g)->unique()->values(),
            'gstTypes' => [
                ['value' => SupplierPricing::GST_INTRA, 'label' => 'CGST + SGST (Intra-state)'],
                ['value' => SupplierPricing::GST_INTER, 'label' => 'IGST (Inter-state)'],
            ],
            'currencies' => Currencies::query()->tap($scope)->tap($active)->whereRaw('UPPER(code) <> ?', ['INR'])
                ->orderBy('code')->get(['id', 'code', 'name', 'symbol', 'exchange_rate']),

            'homeState' => $this->homeState($user),
        ]);
    }

    private function homeState($user): array
    {
        $b = $user && $user->branch_id ? Branch::find($user->branch_id, ['id', 'state', 'gst_state_code']) : null;

        return ['state' => $b->state ?? null, 'stateCode' => $b->gst_state_code ?? null];
    }

    public function upload(Request $request)
    {
        $request->validate([
            'kind' => 'nullable|in:clarity,card',
        ]);
        $rule = self::UPLOAD_TYPES[$request->input('kind') === 'card' ? 'card' : 'clarity'];
        $request->validate(['file' => 'required|file|max:'.$rule['kb']]);

        $allowed = $rule['ext'];
        $ext = strtolower($request->file('file')->getClientOriginalExtension());
        if (! in_array($ext, $allowed, true)) {
            return response()->json([
                'message' => "The file must be a {$rule['label']}.",
                'errors' => ['file' => ["The file must be a {$rule['label']}."]],
            ], 422);
        }

        $file = $request->file('file');
        $token = Str::random(24);
        $safeName = $this->safeUploadName($file->getClientOriginalName(), $ext);
        $dir = 'p2p/'.($request->input('kind') === 'card' ? 'supplier-cards' : 'clarity').'/c'.((int) $request->user()->client_id).'/'.$token;
        $path = $file->storeAs($dir, $safeName, 'public');

        return $this->ok([
            'path' => '/storage/'.$path,
            'name' => $file->getClientOriginalName(),
        ]);
    }

    private function safeUploadName(string $original, string $ext): string
    {
        $base = pathinfo(basename($original), PATHINFO_FILENAME);
        $base = preg_replace('/[^\p{L}\p{N}\-_. ]+/u', '', $base) ?? '';
        $base = trim(preg_replace('/\s+/', ' ', $base) ?? '');
        if ($base === '' || $base === '.') {
            $base = 'document';
        }

        if (mb_strlen($base) > 120) {
            $base = mb_substr($base, 0, 120);
        }

        return $base.'.'.$ext;
    }

    public function downloadClarity(Request $request)
    {
        $data = $request->validate(['path' => 'required|string']);

        $rel = ltrim(str_replace('\\', '/', $data['path']), '/');
        $rel = preg_replace('#^storage/#', '', $rel);

        if (str_contains($rel, '..') || ! str_starts_with($rel, 'p2p/clarity/')) {
            abort(404);
        }

        $clientId = (int) $request->user()->client_id;
        $own = str_starts_with($rel, 'p2p/clarity/c'.$clientId.'/')
            || (! preg_match('#^p2p/clarity/c\d+/#', $rel) && SourcingProduct::query()
                ->whereHas('target', fn ($q) => $q->where('client_id', $clientId))
                ->where('clarity_value', 'like', '%'.$rel.'%')->exists());
        if (! $own) {
            abort(404);
        }

        $disk = Storage::disk('public');
        if (! $disk->exists($rel)) {
            abort(404);
        }

        return $disk->download($rel, basename($rel));
    }

    public function nextCode(Request $request)
    {
        $user = $request->user();
        $seq = SourcingTarget::withTrashed()->where('client_id', $user->client_id)->count() + 1;

        return $this->ok(['code' => sprintf('ST-%03d', $seq)]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (! $user->client_id) {
            return response()->json(['status' => false, 'message' => 'No tenant context'], 403);
        }

        $data = $this->validatePayload($request, true);
        // Self-assign is allowed, so the creator is a valid assignee.
        if (! $this->assigneeAllowed($user->client_id, $data['assignee_id'] ?? null)) {
            throw ValidationException::withMessages(['assignee_id' => ['Pick an active team member of your company to assign this sourcing target.']]);
        }

        $target = DB::transaction(function () use ($user, $data) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            $seq = SourcingTarget::withTrashed()->where('client_id', $user->client_id)->count() + 1;
            $code = sprintf('ST-%03d', $seq);

            $assignee = $this->resolveAssignee($user->client_id, $data['assignee_id'] ?? null);

            $target = SourcingTarget::create([
                'client_id' => $user->client_id,
                'branch_id' => $user->branch_id ?? null,
                'code' => $code,
                'source' => $data['source'],
                'start_date' => $this->today(),
                'due_date' => $data['due_date'] ?? null,
                'assignee_id' => $assignee['id'],
                'assignee_name' => $assignee['name'],
                'created_by' => $user->id,
                'created_by_name' => $user->name ?? null,
                'status' => 'In Progress',
            ]);

            $this->syncProducts($target, $user->client_id, $data['products']);

            return $target;
        });

        // Notify the assignee that a sourcing target was assigned to them.
        $assigneeUser = User::where('client_id', $user->client_id)->find($target->assignee_id);
        if ($assigneeUser) {
            $assigneeUser->notify(new \App\Notifications\SourcingTargetAssignedNotification($target));
        }

        return $this->ok(['id' => $target->code]);
    }

    public function update(Request $request, string $target)
    {
        $user = $request->user();
        $t = $this->target($request, $target);

        if ((int) $t->created_by !== (int) $user->id) {
            return response()->json([
                'status' => false,
                'message' => 'Only the creator can edit this sourcing target.',
            ], 403);
        }

        $data = $this->validatePayload($request);

        $existing = $t->products()->withCount('suppliers')->get();
        $incomingIds = collect($data['products'])
            ->pluck('id')->filter()->map(fn ($x) => (int) $x)->all();

        $blocked = $existing->first(
            fn ($p) => $p->suppliers_count > 0 && ! in_array((int) $p->id, $incomingIds, true)
        );
        if ($blocked) {
            return response()->json([
                'status' => false,
                'message' => "“{$blocked->name}” has suppliers mapped in the Sourcing Report and can't be removed. Unmap its suppliers first.",
            ], 422);
        }

        $reassigned = (int) $data['assignee_id'] !== (int) $t->assignee_id;
        if ($reassigned && ! $this->assigneeAllowed($t->client_id, $data['assignee_id'])) {
            throw ValidationException::withMessages(['assignee_id' => ['Pick an active team member of your company to assign this sourcing target.']]);
        }

        // An inactive assignee makes the target view-only until it is given to an active one.
        if (! $reassigned && ! $this->assigneeIsActive($t->client_id, $t->assignee_id)) {
            return response()->json([
                'status' => false,
                'message' => 'This sourcing target’s assignee is inactive or exited — assign it to an active team member to edit it.',
            ], 403);
        }

        DB::transaction(function () use ($t, $user, $data, $existing, $reassigned) {
            $assignee = $reassigned ? $this->resolveAssignee($user->client_id, $data['assignee_id']) : null;
            $t->update([
                'source' => $data['source'],
                'due_date' => $data['due_date'] ?? null,
            ] + ($assignee ? ['assignee_id' => $assignee['id'], 'assignee_name' => $assignee['name']] : []));

            $existingById = $existing->keyBy('id');
            $keptIds = [];
            $added = [];

            foreach ($data['products'] as $p) {
                $pid = isset($p['id']) ? (int) $p['id'] : 0;

                if ($pid && $existingById->has($pid)) {
                    $clarity = $p['clarity'] ?? null;
                    $update = [
                        'target_price' => $p['target_price'] ?? null,
                        'clarity_type' => $clarity['type'] ?? null,
                        'clarity_value' => $clarity['val'] ?? ($clarity['value'] ?? null),
                    ];

                    if (($p['from'] ?? null) === 'manual' && array_key_exists('name', $p)) {
                        $update['name'] = $p['name'] ?? '—';
                    }
                    if (array_key_exists('uom', $p)) {
                        $update['uom'] = $p['uom'];
                    }
                    $existingById->get($pid)->update($update);
                    $keptIds[] = $pid;
                } else {
                    $added[] = $p;
                }
            }
            $this->syncProducts($t, $user->client_id, $added);

            $existing->reject(fn ($p) => in_array((int) $p->id, $keptIds, true))
                ->each(function ($p) {
                    $p->suppliers()->delete();
                    $p->delete();
                });
        });

        if ($reassigned) {
            User::where('client_id', $t->client_id)->find($t->assignee_id)
                ?->notify(new \App\Notifications\SourcingTargetAssignedNotification($t));
        }

        return $this->ok(['id' => $t->code]);
    }

    public function show(Request $request, string $target)
    {
        $t = $this->target($request, $target);
        if ($denial = $this->viewDenial($request, $t)) {
            return $denial;
        }

        $t->load(['products' => fn ($q) => $q->withCount('suppliers')]);

        $clarity = fn ($p) => $p->clarity_type
            ? ['type' => $p->clarity_type, 'val' => $p->clarity_value]
            : null;

        $resolve = $this->productDisplayResolver($t->products);
        $master = $t->products->where('source', 'master')->values()->map(function ($p) use ($clarity, $resolve) {
            $d = $resolve($p);

            return [
                'id' => $p->id,
                'productId' => $p->product_id,
                'mapped' => $p->suppliers_count > 0,
                'code' => $this->padCode($p->code),
                'price' => $p->target_price ?? '',
                'clarity' => $clarity($p),
            ] + $d;
        });

        $manual = $t->products->where('source', 'manual')->values()->map(fn ($p) => [
            'id' => $p->id,
            'mapped' => $p->suppliers_count > 0,
            'name' => $p->name,
            'uom' => $p->uom ?? '',
            'price' => $p->target_price ?? '',
            'clarity' => $clarity($p),
        ]);

        return $this->ok([
            'id' => $t->code,
            'source' => $this->sourceLabel($t->source),
            'start' => optional($t->start_date)->format('Y-m-d') ?? '',
            'due' => optional($t->due_date)->format('Y-m-d') ?? '',
            'assignee' => $t->assignee_name ?: '',

            'assigneeId' => $t->assignee_id ? (string) $t->assignee_id : null,

            'assigneeActive' => $this->assigneeIsActive($t->client_id, $t->assignee_id),
            'masterRows' => $master,
            'manualRows' => $manual,
        ]);
    }

    public function report(Request $request, string $target)
    {
        $t = $this->target($request, $target);
        if ($denial = $this->viewDenial($request, $t)) {
            return $denial;
        }
        $t->load(['products' => fn ($q) => $q->withCount('suppliers')]);

        $clarity = fn ($p) => $p->clarity_type
            ? ['type' => $p->clarity_type, 'val' => $p->clarity_value]
            : null;

        $resolve = $this->productDisplayResolver($t->products);
        $products = $t->products->map(function ($p) use ($clarity, $resolve) {
            $d = $resolve($p);

            return [
                'id' => $p->id,
                'type' => $p->source,
                'code' => $this->padCode($p->code) ?? '',
                'price' => $p->target_price ?? '',
                'status' => $p->status,
                'supplierCount' => $p->suppliers_count,
                'clarity' => $clarity($p),
            ] + $d;
        })->values();

        return $this->ok([
            'id' => $t->code,
            'source' => $this->sourceLabel($t->source),
            'start' => optional($t->start_date)->format('Y-m-d') ?? '',
            'due' => optional($t->due_date)->format('Y-m-d') ?? '',
            'createdBy' => $t->created_by_name ?: '—',
            'assignee' => $t->assignee_name ?: '—',
            'products' => $products,
        ]);
    }

    public function setProductStatus(Request $request, string $target, int $product)
    {
        $t = $this->target($request, $target);
        if ($denial = $this->viewDenial($request, $t)) {
            return $denial;
        }
        $data = $request->validate(['status' => 'required|in:Completed,In Progress']);

        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');
        if ($data['status'] === 'Completed' && ! $p->suppliers()->exists()) {
            return response()->json(['status' => false, 'message' => "Map at least one supplier to “{$p->name}” before marking it Completed."], 422);
        }
        $p->update(['status' => $data['status']]);

        return $this->ok([
            'id' => $p->id,
            'status' => $p->status,
        ]);
    }

    public function updateProductClarity(Request $request, string $target, int $product)
    {
        $t = $this->target($request, $target);
        if ($denial = $this->viewDenial($request, $t)) {
            return $denial;
        }
        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');

        $data = $request->validate([
            'clarity_type' => 'nullable|string|in:text,link,pdf',
            'clarity_value' => 'nullable|string',
        ]);

        $p->update([
            'clarity_type' => $data['clarity_type'] ?: null,
            'clarity_value' => $data['clarity_value'] ?? null,
        ]);

        return $this->ok([
            'id' => $p->id,
            'clarity_type' => $p->clarity_type,
            'clarity_value' => $p->clarity_value,
        ]);
    }

    public function suppliers(Request $request)
    {
        $user = $request->user();

        $request->validate([
            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'q' => 'nullable|string|max:100',
        ]);
        $origin = $request->query('origin');
        $q = trim((string) $request->query('q', ''));

        $rows = Vendor::query()->forUser($user, $request->integer('branch_id') ?: null)
            ->when($q !== '', function ($query) use ($q) {
                $like = '%'.addcslashes(mb_strtolower($q), '%_\\').'%';
                $query->where(function ($w) use ($like) {
                    $w->whereRaw('LOWER(company_name) LIKE ?', [$like])
                        ->orWhereRaw("LOWER(COALESCE(vendor_code, '')) LIKE ?", [$like])
                        ->orWhereRaw("LOWER(COALESCE(primary_email, '')) LIKE ?", [$like]);
                });
            })
            ->with(['segment:id,name', 'vendorType:id,name', 'vendorTypes:id,name', 'addresses', 'addresses.country:id,name', 'addresses.state:id,name'])
            ->orderBy('company_name')
            ->get()
            ->map(function ($v) {
                $addr = $v->addresses->first();

                $countryName = $addr && $addr->country ? $addr->country->name : '';
                $region = $countryName === ''
                    ? ''
                    : (strcasecmp($countryName, 'India') === 0 ? 'Domestic' : 'International');

                return [
                    'origin' => SupplierPricing::originOf($countryName),
                    'supplierType' => $v->vendorType->name ?? '',
                    // A supplier can have several types; supplierType is only the first.
                    'supplierTypes' => $v->typeList()->pluck('name')->values(),
                    'state' => $addr && $addr->state ? $addr->state->name : '',
                    'stateCode' => $addr->state_code ?? '',
                    'city' => $addr->city ?? '',
                    'currency' => SupplierPricing::currencyFor($countryName),
                    'id' => (string) $v->id,

                    'code' => $v->vendor_code ?? '',
                    'name' => $v->company_name,
                    'segment' => $v->segment->name ?? '',
                    'contact' => $addr->contact_name ?? '',
                    'mobile' => $addr->contact_no ?? '',
                    'email' => ($addr->email ?? '') ?: ($v->primary_email ?? ''),
                    'country' => $countryName,
                    'region' => $region,
                ];
            })
            ->when($origin, fn ($c) => $c->where('origin', $origin)->values());

        return $this->paged($request, $rows);
    }

    public function newSuppliers(Request $request)
    {
        $user = $request->user();
        if (! $user || ! $user->client_id) {
            return $this->ok([]);
        }

        $suppliers = P2pSupplier::where('client_id', $user->client_id)
            ->orderByDesc('id')
            ->get();

        $counts = DB::table('p2p_sourcing_product_suppliers as sps')
            ->join('p2p_sourcing_products as sp', 'sp.id', '=', 'sps.sourcing_product_id')
            ->where('sps.source', 'new')
            ->whereNull('sps.deleted_at')
            ->whereNull('sp.deleted_at')
            ->whereIn('sps.supplier_id', $suppliers->pluck('id'))
            ->groupBy('sps.supplier_id')
            ->selectRaw('sps.supplier_id, COUNT(DISTINCT sp.sourcing_target_id) as cnt')
            ->pluck('cnt', 'sps.supplier_id');

        $rows = $suppliers->map(fn ($s) => [
            'id' => $s->id,
            'name' => $s->name,
            'segment' => $s->segment,
            'contact' => $s->contact,
            'mobile' => $s->mobile,
            'email' => $s->email,
            'address' => $s->address,
            'country' => $s->country,
            'state' => $s->state,
            'state_code' => $s->state_code,
            'city' => $s->city,
            'gmaps' => $s->gmaps,
            'origin' => $s->origin ?: SupplierPricing::originOf($s->country),
            'sourcing_count' => (int) ($counts[$s->id] ?? 0),

            'converted' => (bool) $s->converted_vendor_id,
            'converted_vendor_id' => $s->converted_vendor_id,
            'converted_at' => optional($s->converted_at)->toIso8601String(),
            'created_at' => optional($s->created_at)->toIso8601String(),
        ]);

        return $this->paged($request, $rows);
    }

    public function supplierSourcings(Request $request, int $supplier)
    {
        $user = $request->user();
        if (! $user || ! $user->client_id) {
            return $this->ok([]);
        }

        $sup = P2pSupplier::where('client_id', $user->client_id)->find($supplier);
        if (! $sup) {
            return $this->ok([]);
        }

        $rows = DB::table('p2p_sourcing_product_suppliers as sps')
            ->join('p2p_sourcing_products as sp', 'sp.id', '=', 'sps.sourcing_product_id')
            ->join('p2p_sourcing_targets as t', 't.id', '=', 'sp.sourcing_target_id')
            ->where('sps.source', 'new')
            ->where('sps.supplier_id', $supplier)
            ->where('t.client_id', $user->client_id)
            ->whereNull('sps.deleted_at')
            ->whereNull('sp.deleted_at')
            ->whereNull('t.deleted_at')
            ->orderByDesc('t.id')
            ->get(['t.id as target_id', 't.code as code', 't.due_date as due_date', 'sp.name as product']);

        $grouped = $rows->groupBy('target_id')->map(fn ($g) => [
            'code' => $g->first()->code,
            'due_date' => $g->first()->due_date,
            'products' => $g->pluck('product')->filter()->unique()->values(),
        ])->values();

        return $this->ok($grouped);
    }

    private function canMapSuppliers($t, $user): bool
    {
        return (int) $t->assignee_id === (int) $user->id
            || (int) $t->created_by === (int) $user->id
            || $user->user_type === 'super_admin';
    }

    public function mapSupplier(Request $request, string $target, int $product)
    {
        $user = $request->user();
        $t = $this->target($request, $target);

        if (! $this->canMapSuppliers($t, $user)) {
            return response()->json([
                'status' => false,
                'message' => 'Only the creator or the assignee of this sourcing target can map suppliers.',
            ], 403);
        }

        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');

        $request->validate([
            'supplier_id' => 'nullable',
            'new_supplier' => 'nullable|array',
            'new_supplier.name' => 'required_with:new_supplier|string|max:255',
            'new_supplier.segment' => 'nullable|string|max:512',
            'new_supplier.contact' => 'nullable|string|max:255',
            'new_supplier.mobile' => 'nullable|string|max:64',
            'new_supplier.email' => 'nullable|email|max:255',
            'new_supplier.gmaps' => 'nullable|string|max:512',
            'new_supplier.address' => 'nullable|string|max:255',
            'new_supplier.country' => 'nullable|string|max:128',
            'new_supplier.state' => 'nullable|string|max:128',
            'new_supplier.state_code' => 'nullable|string|max:16',
            'new_supplier.city' => 'nullable|string|max:128',
            'new_supplier.postal_code' => 'nullable|string|max:20',
            'new_supplier.card' => 'nullable|string|max:512',

            'origin' => ['nullable', Rule::in(SupplierPricing::ORIGINS)],
            'price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_percentage' => 'nullable|numeric|min:0|max:100',
            'gst_type' => ['nullable', Rule::in([SupplierPricing::GST_INTRA, SupplierPricing::GST_INTER])],
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'valid_till' => $this->validTillRule(),
        ], [
            'new_supplier.name.required_with' => 'Enter the supplier company name.',
            'new_supplier.email.email' => 'Enter a valid supplier email address.',
            'price.required' => "Please enter the supplier's unit price.",
            'price.gt' => 'The unit price must be more than 0.',
            'price.max' => 'The unit price cannot be more than '.number_format(SupplierPricing::MAX_PRICE, 2).'.',
            'exchange_rate.max' => 'The exchange rate cannot be more than '.SupplierPricing::MAX_RATE.'.',
            'exchange_rate.gt' => 'The exchange rate must be more than 0.',
        ], [
            'new_supplier.name' => 'Supplier Company Name',
            'new_supplier.segment' => 'Segment',
            'new_supplier.contact' => 'Contact Person',
            'new_supplier.mobile' => 'Contact Number',
            'new_supplier.email' => 'Email',
            'new_supplier.gmaps' => 'Google Maps Link',
            'new_supplier.address' => 'Street Address',
            'new_supplier.country' => 'Country',
            'new_supplier.state' => 'State',
            'new_supplier.state_code' => 'State Code',
            'new_supplier.city' => 'City',
            'new_supplier.postal_code' => 'Postal Code',
        ]);

        if ($request->filled('supplier_id')) {
            $v = Vendor::query()->forUser($user)
                ->with(['segment:id,name', 'addresses'])
                ->findOrFail($request->input('supplier_id'));

            // Duplicate if already mapped as a Supplier Master row, OR mapped as
            // a New Supplier that was later converted into this same vendor — the
            // migration can leave a 'new' row behind, so match on the directory's
            // converted_vendor_id too (CS-2308).
            $convertedDirIds = P2pSupplier::where('client_id', $user->client_id)
                ->where('converted_vendor_id', $v->id)->pluck('id');
            $dup = $p->suppliers()->where('source', 'master')->where('supplier_id', $v->id)->exists()
                || ($convertedDirIds->isNotEmpty()
                    && $p->suppliers()->where('source', 'new')->whereIn('supplier_id', $convertedDirIds)->exists());
            if ($dup) {
                return response()->json(['status' => false, 'message' => "“{$v->company_name}” is already mapped to this product."], 422);
            }

            $addr = $v->addresses->first();
            $country = $addr && $addr->country_id ? Countries::whereKey($addr->country_id)->value('name') : null;
            $state = $addr && $addr->state_id ? States::whereKey($addr->state_id)->value('name') : null;
            $price = $this->sourcingPrice($request, $user, $country, $state, $addr->state_code ?? null);
            $p->suppliers()->create($price + [
                'supplier_id' => $v->id,
                'source' => 'master',
                'name' => $v->company_name,
                'segment' => $v->segment->name ?? null,
                'contact' => $addr->contact_name ?? null,
                'mobile' => $addr->contact_no ?? null,
                'email' => ($addr->email ?? '') ?: $v->primary_email,
                'country' => $country ?: ($price['origin'] === SupplierPricing::DOMESTIC ? 'India' : null),
                'state' => $state,
                'state_code' => $addr->state_code ?? null,
                'city' => $addr->city ?? null,
                'mapped_by' => $user->id,
            ]);
        } elseif ($request->filled('new_supplier')) {
            $n = $request->input('new_supplier');
            $name = trim($n['name'] ?? '') ?: '—';

            $origin = $request->input('origin') ?: SupplierPricing::originOf($n['country'] ?? null);
            if ($origin === SupplierPricing::INTERNATIONAL && ! SupplierPricing::isInternational($n['country'] ?? null)) {
                throw ValidationException::withMessages(['new_supplier.country' => ["Please select the supplier's country (outside India)."]]);
            }
            if ($origin === SupplierPricing::DOMESTIC && SupplierPricing::isInternational($n['country'] ?? null)) {
                throw ValidationException::withMessages(['new_supplier.country' => ['A Domestic supplier must be in India — choose International for an overseas supplier.']]);
            }
            if ($origin === SupplierPricing::DOMESTIC) {
                $n['country'] = 'India';
            }
            $price = $this->sourcingPrice($request, $user, $n['country'] ?? null, $n['state'] ?? null, $n['state_code'] ?? null);

            $fields = [
                'segment' => $n['segment'] ?? null,
                'contact' => $n['contact'] ?? null,
                'mobile' => $n['mobile'] ?? null,
                'email' => $n['email'] ?? null,
                'gmaps' => $n['gmaps'] ?? null,
                'address' => $n['address'] ?? null,
                'country' => $n['country'] ?? null,
                'state' => $n['state'] ?? null,
                'state_code' => $n['state_code'] ?? null,
                'city' => $n['city'] ?? null,
                'postal_code' => $n['postal_code'] ?? null,
                'card_path' => $n['card'] ?? null,
            ];

            $directory = P2pSupplier::where('client_id', $user->client_id)
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
                ->first();
            if (! $directory) {
                $directory = P2pSupplier::create($fields + [
                    'client_id' => $user->client_id,
                    'branch_id' => $user->branch_id ?? null,
                    'name' => $name,
                    'origin' => $price['origin'],
                    'created_by' => $user->id,
                ]);
            }

            if ($directory->converted_vendor_id) {
                return response()->json(['status' => false, 'message' => "“{$name}” is already in the Supplier Master — map it from Supplier Master."], 422);
            }

            if ($p->suppliers()->where('source', 'new')->where('supplier_id', $directory->id)->exists()) {
                return response()->json(['status' => false, 'message' => "“{$name}” is already mapped to this product."], 422);
            }

            $p->suppliers()->create($price + $fields + [
                'supplier_id' => $directory->id,
                'source' => 'new',
                'name' => $name,
                'mapped_by' => $user->id,
            ]);
        } else {
            return response()->json(['status' => false, 'message' => 'Provide supplier_id or new_supplier'], 422);
        }

        // A mapped supplier means the product is sourced; the report's status badge can reopen it.
        $p->update(['status' => 'Completed']);

        return $this->ok(['supplierCount' => $p->suppliers()->count()]);
    }

    /** Removes a supplier from a product; with none left the product is In Progress again. */
    public function unmapSupplier(Request $request, string $target, int $product, int $supplier)
    {
        $t = $this->target($request, $target);
        if (! $this->canMapSuppliers($t, $request->user())) {
            return response()->json(['status' => false, 'message' => 'Only the creator or the assignee of this sourcing target can remove its suppliers.'], 403);
        }
        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');
        $row = $p->suppliers()->where('id', $supplier)->first() ?? abort(404, 'Mapped supplier not found for this product.');

        $left = DB::transaction(function () use ($p, $row) {
            $row->delete();
            $left = $p->suppliers()->count();
            if ($left === 0 && $p->status === 'Completed') {
                $p->update(['status' => 'In Progress']);
            }

            return $left;
        });

        return $this->ok(['supplierCount' => $left, 'status' => $p->status]);
    }

    public function updateSupplier(Request $request, string $target, int $product, int $supplier)
    {
        $user = $request->user();
        $t = $this->target($request, $target);

        if (! $this->canMapSuppliers($t, $user)) {
            return response()->json([
                'status' => false,
                'message' => 'Only the creator or the assignee of this sourcing target can edit its suppliers.',
            ], 403);
        }

        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');
        $row = $p->suppliers()->where('id', $supplier)->first() ?? abort(404, 'Mapped supplier not found for this product.');

        if ($row->source !== 'new') {
            return response()->json(['status' => false, 'message' => 'Only new (manual) suppliers can be edited here. Edit master suppliers from the Supplier master.'], 422);
        }

        $request->validate([
            'new_supplier' => 'required|array',
            'new_supplier.name' => 'required|string|max:255',
            'new_supplier.segment' => 'nullable|string|max:512',
            'new_supplier.contact' => 'nullable|string|max:255',
            'new_supplier.mobile' => 'nullable|string|max:64',
            'new_supplier.email' => 'nullable|email|max:255',
            'new_supplier.gmaps' => 'nullable|string|max:512',
            'new_supplier.address' => 'nullable|string|max:255',
            'new_supplier.country' => 'nullable|string|max:128',
            'new_supplier.state' => 'nullable|string|max:128',
            'new_supplier.state_code' => 'nullable|string|max:16',
            'new_supplier.city' => 'nullable|string|max:128',
            'new_supplier.postal_code' => 'nullable|string|max:20',
            'new_supplier.card' => 'nullable|string|max:512',

            'price' => 'sometimes|required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_percentage' => 'nullable|numeric|min:0|max:100',
            'gst_type' => ['nullable', Rule::in([SupplierPricing::GST_INTRA, SupplierPricing::GST_INTER])],
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'valid_till' => $this->validTillRule($row),
        ], [
            'new_supplier.name.required' => 'Enter the supplier company name.',
            'new_supplier.email.email' => 'Enter a valid supplier email address.',
        ], [
            'new_supplier.name' => 'Supplier Company Name',
            'new_supplier.segment' => 'Segment',
            'new_supplier.contact' => 'Contact Person',
            'new_supplier.mobile' => 'Contact Number',
            'new_supplier.email' => 'Email',
            'new_supplier.gmaps' => 'Google Maps Link',
            'new_supplier.address' => 'Street Address',
            'new_supplier.country' => 'Country',
            'new_supplier.state' => 'State',
            'new_supplier.state_code' => 'State Code',
            'new_supplier.city' => 'City',
            'new_supplier.postal_code' => 'Postal Code',
        ]);

        $n = $request->input('new_supplier');
        $name = trim($n['name'] ?? '') ?: '—';

        $fields = [
            'segment' => $n['segment'] ?? null,
            'contact' => $n['contact'] ?? null,
            'mobile' => $n['mobile'] ?? null,
            'email' => $n['email'] ?? null,
            'gmaps' => $n['gmaps'] ?? null,
            'address' => $n['address'] ?? null,
            'country' => $n['country'] ?? null,
            'state' => $n['state'] ?? null,
            'state_code' => $n['state_code'] ?? null,
            'city' => $n['city'] ?? null,
            'postal_code' => $n['postal_code'] ?? null,
            'card_path' => $n['card'] ?? null,
        ];

        if (($row->origin ?? null) && $row->origin !== SupplierPricing::originOf($n['country'] ?? null)) {
            throw ValidationException::withMessages(['new_supplier.country' => [
                $row->origin === SupplierPricing::INTERNATIONAL
                    ? 'This is an International supplier — choose a country outside India.'
                    : 'This is a Domestic supplier — the country must be India.',
            ]]);
        }
        $price = [];
        if ($request->has('price')) {
            $request->merge(['origin' => $row->origin ?: SupplierPricing::originOf($n['country'] ?? null)]);
            $price = $this->sourcingPrice($request, $user, $n['country'] ?? null, $n['state'] ?? null, $n['state_code'] ?? null);
        }

        $row->update($price + $fields + ['name' => $name]);

        if ($row->supplier_id) {
            P2pSupplier::where('client_id', $user->client_id)
                ->where('id', $row->supplier_id)
                ->update($fields + ['name' => $name]);
        }

        return $this->ok(['id' => (string) $row->id]);
    }

    public function mappedSuppliers(Request $request, string $target, int $product)
    {
        $t = $this->target($request, $target);
        if ($denial = $this->viewDenial($request, $t)) {
            return $denial;
        }
        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');

        $target = $p->target_price !== null && $p->target_price !== '' ? (float) str_replace(',', '', (string) $p->target_price) : null;
        $converted = P2pSupplier::where('client_id', $request->user()->client_id)
            ->whereIn('id', $p->suppliers()->where('source', 'new')->pluck('supplier_id'))
            ->pluck('converted_vendor_id', 'id');

        // Master rows whose vendor was created by converting a New Supplier —
        // so the card can show a "Converted" badge.
        $convertedVendorIds = P2pSupplier::where('client_id', $request->user()->client_id)
            ->whereIn('converted_vendor_id', $p->suppliers()->where('source', 'master')->pluck('supplier_id'))
            ->pluck('converted_vendor_id')->map(fn ($v) => (int) $v)->unique()->all();

        $mapped = $p->suppliers()->latest()->get();
        $codes = Vendor::where('client_id', $request->user()->client_id)
            ->whereIn('id', $mapped->where('source', 'master')->pluck('supplier_id'))->pluck('vendor_code', 'id');

        return $this->ok($mapped->map(fn ($s) => $this->mappedRow($s, $target, $converted, $convertedVendorIds)
            + ['code' => $s->source === 'master' ? ($codes[$s->supplier_id] ?? '') : '']));
    }

    private function mappedRow(SourcingProductSupplier $s, ?float $target, $converted, array $convertedVendorIds = []): array
    {
        return [
            'id' => (string) $s->id,
            // A Master row whose vendor was created by converting a New Supplier.
            'converted' => $s->source === 'master' && in_array((int) $s->supplier_id, $convertedVendorIds, true),

            'supplier_id' => $s->supplier_id,
            'name' => $s->name,
            'segment' => $s->segment ?? '',
            'contact' => $s->contact ?? '',
            'mobile' => $s->mobile ?? '',
            'email' => $s->email ?? '',
            'card' => $s->card_path ?? '',

            'gmaps' => $s->gmaps ?? '',
            'address' => $s->address ?? '',
            'country' => $s->country ?? '',
            'state' => $s->state ?? '',
            'state_code' => $s->state_code ?? '',
            'city' => $s->city ?? '',
            'postal_code' => $s->postal_code ?? '',
            'source' => $s->source === 'new' ? 'New Supplier' : 'Master',

            'origin' => $s->origin,
            'currency' => $s->currency_code,
            'price' => $s->price !== null ? (float) $s->price : null,
            'gstPercentage' => $s->gst_percentage !== null ? (float) $s->gst_percentage : null,
            'gstType' => $s->gst_type,
            'cgst' => $s->cgst_amount !== null ? (float) $s->cgst_amount : null,
            'sgst' => $s->sgst_amount !== null ? (float) $s->sgst_amount : null,
            'igst' => $s->igst_amount !== null ? (float) $s->igst_amount : null,
            'gstAmount' => $s->gst_amount !== null ? (float) $s->gst_amount : null,
            'total' => $s->total_amount !== null ? (float) $s->total_amount : null,
            'exchangeRate' => $s->exchange_rate !== null ? (float) $s->exchange_rate : null,
            'inrAmount' => $s->inr_amount !== null ? (float) $s->inr_amount : null,
            'validTill' => optional($s->price_valid_till)->format('Y-m-d'),

            'vsTarget' => $s->price === null ? null : SupplierPricing::vsTarget(
                $s->origin === SupplierPricing::INTERNATIONAL ? (float) $s->inr_amount : (float) $s->price, $target),
            'mappedOn' => optional($s->created_at)->toIso8601String(),

            'canConvert' => $s->source === 'new' && empty($converted[$s->supplier_id]),
        ];
    }

    public function updateSupplierPrice(Request $request, string $target, int $product, int $supplier)
    {
        $user = $request->user();
        $t = $this->target($request, $target);
        if (! $this->canMapSuppliers($t, $user)) {
            return response()->json(['status' => false, 'message' => 'Only the creator or the assignee of this sourcing target can change a mapped supplier\'s price.'], 403);
        }
        $p = $t->products()->where('id', $product)->first() ?? abort(404, 'Product not found in this sourcing target.');
        $row = $p->suppliers()->where('id', $supplier)->first() ?? abort(404, 'Mapped supplier not found for this product.');

        $request->validate([
            'price' => 'required|numeric|gt:0|max:'.SupplierPricing::MAX_PRICE,
            'gst_percentage' => 'nullable|numeric|min:0|max:100',
            'gst_type' => ['nullable', Rule::in([SupplierPricing::GST_INTRA, SupplierPricing::GST_INTER])],
            'currency' => 'nullable|string|size:3|alpha',
            'exchange_rate' => 'nullable|numeric|gt:0|max:'.SupplierPricing::MAX_RATE,
            'valid_till' => $this->validTillRule($row),
        ], [
            'price.required' => "Please enter the supplier's unit price.",
            'price.gt' => 'The unit price must be more than 0.',
            'price.max' => 'The unit price cannot be more than '.number_format(SupplierPricing::MAX_PRICE, 2).'.',
            'exchange_rate.gt' => 'The exchange rate must be more than 0.',
            'exchange_rate.max' => 'The exchange rate cannot be more than '.SupplierPricing::MAX_RATE.'.',
        ]);

        $origin = $row->origin ?: SupplierPricing::originOf($row->country);
        $country = $row->country ?: ($origin === SupplierPricing::DOMESTIC ? 'India' : null);
        $request->merge(['origin' => $origin]);
        $row->update($this->sourcingPrice($request, $user, $country, $row->state, $row->state_code) + ['mapped_by' => $user->id]);

        $targetPrice = $p->target_price !== null && $p->target_price !== '' ? (float) str_replace(',', '', (string) $p->target_price) : null;
        $converted = P2pSupplier::where('client_id', $user->client_id)->where('id', $row->supplier_id)->pluck('converted_vendor_id', 'id');

        return $this->ok($this->mappedRow($row->fresh(), $targetPrice, $converted));
    }

    private function sourcingPrice(Request $request, $user, ?string $country, ?string $state, ?string $stateCode): array
    {
        $origin = $request->input('origin') ?: SupplierPricing::originOf($country);
        if ($origin !== SupplierPricing::originOf($country)) {
            throw ValidationException::withMessages(['origin' => [
                $origin === SupplierPricing::INTERNATIONAL
                    ? 'This supplier is based in India — map it as a Domestic supplier.'
                    : 'This supplier is based in '.($country ?: 'another country').' — map it as an International supplier.',
            ]]);
        }

        if ($origin === SupplierPricing::INTERNATIONAL) {
            $currency = strtoupper((string) $request->input('currency')) ?: SupplierPricing::currencyFor($country);
            if ($currency === 'INR') {
                throw ValidationException::withMessages(['currency' => ["Pick the supplier's currency — an International price is not in ₹."]]);
            }
            $rate = (float) $request->input('exchange_rate') ?: SupplierPricing::defaultRate($currency, $user);
            if (! $rate) {
                throw ValidationException::withMessages(['exchange_rate' => ["Please enter the exchange rate (₹ per {$currency})."]]);
            }
            $price = SupplierPricing::international((float) $request->input('price'), $currency, $rate);
        } else {
            $home = $this->homeState($user);
            $type = $request->input('gst_type')
                ?: SupplierPricing::gstTypeFor($state, $stateCode, $home['state'], $home['stateCode']);
            $gst = $request->filled('gst_percentage') ? (float) $request->input('gst_percentage') : 18.0;
            $price = SupplierPricing::domestic((float) $request->input('price'), $gst, $type);
        }

        SupplierPricing::assertFits($price);

        return $price + ['price_valid_till' => $request->input('valid_till') ?: null];
    }

    public function convertPrefill(Request $request, int $supplier)
    {
        $user = $request->user();
        $s = P2pSupplier::where('client_id', $user->client_id)->findOrFail($supplier);
        $scope = fn ($q) => MasterVisibility::applyReadScope($q, $user);

        $countryId = $s->country ? Countries::query()->tap($scope)->whereRaw('LOWER(name) = ?', [mb_strtolower($s->country)])->value('id') : null;
        $stateId = $s->state ? States::query()->tap($scope)
            ->when($countryId, fn ($q) => $q->where('country_id', $countryId))
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($s->state)])->value('id') : null;
        $segmentId = $s->segment ? Segments::query()->tap($scope)->whereRaw('LOWER(name) = ?', [mb_strtolower($s->segment)])->value('id') : null;
        $origin = $s->origin ?: SupplierPricing::originOf($s->country);

        return $this->ok([
            'supplier_id' => $s->id,
            'origin' => $origin,
            'converted' => (bool) $s->converted_vendor_id,
            'converted_vendor_id' => $s->converted_vendor_id,
            'sourcing_count' => SourcingProductSupplier::where('source', 'new')->where('supplier_id', $s->id)->count(),

            'identity' => [
                'company_name' => $s->name,
                'legal_name' => $s->name,
                'primary_email' => $s->email,
                'segment_id' => $segmentId,
                'segment' => $s->segment,
                'gst_applicable' => $origin === SupplierPricing::INTERNATIONAL ? 'No' : null,
            ],

            'address' => [
                'address_line' => $s->address,
                'country_id' => $countryId,
                'country' => $s->country,
                'state_id' => $stateId,
                'state' => $s->state,
                'state_code' => $s->state_code,
                'city' => $s->city,
                'postal_code' => $s->postal_code,
                'google_location' => $s->gmaps,
                'contact_name' => $s->contact,
                'contact_no' => $s->mobile,
                'email' => $s->email,
                'is_primary' => true,
            ],
            'business_card' => $s->card_path,
        ]);
    }

    public function convertSupplier(Request $request, int $supplier)
    {
        $user = $request->user();
        $s = P2pSupplier::where('client_id', $user->client_id)->findOrFail($supplier);
        $data = $request->validate(['vendor_id' => 'required|integer'], ['vendor_id.required' => 'Save the supplier in the Supplier Master first.']);

        // Scope by tenant, not branch: forUser() is branch-scoped, so a vendor
        // created in a different branch of the same client was rejected here and
        // the link silently never persisted (the Convert button then never
        // cleared). Client scope keeps tenant isolation without that false miss.
        $vendor = Vendor::where('client_id', $user->client_id)->find($data['vendor_id']);
        if (! $vendor) {
            throw ValidationException::withMessages(['vendor_id' => ['Unknown supplier in the Supplier Master.']]);
        }
        if ($s->converted_vendor_id && (int) $s->converted_vendor_id !== (int) $vendor->id) {
            return response()->json(['status' => false, 'message' => "“{$s->name}” is already converted to another supplier in the Supplier Master."], 422);
        }

        $moved = 0;
        $merged = 0;
        DB::transaction(function () use ($s, $vendor, $user, &$moved, &$merged) {
            $rows = SourcingProductSupplier::where('source', 'new')->where('supplier_id', $s->id)->get();
            foreach ($rows as $row) {
                $dup = SourcingProductSupplier::where('sourcing_product_id', $row->sourcing_product_id)
                    ->where('source', 'master')->where('supplier_id', $vendor->id)->exists();
                if ($dup) {
                    $row->delete();
                    $merged++;

                    continue;
                }
                $row->update(['source' => 'master', 'supplier_id' => $vendor->id, 'name' => $vendor->company_name]);
                $moved++;
            }
            $s->update(['converted_vendor_id' => $vendor->id, 'converted_at' => now(), 'converted_by' => $user->id]);
        });

        $cardCopied = $this->copyBusinessCard($s, $vendor);

        return $this->ok([
            'supplier_id' => $s->id,
            'vendor_id' => $vendor->id,
            'vendor_code' => $vendor->vendor_code,
            'vendor_name' => $vendor->company_name,
            'mappings_moved' => $moved,
            'mappings_merged' => $merged,
            'business_card_copied' => $cardCopied,
            'message' => "{$s->name} is now in the Supplier Master as {$vendor->vendor_code}.",
        ]);
    }

    private function copyBusinessCard(P2pSupplier $s, Vendor $vendor): bool
    {
        $rel = ltrim(preg_replace('#^/?storage/#', '', (string) $s->card_path), '/');
        $primary = $vendor->addresses()->where('is_primary', true)->first();
        if ($rel === '' || str_contains($rel, '..') || ! $primary || $primary->attachment_path) {
            return false;
        }
        $disk = Storage::disk('public');
        if (! $disk->exists($rel)) {
            return false;
        }
        $safe = preg_replace('/[^A-Za-z0-9 ._-]/', '_', pathinfo($rel, PATHINFO_FILENAME)) ?: 'business-card';
        $to = "vendor_documents/{$vendor->id}/contact-".bin2hex(random_bytes(4)).'__'.$safe.'.'.(pathinfo($rel, PATHINFO_EXTENSION) ?: 'pdf');
        $disk->copy($rel, $to);
        $primary->update(['attachment_path' => $to]);

        return true;
    }

    private function validatePayload(Request $request, bool $creating = false): array
    {
        $data = $request->validate([
            'due_date' => ['required', 'date', ...($creating ? ['after_or_equal:'.$this->today()] : [])],
            'source' => 'required|in:master,manual',
            'assignee_id' => 'required',
            'products' => 'required|array|min:1',
            'products.*.id' => 'nullable|integer',
            'products.*.from' => 'required|in:master,manual',

            'products.*.product_id' => 'nullable|integer',
            'products.*.uom' => 'nullable|string|max:32',
            'products.*.code' => 'nullable|string|max:64',

            'products.*.name' => 'nullable|required_if:products.*.from,manual|string|max:255',
            'products.*.target_price' => ['nullable', 'regex:/^\d[\d,]*(\.\d{1,2})?$/', 'max:64'],
            'products.*.clarity' => 'nullable|array',
            'products.*.clarity.type' => 'nullable|in:text,link,pdf',
            'products.*.clarity.val' => 'nullable|string',
        ], [
            'assignee_id.required' => 'Assign this sourcing target to a team member before saving.',
            'due_date.required' => 'Pick the Sourcing TAT (target completion date).',
            'due_date.after_or_equal' => 'The Sourcing TAT cannot be in the past.',
            'products.required' => 'Add at least one product to the Product List.',
            'products.*.name.required_if' => 'Enter the product name.',
            'products.*.target_price.regex' => 'The target price must be a number (up to 2 decimals).',
        ]);

        // A Product Master item is known by its id; its code may be empty there. A saved row has its own id.
        foreach ($data['products'] as $i => $p) {
            if ($p['from'] === 'master' && empty($p['code']) && empty($p['product_id']) && empty($p['id'])) {
                throw ValidationException::withMessages(["products.{$i}.code" => ['Pick a product from the Product Master.']]);
            }
            // Rows saved before the price became mandatory can stay without one.
            if (empty($p['id']) && (float) str_replace(',', '', (string) ($p['target_price'] ?? '')) <= 0) {
                throw ValidationException::withMessages(["products.{$i}.target_price" => ['Enter a target price above 0 for every product.']]);
            }
        }

        return $data;
    }

    private function resolveAssignee($clientId, $assigneeId): array
    {
        if (! $assigneeId) {
            return ['id' => null, 'name' => null];
        }
        $u = User::where('client_id', $clientId)->find($assigneeId);

        return ['id' => $u?->id, 'name' => $u?->name];
    }

    private function productDisplayResolver($products): \Closure
    {
        $ids = collect($products)
            ->filter(fn ($p) => $p->source === 'master')
            ->pluck('product_id')->filter()->unique()->values();
        $map = $ids->isNotEmpty()
            ? Product::whereIn('id', $ids)->select(self::PRODUCT_COLUMNS)->with(self::PRODUCT_RELATIONS)->get()->keyBy('id')
            : collect();

        return function ($p) use ($map) {
            $live = ($p->source === 'master' && $p->product_id) ? $map->get($p->product_id) : null;
            $info = $this->productInfo($live);

            return [
                'name' => $live->name ?? $p->name,
                'segment' => $info['segment'] ?: ($p->segment ?? ''),
                'hsn' => $info['hsn'] ?: ($p->hsn ?? ''),
                'uom' => $p->uom ?: $info['uom'],
            ] + $info;
        };
    }

    private function productInfo(?Product $p): array
    {
        $gst = $p?->gstPercentage?->percentage;

        return [
            'generic' => $p->generic_name ?? '',
            'segment' => $p->segment->name ?? '',
            'segmentCode' => $p->segment->code ?? '',
            'segmentReg' => $p->segment->regulatory_status ?? '',
            'hsn' => $p->hsn->hsn_code ?? '',
            'gst' => $gst !== null ? (float) $gst : null,
            'uom' => $p?->uom ? ($p->uom->short_code ?: $p->uom->title) : '',
            'image' => $p?->primary_image_url,
        ];
    }

    private function assigneeIsActive($clientId, $assigneeUserId): bool
    {
        if (! $assigneeUserId) {
            return false;
        }

        $userActive = User::where('id', $assigneeUserId)
            ->whereRaw('LOWER(status) = ?', ['active'])->exists();
        if (! $userActive) {
            return false;
        }

        $emp = Employee::where('client_id', $clientId)
            ->where('user_id', $assigneeUserId)->first();
        if (! $emp) {
            return true;
        }

        return strtolower((string) $emp->status) === 'active';
    }

    private function syncProducts(SourcingTarget $target, $clientId, array $products): void
    {
        $masters = $this->resolveMasters($target, $clientId, $products);
        foreach ($products as $p) {
            $from = $p['from'] ?? 'manual';
            $clarity = $p['clarity'] ?? null;
            $prod = $from === 'master' ? $masters($p) : null;
            if ($from === 'master' && ! $prod && empty($p['code'])) {
                throw ValidationException::withMessages(['products' => ['A picked product is no longer in the Product Master. Remove it and pick it again.']]);
            }
            $info = $this->productInfo($prod);

            $target->products()->create([
                'source' => $from,
                'product_id' => $prod->id ?? null,
                'code' => $from === 'master' ? ($p['code'] ?? ($prod->product_code ?? null)) : null,
                'name' => $prod->name ?? ($p['name'] ?? ($p['code'] ?? '—')),
                'segment' => $info['segment'] ?: null,
                'hsn' => $info['hsn'] ?: null,
                'target_price' => $p['target_price'] ?? null,
                'uom' => ($p['uom'] ?? null) ?: ($info['uom'] ? mb_substr($info['uom'], 0, 32) : null),
                'clarity_type' => $clarity['type'] ?? null,
                'clarity_value' => $clarity['val'] ?? ($clarity['value'] ?? null),
                'status' => 'In Progress',
            ]);
        }
    }

    /**
     * Finds the Product Master product of each payload row: by product_id, else by its code (which may be
     * zero-padded, "P-001" for "P-1"), the target's own branch first. Always within the client.
     */
    private function resolveMasters(SourcingTarget $target, $clientId, array $products): \Closure
    {
        $rows = collect($products)->where('from', 'master');
        if ($rows->isEmpty()) {
            return fn () => null;
        }
        $base = fn () => Product::where('client_id', $clientId)->select(self::PRODUCT_COLUMNS)->with(self::PRODUCT_RELATIONS);

        $ids = $rows->pluck('product_id')->filter()->unique();
        $byId = $ids->isNotEmpty() ? $base()->whereIn('id', $ids)->get()->keyBy('id') : collect();

        $codes = $rows->reject(fn ($p) => $byId->has($p['product_id'] ?? 0))->pluck('code')->filter()->unique()->values();
        $byCode = collect();
        if ($codes->isNotEmpty()) {
            $idOf = Product::where('client_id', $clientId)->orderBy('id')->toBase()->get(['id', 'branch_id', 'product_code'])
                ->sortBy(fn ($x) => $target->branch_id && (int) $x->branch_id === (int) $target->branch_id ? 0 : 1);
            $match = $codes->mapWithKeys(fn ($c) => [$c => ($idOf->firstWhere('product_code', $c)
                ?? $idOf->first(fn ($x) => $this->padCode($x->product_code) === $c))?->id])->filter();
            $found = $base()->whereIn('id', $match->values())->get()->keyBy('id');
            $byCode = $match->map(fn ($id) => $found->get($id));
        }

        return fn (array $p) => $byId->get($p['product_id'] ?? 0) ?? $byCode->get($p['code'] ?? '');
    }
}
