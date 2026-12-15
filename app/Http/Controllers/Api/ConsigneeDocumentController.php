<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\ConsigneeDocument;
use App\Services\Sales\JsonRelations;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

class ConsigneeDocumentController extends Controller
{
    public function index(Request $request, $consigneeId): JsonResponse
    {
        // The consignee (same scope as resolveConsignee()) and its documents in one query.
        $relations = ['documents' => fn ($d) => self::filter($d, $request)];
        $q = Consignee::query()->forUser($request->user());
        JsonRelations::select($q, $relations);
        $consignee = $q->findOrFail($consigneeId);
        JsonRelations::hydrate($consignee, $relations);
        $rows = $consignee->documents->map(fn ($d) => $this->shape($d))->all();
        return response()->json(['data' => $rows, 'count' => count($rows)]);
    }

    /** The list filters of index() (`kind`, `q`), also applied by the consignee detail. */
    public static function filter($q, Request $request)
    {
        if ($kind = $request->query('kind')) {
            $q->where('kind', $kind);
        }
        if ($search = trim((string) $request->query('q', ''))) {
            $q->where(function ($w) use ($search) {
                $w->where('name',              'ilike', "%{$search}%")
                  ->orWhere('license_number',  'ilike', "%{$search}%")
                  ->orWhere('issuing_authority','ilike', "%{$search}%");
            });
        }

        return $q;
    }

    /** One document as index() returns it. */
    public static function shapeRow(ConsigneeDocument $d): array
    {
        return (new self())->shape($d);
    }

    public function show(Request $request, $consigneeId, $id): JsonResponse
    {
        $consignee = $this->resolveConsignee($request, $consigneeId);
        $doc = $consignee->documents()->findOrFail($id);
        return response()->json(['data' => $this->shape($doc)]);
    }

    public function store(Request $request, $consigneeId): JsonResponse
    {
        $consignee = $this->resolveConsignee($request, $consigneeId, 'edit');
        $data = $this->validatePayload($request);

        $data['consignee_id'] = $consignee->id;
        $data['created_by']   = optional($request->user())->id;
        if ($request->hasFile('attachment')) {
            $data['attachment_path'] = $this->storeUpload($request->file('attachment'), $consignee->id, 'doc');
        }

        $doc = ConsigneeDocument::create($data);
        return response()->json(['data' => $this->shape($doc)], 201);
    }

    public function update(Request $request, $consigneeId, $id): JsonResponse
    {
        $consignee = $this->resolveConsignee($request, $consigneeId, 'edit');
        $doc = $consignee->documents()->findOrFail($id);
        $data = $this->validatePayload($request, $doc->id);

        if ($request->hasFile('attachment')) {
            if ($doc->attachment_path) {
                Storage::disk('public')->delete($doc->attachment_path);
            }
            $data['attachment_path'] = $this->storeUpload($request->file('attachment'), $consignee->id, 'doc');
        } elseif ($request->boolean('remove_attachment')) {
            if ($doc->attachment_path) {
                Storage::disk('public')->delete($doc->attachment_path);
            }
            $data['attachment_path'] = null;
        }

        $doc->update($data);
        return response()->json(['data' => $this->shape($doc->fresh())]);
    }

    public function destroy(Request $request, $consigneeId, $id): JsonResponse
    {
        $consignee = $this->resolveConsignee($request, $consigneeId, 'delete');
        $doc = $consignee->documents()->findOrFail($id);
        if ($doc->attachment_path) {
            Storage::disk('public')->delete($doc->attachment_path);
        }
        $doc->delete();
        return response()->json(['id' => $doc->id, 'deleted' => true]);
    }

    private function shape(ConsigneeDocument $d): array
    {
        return [
            'id'                => $d->id,
            'kind'              => $d->kind,
            'name'              => $d->name,
            'license_number'    => $d->license_number,
            'issuing_authority' => $d->issuing_authority,
            'issue_date'        => optional($d->issue_date)->toDateString(),
            'expiry_date'       => optional($d->expiry_date)->toDateString(),
            'attachment_path'   => $d->attachment_path,
            'attachment_url'    => file_url($d->attachment_path),
            'attachment_name'   => $d->attachment_path ? basename($d->attachment_path) : null,
            'description'       => $d->description,
            'status'            => $d->status,
            'created_at'        => $d->created_at?->toDateTimeString(),
        ];
    }

    private function validatePayload(Request $request, ?int $docId = null): array
    {
        return $request->validate([
            'kind'              => 'required|in:dd,tl',
            'name'              => 'required|string|max:255',
            'license_number'    => 'nullable|string|max:128',
            'issuing_authority' => 'nullable|string|max:255',
            'issue_date'        => 'nullable|date',
            'expiry_date'       => 'nullable|date|after_or_equal:issue_date',
            'description'       => 'nullable|string|max:1000',
            'status'            => 'nullable|in:Active,Inactive',
            'attachment'        => 'sometimes|file|mimes:jpg,jpeg,png,pdf,doc,docx|max:2048',
        ], [
            'attachment.mimes' => 'Attachment must be a JPG, JPEG, PNG, PDF, DOC or DOCX file.',
            'attachment.max'   => 'Attachment must not exceed 2 MB.',
        ]);
    }

    private function storeUpload($file, int $consigneeId, string $slug): string
    {
        $ext  = $file->getClientOriginalExtension() ?: 'bin';
        $name = $slug . '-' . bin2hex(random_bytes(6)) . '.' . $ext;
        return $file->storeAs("consignee_documents/{$consigneeId}", $name, 'public');
    }

    private function resolveConsignee(Request $request, $consigneeId, ?string $action = null): Consignee
    {
        $consignee = Consignee::query()
            ->forUser($request->user())
            ->findOrFail($consigneeId);
        if ($action) {
            $denial = \App\Support\MasterVisibility::hierarchicalDenial($request->user(), $consignee, $action);
            if ($denial) abort(403, $denial);
        }
        return $consignee;
    }
}
