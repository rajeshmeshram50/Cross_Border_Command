<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Consignee;
use App\Models\ConsigneeBankAccount;
use App\Models\Customer;
use App\Models\CustomerBankAccount;
use App\Support\Gst;
use App\Support\MasterVisibility;
use Illuminate\Database\Eloquent\Model;
use App\Services\Sales\JsonRelations;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

/**
 * Bank Details of a Customer or Consignee (Stage 2 › Bank Details).
 *   GET    /{customers|consignees}/{id}/bank-accounts
 *   POST   /{customers|consignees}/{id}/bank-accounts             (multipart, proof file)
 *   GET    /{customers|consignees}/{id}/bank-accounts/{bank}
 *   POST   /{customers|consignees}/{id}/bank-accounts/{bank}      (multipart update; PUT also accepted)
 *   DELETE /{customers|consignees}/{id}/bank-accounts/{bank}
 * Domestic party (India): IFSC required. International: SWIFT / BIC required.
 */
class PartyBankAccountController extends Controller
{
    private const PARTIES = [
        'customer'  => ['model' => Customer::class,  'bank' => CustomerBankAccount::class,  'fk' => 'customer_id',  'dir' => 'customer_bank_accounts'],
        'consignee' => ['model' => Consignee::class, 'bank' => ConsigneeBankAccount::class, 'fk' => 'consignee_id', 'dir' => 'consignee_bank_accounts'],
    ];

    public const IFSC_RE  = '/^[A-Z]{4}0[A-Z0-9]{6}$/';
    public const SWIFT_RE = '/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/';

    private function cfg(Request $request): array
    {
        return self::PARTIES[$request->route('party')] ?? abort(404);
    }

    private function party(Request $request, int $id, bool $forEdit = false): Model
    {
        $cfg = $this->cfg($request);
        $party = $cfg['model']::query()->forUser($request->user())->with('primaryAddress')->findOrFail($id);
        if ($forEdit && ($denial = MasterVisibility::hierarchicalDenial($request->user(), $party, 'edit'))) {
            abort(response()->json(['message' => $denial], 403));
        }
        return $party;
    }

    public function index(Request $request, int $id): JsonResponse
    {
        $cfg = $this->cfg($request);
        // The party (same scope as party()), its main contact and its bank rows in one query.
        $q = $cfg['model']::query()->forUser($request->user());
        JsonRelations::select($q, ['primaryAddress', 'bankAccounts']);
        $party = $q->findOrFail($id);
        JsonRelations::hydrate($party, ['primaryAddress', 'bankAccounts']);
        $rows = $party->bankAccounts;

        return response()->json([
            'origin' => Gst::isDomestic($party->primaryAddress?->country) ? 'domestic' : 'international',
            'count'  => $rows->count(),
            'data'   => $rows->map(fn ($b) => self::shapeRow($b))->all(),
        ]);
    }

    public function show(Request $request, int $id, int $bank): JsonResponse
    {
        $cfg = $this->cfg($request);
        $party = $this->party($request, $id);
        return response()->json(['data' => self::shapeRow($cfg['bank']::query()->where($cfg['fk'], $party->id)->findOrFail($bank))]);
    }

    public function store(Request $request, int $id): JsonResponse
    {
        $cfg = $this->cfg($request);
        $party = $this->party($request, $id, true);
        $data = $this->validated($request, $party, null);

        // Row + proof together: if storing the (required) proof fails, no row is left behind.
        $row = DB::transaction(function () use ($cfg, $data, $party, $request) {
            $row = new $cfg['bank']();
            $row->fill($data + [$cfg['fk'] => $party->id, 'created_by' => optional($request->user())->id, 'status' => $data['status'] ?? 'Active']);
            $row->save();
            $this->storeProof($request, $row, $cfg['dir'] . '/' . $party->id);
            return $row;
        });

        return response()->json(['message' => 'Bank account added.', 'data' => self::shapeRow($row->fresh())], 201);
    }

    public function update(Request $request, int $id, int $bank): JsonResponse
    {
        $cfg = $this->cfg($request);
        $party = $this->party($request, $id, true);
        $row = $cfg['bank']::query()->where($cfg['fk'], $party->id)->findOrFail($bank);
        $data = $this->validated($request, $party, $row);

        // The proof is required — it can be replaced (send `proof`) but not removed without a new one.
        if ($request->boolean('remove_proof') && !$request->hasFile('proof')) {
            return response()->json([
                'message' => 'A bank proof document is required. Upload a new file to replace it.',
                'errors'  => ['proof' => ['A bank proof document is required. Upload a new file to replace it.']],
            ], 422);
        }

        $row->update($data);
        $this->storeProof($request, $row, $cfg['dir'] . '/' . $party->id);

        return response()->json(['message' => 'Bank account updated.', 'data' => self::shapeRow($row->fresh())]);
    }

