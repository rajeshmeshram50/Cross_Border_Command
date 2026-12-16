<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;

class RecruitmentBundleController extends Controller
{
    public function overview(Request $request)
    {
        $sub = function (array $query) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $query);
            $r->setUserResolver($request->getUserResolver());
            return $r;
        };
        $json = fn ($response) => $response instanceof \Illuminate\Http\JsonResponse
            ? $response->getData(true)
            : json_decode($response->getContent(), true);

        $search  = trim((string) $request->query('search', ''));
        $status  = (string) $request->query('status', '');
        $page    = max(1, (int) $request->integer('page'));
        $perPage = (int) $request->integer('per_page') ?: 10;

        $listQuery = ['page' => $page, 'per_page' => $perPage];
        if ($status !== '') $listQuery['status'] = $status;
        if ($search !== '') $listQuery['search'] = $search;

        $recruitment = new RecruitmentController();

        $safe = function (callable $fn, $fallback) {
            try { return $fn(); } catch (\Throwable $e) { return $fallback; }
        };

        $parts = [
            'recruitments'     => fn () => $safe(fn () => $json($recruitment->index($sub($listQuery))), ['data' => [], 'total' => 0]),
            'recruitment_stats'=> fn () => $safe(fn () => $json($recruitment->stats($sub($search !== '' ? ['search' => $search] : []))), null),
            'candidate_stats'  => fn () => $safe(fn () => $json((new CandidateController())->stats($sub([]))), null),
            'hiring_requests'  => fn () => $safe(fn () => $json((new HiringRequestController())->index($sub([]))), []),
        ];
        /* Only when asked for by name: the page's Hiring Requests tile shows a
           number, and used to download every request in full to count them. */
        $optional = [
            'hiring_request_count' => fn () => $safe(fn () => $json((new HiringRequestController())->submittedCount($sub([])))['count'] ?? 0, 0),
        ];

        /* ?only=recruitments,recruitment_stats: a tab switch or a page turn
           changes the rows and the badges, not the candidate tiles or the
           hiring requests, so the page asks for the parts it will redraw and
           the others are neither computed nor sent. Without the parameter
           (or with nothing recognisable in it) every part is returned. */
        $only = array_intersect(
            array_filter(array_map('trim', explode(',', (string) $request->query('only', '')))),
            array_keys($parts + $optional),
        );
        if ($only) $parts = array_intersect_key($parts + $optional, array_flip($only));

        /* When the rows and the tab counts are both asked for, the counts are
           read first: they are this same list (same scope and search, no other
           filter here), grouped by status, so the page total is among them and
           the list does not count again. A status the counts do not carry is
           counted as before. The reply keeps its order. */
        /* The two overdue sweeps (recruitments, hiring requests) each check their
           once-a-minute cache gate first, one cache read apiece. When both will
           run, both gates are read in one go; a gate found held is noted for the
           request, and its sweep skips exactly as add() refusing it would. A gate
           not found is checked by its sweep as before. The parts' own requests
           carry no branch_id, so the gates are the 'all' ones. */
        $user = $request->user();
        $gates = [];
        if (isset($parts['recruitments']) || isset($parts['recruitment_stats'])) $gates[] = RecruitmentController::expireGateKey($user, null);
        if (isset($parts['hiring_requests']) || isset($parts['hiring_request_count'])) $gates[] = HiringRequestController::autoRejectGateKey($user, null);
        if ($user && count($gates) > 1) {
            try {
                foreach (\Illuminate\Support\Facades\Cache::many($gates) as $key => $value) {
                    if ($value !== null) \App\Support\RequestMemo::put("cache-gate-held:{$key}", true);
                }
            } catch (\Throwable $e) {
                // Unread: each sweep checks its own gate, as before.
            }
        }

        $statusKey = ['' => 'total', 'In Progress' => 'inProgress', 'Completed' => 'completed', 'Cancelled' => 'cancelled', 'Expired' => 'expired'][$status] ?? null;

        /* Opening the page and switching tabs ask for the rows and the tab
           counts (and on opening the hiring request count) and nothing else:
           those are read in one round trip instead of one each. Same parts,
           same order; if that read cannot be made, the parts are asked one by
           one below, as before. */
        $fast = ['recruitments', 'recruitment_stats', 'hiring_request_count'];
        if ($statusKey !== null && isset($parts['recruitments'], $parts['recruitment_stats'])
            && !array_diff(array_keys($parts), $fast)) {
            $withCount = isset($parts['hiring_request_count']);
            $got = $recruitment->openingOverview(
                $sub($listQuery),
                $sub($search !== '' ? ['search' => $search] : []),
                $statusKey,
                $withCount ? fn () => (new HiringRequestController())->submittedCountQuery($sub([])) : null,
            );
            if ($got !== null) {
                $out = [];
                foreach (array_keys($parts) as $k) {
                    $out[$k] = $k === 'hiring_request_count' ? $got['count'] : $got[$k];
                }
                return response()->json($out);
            }
        }

        if (isset($parts['recruitments'], $parts['recruitment_stats']) && $statusKey !== null) {
            $stats = $parts['recruitment_stats']();
            $parts['recruitment_stats'] = fn () => $stats;
            if (is_array($stats) && isset($stats[$statusKey])) {
                $parts['recruitments'] = function () use ($safe, $json, $recruitment, $sub, $listQuery, $stats, $statusKey) {
                    $r = $sub($listQuery);
                    $r->attributes->set('known_total', (int) $stats[$statusKey]);
                    return $safe(fn () => $json($recruitment->index($r)), ['data' => [], 'total' => 0]);
                };
            }
        }

        return response()->json(array_map(fn ($part) => $part(), $parts));
    }
}
