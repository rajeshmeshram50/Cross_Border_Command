<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClmAgreementLibrary;
use App\Models\ClmDocumentVersion;
use App\Models\ClmTradeDocLibrary;
use App\Models\Lead;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Edited versions of a deal's trade documents and agreements, so the
 * e-Signature Request screen keeps them after it closes.
 */
class ClmDocumentVersionController extends Controller
{
    /** GET /clm/leads/{leadId}/doc-versions?doc_kind=&doc_id=&party=&light=1 */
    public function index(Request $request, int $leadId): JsonResponse
    {
        $lead = $this->lead($request, $leadId);
        $data = $request->validate([
            'doc_kind' => ['nullable', Rule::in(ClmDocumentVersion::KINDS)],
            'doc_id'   => ['nullable', 'integer', 'min:1'],
            'party'    => ['nullable', Rule::in(['customer', 'consignee'])],
            'light'    => ['nullable', 'boolean'],
        ]);

        $q = ClmDocumentVersion::where('client_id', $lead->client_id)->where('lead_id', $lead->id)
            ->with(['creator:id,name', 'reviewer:id,name']);
        if (!empty($data['doc_kind'])) $q->where('doc_kind', $data['doc_kind']);
        if (!empty($data['doc_id']))   $q->where('doc_id', (int) $data['doc_id']);
        if (array_key_exists('party', $data) && $data['party'] !== null) $q->where('party', $data['party']);

        $light = $request->boolean('light');
        $rows  = $q->orderBy('doc_kind')->orderBy('doc_id')->orderBy('party')->orderByDesc('version_no')->get();

        return response()->json(['status' => true, 'data' => $rows->map(fn($v) => $this->out($v, !$light))->values()]);
    }

    /** GET /clm/doc-versions/{id} */
    public function show(Request $request, int $id): JsonResponse
    {
        return response()->json(['status' => true, 'data' => $this->out($this->version($request, $id), true)]);
    }

    /** POST /clm/leads/{leadId}/doc-versions: saves the next version of one document. */
    public function store(Request $request, int $leadId): JsonResponse
    {
        $user = $request->user();
        $lead = $this->lead($request, $leadId);
        $data = $request->validate([
            'doc_kind'         => ['required', Rule::in(ClmDocumentVersion::KINDS)],
            'doc_id'           => ['required', 'integer', 'min:1'],
            'party'            => ['nullable', Rule::in(['customer', 'consignee'])],
            'content'          => ['nullable', 'string', 'max:5000000'],
            'header_config'    => ['nullable', 'array'],
            'footer_config'    => ['nullable', 'array'],
            'signature_fields' => ['nullable', 'array'],
            'note'             => ['nullable', 'string', 'max:500'],
        ]);

        $library = $data['doc_kind'] === 'agreement' ? ClmAgreementLibrary::class : ClmTradeDocLibrary::class;
        if (!$library::where('client_id', $lead->client_id)->whereKey((int) $data['doc_id'])->exists()) {
            return response()->json([
                'status'  => false,
                'message' => 'The selected document was not found.',
                'errors'  => ['doc_id' => ['The selected document was not found.']],
            ], 422);
        }

        $party = (string) ($data['party'] ?? '');
        $attrs = [
            'client_id'        => $lead->client_id,
            'branch_id'        => $lead->branch_id ?? $user->branch_id ?? null,
            'lead_id'          => $lead->id,
            'doc_kind'         => $data['doc_kind'],
            'doc_id'           => (int) $data['doc_id'],
            'party'            => $party,
            'content'          => $data['content'] ?? null,
            'header_config'    => $data['header_config'] ?? null,
            'footer_config'    => $data['footer_config'] ?? null,
            'signature_fields' => $data['signature_fields'] ?? null,
            'note'             => $data['note'] ?? null,
            'created_by'       => $user->id,
        ];

        // Two saves at once may pick the same number: the unique index refuses one, so retry it.
        for ($try = 0; ; $try++) {
            try {
                $v = DB::transaction(function () use ($attrs) {
                    $next = 1 + (int) ClmDocumentVersion::where('lead_id', $attrs['lead_id'])
                        ->where('doc_kind', $attrs['doc_kind'])
                        ->where('doc_id', $attrs['doc_id'])
                        ->where('party', $attrs['party'])
                        ->max('version_no');
                    return ClmDocumentVersion::create($attrs + ['version_no' => $next]);
                });
                break;
            } catch (QueryException $e) {
                if ($try >= 2 || ($e->errorInfo[0] ?? null) !== '23505') throw $e;
            }
        }

        $v->load(['creator:id,name', 'reviewer:id,name']);
        return response()->json(['status' => true, 'message' => 'Version ' . $v->version_no . ' saved.', 'data' => $this->out($v, true)], 201);
    }

    /** POST /clm/doc-versions/{id}/review  { reviewed?: bool (default true) } */
    public function review(Request $request, int $id): JsonResponse
    {
        $request->validate(['reviewed' => ['nullable', 'boolean']]);
        $v = $this->version($request, $id);
        $reviewed = $request->has('reviewed') ? $request->boolean('reviewed') : true;

        $v->reviewed_at = $reviewed ? now() : null;
        $v->reviewed_by = $reviewed ? $request->user()->id : null;
        $v->save();
        $v->load(['creator:id,name', 'reviewer:id,name']);

        return response()->json([
            'status'  => true,
            'message' => $reviewed ? 'Version ' . $v->version_no . ' marked as reviewed.' : 'Review removed from version ' . $v->version_no . '.',
            'data'    => $this->out($v, false),
        ]);
    }

    private function lead(Request $request, int $leadId): Lead
    {
        $user = $request->user();
        if (!$user) abort(401);
        $lead = Lead::where('client_id', $user->client_id)->find($leadId);
        if (!$lead) abort(response()->json(['status' => false, 'message' => 'Opportunity not found.'], 404));
        return $lead;
    }

    private function version(Request $request, int $id): ClmDocumentVersion
    {
        $user = $request->user();
        if (!$user) abort(401);
        $v = ClmDocumentVersion::where('client_id', $user->client_id)->with(['creator:id,name', 'reviewer:id,name'])->find($id);
        if (!$v) abort(response()->json(['status' => false, 'message' => 'Version not found.'], 404));
        return $v;
    }

    private function out(ClmDocumentVersion $v, bool $withBody): array
    {
        $row = [
            'id'               => $v->id,
            'lead_id'          => (int) $v->lead_id,
            'doc_kind'         => $v->doc_kind,
            'doc_id'           => (int) $v->doc_id,
            'party'            => $v->party !== '' ? $v->party : null,
            'version_no'       => (int) $v->version_no,
            'note'             => $v->note,
            'reviewed'         => $v->reviewed_at !== null,
            'reviewed_at'      => optional($v->reviewed_at)->toISOString(),
            'reviewed_by'      => $v->reviewer ? ['id' => $v->reviewer->id, 'name' => $v->reviewer->name] : null,
            'created_by'       => $v->creator ? ['id' => $v->creator->id, 'name' => $v->creator->name] : null,
            'created_at'       => optional($v->created_at)->toISOString(),
        ];
        if ($withBody) {
            $row['content']          = $v->content;
            $row['header_config']    = $v->header_config;
            $row['footer_config']    = $v->footer_config;
            $row['signature_fields'] = $v->signature_fields;
        }
        return $row;
    }
}