    public function destroy(Request $request, int $id, int $bank): JsonResponse
    {
        $cfg = $this->cfg($request);
        $party = $this->party($request, $id, true);
        $row = $cfg['bank']::query()->where($cfg['fk'], $party->id)->findOrFail($bank);
        $this->deleteFile($row->proof_path);
        $row->forceDelete();

        return response()->json(['message' => 'Bank account deleted.', 'id' => $bank, 'deleted' => true]);
    }

    private function validated(Request $request, Model $party, ?Model $row): array
    {
        $cfg = $this->cfg($request);
        $domestic = Gst::isDomestic($party->primaryAddress?->country);
        $label = $this->label($request);

        foreach (['ifsc_code', 'swift_code', 'account_number'] as $k) {
            if ($request->filled($k) && is_scalar($request->input($k))) $request->merge([$k => strtoupper(preg_replace('/\s+/', '', (string) $request->input($k)))]);
        }

        $data = $request->validate([
            'bank_name'           => 'required|string|max:150',
            'branch_name'         => 'required|string|max:150',
            'account_holder_name' => 'nullable|string|max:150',
            'account_number'      => [
                'required', 'string',
                $domestic ? 'regex:/^[0-9]{9,18}$/' : 'regex:/^[A-Z0-9]{5,34}$/',
                function ($attribute, $value, $fail) use ($cfg, $party, $row, $label) {
                    $dup = $cfg['bank']::query()->where($cfg['fk'], $party->id)->where('account_number', $value)
                        ->when($row, fn ($q) => $q->where('id', '!=', $row->id))->exists();
                    if ($dup) $fail("This account number is already added for this {$label}.");
                },
            ],
            'ifsc_code'           => [$domestic ? 'required' : 'nullable', 'string', 'regex:' . self::IFSC_RE],
            'swift_code'          => [$domestic ? 'nullable' : 'required', 'string', 'regex:' . self::SWIFT_RE],
            'bank_address'        => 'required|string|max:500',
            'status'              => ['nullable', Rule::in(['Active', 'Inactive'])],
            'proof'               => [$row ? 'nullable' : 'required', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:2048'],
            'remove_proof'        => 'nullable|boolean',
        ], [
            'account_number.regex' => $domestic ? 'Account number must be 9 to 18 digits.' : 'Account number / IBAN must be 5 to 34 letters or digits.',
            'ifsc_code.required'   => 'IFSC code is required for a bank in India.',
            'ifsc_code.regex'      => 'Invalid IFSC code (e.g. HDFC0001234).',
            'swift_code.required'  => 'SWIFT / BIC code is required for an international bank.',
            'swift_code.regex'     => 'Invalid SWIFT / BIC code (8 or 11 characters, e.g. EBILAEAD).',
            'proof.required'       => 'Upload the bank proof (cancelled cheque or bank letter).',
            'proof.mimes'          => 'Bank proof must be a PDF, JPG or PNG file.',
            'proof.max'            => 'Bank proof must be 2 MB or smaller.',
        ]);

        unset($data['proof'], $data['remove_proof']);
        if (!$domestic) $data['ifsc_code'] = null;
        return $data;
    }

    private function label(Request $request): string
    {
        return $request->route('party') === 'consignee' ? 'consignee' : 'customer';
    }

    private function storeProof(Request $request, Model $row, string $dir): void
    {
        if (!$request->hasFile('proof')) return;
        $file = $request->file('proof');
        $path = $file->store($dir, 'public');
        $this->deleteFile($row->proof_path);
        $row->update(['proof_path' => $path, 'proof_name' => $file->getClientOriginalName()]);
    }

    private function deleteFile(?string $path): void
    {
        if ($path) {
            try { Storage::disk('public')->delete($path); } catch (\Throwable $e) {}
        }
    }

    public static function shapeRow(Model $b): array
    {
        $acc = (string) $b->account_number;
        return [
            'id'                    => $b->id,
            'bank_name'             => $b->bank_name,
            'branch_name'           => $b->branch_name,
            'account_holder_name'   => $b->account_holder_name,
            'account_number'        => $acc,
            'account_number_masked' => strlen($acc) > 4 ? str_repeat('•', strlen($acc) - 4) . substr($acc, -4) : $acc,
            'ifsc_code'             => $b->ifsc_code,
            'swift_code'            => $b->swift_code,
            'bank_address'          => $b->bank_address,
            'proof_name'            => $b->proof_name,
            'proof_url'             => file_url($b->proof_path),
            'status'                => $b->status,
            'created_at'            => optional($b->created_at)->toIso8601String(),
            'updated_at'            => optional($b->updated_at)->toIso8601String(),
        ];
    }
}
