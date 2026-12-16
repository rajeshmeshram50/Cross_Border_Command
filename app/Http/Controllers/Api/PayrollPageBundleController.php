<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Everything the Payroll page reads when it opens, in one request: the cycles, the
 * selected month's payroll, the department names and the month's roster.
 *
 * Each piece is the same controller method the page calls on its own, given the
 * same user and parameters, so each answer is unchanged. A piece the user may not
 * read comes back null rather than failing the whole call.
 */
class PayrollPageBundleController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        $sub = function (array $query) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $query);
            $r->setUserResolver($request->getUserResolver());

            return $r;
        };

        $json = fn ($response) => $response instanceof JsonResponse
            ? $response->getData(true)
            : $response;

        $safe = function (callable $fn) {
            try {
                return $fn();
            } catch (\Throwable $e) {
                return null;
            }
        };

        $month = $request->query('month');
        $year  = $request->query('year');
        $period = array_filter(['month' => $month, 'year' => $year], fn ($v) => $v !== null);

        return response()->json([
            'cycles'      => $safe(fn () => $json(app(PayrollController::class)->cycles($sub([])))),
            'payroll'     => $safe(fn () => $json(app(PayrollController::class)->index($sub($period)))),
            'departments' => $safe(fn () => $json(app(MasterController::class)->bulk($sub([
                'keys'   => 'departments',
                'fields' => 'id,name,status',
            ])))),
            'roster'      => $safe(fn () => $json(app(SalaryStructureController::class)->employees($sub($period)))),
        ]);
    }
}
