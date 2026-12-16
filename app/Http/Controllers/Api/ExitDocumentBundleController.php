<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;

class ExitDocumentBundleController extends Controller
{
    public function overview(Request $request, int $employee)
    {
        $sub = function (array $query) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $query);
            $r->setUserResolver($request->getUserResolver());
            return $r;
        };
        $json = fn ($response) => json_decode($response->getContent(), true);

        $exit = new ExitController();

        // The two ExitController reads below loaded the same employee row
        // separately; it is read once and handed to both.
        // F&F (fnfSummary) runs a full single-employee payroll computation —
        // ~33 queries — but it is only shown in the F&F stage, which fetches it
        // from its own endpoint. Bundling it here made every exit-screen open
        // (stages 1–3 included) pay that cost up front (QA 292/297/309).
        /* ?only=exit (or any comma list of the three names): the first stage of
           the wizard needs the exit record alone, and waited for the direct
           reports and the notice payment too. A caller may ask for a part and
           fetch the rest afterwards. Without the parameter, or with no name it
           recognises, all three come back exactly as before. Each part still
           runs its own access check. */
        $all   = ['exit', 'direct_reports', 'notice_payment'];
        $only  = array_filter(array_map('trim', explode(',', (string) $request->query('only', ''))));
        $parts = array_values(array_intersect($all, $only)) ?: $all;

        $row     = \App\Models\Employee::withTrashed()->findOrFail($employee);
        $exitRow = array_intersect(['exit', 'notice_payment'], $parts) ? ExitController::exitRowFor($row) : false;

        $out = [];
        foreach ($parts as $part) {
            $out[$part] = match ($part) {
                'exit'           => $json($exit->show($sub([]), $row, $exitRow)),
                'direct_reports' => $json($exit->directReports($sub(['count_only' => 1]), $row)),
                'notice_payment' => $json((new ExitNoticePaymentController())->summary($sub([]), $row, $exitRow)),
            };
        }

        return response()->json($out);
    }

    public function show(Request $request, int $employee)
    {
        $keyword = trim((string) $request->query('trigger_keyword', 'exit'));

        $sub = function (array $query) use ($request): Request {
            $r = Request::create($request->getPathInfo(), 'GET', $query);
            $r->setUserResolver($request->getUserResolver());
            return $r;
        };

        $json = fn ($response) => json_decode($response->getContent(), true);

        /* Read savings that apply inside this bundle only (the parts' own endpoints,
           which onboarding also calls, are unchanged):
            - the match's template query is sent in the same round trip as the doc
              set's own template read, and the match takes its rows from there;
            - the runs list reads its relations in the runs query itself;
            - the generated documents' employee photos are read in one query.
           Each part's reply is what its endpoint gives. */
        \App\Support\RequestMemo::put('exit-bundle', true);
        $matchRequest = $sub(['employee_id' => $employee, 'trigger_keyword' => $keyword]);
        $templateCtl  = new HrDocumentTemplateController();
        \App\Support\RequestMemo::put('docset:companion-templates',
            fn (\App\Models\Employee $emp) => $templateCtl->matchTemplatesQuery($matchRequest, $emp, $keyword));

        /* The doc set is worked out FIRST: it reads the employee, the department
           chain, the trigger points and the signature runs in one round trip, and
           the template match below then finds those instead of querying them again.
           The reply keeps its order, and so do its errors: should the doc set fail,
           that failure is raised where it was, after the match and the runs. */
        $docSet = null; $docSetError = null;
        try {
            $docSet = $json((new HrOnboardingDocSetController())->show($sub(['kind' => $keyword]), $employee));
        } catch (\Throwable $e) {
            $docSetError = $e;
        }

        $match = $json($templateCtl->matchForEmployee($matchRequest));
        $runs = $json((new HrDocumentSignatureController())->index(
            $sub(['employee_id' => $employee])
        ));
        if ($docSetError) throw $docSetError;

        return response()->json([
            'match' => $match,
            'runs' => $runs,
            'doc_set' => $docSet,
            'generated' => $json((new HrGeneratedDocumentController())->index(
                $sub(['employee_id' => $employee])
            )),
        ]);
    }
}
