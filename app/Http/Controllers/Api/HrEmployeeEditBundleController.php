<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Everything the Edit Employee form opens with, in one request.
 *
 * The record, its documents and its active salary structure were three calls
 * on top of the form bundle. Measured together they run 18 ms of SQL; on the
 * server each one cost a full round trip.
 *
 * Per-key safe, like the form bundle: a piece the user may not read comes back
 * null rather than failing the whole call.
 */
class HrEmployeeEditBundleController extends Controller
{
    public function show(Request $request, $id): JsonResponse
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

        $employees = new EmployeeController();

        /* An employee CODE is accepted as well as an id. Opening Edit by code —
           the pencil, and any deep link — used to spend a whole round trip on
           GET /employees/{code} purely to learn the numeric id this route needs,
           and that call returned the same record this bundle returns anyway.
           Resolved once here so all three pieces get the id: salary in
           particular is looked up by employee_id and cannot take a code. */
        $id = $employees->resolveIdParam($id);

        return response()->json([
            'employee'  => $safe(fn () => $json($employees->show($sub([]), $id)), null),
            'documents' => $safe(fn () => $json((new EmployeeDocumentController())->index($sub([]), $id)), null),
            'salary'    => $safe(fn () => $json((new SalaryStructureController())->index($sub([
                'employee_id' => $id,
                'active_only' => 1,
            ]))), null),
            /* The three asset pickers, which the form fetched as three more
               round trips of its own. availableAssets() is category-scoped but
               already memoises the parts that are not — the category rows, the
               branch and the booked-asset scan — for the length of ONE request,
               so asking three times here costs three small queries instead of
               three whole requests. Each is independently safe: a category that
               fails comes back null and the form falls back to its own call. */
            'assets'    => [
                'laptop' => $safe(fn () => $json($employees->availableAssets($sub([
                    'category' => 'laptop', 'exclude_employee_id' => $id,
                ]))), null),
                'mobile' => $safe(fn () => $json($employees->availableAssets($sub([
                    'category' => 'mobile', 'exclude_employee_id' => $id,
                ]))), null),
                'other'  => $safe(fn () => $json($employees->availableAssets($sub([
                    'category' => 'other', 'exclude_employee_id' => $id,
                ]))), null),
            ],
        ]);
    }
}
