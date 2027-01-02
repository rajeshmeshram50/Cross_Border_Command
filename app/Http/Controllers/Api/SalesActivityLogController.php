<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\SalesActivityLog;
use App\Models\User;
use App\Support\SalesActivity;
use App\Support\SalesModuleAccess;
use App\Support\SalesVisibility;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Sales Matrix → Activity Logs.
 *
 *   GET /api/sales/activity-logs          list (data, counts, days, meta)
 *   GET /api/sales/activity-logs/export   CSV with the same filters, no paging
 *
 * Access: can_view on sales.workplace. Client comes from the logged-in user.
 * Users who do not see the whole client (SalesVisibility) see events on the
 * leads they can see, customer / consignee events of those leads, their own
 * events and the events of the people who report to them.
 */
class SalesActivityLogController extends Controller
{
    private const TZ = 'Asia/Kolkata';

    public function index(Request $request)
    {
        [$user, $f] = $this->prepare($request);

        $base = $this->baseQuery($user, $f);   // client + branch + visibility + period

        $this->applySearch($base, $f['q']);

        $counts = $this->scopeCounts($user, clone $base);

        $filtered = clone $base;
        $this->applyScopeFilter($filtered, $user, $f['scope']);

        $days = $this->dayTotals(clone $filtered);

        $page = $filtered
            ->orderByDesc('created_at')->orderByDesc('id')
            ->paginate($f['per_page'], ['*'], 'page', $f['page']);

        return response()->json([
            'data'   => collect($page->items())->map(fn (SalesActivityLog $r) => $this->present($r, $user))->values(),
            'counts' => $counts,
            'days'   => $days,
            'meta'   => [
                'current_page' => $page->currentPage(),
                'last_page'    => $page->lastPage(),
                'per_page'     => $page->perPage(),
                'total'        => $page->total(),
            ],
        ]);
    }

