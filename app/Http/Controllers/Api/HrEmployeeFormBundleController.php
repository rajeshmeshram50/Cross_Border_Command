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

        return response()->json([
            'masters' => $safe(fn () => $json((new MasterController())->bulk($sub([
                'keys'   => 'departments,designations,roles,overtime_rates,countries',
                'fields' => 'id,name,status',
            ]))), null),
            'legal_entities' => $safe(fn () => $json((new BranchController())->legalEntityOptions($sub([]))), null),
            'holiday_groups' => $safe(fn () => $json((new HolidayGroupController())->index($sub([]))), []),
            'branch_shifts'  => $safe(fn () => $json((new BranchController())->shiftOptions($sub([]))), null),
            'leave_plans'    => $safe(fn () => $json((new LeavePlanController())->index($sub([]))), null),
            'managers'       => $safe(fn () => $json((new EmployeeController())->managers($sub([]))), null),
        ]);
    }
}
