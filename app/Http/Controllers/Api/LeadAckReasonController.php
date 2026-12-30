<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\LeadAckReason;
use App\Support\SalesModuleAccess;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class LeadAckReasonController extends Controller
{
    public function index(Request $request)
    {
        $user = $request->user();

        if (!$user->client_id) {
            return response()->json([
                'qualified'       => [],
                'disqualified'    => [],
                'clarity_pending' => [],
            ]);
        }

        $branchId = $this->effectiveBranchId($request, $user);
        $rows = LeadAckReason::where('client_id', $user->client_id)
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->orderBy('id')
            ->get();

        return response()->json([
            'qualified'       => $rows->where('opportunity_type', LeadAckReason::TYPE_QUALIFIED)->values(),
            'disqualified'    => $rows->where('opportunity_type', LeadAckReason::TYPE_DISQUALIFIED)->values(),
            'clarity_pending' => $rows->where('opportunity_type', LeadAckReason::TYPE_CLARITY_PENDING)->values(),
        ]);
    }

    public function store(Request $request)
    {
        $user = $request->user();

        if (!$user->client_id) {
            return response()->json(['message' => 'No tenant context for this user'], 403);
        }
        SalesModuleAccess::authorize($user, 'can_add', SalesModuleAccess::ACK_MASTER, SalesModuleAccess::WORKPLACE);

        $data = $request->validate([
            'opportunity_type' => ['required', Rule::in(LeadAckReason::TYPES)],
            'reason'           => self::REASON_RULES,
            'status'           => ['nullable', Rule::in(LeadAckReason::STATUSES)],
            'dq_status'        => ['nullable', Rule::in(LeadAckReason::DQ_VALUES)],
        ], self::REASON_MESSAGES);

        $branchId = $this->effectiveBranchId($request, $user);
        $reason   = self::normalise($data['reason']);
        $this->assertUnique($user->client_id, $reason);

        $isDisqualified = $data['opportunity_type'] === LeadAckReason::TYPE_DISQUALIFIED;

        $row = LeadAckReason::create([
            'client_id'        => $user->client_id,
            'branch_id'        => $branchId,
            'opportunity_type' => $data['opportunity_type'],
            'reason'           => $reason,
            'status'           => $data['status'] ?? LeadAckReason::STATUS_ACTIVE,
            'dq_status'        => $isDisqualified ? ($data['dq_status'] ?? LeadAckReason::DQ_NEGATIVE) : null,
            'created_by'       => $user->id,
            'updated_by'       => $user->id,
        ]);

        return response()->json($row, 201);
    }

    public function update(Request $request, $id)
    {
        $user = $request->user();
        SalesModuleAccess::authorize($user, 'can_edit', SalesModuleAccess::ACK_MASTER, SalesModuleAccess::WORKPLACE);
        $branchId = $this->effectiveBranchId($request, $user);
        $row  = LeadAckReason::where('client_id', $user->client_id)
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->findOrFail($id);

        $data = $request->validate([
            'reason'    => array_merge(['nullable'], array_slice(self::REASON_RULES, 1)),
            'status'    => ['nullable', Rule::in(LeadAckReason::STATUSES)],
            'dq_status' => ['nullable', Rule::in(LeadAckReason::DQ_VALUES)],
        ], self::REASON_MESSAGES);

        $updates = [];
        if (array_key_exists('reason', $data) && $data['reason'] !== null) {
            $updates['reason'] = self::normalise($data['reason']);
            $this->assertUnique($user->client_id, $updates['reason'], (int) $row->id);
        }
        if (array_key_exists('status', $data) && $data['status'] !== null) {
            $updates['status'] = $data['status'];
        }
        if ($row->opportunity_type === LeadAckReason::TYPE_DISQUALIFIED
            && array_key_exists('dq_status', $data)
            && $data['dq_status'] !== null) {
            $updates['dq_status'] = $data['dq_status'];
        }

        if (empty($updates)) {
            return response()->json($row);
        }

        $updates['updated_by'] = $user->id;
        $row->update($updates);

        return response()->json($row);
    }

    public function destroy(Request $request, $id)
    {
        $user = $request->user();
        SalesModuleAccess::authorize($user, 'can_delete', SalesModuleAccess::ACK_MASTER, SalesModuleAccess::WORKPLACE);
        $branchId = $this->effectiveBranchId($request, $user);
        $row  = LeadAckReason::where('client_id', $user->client_id)
            ->where(fn ($q) => $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId))
            ->findOrFail($id);

        $used = \Illuminate\Support\Facades\DB::table('lead_acknowledgements')->where('lead_ack_reason_id', $row->id)->exists()
            || \Illuminate\Support\Facades\DB::table('leads')->where('lead_ack_reason_id', $row->id)->exists();
        if ($used) {
            return response()->json([
                'message' => 'This reason is already used on an opportunity, so it cannot be deleted. Mark it Inactive instead.',
                'errors'  => ['reason' => ['Reason in use. Mark it Inactive instead.']],
            ], 422);
        }
        $row->delete();

        return response()->json(['message' => 'Deleted']);
    }

    /** A branch from the request is used only when it belongs to the user's client; otherwise 422. */
    private function effectiveBranchId(Request $request, $user): ?int
    {
        $b = $request->input('branch_id');
        if ($b !== null && $b !== '') {
            $ok = ctype_digit((string) $b) && Branch::where('id', (int) $b)->where('client_id', $user->client_id)->exists();
            if (!$ok) {
                throw ValidationException::withMessages(['branch_id' => 'This branch does not belong to your company.']);
            }
            return (int) $b;
        }
        return $user->branch_id !== null ? (int) $user->branch_id : null;
    }

    private const REASON_RULES = ['required', 'string', 'min:10', 'max:120'];
    private const REASON_MESSAGES = [
        'reason.min' => 'Reason must be at least 10 characters.',
        'reason.max' => 'Reason cannot be longer than 120 characters.',
    ];

    /** Trimmed, with runs of spaces collapsed to one. */
    private static function normalise(string $reason): string
    {
        return trim(preg_replace('/\s+/u', ' ', $reason));
    }

    /** One reason text per client across all three categories, ignoring case and extra spaces. */
    private function assertUnique(int $clientId, string $reason, ?int $ignoreId = null): void
    {
        $taken = LeadAckReason::where('client_id', $clientId)
            ->whereRaw("LOWER(REGEXP_REPLACE(TRIM(reason), '\\s+', ' ', 'g')) = ?", [mb_strtolower($reason)])
            ->when($ignoreId, fn ($q) => $q->whereKeyNot($ignoreId))
            ->first(['id', 'opportunity_type']);
        if ($taken) {
            $bucket = str_replace('_', ' ', $taken->opportunity_type);
            throw ValidationException::withMessages(['reason' => "This reason already exists (under {$bucket})."]);
        }
    }
}
