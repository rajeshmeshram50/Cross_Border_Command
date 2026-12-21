<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Support\ClmMasterAccess;
use Illuminate\Http\Request;

class ClmPermissionController extends Controller
{
    /** The CLM module slugs the pages gate on. */
    private const MODULES = [
        'clm.segment', 'clm.authority', 'clm.quality_docs', 'clm.kyc', 'clm.due_diligence',
        'clm.trade_licenses', 'clm.document_panel', 'clm.trade_documents', 'clm.agreements',
        'clm.terms_conditions', 'clm.clause_library',
    ];

    /** GET /clm/permissions: for each CLM module, the actions this user may take. */
    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $data = [];
        foreach (self::MODULES as $slug) {
            $data[$slug] = ClmMasterAccess::allowedActions($user, $slug);
        }
        return response()->json(['status' => true, 'data' => $data]);
    }
}
