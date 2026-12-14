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

        return response()->json(array_map(fn ($part) => $part(), $parts));
    }
}
