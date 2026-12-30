<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Everything the Employee form's dropdowns need, in one request.
 *
 * Masters, legal entities, holiday groups, branch shifts, leave plans and the
 * manager pick-list were five separate calls. Measured, they cost 13 ms of SQL
 * between them and 456 ms of framework boot - the request count was the whole
 * cost, not the work.
 *
 * Per-key like MasterController::bulk(): a lookup the user may not view comes
 * back null rather than failing the call, so one missing grant cannot blank
 * the other five.
 */
class HrEmployeeFormBundleController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        $sub = function (array $query) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $query + $request->query->all());
            $r->setUserResolver($request->getUserResolver());

            return $r;
        };

        $json = fn ($response) => $response instanceof JsonResponse
            ? $response->getData(true)
            : $response;

        $safe = function (callable $fn, $fallback) {
            try {
                return $fn();
            } catch (\Throwable $e) {
                return $fallback;
            }
        };

        /* Five master lists — 464 roles, 249 countries and the rest — were
           read on every open at 154ms of the bundle's 150-250ms. They change
           on a master edit, which already bumps the version in this key, so
           the Branch, Client, Customer, Product, Vendor and Service bundles
           all cache them the same way. (#56 / local <100ms) */
        $mastersKey = \App\Support\MasterBundleCache::scopeKey('hr:employee-form-bundle:masters', $request->user(), $request->integer('branch_id') ?: null);

        /* The other five lookups ran every request — ~11 queries, and on a
           remote DB each query is a round trip (~30ms), so the request count was
           the server cost, not the work. They change rarely, so cache them under
           the same version key (a master/branch edit's bump() busts them at once)
           with a short TTL that self-heals a leave-plan / holiday-group create
           within a minute; those two creates also bump() for immediacy. */
        $restKey = \App\Support\MasterBundleCache::scopeKey('hr:employee-form-bundle:rest', $request->user(), $request->integer('branch_id') ?: null);
        $rest = \Illuminate\Support\Facades\Cache::remember(
            $restKey,
            now()->addMinutes(10),
            fn () => [
                'legal_entities' => $safe(fn () => $json((new BranchController())->legalEntityOptions($sub([]))), null),
                'holiday_groups' => $safe(fn () => $json((new HolidayGroupController())->index($sub([]))), []),
                'branch_shifts'  => $safe(fn () => $json((new BranchController())->shiftOptions($sub([]))), null),
                'leave_plans'    => $safe(fn () => $json((new LeavePlanController())->index($sub(['status' => 'Active']))), null),
                'managers'       => $safe(fn () => $json((new EmployeeController())->managers($sub([]))), null),
            ],
        );

        return response()->json([
            'masters' => \Illuminate\Support\Facades\Cache::remember(
                $mastersKey,
                now()->addMinutes(10),
                fn () => $safe(fn () => $json((new MasterController())->bulk($sub([
                    'keys'   => 'departments,designations,roles,overtime_rates,countries',
                    'fields' => 'id,name,status',
                ]))), null),
            ),
        ] + $rest);
    }
}
