<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\OrganizationType;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class OrganizationTypeController extends Controller
{
    public function index(Request $request)
    {
        /* The Masters page asks for a page (per_page / page) and reads the
           same shape as the generic masters: Laravel paginator + status_counts.
           Every other caller (Organization Types page) gets the full array. */
        if ($request->has('per_page') || $request->has('page')) {
            return $this->paginated($request);
        }

        $query = OrganizationType::query()->orderBy('sort_order')->orderBy('name');

        if ($request->boolean('active_only')) {
            $query->where('status', 'active');
        }

        if ($search = $request->query('search')) {
            $query->where('name', 'ilike', "%{$search}%");
        }

        return response()->json($query->get());
    }

    /**
     * One page of organization types for the Masters page: `q` / `search`
     * filters, `status_tab` (active | inactive) narrows the page, and
     * status_counts carries the tab badges. Two queries: the status GROUP BY
     * (which also gives the total, so no separate COUNT) and the page itself.
     */
    private function paginated(Request $request)
    {
        $perPage = (int) $request->query('per_page', 10);
        $perPage = ($perPage > 0 && $perPage <= 200) ? $perPage : 10;
        $page    = max(1, (int) $request->query('page', 1));

        $base = OrganizationType::query();
        if ($request->boolean('active_only')) {
            $base->where('status', 'active');
        }
        $search = trim((string) ($request->query('q') ?? $request->query('search') ?? ''));
        if ($search !== '') {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $base->where(fn ($w) => $w->where('name', 'ilike', $like)
                ->orWhere('description', 'ilike', $like)
                ->orWhere('slug', 'ilike', $like));
        }

        // Tab badges reflect the search, not the selected tab (same as the generic masters).
        $byStatus = (clone $base)->toBase()
            ->selectRaw('LOWER(status) AS s, COUNT(*) AS c')
            ->groupByRaw('LOWER(status)')
            ->pluck('c', 's');
        $all      = (int) $byStatus->sum();
        $inactive = (int) ($byStatus['inactive'] ?? 0);
        $counts   = ['all' => $all, 'active' => $all - $inactive, 'inactive' => $inactive];

        $tab = strtolower((string) $request->query('status_tab', ''));
        if ($tab === 'active') {
            $base->where(fn ($w) => $w->whereNull('status')->orWhereRaw('LOWER(status) <> ?', ['inactive']));
        } elseif ($tab === 'inactive') {
            $base->whereRaw('LOWER(status) = ?', ['inactive']);
        }
        $total = $tab === 'active' ? $counts['active'] : ($tab === 'inactive' ? $counts['inactive'] : $all);

        // `id` last so rows with the same sort_order and name never swap pages.
        $rows = $total > 0
            ? (clone $base)->orderBy('sort_order')->orderBy('name')->orderBy('id')
                ->forPage($page, $perPage)->get()
            : collect();

        $paginator = new \Illuminate\Pagination\LengthAwarePaginator(
            $rows, $total, $perPage, $page,
            ['path' => $request->url(), 'query' => $request->query()]
        );

        return response()->json($paginator->toArray() + ['status_counts' => $counts]);
    }

    public function store(Request $request)
    {
        $this->authorizeSuperAdmin($request);

        $data = $request->validate([
            'name'        => 'required|string|max:100|unique:organization_types,name',
            'icon'        => 'nullable|string|max:50',
            'description' => 'nullable|string|max:255',
            'status'      => 'required|in:active,inactive',
            'sort_order'  => 'nullable|integer|min:0',
        ]);

        $data['slug']       = Str::slug($data['name']);
        $data['sort_order'] = $data['sort_order'] ?? ((int) OrganizationType::max('sort_order') + 1);

        $type = OrganizationType::create($data);

        \App\Support\MasterBundleCache::bump();

        return response()->json($type, 201);
    }

    public function show(OrganizationType $organizationType)
    {
        return response()->json($organizationType);
    }

    public function update(Request $request, OrganizationType $organizationType)
    {
        $this->authorizeSuperAdmin($request);

        $data = $request->validate([
            'name'        => 'required|string|max:100|unique:organization_types,name,' . $organizationType->id,
            'icon'        => 'nullable|string|max:50',
            'description' => 'nullable|string|max:255',
            'status'      => 'required|in:active,inactive',
            'sort_order'  => 'nullable|integer|min:0',
        ]);

        if ($data['name'] !== $organizationType->name) {
            $data['slug'] = Str::slug($data['name']);
        }

        $organizationType->update($data);

        \App\Support\MasterBundleCache::bump();

        return response()->json($organizationType);
    }

    public function destroy(Request $request, OrganizationType $organizationType)
    {
        $this->authorizeSuperAdmin($request);

        $inUse = \App\Models\Client::where('org_type', $organizationType->name)->exists();
        if ($inUse) {
            return response()->json([
                'message' => 'Cannot delete — this organization type is used by existing clients.',
            ], 422);
        }

        $organizationType->delete();

        \App\Support\MasterBundleCache::bump();

        return response()->json(['message' => 'Organization type deleted']);
    }

    private function authorizeSuperAdmin(Request $request): void
    {
        $user = $request->user();
        if (!$user || $user->user_type !== 'super_admin') {
            abort(403, 'Only super admin can manage organization types.');
        }
    }
}
