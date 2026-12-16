<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Employee;
use App\Models\EmployeeDocument;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

class EmployeeDocumentController extends Controller
{
    private const MAX_MB = 2;
    private const MIME_ALLOWED = [
        'application/pdf',
        'image/jpeg', 'image/jpg', 'image/pjpeg',
        'image/png',  'image/x-png',
        'image/webp',
    ];
    private const EXT_ALLOWED = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];

    public function index(Request $request, $employeeId)
    {
        $employee = Employee::withTrashed()->find($employeeId);
        if (!$employee) {
            return response()->json([]);
        }

        $this->authorizeEmployeeAccess($request, $employee);

        $docs = EmployeeDocument::where('employee_id', $employee->id)
            ->orderBy('document_key')
            ->get();

        /* The uploader and verifier names and the previous-company names are
           read in ONE round trip, once the rows are known (same answers as
           with() and prevCompanyNames(), which this replaces on the list path). */
        $prevIds = $this->prevIdsOf($docs);
        $also = $prevIds ? ['prev' => \App\Models\PreviousEmployment::whereIn('id', $prevIds)->select(['id', 'company_name'])] : [];
        $extra = \App\Support\FetchTogether::eager($docs, ['uploader:id,name', 'verifier:id,name'], $also);
        $prevNames = [];
        foreach ($extra['prev'] ?? [] as $r) {
            if (trim((string) $r['company_name']) !== '') $prevNames[(int) $r['id']] = $r['company_name'];
        }
        $rows = $docs->map(fn ($d) => $this->formatRow($d, $prevNames));

        return response()->json($rows);
    }

    public function store(Request $request, Employee $employee)
    {
        $this->authorizeEmployeeAccess($request, $employee);
        if ($employee->isDisabled()) {
            abort(422, 'This employee is disabled — restore/re-activate them before adding documents.');
        }

        $data = $request->validate([
            'document_key' => 'required|string|max:60',
            'file'         => 'required|file|max:' . (self::MAX_MB * 1024) . '|mimes:pdf,jpg,jpeg,png,webp',
        ]);

        $file = $request->file('file');
        $mime = strtolower((string) ($file->getMimeType() ?: $file->getClientMimeType() ?: ''));
        $ext  = strtolower((string) $file->getClientOriginalExtension());
        $mimeOk = $mime !== '' && in_array($mime, self::MIME_ALLOWED, true);
        $extOk  = $ext  !== '' && in_array($ext,  self::EXT_ALLOWED,  true);
        if (!$mimeOk && !$extOk) {
            return response()->json([
                'message' => sprintf(
                    'Only PDF / JPG / PNG / WEBP files are allowed. (got "%s")',
                    $mime ?: ($ext ?: 'unknown'),
                ),
            ], 422);
        }

        $key = trim($data['document_key']);
        $existing = EmployeeDocument::withTrashed()
            ->where('employee_id', $employee->id)
            ->where('document_key', $key)
            ->first();

        if ($existing && $existing->file_path) {
            try { Storage::disk('public')->delete($existing->file_path); } catch (\Throwable $e) { }
        }
        if ($existing && method_exists($existing, 'trashed') && $existing->trashed()) {
            $existing->restore();
        }

        $stored = $file->storeAs(
            "employee-documents/{$employee->id}",
            $key . '-' . time() . '.' . ($file->getClientOriginalExtension() ?: 'bin'),
            'public',
        );

        $row = $existing ?: new EmployeeDocument(['employee_id' => $employee->id, 'document_key' => $key]);
        $row->fill([
            'employee_id'     => $employee->id,
            'client_id'       => $employee->client_id,
            'branch_id'       => $employee->branch_id,
            'document_key'    => $key,
            'file_path'       => $stored,
            'original_name'   => $file->getClientOriginalName(),
            'mime_type'       => $mime,
            'size_bytes'      => $file->getSize(),
            'status'          => 'uploaded',
            'rejection_reason' => null,
            'uploaded_by'     => $request->user()?->id,
            'uploaded_at'     => now(),
            'verified_by'     => null,
            'verified_at'     => null,
        ]);
        $row->save();
        $row->load('uploader:id,name', 'verifier:id,name');

        return response()->json([
            'message'  => 'Uploaded.',
            'document' => $this->formatRow($row),
        ], 201);
    }

    public function verify(Request $request, EmployeeDocument $document)
    {
        $this->authorizeDocumentAccess($request, $document);
        $document->update([
            'status'          => 'verified',
            'rejection_reason' => null,
            'verified_by'     => $request->user()?->id,
            'verified_at'     => now(),
        ]);
        $document->load('uploader:id,name', 'verifier:id,name');
        return response()->json(['message' => 'Verified.', 'document' => $this->formatRow($document)]);
    }

    public function reject(Request $request, EmployeeDocument $document)
    {
        $this->authorizeDocumentAccess($request, $document);
        $data = $request->validate([
            'rejection_reason' => 'required|string|max:500',
        ]);
        $document->update([
            'status'          => 'rejected',
            'rejection_reason' => $data['rejection_reason'],
            'verified_by'     => $request->user()?->id,
            'verified_at'     => now(),
        ]);
        $document->load('uploader:id,name', 'verifier:id,name');
        return response()->json(['message' => 'Rejected.', 'document' => $this->formatRow($document)]);
    }

    public function destroy(Request $request, EmployeeDocument $document)
    {
        $this->authorizeDocumentAccess($request, $document);
        if ($document->file_path) {
            try { Storage::disk('public')->delete($document->file_path); } catch (\Throwable $e) { }
        }
        $document->delete();
        return response()->json(['message' => 'Removed.']);
    }

    public function download(Request $request, EmployeeDocument $document)
    {
        $this->authorizeDocumentAccess($request, $document);
        if (! $document->file_path || ! Storage::disk('public')->exists($document->file_path)) {
            abort(404, 'File is missing on storage.');
        }
        $name = $document->original_name ?: basename($document->file_path);
        return Storage::disk('public')->download($document->file_path, $name);
    }

    private function authorizeEmployeeAccess(Request $request, Employee $employee): void
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($user->isSuperAdmin()) return;
        if ((int) $employee->client_id !== (int) $user->client_id) {
            abort(403, 'Document belongs to a different organization.');
        }
    }

    private function authorizeDocumentAccess(Request $request, EmployeeDocument $doc): void
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($user->isSuperAdmin()) return;
        if ((int) $doc->client_id !== (int) $user->client_id) {
            abort(403, 'Document belongs to a different organization.');
        }
    }

    /** The previous-employment ids the documents refer to, in key order. */
    private function prevIdsOf($docs): array
    {
        return $docs
            ->map(function ($d) {
                return preg_match('/^prev_(\d+)_/', (string) $d->document_key, $m) ? (int) $m[1] : null;
            })
            ->filter()
            ->unique()
            ->values()
            ->all();
    }

    /**
     * company_name for every previous employment referenced by these documents.
     *
     * Stage 2 of onboarding keys a previous employer's papers as
     * `prev_{previousEmploymentId}_{docType}`, so the raw key reads "Prev 53
     * Exp Letter" — an internal id in front of the user. One query for the
     * whole list, keyed by id.
     *
     * @param  \Illuminate\Support\Collection<int, EmployeeDocument>  $docs
     * @return array<int, string>
     */
    private function prevCompanyNames($docs): array
    {
        $ids = $this->prevIdsOf($docs);
        if (!$ids) return [];

        return \App\Models\PreviousEmployment::whereIn('id', $ids)
            ->pluck('company_name', 'id')
            ->filter(fn ($name) => trim((string) $name) !== '')
            ->all();
    }

    /** The Stage-2 slot names, so a key reads as the form's own wording. (#271) */
    private const PREV_DOC_NAMES = [
        'exp_letter'   => 'Experience Letter',
        'rel_letter'   => 'Relieving Letter',
        'salary_slips' => 'Last 3 Months Salary Slips',
        'offer_letter' => 'Previous Offer Letter',
    ];

    /**
     * "prev_53_salary_slips" → "Acme Pvt Ltd — Last 3 Months Salary Slips".
     * Null only when the key is not a prev_ one.
     */
    private function prevDocLabel(string $key, array $prevNames): ?string
    {
        if (!preg_match('/^prev_(\d+)_(.+)$/', $key, $m)) return null;
        $id = (int) $m[1];
        // store / verify / reject answer with ONE row and no prefetched map, so
        // that one id is looked up here. The list path always passes the map.
        $company = $prevNames[$id]
            ?? ($prevNames === [] ? \App\Models\PreviousEmployment::whereKey($id)->value('company_name') : null);

        /* A second, third … slips upload is keyed salary_slips_2, so strip the
           tail before the lookup and show it as "(2)". */
        $slot = $m[2];
        $copy = null;
        if (preg_match('/^(.*?)_(\d+)$/', $slot, $n) && isset(self::PREV_DOC_NAMES[$n[1]])) {
            $slot = $n[1];
            $copy = (int) $n[2];
        }
        $doc = self::PREV_DOC_NAMES[$slot] ?? ucwords(str_replace('_', ' ', $slot));
        if ($copy) $doc .= " ({$copy})";

        /* No company name on the employment row — the id is still no use to a
           reader, so name the section instead of falling back to the raw key. */
        $owner = trim((string) $company) !== '' ? trim((string) $company) : 'Previous Employment';

        return $owner . ' — ' . $doc;
    }

    private function formatRow(EmployeeDocument $d, array $prevNames = []): array
    {
        return [
            'id'              => $d->id,
            'employee_id'     => $d->employee_id,
            'document_key'    => $d->document_key,
            /* What to show instead of the key. Null for everything except a
               previous employer's papers, where the key carries a row id. */
            'label'           => $this->prevDocLabel((string) $d->document_key, $prevNames),
            'status'          => $d->status,
            'original_name'   => $d->original_name,
            'mime_type'       => $d->mime_type,
            'size_bytes'      => $d->size_bytes,
            'rejection_reason' => $d->rejection_reason,
            'uploaded_at'     => $d->uploaded_at?->toIso8601String(),
            'verified_at'     => $d->verified_at?->toIso8601String(),
            'uploader'        => $d->uploader ? ['id' => $d->uploader->id, 'name' => $d->uploader->name] : null,
            'verifier'        => $d->verifier ? ['id' => $d->verifier->id, 'name' => $d->verifier->name] : null,
            'url'             => file_url($d->file_path),
        ];
    }
}