    public function export(Request $request)
    {
        [$user, $f] = $this->prepare($request, false);

        $q = $this->baseQuery($user, $f);
        $this->applyScopeFilter($q, $user, $f['scope']);
        $this->applySearch($q, $f['q']);
        // Rows saved while the file is written are left out: lazy() reads in OFFSET pages, and a
        // new row on top would push one row into the next page, so the CSV would have it twice.
        $lastId = (int) (clone $q)->max('id');
        $q->where('id', '<=', $lastId);
        $q->orderByDesc('created_at')->orderByDesc('id');

        $filename = 'sales-activity-logs-' . now(self::TZ)->format('Y-m-d-His') . '.csv';

        return response()->streamDownload(function () use ($q) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // UTF-8 BOM so Excel shows names correctly
            fputcsv($out, ['Event ID', 'Date', 'Time', 'User', 'Role', 'Module', 'Action', 'Record', 'Name', 'Details', 'Country', 'Severity']);

            foreach ($q->lazy(1000) as $r) {
                $at = $r->created_at?->copy()->setTimezone(self::TZ);
                fputcsv($out, array_map([$this, 'csvSafe'], [
                    $r->eventId(),
                    $at?->format('d-m-Y'),
                    $at?->format('H:i:s'),
                    $r->actor_name,
                    $r->actor_role,
                    SalesActivity::moduleLabel($r->module),
                    SalesActivity::actionLabel($r->action),
                    $r->record_code,
                    $r->record_name,
                    $r->detail,
                    $r->country,
                    ucfirst((string) $r->severity),
                ]));
            }
            fclose($out);
        }, $filename, [
            'Content-Type'  => 'text/csv; charset=UTF-8',
            'Cache-Control' => 'no-store',
        ]);
    }

    /* ---------------------------------------------------------------- */

    /** Auth, permission and validated filters. */
    private function prepare(Request $request, bool $paged = true): array
    {
        $user = $request->user();
        if (!$user) abort(401);

        SalesModuleAccess::authorize($user, 'can_view', SalesModuleAccess::WORKPLACE);

        if (!$user->client_id) {
            abort(response()->json(['status' => false, 'message' => 'No client tenant on user'], 422));
        }

        $rules = [
            'scope'     => 'nullable|in:all,mine,team',
            'range'     => 'nullable|in:1,7,30,all,custom',
            // Dates count only for a custom range; left-over ones with another range are ignored.
            'from'      => 'exclude_unless:range,custom|required|date_format:Y-m-d',
            'to'        => 'exclude_unless:range,custom|required|date_format:Y-m-d|after_or_equal:from',
            'q'         => 'nullable|string|max:100',
            'branch_id' => 'nullable|integer|min:0',
        ];
        if ($paged) {
            $rules['page']     = 'nullable|integer|min:1';
            $rules['per_page'] = 'nullable|in:10,25,50';
        }
        $data = $request->validate($rules, [
            'from.required'      => 'Select a From date for a custom range.',
            'to.required'        => 'Select a To date for a custom range.',
            'to.after_or_equal'  => 'The To date must be on or after the From date.',
            'per_page.in'        => 'Rows per page must be 10, 25 or 50.',
            'range.in'           => 'Range must be 1, 7, 30, all or custom.',
            'scope.in'           => 'Scope must be all, mine or team.',
        ]);

        return [$user, [
            'scope'     => $data['scope'] ?? 'all',
            'range'     => (string) ($data['range'] ?? 'all'),
            'from'      => $data['from'] ?? null,
            'to'        => $data['to'] ?? null,
            'q'         => trim((string) ($data['q'] ?? '')),
            'page'      => (int) ($data['page'] ?? 1),
            'per_page'  => (int) ($data['per_page'] ?? 10),
            'branch_id' => (int) ($data['branch_id'] ?? 0),
        ]];
    }

    /** Client, branch, visibility and period: what counts is based on. */
    private function baseQuery(User $user, array $f): Builder
    {
        $q = SalesActivityLog::query()->where('client_id', $user->client_id);

        // Branch: pinned users see their own branch; others the switcher branch when it belongs to their client.
        if (SalesVisibility::pinnedToOwnBranch($user)) {
            $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $user->branch_id));
        } elseif ($f['branch_id'] > 0
            && Branch::where('id', $f['branch_id'])->where('client_id', $user->client_id)->exists()) {
            $q->where('branch_id', $f['branch_id']);
        }

        $this->applyVisibility($q, $user);
        $this->applyPeriod($q, $f);

        return $q;
    }

    private function applyVisibility(Builder $q, User $user): void
    {
        if (($user->user_type ?? null) === 'super_admin') return;

        $uid = (int) $user->id;

        if (SalesVisibility::movedOutOfSales($user)) {
            $q->where('user_id', $uid);
            return;
        }
        if (SalesVisibility::resolveScope($user) === null) return;   // sees the whole client

        $clientId = (int) $user->client_id;
        $visibleLeads = function ($sub, string $column) use ($user, $clientId) {
            $sub->select($column)->from('leads')
                ->where('client_id', $clientId)
                ->whereNull('deleted_at');
            if ($column !== 'id') $sub->whereNotNull($column);
            SalesVisibility::applyToLeadsIncludingFormerOwned($sub, $user);
        };

        // Own events and those of everyone reporting to the user, also when not on an opportunity
        // (quotation / PI without one, customer not on a lead, meeting or reminder).
        $actors = array_values(array_unique(array_merge([$uid], SalesVisibility::reportUserIds($user))));

        $q->where(function ($w) use ($actors, $visibleLeads) {
            $w->whereIn('user_id', $actors)
              ->orWhereIn('lead_id', fn ($s) => $visibleLeads($s, 'id'))
              ->orWhere(fn ($c) => $c->where('record_type', 'customer')
                    ->whereIn('record_id', fn ($s) => $visibleLeads($s, 'customer_id')))
              ->orWhere(fn ($c) => $c->where('record_type', 'consignee')
                    ->whereIn('record_id', fn ($s) => $visibleLeads($s, 'consignee_id')));
        });
    }

    private function applyPeriod(Builder $q, array $f): void
    {
        switch ($f['range']) {
            case '1':
                $q->where('created_at', '>=', now()->subHours(24));
                return;
            case '7':
            case '30':
                // Whole IST days (today and the days before), so each day header counts the full day.
                $q->where('created_at', '>=', now(self::TZ)->subDays((int) $f['range'] - 1)->startOfDay()->utc());
                return;
            case 'custom':
                $from = Carbon::createFromFormat('Y-m-d', $f['from'], self::TZ)->startOfDay()->utc();
                $to   = Carbon::createFromFormat('Y-m-d', $f['to'], self::TZ)->addDay()->startOfDay()->utc();
                $q->where('created_at', '>=', $from)->where('created_at', '<', $to);
                return;
            default:
                return; // all
        }
    }

    private function applyScopeFilter(Builder $q, User $user, string $scope): void
    {
        if ($scope === 'mine') {
            $q->where('user_id', $user->id);
        } elseif ($scope === 'team') {
            // Other users only: customer (PI signed / declined) and system events stay in All.
            $q->whereNotNull('user_id')->where('user_id', '<>', $user->id);
        }
    }

    private function applySearch(Builder $q, string $term): void
    {
        if ($term === '') return;

        $like = '%' . addcslashes($term, '\\%_') . '%';
        $needle = mb_strtolower($term);

        $actions = array_keys(array_filter(SalesActivity::ACTIONS,
            fn ($a) => str_contains(mb_strtolower($a[1]), $needle)));
        $modules = array_keys(array_filter(SalesActivity::MODULES,
            fn ($label) => str_contains(mb_strtolower($label), $needle)));
        $eventId = SalesActivityLog::idFromEventId($term);

        $q->where(function ($w) use ($like, $actions, $modules, $eventId) {
            // Only text the page shows; action / module hold codes (cnadd, qpi), matched by label above.
            foreach (['actor_name', 'actor_role', 'record_code', 'record_name', 'country', 'detail'] as $col) {
                $w->orWhere($col, 'ilike', $like);
            }
            if ($actions) $w->orWhereIn('action', $actions);
            if ($modules) $w->orWhereIn('module', $modules);
            if ($eventId) $w->orWhere('id', $eventId);
        });
    }

    /** counts: all / mine / team for the period and the search, whatever the open tab (scope). */
    private function scopeCounts(User $user, Builder $q): array
    {
        $row = $q->toBase()
            ->selectRaw('COUNT(*) AS all_count, COUNT(*) FILTER (WHERE user_id = ?) AS mine_count,
                COUNT(*) FILTER (WHERE user_id IS NOT NULL AND user_id <> ?) AS team_count', [$user->id, $user->id])
            ->first();

        return [
            'all'  => (int) ($row->all_count ?? 0),
            'mine' => (int) ($row->mine_count ?? 0),
            'team' => (int) ($row->team_count ?? 0),
        ];
    }

    /** days: full total per IST day under the current filters, newest day first. */
    private function dayTotals(Builder $q): array
    {
        $day = "to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE '" . self::TZ . "', 'YYYY-MM-DD')";

        return $q->toBase()
            ->selectRaw("{$day} AS d, COUNT(*) AS c")
            ->groupBy(DB::raw($day))
            ->orderByDesc('d')
            ->pluck('c', 'd')
            ->map(fn ($c) => (int) $c)
            ->all();
    }

    private function present(SalesActivityLog $r, User $user): array
    {
        return [
            'id'       => $r->eventId(),
            'at'       => $r->created_at?->copy()->setTimezone(self::TZ)->toIso8601String(),
            'module'   => $r->module,
            'module_label' => SalesActivity::moduleLabel($r->module),
            'action'   => $r->action,
            'action_label' => SalesActivity::actionLabel($r->action),
            'severity' => $r->severity,
            'actor'    => [
                'id'    => $r->user_id ? (int) $r->user_id : null,
                'name'  => $r->actor_name,
                'role'  => $r->actor_role,
                'is_me' => $r->user_id !== null && (int) $r->user_id === (int) $user->id,
            ],
            'record'   => [
                'id'      => $r->record_id ? (int) $r->record_id : null,
                // lead, quotation, proforma_invoice, meeting, reminder, customer or consignee
                'type'    => $r->record_type,
                'code'    => $r->record_code,
                'name'    => $r->record_name,
                'country' => $r->country,
            ],
            'detail'   => $r->detail,
        ];
    }

    /** Stops Excel running a cell as a formula. */
    private function csvSafe($value): string
    {
        $v = (string) ($value ?? '');
        if ($v !== '' && in_array($v[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
            return "'" . $v;
        }
        return $v;
    }
}
