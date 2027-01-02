<?php

namespace App\Http\Controllers\Api;

use App\Events\CtcApprovalUpdated;
use App\Http\Controllers\Concerns\HandlesDocxHtmlRoundtrip;
use App\Http\Controllers\Controller;
use App\Models\CtcContract;
use App\Models\User;
use App\Support\CtcAuditTime;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

class CtcContractController extends Controller
{
    use HandlesDocxHtmlRoundtrip;

    private const DISPLAY_TZ = 'Asia/Kolkata';

    private function fmt($d): string
    {
        if (!$d) return '—';
        try {
            return \Illuminate\Support\Carbon::parse($d)->setTimezone(self::DISPLAY_TZ)->format('d M Y');
        } catch (\Throwable $e) {
            return '—';
        }
    }

    private function istStr(?string $s): string
    {
        return CtcAuditTime::str($s);
    }

    private function istEntries($arr): array
    {
        return CtcAuditTime::entries($arr);
    }

    private function iso(?string $s): ?string
    {
        return CtcAuditTime::iso($s);
    }

    /* ── Who may do what ──
       Admin of the contract: client admin / client user / super admin, or the branch user of its branch.
       Editor: the drafter (created_by) or an admin. Viewer: an editor, anyone of the same branch
       (as the list), or one of its approvers. */
    private function isAdminFor($user, CtcContract $c): bool
    {
        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) return true;
        return $user->user_type === 'branch_user' && $user->branch_id && (int) $user->branch_id === (int) $c->branch_id;
    }

    private function canEdit($user, CtcContract $c): bool
    {
        return (int) $c->created_by === (int) $user->id || $this->isAdminFor($user, $c) || $this->byMyBranchUser($user, $c);
    }

    /** Ids of the branch users of the user's branch: what they draft is the branch's, so its employees see and work on it as their own. */
    private function myBranchUserIds($user): array
    {
        if (!$user->branch_id) return [];
        return $this->memo('branch-users:' . $user->client_id . ':' . $user->branch_id, fn () => User::where('client_id', $user->client_id)
            ->where('branch_id', $user->branch_id)->where('user_type', 'branch_user')->pluck('id')->map(fn ($v) => (int) $v)->all());
    }

    private function byMyBranchUser($user, CtcContract $c): bool
    {
        return (int) $c->branch_id === (int) $user->branch_id && in_array((int) $c->created_by, $this->myBranchUserIds($user), true);
    }

    private function canView($user, CtcContract $c): bool
    {
        if ($this->canEdit($user, $c)) return true;
        if (!$user->branch_id || (int) $c->branch_id === (int) $user->branch_id) return true;
        return $this->isApprover($c, $user);
    }

    /** The contract of the user's client, 404 when it is not theirs to see, 403 when $edit and they may not edit it. */
    private function findFor(Request $request, int $id, bool $edit = false): CtcContract
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row = CtcContract::where('client_id', $user->client_id)->findOrFail($id);
        if (!$this->canView($user, $row)) abort(404);
        if ($edit && !$this->canEdit($user, $row)) {
            abort(response()->json(['status' => false, 'message' => 'Only the drafter or an admin can change this agreement.'], 403));
        }
        return $row;
    }

    /** Same access rule for the signing APIs (ClmSignatureController): 404 when not theirs to see, 403 when $edit and not theirs to change. */
    public function contractFor(Request $request, int $id, bool $edit = false): CtcContract
    {
        return $this->findFor($request, $id, $edit);
    }

    private function refuse(string $message, int $code = 422)
    {
        abort(response()->json(['status' => false, 'message' => $message], $code));
    }

    /**
     * Approvers must be active users of the same company, and the drafter cannot approve their own agreement.
     * 422 on approvers.{i}.email naming the entry.
     */
    private function assertApprovers(array $approvers, int $clientId, ?int $drafterId): void
    {
        $emails = collect($approvers)->map(fn ($a) => strtolower(trim((string) ($a['email'] ?? ''))))->values();
        $users = User::where('client_id', $clientId)
            ->whereIn(DB::raw('lower(email)'), $emails->filter()->unique()->values()->all())
            ->get(['id', 'email', 'status'])
            ->keyBy(fn ($u) => strtolower((string) $u->email));
        $errors = [];
        foreach ($emails as $i => $email) {
            $u = $users->get($email);
            if (!$u || ($u->status ?? 'active') !== 'active') {
                $errors["approvers.$i.email"] = [$email . ' is not an active user of your company. Pick approvers from the list.'];
            } elseif ($drafterId !== null && (int) $u->id === $drafterId) {
                $errors["approvers.$i.email"] = ['You cannot be an approver of your own agreement.'];
            }
        }
        if ($errors) throw ValidationException::withMessages($errors);
    }

    /** A consignee marked "Same as Customer" is that customer: pick the customer instead (422 on counterparties). */
    private function assertNoSameAsCustomerConsignee(?array $cps, int $clientId): void
    {
        foreach (array_values(is_array($cps) ? $cps : []) as $i => $cp) {
            if (!is_array($cp) || strtolower((string) ($cp['source_type'] ?? '')) !== 'consignee') continue;
            $q = \App\Models\Consignee::where('client_id', $clientId);
            $row = !empty($cp['source_db_id']) ? (clone $q)->find((int) $cp['source_db_id'])
                : (!empty($cp['source_id']) ? (clone $q)->where('consignee_code', $cp['source_id'])->first() : null);
            if ($row && $row->same_as_customer) {
                throw ValidationException::withMessages(["counterparties.$i" =>
                    ($row->company_name ?: 'This consignee') . ' is marked "Same as Customer". Add the customer instead.']);
            }
        }
    }

    /* ── Shapes shared by the lists, show and the actions ── */

    private function approversOut(CtcContract $c): array
    {
        $approvers = array_values($c->approvers ?? []);
        if (empty($approvers) && $c->primary_approver_name) {
            $approvers = [['name' => $c->primary_approver_name, 'email' => $c->primary_approver_email, 'status' => $c->approval_status ?: 'pending']];
        }
        return array_map(fn ($a) => [
            'user_id'     => $a['user_id'] ?? null,
            'name'        => $a['name'] ?? '—',
            'email'       => $a['email'] ?? null,
            'role'        => $a['role'] ?? null,
            'mandatory'   => (bool) ($a['mandatory'] ?? false),
            'designation' => $a['designation'] ?? null,
            'department'  => $a['department'] ?? null,
            'status'      => $a['status'] ?? 'pending',
            'acted_at'    => !empty($a['acted_at']) ? $this->istStr($a['acted_at']) : null,
            'acted_at_iso' => $this->iso($a['acted_at'] ?? null),
            'remark'      => $a['remark'] ?? null,
        ], $approvers);
    }

    private function signersOut(CtcContract $c): array
    {
        return array_map(fn ($r) => [
            'name'           => $r['name'] ?? '—',
            'email'          => $r['email'] ?? null,
            'role'           => $r['role'] ?? null,
            'signed'         => !empty($r['signed']) && empty($r['declined']),
            'signed_at'      => !empty($r['signed_at']) ? $this->istStr($r['signed_at']) : null,
            'declined'       => !empty($r['declined']),
            'decline_reason' => $r['decline_reason'] ?? null,
        ], array_values(array_filter($c->signing_recipients ?? [], 'is_array')));
    }

    /** Counterparty as the lists show it: source_id is the party code, referred the "referred as" name. */
    private function cpOut(array $cp): array
    {
        return [
            'name'       => $cp['name'] ?? '—',
            'code'       => $cp['source_id'] ?? null,
            'type'       => $cp['source_type'] ?? null,
            'badge'      => $cp['badge'] ?? null,
            'referredAs' => $cp['referred'] ?? null,
            'country'    => $cp['country'] ?? null,
        ];
    }

    private function firstCp(CtcContract $c): ?array
    {
        $cp = collect($c->counterparties ?? [])->first(fn ($x) => is_array($x));
        return $cp ? $this->cpOut($cp) : null;
    }

    private function clarificationsOut(CtcContract $c): array
    {
        return array_map(function ($x) {
            $answered = trim((string) ($x['response'] ?? '')) !== '';
            return [
                'id'                => $x['id'] ?? null,
                'follow_up_of'      => $x['follow_up_of'] ?? null,
                'query'             => $x['query'] ?? '',
                'by'                => $x['by'] ?? null,
                'by_email'          => $x['by_email'] ?? null,
                'date'              => !empty($x['date']) ? $this->istStr($x['date']) : null,
                'date_iso'          => $this->iso($x['date'] ?? null),
                'response'          => $x['response'] ?? '',
                'response_date'     => !empty($x['response_date']) ? $this->istStr($x['response_date']) : null,
                'response_date_iso' => $this->iso($x['response_date'] ?? null),
                'responded_by'      => $x['responded_by'] ?? null,
                'resolved'          => (bool) ($x['resolved'] ?? false),
                'resolved_at'       => !empty($x['resolved_at']) ? $this->istStr($x['resolved_at']) : null,
                'resolved_by'       => $x['resolved_by'] ?? null,
                'new_response'      => $answered && empty($x['resolved']),
            ];
        }, array_values(array_filter($c->clarifications ?? [], 'is_array')));
    }

    private function notesOut(CtcContract $c): array
    {
        return array_map(fn ($n) => [
            'id'       => $n['id'] ?? null,
            'text'     => $n['text'] ?? '',
            'audience' => $n['audience'] ?? 'all',
            'by'       => $n['by'] ?? null,
            'by_email' => $n['by_email'] ?? null,
            'by_role'  => $n['by_role'] ?? null,
            'date'     => !empty($n['date']) ? $this->istStr($n['date']) : null,
            'date_iso' => $this->iso($n['date'] ?? null),
        ], array_values(array_filter($c->notes ?? [], 'is_array')));
    }

    /** List counters and the type code, the same on every list row. */
    private function commonListFields(CtcContract $c): array
    {
        return [
            'agreementTypeId'   => $c->agreement_type_id,
            'agreementTypeCode' => $c->relationLoaded('agreementType') ? $c->agreementType?->code : null,
            'currentVersion'    => (int) $c->current_version,
            'currentRound'      => (int) $c->current_round,
            'declined'          => (bool) $c->cp_declined,
            'clarCount'         => (int) $c->clar_total,
            'clarOpen'          => (int) $c->clar_open,
            'noteCount'         => (int) $c->note_count,
            'lastMessageAt'     => $c->last_message_at?->setTimezone(self::DISPLAY_TZ)->toIso8601String(),
            'firstCp'           => $this->firstCp($c),
            'submittedAt'       => ($c->submitted_at ?: $c->created_at)?->setTimezone(self::DISPLAY_TZ)->toIso8601String(),
        ];
    }

    /**
     * One row per draft (each "Under Review" entry starts one) with what became of it:
     * Approved, Rejected, Resubmitted, Sent for Signing, Signed, Declined, Expired or Pending.
     */
    private function draftRounds(CtcContract $c): array
    {
        $outcomeOf = ['Approved' => 'Approved', 'Rejected' => 'Rejected', 'Sent for Signing' => 'Sent for Signing',
            'Signed' => 'Signed', 'Declined' => 'Declined', 'Expired' => 'Expired'];
        $rounds = [];
        $cur = null;
        foreach (array_values($c->versions ?? []) as $v) {
            if (!is_array($v)) continue;
            $st = (string) ($v['status'] ?? '');
            $event = ['v' => (int) ($v['v'] ?? 0), 'status' => $st, 'label' => $v['label'] ?? '', 'by' => $v['by'] ?? null,
                'date' => !empty($v['date']) ? $this->istStr($v['date']) : null, 'date_iso' => $this->iso($v['date'] ?? null), 'reason' => $v['reason'] ?? null];
            if ($st === 'Under Review' || $cur === null) {
                if ($cur) { $cur['outcome'] ??= 'Resubmitted'; $rounds[] = $cur; }
                $cur = ['round' => count($rounds) + 1, 'v' => $event['v'], 'label' => $event['label'], 'by' => $event['by'],
                    'submitted_at' => $event['date'], 'submitted_at_iso' => $event['date_iso'],
                    'outcome' => null, 'outcome_at' => null, 'outcome_at_iso' => null, 'reason' => null, 'approved_v' => null,
                    'last_v' => $event['v'], 'events' => []];
                if ($st === 'Under Review') { $cur['events'][] = $event; continue; }
            }
            $cur['events'][] = $event;
            $cur['last_v'] = $event['v'];
            if (isset($outcomeOf[$st])) {
                $cur['outcome'] = $outcomeOf[$st];
                $cur['outcome_at'] = $event['date'];
                $cur['outcome_at_iso'] = $event['date_iso'];
                if ($st === 'Rejected') $cur['reason'] = $event['reason'];
                if ($st === 'Approved' && !$cur['approved_v']) $cur['approved_v'] = $event['v'];
            }
        }
        if ($cur) { $cur['outcome'] ??= 'Pending'; $rounds[] = $cur; }
        return $rounds;
    }

    /** Rounds closed by a resubmit, oldest first: who approved / rejected and the counterparty signers of that round. */
    private function pastRounds(CtcContract $c): array
    {
        $out = [];
        foreach (array_values($c->versions ?? []) as $v) {
            if (!is_array($v) || empty($v['closed_round']) || !is_array($v['closed_round'])) continue;
            $r = $v['closed_round'];
            $out[] = [
                'round'           => count($out) + 1,
                'closed_by_v'     => (int) ($v['v'] ?? 0),
                'sent_at'         => $r['sent_at'] ?? null,
                'approvers'       => array_values($r['approvers'] ?? []),
                'signers'         => array_values($r['signers'] ?? []),
                'signing_sent_at' => !empty($r['signing_sent_at']) ? $this->istStr((string) $r['signing_sent_at']) : null,
            ];
        }
        return $out;
    }

    /** Everything that happened, oldest first: version entries, approver decisions (current round), clarifications, responses, notes. */
    private function timeline(CtcContract $c): array
    {
        $typeOf = ['Approving' => 'approved', 'Approved' => 'approved_all', 'Rejected' => 'rejected', 'Sent for Signing' => 'sent_for_signing',
            'Signed' => 'signed', 'Declined' => 'declined', 'Expired' => 'expired'];
        $events = [];
        $drafts = 0;
        foreach (array_values($c->versions ?? []) as $v) {
            if (!is_array($v)) continue;
            $st = (string) ($v['status'] ?? '');
            $type = $st === 'Under Review' ? ($drafts++ === 0 ? 'submitted' : 'resubmitted') : ($typeOf[$st] ?? 'status');
            $events[] = ['type' => $type, 'v' => (int) ($v['v'] ?? 0), 'status' => $st, 'text' => $v['label'] ?? '', 'by' => $v['by'] ?? null,
                'remark' => $v['remark'] ?? $v['reason'] ?? null, 'at' => !empty($v['date']) ? $this->istStr($v['date']) : null, 'at_iso' => $this->iso($v['date'] ?? null)];
        }
        $pastApprovers = collect($this->pastRounds($c))->flatMap(fn ($r) => $r['approvers'])->all();
        foreach (array_merge($pastApprovers, $this->approversOut($c)) as $a) {
            if (!in_array($a['status'] ?? '', ['approved', 'rejected'], true) || empty($a['acted_at_iso'])) continue;
            $events[] = ['type' => 'approver_' . $a['status'], 'v' => null, 'status' => $a['status'], 'text' => $a['name'] . ' ' . $a['status'],
                'by' => $a['name'], 'designation' => $a['designation'], 'department' => $a['department'], 'remark' => $a['remark'],
                'at' => $a['acted_at'], 'at_iso' => $a['acted_at_iso']];
        }
        $replyAt = [];
        foreach ($this->clarificationsOut($c) as $q) {
            $events[] = ['type' => 'clarification', 'v' => null, 'clarification_id' => $q['id'], 'text' => $q['query'], 'by' => $q['by'], 'remark' => null, 'at' => $q['date'], 'at_iso' => $q['date_iso']];
            if ($q['response'] !== '') {
                // One reply sent to several open clarifications at once: one event, with every clarification it answers.
                $same = implode('|', [$q['response'], $q['responded_by'] ?? '', $q['response_date'] ?? '']);
                if (isset($replyAt[$same])) { $events[$replyAt[$same]]['clarification_ids'][] = $q['id']; continue; }
                $replyAt[$same] = count($events);
                $events[] = ['type' => 'response', 'v' => null, 'clarification_id' => $q['id'], 'clarification_ids' => [$q['id']], 'text' => $q['response'], 'by' => $q['responded_by'], 'remark' => null, 'at' => $q['response_date'], 'at_iso' => $q['response_date_iso']];
            }
        }
        foreach (array_values($c->signing_reminders ?? []) as $r) {
            if (!is_array($r)) continue;
            $names = collect($r['to'] ?? [])->map(fn ($t) => $t['name'] ?? $t['email'] ?? null)->filter()->implode(', ');
            $events[] = ['type' => 'reminder', 'v' => null, 'reminder_no' => (int) ($r['n'] ?? 0),
                'text' => 'Reminder ' . (int) ($r['n'] ?? 0) . ' sent to ' . ($names !== '' ? $names : 'the pending signers'),
                'reminded' => array_values($r['to'] ?? []), 'by' => $r['by'] ?? null, 'remark' => null,
                // Reminder of the live signing request (a resend after a decline starts a new request).
                'current' => $c->zoho_request_id && ($r['zoho_request_id'] ?? null) === $c->zoho_request_id,
                'at' => !empty($r['at']) ? $this->istStr($r['at']) : null, 'at_iso' => $this->iso($r['at'] ?? null)];
        }
        foreach ($this->notesOut($c) as $n) {
            $events[] = ['type' => 'note', 'v' => null, 'note_id' => $n['id'], 'text' => $n['text'], 'by' => $n['by'], 'remark' => null, 'at' => $n['date'], 'at_iso' => $n['date_iso']];
        }
        usort($events, fn ($a, $b) => strcmp((string) $a['at_iso'], (string) $b['at_iso']));
        return $events;
    }

    /** Reminders sent for the current signing request (a new request after a decline starts again at 0). */
    private function reminderCount(CtcContract $c): int
    {
        if (!$c->zoho_request_id) return 0;
        return collect($c->signing_reminders ?? [])->where('zoho_request_id', $c->zoho_request_id)->count();
    }

    /** Next free code of the client + branch (soft-deleted codes stay taken). */
    private function nextCode(int $clientId, $branchId): string
    {
        $max = (int) CtcContract::withTrashed()->where('client_id', $clientId)
            ->when($branchId, fn ($q) => $q->where('branch_id', $branchId), fn ($q) => $q->whereNull('branch_id'))
            ->where('code', '~', '^CTC-[0-9]+$')
            ->max(DB::raw('cast(substring(code from 5) as integer)'));
        return sprintf('CTC-%03d', $max + 1);
    }

    private function pushVersion(CtcContract $c, string $label, string $status, string $by, ?string $content = null, array $extra = []): void
    {
        $versions = array_values($c->versions ?? []);
        $versions[] = array_merge([
            'v'       => count($versions) + 1,
            'label'   => $label,
            'status'  => $status,
            'date'    => now()->format('d M Y H:i'),
            'by'      => $by,
            'content' => $content !== null ? $content : $c->content,
        ], $extra);
        $c->versions = $versions;
    }
    private function broadcastApproval(CtcContract $c, string $action = 'updated'): void
    {
        app()->terminating(function () use ($c, $action) {
            try {
                broadcast(new CtcApprovalUpdated($c, $action));
            } catch (\Throwable $e) {
                report($e);
            }
        });
    }

    /* Pre-render the approver's PDF after the response has been sent, so opening
       the agreement in Agreements To Approve reads it from cache instead of
       waiting on a full dompdf render. Failure only means the approver renders
       it on open, exactly as before. */
    private function warmApproverPreview(int $id): void
    {
        app()->terminating(function () use ($id) {
            try {
                $c = CtcContract::find($id);
                if ($c && trim((string) $c->content) !== '') {
                    app(ClmSignatureController::class)->warmCtcPreview($c);
                }
            } catch (\Throwable $e) {
                report($e);
            }
        });
    }

    private function myApproverStatus(CtcContract $c, string $email): ?string
    {
        $email = strtolower(trim($email));
        if ($email === '') return null;
        $approvers = array_values($c->approvers ?? []);
        foreach ($approvers as $a) {
            if (strtolower((string) ($a['email'] ?? '')) === $email) {
                return $a['status'] ?? 'pending';
            }
        }
        if (strtolower((string) $c->primary_approver_email) === $email && isset($approvers[0])) {
            return $approvers[0]['status'] ?? 'pending';
        }
        return null;
    }

    private function isApprover(CtcContract $c, $user): bool
    {
        $email = strtolower(trim((string) ($user->email ?? '')));
        $approvers = array_values($c->approvers ?? []);
        $emails    = array_values($c->approver_emails ?? []);
        $primary   = strtolower(trim((string) $c->primary_approver_email));

        // A contract without approvers has no one to approve it (it was "everyone").
        if (empty($approvers) && empty($emails) && $primary === '') return false;
        if ($email === '') return false;

        foreach ($approvers as $a) {
            if (strtolower(trim((string) ($a['email'] ?? ''))) === $email) return true;
        }
        foreach ($emails as $e) {
            if (strtolower(trim((string) $e)) === $email) return true;
        }
        return $primary === $email;
    }

    private function hasMyOpenClarification(CtcContract $c, string $email, string $name = ''): bool
    {
        $email = strtolower(trim($email));
        $name  = strtolower(trim($name));
        foreach (array_values($c->clarifications ?? []) as $cl) {
            if (trim((string) ($cl['response'] ?? '')) !== '') continue;
            $byEmail = strtolower(trim((string) ($cl['by_email'] ?? '')));
            if ($byEmail !== '') {
                if ($email !== '' && $byEmail === $email) return true;
                continue;
            }
            if ($name !== '' && strtolower(trim((string) ($cl['by'] ?? ''))) === $name) return true;
        }
        return false;
    }

    /**
     * My status on the latest draft round of a contract (the To Approve row): status, date, reason.
     * Cheap (versions JSON only), so the list can count, filter and page before building rows.
     */
    private function myRound(CtcContract $c, string $approverName, string $approverEmail = ''): array
    {
        $reasonFromLabel = function (string $label): ?string {
            return preg_match('/—\s*(.+)$/u', $label, $m) ? trim($m[1]) : null;
        };
        $last = null;
        $cur = null;
        foreach (array_values($c->versions ?? []) as $v) {
            $st = $v['status'] ?? '';
            if ($st === 'Under Review') {
                if ($cur) $last = $cur;
                $cur = ['status' => 'pending', 'date' => $v['date'] ?? null, 'reason' => null];
            } elseif ($st === 'Rejected') {
                $entry = ['status' => 'rejected', 'date' => $v['date'] ?? ($cur['date'] ?? null), 'reason' => $v['reason'] ?? $reasonFromLabel((string) ($v['label'] ?? ''))];
                $last = $cur ? array_merge($cur, $entry) : $entry;
                $cur = null;
            } elseif ($st === 'Approved') {
                $entry = ['status' => 'approved', 'date' => $v['date'] ?? ($cur['date'] ?? null), 'reason' => null];
                $last = $cur ? array_merge($cur, $entry) : $entry;
                $cur = null;
            }
        }
        $mine = $this->myApproverStatus($c, $approverEmail);
        if ($cur) {
            if ($mine === 'approved')     $cur['status'] = 'approved';
            elseif ($mine === 'rejected') $cur['status'] = 'rejected';
            $last = $cur;
        }
        if ($last === null) {
            // No version entries: the contract's own status, adjusted to mine.
            $status = $c->approval_status ?: 'pending';
            if ($mine === 'approved')     $status = 'approved';
            elseif ($mine === 'rejected') $status = 'rejected';
            elseif ($status === 'clarification' && !$this->hasMyOpenClarification($c, $approverEmail, $approverName)) $status = 'pending';
            return ['status' => $status, 'date' => null, 'reason' => $c->rejection_reason, 'fallback' => true];
        }
        if (!in_array($last['status'], ['rejected', 'approved'], true) && $this->hasMyOpenClarification($c, $approverEmail, $approverName)) {
            $last['status'] = 'clarification';
        }
        return $last + ['fallback' => false];
    }

    /** The To Approve row for my latest round. */
    private function shapeMyRound(CtcContract $c, string $approverName, array $r): array
    {
        if ($r['fallback']) {
            return ['status' => $r['status']] + $this->shapeApprove($c, $approverName);
        }
        return [
            'id'             => $c->code,
            'dbId'           => $c->id,
            'title'          => $c->title,
            'date'           => $r['date'] ? $this->istStr($r['date']) : $this->fmt($c->submitted_at ?: $c->created_at),
            'createdBy'      => $c->created_by_name ?: '—',
            'approver'       => $c->primary_approver_name ?: $approverName,
            'status'         => $r['status'],
            'clarifications' => $this->clarificationsOut($c),
            'expDate'        => $this->fmt($c->end_date),
            'rejReason'      => $r['reason'] ?? null,
        ] + $this->approveExtra($c);
    }

    /** Kept for the action replies: one row, my latest round (the list showed only that one anyway). */
    private function approvalRoundsShaped(CtcContract $c, string $approverName, string $approverEmail = ''): array
    {
        return [$this->shapeMyRound($c, $approverName, $this->myRound($c, $approverName, $approverEmail))];
    }

    private function listStatus(CtcContract $c): string
    {
        if ($c->approval_status === 'rejected') return 'rejected';
        if ($c->stage >= 4 || $c->status === 'signed') return 'signed';
        return 'inprogress';
    }

    private function cpNamesFromStored(CtcContract $c, bool $labeled): array
    {
        $cps = is_array($c->counterparties) ? $c->counterparties : [];
        return collect($cps)->map(function ($cp) use ($labeled) {
            if (!is_array($cp)) return '';
            $name = trim((string) ($cp['name'] ?? ''));
            if ($name === '' || !$labeled) return $name;
            $role = $this->cpRoleLabel($cp);
            return $role !== '' ? "{$name} ({$role})" : $name;
        })->filter()->values()->all();
    }

    private function cpRoleLabel(array $cp): string
    {
        $type = strtolower((string) ($cp['source_type'] ?? $cp['role'] ?? ''));
        if (str_contains($type, 'consignee')) return 'Consignee';
        if (str_contains($type, 'supplier') || str_contains($type, 'vendor')) return 'Supplier';
        if (str_contains($type, 'customer') || str_contains($type, 'buyer')) return 'Customer';
        return '';
    }

    private function resolveCounterparties(CtcContract $c): array
    {
        $cps = is_array($c->counterparties) ? $c->counterparties : [];
        return array_map(function ($cp) use ($c) {
            $type = strtolower((string) ($cp['source_type'] ?? ''));
            $id   = $cp['source_id'] ?? null;
            $dbId = $cp['source_db_id'] ?? null;
            if ($type === '') return $cp;
            if (($id === null || $id === '') && ($dbId === null || $dbId === '')) return $cp;
            $live = $this->liveParty($type, $id, (int) $c->client_id, $dbId, $c->branch_id);
            $cp = $live ? array_merge($cp, $live) : $cp;
            // CS-4265: until it goes for signature, the chosen contact person reads from the master as it is now
            // (an email changed after a rejection is the one the signing request uses).
            if ((int) $c->stage < 3) $cp = array_merge($cp, $this->liveContact($type, $id, (int) $c->client_id, $dbId, $c->branch_id, $cp));
            return $cp;
        }, $cps);
    }

    /** The stored contact person as the party's address rows hold it now: matched by name, else by the stored email. */
    private function liveContact(string $type, $id, int $clientId, $dbId, $branchId, array $cp): array
    {
        $name  = mb_strtolower(trim((string) ($cp['contact_name'] ?? '')));
        $email = mb_strtolower(trim((string) ($cp['contact_email'] ?? '')));
        if ($name === '' && $email === '') return [];
        $vendor = $type === 'supplier' || $type === 'vendor';
        if ($vendor) {
            $row = $this->partyByRef(\App\Models\Vendor::where('client_id', $clientId)->with('addresses'), $id, 'vendor_code', $dbId, $branchId);
        } elseif (in_array($type, ['buyer', 'customer', 'consignee'], true)) {
            $consignee = $type === 'consignee';
            $q = ($consignee ? \App\Models\Consignee::query() : \App\Models\Customer::query())->where('client_id', $clientId)->with('addresses');
            $row = $this->partyByRef($q, $id, $consignee ? 'consignee_code' : 'customer_code', $dbId, $branchId);
        } else {
            return [];
        }
        if (!$row) return [];
        $contacts = collect($row->addresses ?? [])->map(fn ($a) => $vendor
            ? ['name' => $a->contact_name, 'email' => $a->email, 'phone' => $a->contact_no, 'designation' => $a->designation]
            : ['name' => $a->cp_name, 'email' => $a->cp_email, 'phone' => $a->cp_contact, 'designation' => $a->cp_designation]);
        $low = fn ($v) => mb_strtolower(trim((string) $v));
        $hit = ($name !== '' ? $contacts->first(fn ($x) => $low($x['name']) === $name) : null)
            ?? ($email !== '' ? $contacts->first(fn ($x) => $low($x['email']) === $email) : null);
        if (!$hit) return [];
        return [
            'contact_name'        => (string) ($hit['name'] ?: ($cp['contact_name'] ?? '')),
            'contact_email'       => $hit['email'] !== null && $hit['email'] !== '' ? (string) $hit['email'] : ($cp['contact_email'] ?? null),
            'contact_phone'       => $hit['phone'] !== null && $hit['phone'] !== '' ? (string) $hit['phone'] : ($cp['contact_phone'] ?? null),
            'contact_designation' => $hit['designation'] !== null && $hit['designation'] !== '' ? (string) $hit['designation'] : ($cp['contact_designation'] ?? null),
        ];
    }

    private function resolvePartyRow($q, $id, string $codeCol, $branchId = null)
    {
        if (is_numeric($id)) return (clone $q)->find($id);

        if ($branchId !== null) {
            $row = (clone $q)->where($codeCol, $id)->where('branch_id', $branchId)->first();
            if ($row) return $row;
        }
        $row = (clone $q)->where($codeCol, $id)->first();
        if ($row) return $row;
        return preg_match('/(\d+)\s*$/', (string) $id, $m) ? (clone $q)->find((int) $m[1]) : null;
    }

    /** Once per request: detail and preview looked up the same branch and parties twice (17 queries → 9). */
    private function memo(string $key, \Closure $fn)
    {
        $bag = request()->attributes;
        $key = 'ctc_memo:' . $key;
        if (!$bag->has($key)) $bag->set($key, $fn());
        return $bag->get($key);
    }

    private function partyByRef($q, $id, string $codeCol, $dbId = null, $branchId = null)
    {
        $key = 'party:' . md5($q->toSql() . json_encode($q->getBindings()) . json_encode(array_keys($q->getEagerLoads())) . "|$codeCol|$id|$dbId|$branchId");
        return $this->memo($key, fn () => $this->partyByRefUncached($q, $id, $codeCol, $dbId, $branchId));
    }

    private function partyByRefUncached($q, $id, string $codeCol, $dbId = null, $branchId = null)
    {
        if ($dbId !== null && $dbId !== '' && (int) $dbId > 0) {
            $row = (clone $q)->find((int) $dbId);
            if ($row) return $row;
        }
        return $this->resolvePartyRow($q, $id, $codeCol, $branchId);
    }

    /** A name from a text column or a relation (vendor addresses hold country / state as master rows). */
    private function placeName($v): string
    {
        if (is_object($v)) return (string) ($v->name ?? '');
        if (is_array($v))  return (string) ($v['name'] ?? '');
        return trim((string) $v);
    }

    /**
     * The counterparty as it is now in its master (the stored entry keeps what was picked).
     * contact_person and category feed the Counterparties popup; city / state / country its Location.
     */
    private function liveParty(string $type, $id, int $clientId, $dbId = null, $branchId = null): ?array
    {
        if (in_array($type, ['buyer', 'customer', 'consignee'], true)) {
            $consignee = $type === 'consignee';
            $q = ($consignee ? \App\Models\Consignee::query() : \App\Models\Customer::query())
                ->where('client_id', $clientId)->with('primaryAddress');
            $row = $this->partyByRef($q, $id, $consignee ? 'consignee_code' : 'customer_code', $dbId, $branchId);
            if (!$row) return null;
            $a = $row->primaryAddress;
            return [
                'name'           => (string) $row->company_name,
                'contact_person' => (string) ($a?->cp_name ?? ''),
                'category'       => (string) ($row->type ?? ''),          // Customer Type, e.g. Distributor, Retailer
                'phone'          => (string) ($a?->cp_contact ?? ''),
                'email'          => (string) ($a?->cp_email ?? $row->primary_email ?? ''),
                'city'           => $this->placeName($a?->city),
                'state'          => $this->placeName($a?->state),
                'country'        => $this->placeName($a?->country),
                'source_db_id'   => (int) $row->id,
            ];
        }
        if ($type === 'supplier' || $type === 'vendor') {
            $q = \App\Models\Vendor::where('client_id', $clientId)
                ->with(['primaryAddress.country:id,name', 'primaryAddress.state:id,name', 'vendorType:id,name']);
            $row = $this->partyByRef($q, $id, 'vendor_code', $dbId, $branchId);
            if (!$row) return null;
            $a = $row->primaryAddress;
            return [
                'name'           => (string) $row->company_name,
                'contact_person' => (string) ($a?->contact_name ?? ''),
                'category'       => (string) ($row->vendorType?->name ?? ''), // Supplier Type
                'phone'          => (string) ($a?->contact_no ?? ''),
                'email'          => (string) ($a?->email ?? $row->primary_email ?? ''),
                'city'           => $this->placeName($a?->city),
                'state'          => $this->placeName($a?->state),
                'country'        => $this->placeName($a?->country),
                'source_db_id'   => (int) $row->id,
            ];
        }
        return null;
    }

    private function livePartyModel(string $type, $id, int $clientId, $dbId = null, $branchId = null): array
    {
        $type = strtolower($type);
        if ($type === 'buyer' || $type === 'customer') {
            $q = \App\Models\Customer::where('client_id', $clientId)->with('primaryAddress');
            $row = $this->partyByRef($q, $id, 'customer_code', $dbId, $branchId);
            return $row ? [$row, 'Customer'] : [null, ''];
        }
        if ($type === 'consignee') {
            $q = \App\Models\Consignee::where('client_id', $clientId)->with('primaryAddress');
            $row = $this->partyByRef($q, $id, 'consignee_code', $dbId, $branchId);
            return $row ? [$row, 'Consignee'] : [null, ''];
        }
        if ($type === 'supplier' || $type === 'vendor') {
            $q = \App\Models\Vendor::where('client_id', $clientId)->with('primaryAddress');
            $row = $this->partyByRef($q, $id, 'vendor_code', $dbId, $branchId);
            return $row ? [$row, 'Vendor'] : [null, ''];
        }
        return [null, ''];
    }

    private function resolvePartyTokens(string $html, CtcContract $row): string
    {
        foreach ((is_array($row->counterparties) ? $row->counterparties : []) as $cp) {
            $type = (string) ($cp['source_type'] ?? '');
            $id   = $cp['source_id'] ?? null;
            $dbId = $cp['source_db_id'] ?? null;
            if ($type === '') continue;
            if (($id === null || $id === '') && ($dbId === null || $dbId === '')) continue;
            [$model, $modelName] = $this->livePartyModel($type, $id, (int) $row->client_id, $dbId, $row->branch_id);
            if (!$model) continue;
            // The signing contact saved on the counterparty first, then the master (shared replacer).
            $html = \App\Support\CtcPartyContact::apply($html, (array) $cp, $model, $modelName);
            $html = ClmSignatureController::replacePartyNamespaceTokens($html, $model, $modelName);
        }
        return $html;
    }

    private function resolveOrgTokens(string $html, CtcContract $row): string
    {
        foreach ($this->orgBranchTokens($row) as $tok => $val) {
            $html = preg_replace('/\{\{\s*' . $tok . '\s*\}\}/i', e((string) $val), $html);
        }
        return $html;
    }

    private function previewContent(CtcContract $row): string
    {
        $html = (string) ($row->content ?? '');
        if ($html === '') return '';
        $html = $this->resolvePartyTokens($this->resolveOrgTokens($html, $row), $row);
        $html = preg_replace('/\{\{\s*(?!signature\s*\}\})[^{}]*\}\}/i', '', $html);
        return $html;
    }

    private function cpSignatureCounts(CtcContract $c): array
    {
        $recs  = is_array($c->signing_recipients) ? $c->signing_recipients : [];
        $cps   = is_array($c->counterparties) ? $c->counterparties : [];
        $total = count($recs) ?: count($cps);
        $signed = 0;
        foreach ($recs as $r) {
            if (is_array($r) && !empty($r['signed']) && empty($r['declined'])) $signed++;
        }
        return ['signed' => $signed, 'total' => $total, 'sent' => count($recs) > 0];
    }

    private function shapeList(CtcContract $c): array
    {
        $approval = $c->approval_status === 'clarification' ? 'pending' : ($c->approval_status ?: 'pending');
        $sig = $this->cpSignatureCounts($c);
        return [
            'id'           => $c->code,
            'dbId'         => $c->id,
            'title'        => $c->title,
            'cp'           => $this->cpNamesFromStored($c, false) ?: ['—'],
            'cpLabeled'    => $this->cpNamesFromStored($c, true) ?: ['—'],
            'cpSigned'    => $sig['signed'],
            'cpTotal'      => $sig['total'],
            'cpSent'       => $sig['sent'],
            'org'          => $c->org_name ?: '—',
            'stage'        => $c->stage,
            'status'       => $this->listStatus($c),
            'date'         => $this->fmt($c->submitted_at ?: $c->created_at),
            'type'         => $c->agreement_type ?: '—',
            'effDate'      => $this->fmt($c->eff_date),
            'endDate'      => $this->fmt($c->end_date),
            'createdBy'    => $c->created_by_name ?: '—',
            'approval'     => $approval,
            'cpSignedDate' => $this->fmt($c->cp_signed_date),
            'counterparties' => array_map(fn ($x) => $this->cpOut($x), array_values(array_filter($c->counterparties ?? [], 'is_array'))),
            'approvers'    => $this->approversOut($c),
            'signers'      => $this->signersOut($c),
        ] + $this->commonListFields($c);
    }

    private function approvalProgress(CtcContract $c): array
    {
        $approvers = array_values($c->approvers ?? []);
        $total     = count($approvers);
        $approved  = collect($approvers)->filter(fn($a) => (($a['status'] ?? 'pending')) === 'approved')->count();
        return [$approved, $total];
    }

    private function shapeSent(CtcContract $c): array
    {
        $statusMap = ['approved' => 'approved', 'rejected' => 'rejected', 'clarification' => 'clarify', 'pending' => 'pending'];
        $approval  = $c->approval_status === 'clarification' ? 'pending' : ($c->approval_status ?: 'pending');
        [$approvedCount, $approverCount] = $this->approvalProgress($c);
        $sig = $this->cpSignatureCounts($c);
        return [
            'id'        => $c->code,
            'dbId'      => $c->id,
            'title'     => $c->title,
            'cp'        => $this->cpNamesFromStored($c, false) ?: ['—'],
            'cpLabeled' => $this->cpNamesFromStored($c, true) ?: ['—'],
            'cpSigned' => $sig['signed'],
            'cpTotal'   => $sig['total'],
            'cpSent'    => $sig['sent'],
            'org'       => $c->org_name ?: '—',
            'date'      => $this->fmt($c->submitted_at ?: $c->created_at),
            'effDate'   => $this->fmt($c->eff_date),
            'endDate'   => $this->fmt($c->end_date),
            'createdBy' => $c->created_by_name ?: '—',
            'approver'  => $c->primary_approver_name ?: '—',
            'approval'  => $approval,
            'status'    => $statusMap[$c->approval_status] ?? 'pending',
            'approvers'     => $this->approversOut($c),
            'approvedCount' => $approvedCount,
            'approverCount' => $approverCount,
            'clarifications' => $this->clarificationsOut($c),
            'notes'     => $this->notesOut($c),
            'rejReason' => $c->rejection_reason,
            'expDate'   => $this->fmt($c->end_date),
            'type'      => $c->agreement_type ?: '—',
            'stage'     => $c->stage,
            'counterparties' => array_map(fn ($x) => $this->cpOut($x), array_values(array_filter($c->counterparties ?? [], 'is_array'))),
            'signers'   => $this->signersOut($c),
        ] + $this->commonListFields($c);
    }

    private function shapeApprove(CtcContract $c, string $approverName): array
    {
        return [
            'id'             => $c->code,
            'dbId'           => $c->id,
            'title'          => $c->title,
            'date'           => $this->fmt($c->submitted_at ?: $c->created_at),
            'createdBy'      => $c->created_by_name ?: '—',
            'approver'       => $c->primary_approver_name ?: $approverName,
            'status'         => $c->approval_status ?: 'pending',
            'clarifications' => $this->clarificationsOut($c),
            'expDate'        => $this->fmt($c->end_date),
            'rejReason'      => $c->rejection_reason,
        ] + $this->approveExtra($c);
    }

    /** What the To Approve list and drawer show besides the status: type, parties, dates, approvers with designation and remark, notes. */
    private function approveExtra(CtcContract $c): array
    {
        [$approvedCount, $approverCount] = $this->approvalProgress($c);
        return [
            'type'           => $c->agreement_type ?: '—',
            'org'            => $c->org_name ?: '—',
            'cp'             => $this->cpNamesFromStored($c, false) ?: ['—'],
            'cpLabeled'      => $this->cpNamesFromStored($c, true) ?: ['—'],
            'counterparties' => array_map(fn ($x) => $this->cpOut($x), array_values(array_filter($c->counterparties ?? [], 'is_array'))),
            'effDate'        => $this->fmt($c->eff_date),
            'endDate'        => $this->fmt($c->end_date),
            'stage'          => $c->stage,
            'approvers'      => $this->approversOut($c),
            'approvedCount'  => $approvedCount,
            'approverCount'  => $approverCount,
            'notes'          => $this->notesOut($c),
        ] + $this->commonListFields($c);
    }

    /** Title, code, organisation or drafter containing ?search (case-insensitive). */
    private function applySearch($q, Request $request, bool $dateInSql = true)
    {
        $term = trim((string) $request->query('search', ''));
        if ($term === '') return $q;
        /* A typed date ("20-Nov-2026", "20/11/2026", "Nov-2026") finds the contracts sent that day,
           the date the lists show. The to-approve list matches its own round date in PHP instead. */
        if (\App\Support\ClmDateSearch::parse($term)) {
            if ($dateInSql) {
                $q->where(fn ($w) => \App\Support\ClmDateSearch::orWhereDateMatches(
                    $w, $term, DB::raw('coalesce(ctc_contracts.submitted_at, ctc_contracts.created_at)')));
            }
            return $q;
        }
        // Every word must match some field (as the list pages search): CTC ID, title, agreement type name / code,
        // our organisation, drafter, counterparty names / codes / roles, approver names / emails, rejection reason.
        $jsonText = fn (string $col, string $keys) => "exists (select 1 from json_array_elements(case when json_typeof(ctc_contracts.$col) = 'array' "
            . "then ctc_contracts.$col else '[]'::json end) e where lower($keys) like ?)";
        $cpKeys = "concat_ws(' ', e->>'name', e->>'referred', e->>'source_id', e->>'badge')";
        $apKeys = "concat_ws(' ', e->>'name', e->>'email', e->>'role')";
        foreach (array_slice(preg_split('/\s+/u', mb_strtolower($term)), 0, 8) as $word) {
            $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\%', '\_'], $word) . '%';
            $q->where(function ($w) use ($like, $jsonText, $cpKeys, $apKeys) {
                foreach (['title', 'code', 'org_name', 'created_by_name', 'agreement_type', 'primary_approver_name', 'rejection_reason'] as $col) {
                    $w->orWhereRaw("lower(coalesce(ctc_contracts.$col, '')) like ?", [$like]);
                }
                $w->orWhereRaw("exists (select 1 from clm_agreement_types t where t.id = ctc_contracts.agreement_type_id and lower(concat_ws(' ', t.code, t.name)) like ?)", [$like])
                  ->orWhereRaw($jsonText('counterparties', $cpKeys), [$like])
                  ->orWhereRaw($jsonText('approvers', $apKeys), [$like]);
            });
        }
        return $q;
    }

    /**
     * The list reply. Without per_page: every row in data (as before). With per_page: one page in data
     * plus meta {page, per_page, total, last_page}. counts (rows per tab, before the tab filter) are
     * added when paging or when with_counts=1.
     */
    private function listReply(Request $request, $base, ?\Closure $tab, ?\Closure $counts, \Closure $shape)
    {
        $out = ['status' => true];
        if ($counts && ($request->filled('per_page') || $request->boolean('with_counts'))) {
            $out['counts'] = $counts(clone $base);
        }
        $q = $tab ? $tab(clone $base) : $base;
        if ($request->filled('per_page')) {
            $per = max(1, min(100, $request->integer('per_page')));
            $page = $q->paginate($per, ['*'], 'page', max(1, $request->integer('page', 1)));
            $out['data'] = collect($page->items())->map($shape)->values();
            $out['meta'] = ['page' => $page->currentPage(), 'per_page' => $page->perPage(), 'total' => $page->total(), 'last_page' => $page->lastPage()];
        } else {
            $out['data'] = $q->get()->map($shape)->values();
        }
        return response()->json($out);
    }

    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $branchFilter = ($user->branch_id ?: null) ?: ($request->integer('branch_id') ?: null);

        $base = CtcContract::select(CtcContract::LIST_COLUMNS)->with('agreementType:id,code,name')
            ->where('client_id', $user->client_id)
            ->when($branchFilter, fn($q) => $q->where('branch_id', $branchFilter));
        $base = $this->applySearch($base, $request)->orderByDesc('id');

        // Tabs as listStatus(): rejected / signed / inprogress.
        $tab = match ((string) $request->query('status', '')) {
            'rejected'   => fn ($q) => $q->where('approval_status', 'rejected'),
            'signed'     => fn ($q) => $q->where('approval_status', '<>', 'rejected')->where(fn ($w) => $w->where('stage', '>=', 4)->orWhere('status', 'signed')),
            'inprogress' => fn ($q) => $q->where(fn ($w) => $w->whereNull('approval_status')->orWhere('approval_status', '<>', 'rejected'))
                                         ->where('stage', '<', 4)->where(fn ($w) => $w->whereNull('status')->orWhere('status', '<>', 'signed')),
            default      => null,
        };
        $counts = fn ($q) => (array) $q->reorder()->toBase()->cloneWithout(['columns'])->selectRaw("
                count(*) as \"all\",
                count(*) filter (where approval_status = 'rejected') as rejected,
                count(*) filter (where approval_status is distinct from 'rejected' and (stage >= 4 or status = 'signed')) as signed,
                count(*) filter (where approval_status is distinct from 'rejected' and stage < 4 and status is distinct from 'signed') as inprogress")
            ->first();

        return $this->listReply($request, $base, $tab, fn ($q) => array_map('intval', $counts($q)), fn ($c) => $this->shapeList($c) + ['unreadCount' => $this->unreadFor($c, $user, 'owner')]);
    }

    public function sentIndex(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        // Same branch scope as the CTC list: the user's own branch, else the branch picked in the switcher.
        $branchFilter = ($user->branch_id ?: null) ?: ($request->integer('branch_id') ?: null);
        $base = CtcContract::select(CtcContract::LIST_COLUMNS)->with('agreementType:id,code,name')
            ->where('client_id', $user->client_id)
            ->when($branchFilter, fn($q) => $q->where('branch_id', $branchFilter))
            // Mine, and (for an employee) what the branch user of my branch sent: same list for both.
            ->where(function ($w) use ($user) {
                $w->where('created_by', $user->id);
                $ids = array_values(array_diff($this->myBranchUserIds($user), [(int) $user->id]));
                if ($ids) $w->orWhere(fn ($b) => $b->where('branch_id', $user->branch_id)->whereIn('created_by', $ids));
            });
        $base = $this->applySearch($base, $request)->orderByDesc('id');

        $st = (string) $request->query('status', '');
        $tab = in_array($st, ['pending', 'approved', 'rejected', 'clarification'], true)
            ? fn ($q) => $st === 'pending' ? $q->where(fn ($w) => $w->whereNull('approval_status')->orWhere('approval_status', 'pending')) : $q->where('approval_status', $st)
            : null;
        $counts = fn ($q) => array_map('intval', (array) $q->reorder()->toBase()->cloneWithout(['columns'])->selectRaw("
                count(*) as \"all\",
                count(*) filter (where coalesce(approval_status, 'pending') = 'pending') as pending,
                count(*) filter (where approval_status = 'approved') as approved,
                count(*) filter (where approval_status = 'rejected') as rejected,
                count(*) filter (where approval_status = 'clarification') as clarification,
                count(*) filter (where cp_declined) as declined")->first());

        return $this->listReply($request, $base, $tab, $counts, fn ($c) => $this->shapeSent($c) + ['unreadCount' => $this->unreadFor($c, $user, 'owner')]);
    }

    public function toApproveIndex(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $email = strtolower((string) $user->email);
        $name  = $user->name ?? '';
        // Same branch scope as the CTC list: the user's own branch, else the branch picked in the switcher.
        $branchFilter = ($user->branch_id ?: null) ?: ($request->integer('branch_id') ?: null);
        $q = CtcContract::select(array_merge(CtcContract::LIST_COLUMNS, ['versions']))->with('agreementType:id,code,name')
            ->where('client_id', $user->client_id)
            ->when($branchFilter, fn($q) => $q->where('branch_id', $branchFilter))
            ->where(function ($w) use ($email) {
                $w->whereJsonContains('approver_emails', $email)
                    ->orWhere('primary_approver_email', $email);
            });
        // My status first (cheap), so counts, the tab and the page are cut before any row is built.
        $mine = $this->applySearch($q, $request, false)->orderByDesc('id')->get()
            ->map(fn ($c) => [$c, $this->myRound($c, $name, $email)])
            ->values();
        // A date search matches the date this list shows: when this approver's round was sent.
        $term = trim((string) $request->query('search', ''));
        if (\App\Support\ClmDateSearch::parse($term)) {
            $mine = $mine->filter(fn ($x) => \App\Support\ClmDateSearch::matchesValue(
                $x[1]['date'] ?: ($x[0]->submitted_at ?: $x[0]->created_at), $term))->values();
        }

        $out = ['status' => true];
        if ($request->filled('per_page') || $request->boolean('with_counts')) {
            $out['counts'] = ['all' => $mine->count()] + collect(['pending', 'clarification', 'approved', 'rejected'])
                ->mapWithKeys(fn ($s) => [$s => $mine->filter(fn ($x) => $x[1]['status'] === $s)->count()])->all();
        }
        $st = (string) $request->query('status', '');
        if ($st !== '') $mine = $mine->filter(fn ($x) => $x[1]['status'] === $st)->values();
        if ($request->filled('per_page')) {
            $per = max(1, min(100, $request->integer('per_page')));
            $page = max(1, $request->integer('page', 1));
            $out['meta'] = ['page' => $page, 'per_page' => $per, 'total' => $mine->count(), 'last_page' => max(1, (int) ceil($mine->count() / $per))];
            $mine = $mine->forPage($page, $per)->values();
        }
        $out['data'] = $mine->map(fn ($x) => $this->shapeMyRound($x[0], $name, $x[1]) + ['unreadCount' => $this->unreadFor($x[0], $user, 'approver')])->values();
        return response()->json($out);
    }

    /* ── Share Response unread count ──
       ctc_chat_reads keeps when each user last opened a contract's chat. Unread = messages after it, not the user's own:
       drafter (C2C, Agreements We Sent): approvers' clarifications and notes; approver (Agreements To Approve):
       the drafter's responses and notes. Never opened: every such message counts. */
    private ?array $chatReads = null;

    /** contract id => last read time of the signed-in user (one query per request). */
    private function chatReadsFor(User $user): array
    {
        if ($this->chatReads !== null) return $this->chatReads;
        return $this->chatReads = DB::table('ctc_chat_reads')
            ->where('client_id', $user->client_id)->where('user_id', $user->id)
            ->pluck('read_at', 'contract_id')
            ->map(fn ($t) => \Illuminate\Support\Carbon::parse($t)->getTimestamp())->all();
    }

    private function unreadFor(CtcContract $c, User $user, string $role): int
    {
        $readAt = $this->chatReadsFor($user)[$c->id] ?? 0;
        $me = strtolower(trim((string) $user->email));
        $mine = fn ($email) => $me !== '' && strtolower(trim((string) $email)) === $me;
        // A message without a readable time counts until the chat is opened once.
        $after = function ($date) use ($readAt): bool {
            $iso = $this->iso(is_string($date) ? $date : null);
            $t = $iso ? strtotime($iso) : false;
            return $t === false ? $readAt === 0 : $t > $readAt;
        };
        $n = 0;
        foreach (array_filter($c->clarifications ?? [], 'is_array') as $q) {
            if ($role === 'owner') {
                if (!$mine($q['by_email'] ?? null) && $after($q['date'] ?? null)) $n++;
            } elseif (trim((string) ($q['response'] ?? '')) !== '' && $after($q['response_date'] ?? null)) {
                $n++;
            }
        }
        foreach (array_filter($c->notes ?? [], 'is_array') as $x) {
            if (!$mine($x['by_email'] ?? null) && $after($x['date'] ?? null)) $n++;
        }
        return $n;
    }

    /** POST {id}/messages/read: the signed-in user has seen the chat (called when it opens and when it closes). */
    public function markChatRead(Request $request, int $id)
    {
        $row  = $this->findFor($request, $id);
        $user = $request->user();
        $now  = now();
        DB::table('ctc_chat_reads')->upsert(
            [['client_id' => $row->client_id, 'contract_id' => $row->id, 'user_id' => $user->id, 'read_at' => $now, 'created_at' => $now, 'updated_at' => $now]],
            ['contract_id', 'user_id'], ['read_at', 'updated_at']
        );
        return response()->json(['status' => true, 'data' => ['readAt' => $now->setTimezone(self::DISPLAY_TZ)->toIso8601String(), 'unreadCount' => 0]]);
    }

    private function resolveOrgBranch(CtcContract $c): ?\App\Models\Branch
    {
        return $this->memo('branch:' . $c->client_id . ':' . $c->branch_id . ':' . md5((string) $c->org_name), fn () => $this->resolveOrgBranchUncached($c));
    }

    private function resolveOrgBranchUncached(CtcContract $c): ?\App\Models\Branch
    {
        $orgName = trim((string) ($c->org_name ?? ''));
        $branch = $orgName !== ''
            ? \App\Models\Branch::where('client_id', $c->client_id)->where('name', $orgName)->first()
            : null;
        return $branch ?: ($c->branch_id ? \App\Models\Branch::find($c->branch_id) : null);
    }

    private function branchAddress(?\App\Models\Branch $b): string
    {
        if (!$b) return '';
        return trim(implode(', ', array_filter([
            trim((string) $b->address),
            trim((string) $b->city),
            trim((string) $b->state),
            trim(trim((string) $b->pincode) . ' ' . trim((string) $b->country)),
        ], fn($v) => $v !== '')), ', ');
    }

    private function orgBranchTokens(CtcContract $c): array
    {
        $b = $this->resolveOrgBranch($c);
        return [
            'company_name' => $c->org_name ?: ($b->name ?? ''),
            'company_no'   => $b->cin ?? '',
            'email'        => $b->email ?? '',
            'contact_no'   => $b->phone ?? '',
            'address'      => $this->branchAddress($b),
        ];
    }

    private function orgSignatureUrl(CtcContract $c): ?string
    {
        return $this->resolveOrgBranch($c)?->signature_url;
    }

    private function orgSignatureDataUri(CtcContract $c): ?string
    {
        $branch = $this->resolveOrgBranch($c);
        $path = $branch?->signature_path;
        if (!$path) return null;
        if (preg_match('#/storage/(.+)$#', (string) $path, $m)) $path = $m[1];
        try {
            if (!Storage::disk('public')->exists($path)) return null;
            $data = base64_encode(Storage::disk('public')->get($path));
            $ext  = strtolower(pathinfo($path, PATHINFO_EXTENSION) ?: 'png');
            $mime = in_array($ext, ['jpg', 'jpeg']) ? 'image/jpeg' : ($ext === 'webp' ? 'image/webp' : 'image/png');
            return "data:$mime;base64,$data";
        } catch (\Throwable $e) {
            return null;
        }
    }

    public function contactPersons(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $type = strtolower((string) $request->query('type'));
        $id   = $request->query('id');
        if ($id === null || $id === '') return response()->json(['status' => true, 'data' => []]);

        if ($type === 'buyer' || $type === 'customer') {
            $row = $this->resolvePartyRow(\App\Models\Customer::where('client_id', $user->client_id)->with('addresses'), $id, 'customer_code', $user->branch_id);
            return response()->json(['status' => true, 'data' => $this->mapCpAddresses($row)]);
        }
        if ($type === 'consignee') {
            $row = $this->resolvePartyRow(\App\Models\Consignee::where('client_id', $user->client_id)->with('addresses'), $id, 'consignee_code', $user->branch_id);
            return response()->json(['status' => true, 'data' => $this->mapCpAddresses($row)]);
        }
        if ($type === 'supplier' || $type === 'vendor') {
            $q = \App\Models\Vendor::where('client_id', $user->client_id)->with('addresses');
            $row = $this->resolvePartyRow($q, $id, 'vendor_code', $user->branch_id);
            if (!$row) return response()->json(['status' => true, 'data' => []]);
            $contacts = collect($row->addresses ?? [])->map(fn($a) => [
                'name'        => $a->contact_name,
                'email'       => $a->email,
                'designation' => $a->designation,
                'phone'       => $a->contact_no,
                'is_primary'  => (bool) $a->is_primary,
            ])->filter(fn($c) => $c['name'] || $c['email'])->values()->all();
            return response()->json(['status' => true, 'data' => $contacts]);
        }
        return response()->json(['status' => true, 'data' => []]);
    }

    private function mapCpAddresses($row): array
    {
        if (!$row) return [];
        return collect($row->addresses ?? [])->map(fn($a) => [
            'name'        => $a->cp_name,
            'email'       => $a->cp_email,
            'designation' => $a->cp_designation,
            'phone'       => $a->cp_contact,
            'is_primary'  => (bool) $a->is_primary,
        ])->filter(fn($c) => $c['name'] || $c['email'])->values()->all();
    }

    public function show(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row = $this->findFor($request, $id);
        $row->loadMissing('agreementType:id,code,name');
        $rounds   = $this->draftRounds($row);
        $timeline = $this->timeline($row);
        $notes    = $this->notesOut($row);
        $clars    = $this->clarificationsOut($row);
        $appr     = $this->approversOut($row);
        $signers  = $this->signersOut($row);
        // Preview first: it reads the stored counterparties, the same lookups resolveCounterparties then reuses (memo).
        // ?light=1 (drawer, chat): no rendered preview of the document.
        if (!$request->boolean('light')) $row->content_preview = $this->previewContent($row);
        $row->org_signature_url = $this->orgSignatureUrl($row);
        $row->signed_document_url = $this->signedDocumentUrl($row);
        $row->counterparties = $this->resolveCounterparties($row);
        $row->versions       = $this->istEntries($row->versions ?? []);
        $row->clarifications = $clars;
        $row->approvers      = $appr;
        $row->notes          = $notes;
        $row->signers        = $signers;
        $row->draft_rounds   = $rounds;
        $row->past_rounds    = $this->pastRounds($row);
        $row->events         = $timeline;
        $row->reminder_count = $this->reminderCount($row);
        $row->agreement_type_code = $row->agreementType?->code;
        $row->can_edit       = $this->canEdit($user, $row);
        $row->is_approver    = $this->isApprover($row, $user);
        $row->my_status      = $this->myApproverStatus($row, (string) $user->email);
        $row->unsetRelation('agreementType');
        return response()->json(['status' => true, 'data' => $row]);
    }

    /**
     * GET /clm/ctc-contracts/row-extras?ids=1,2,3 (at most 100): what the C2C, Agreements We Sent and
     * To Approve lists show per row (rounds, approvers, signers, clarifications, parties, dates), for
     * many contracts in one call. Same fields as show, without the document. Ids the user may not see
     * are left out. About 2 to 5 queries in all, where show was called once per row.
     */
    public function rowExtras(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $ids = collect(explode(',', (string) $request->query('ids', '')))
            ->map(fn ($v) => (int) trim($v))->filter(fn ($v) => $v > 0)->unique()->take(100)->values();
        if ($ids->isEmpty()) return response()->json(['status' => true, 'data' => (object) []]);

        $rows = CtcContract::select(array_merge(CtcContract::LIST_COLUMNS, ['versions', 'approver_emails']))
            ->where('client_id', $user->client_id)->whereIn('id', $ids->all())->get()
            ->filter(fn ($c) => $this->canView($user, $c));

        // Live party names: one query per party type, by the stored master id (else the stored name stays).
        $models = ['customer' => \App\Models\Customer::class, 'buyer' => \App\Models\Customer::class,
            'consignee' => \App\Models\Consignee::class, 'supplier' => \App\Models\Vendor::class, 'vendor' => \App\Models\Vendor::class];
        $want = [];
        foreach ($rows as $c) foreach (array_filter($c->counterparties ?? [], 'is_array') as $cp) {
            $cls = $models[strtolower((string) ($cp['source_type'] ?? ''))] ?? null;
            if ($cls && (int) ($cp['source_db_id'] ?? 0) > 0) $want[$cls][] = (int) $cp['source_db_id'];
        }
        $names = [];
        foreach ($want as $cls => $list) {
            $names[$cls] = $cls::where('client_id', $user->client_id)->whereIn('id', array_unique($list))->pluck('company_name', 'id')->all();
        }

        $out = [];
        foreach ($rows as $c) {
            $cps = array_map(function ($cp) use ($models, $names) {
                $cls = $models[strtolower((string) ($cp['source_type'] ?? ''))] ?? null;
                $live = $cls ? ($names[$cls][(int) ($cp['source_db_id'] ?? 0)] ?? null) : null;
                return ['name' => $live ?: ($cp['name'] ?? null), 'referred' => $cp['referred'] ?? null,
                    'source_id' => $cp['source_id'] ?? null, 'source_type' => $cp['source_type'] ?? null, 'badge' => $cp['badge'] ?? null];
            }, array_values(array_filter($c->counterparties ?? [], 'is_array')));
            $out[$c->id] = [
                'counterparties'        => $cps,
                'versions'              => array_map(fn ($v) => ['v' => (int) ($v['v'] ?? 0), 'status' => $v['status'] ?? null],
                    array_values(array_filter($c->versions ?? [], 'is_array'))),
                'draft_rounds'          => array_map(fn ($r) => ['round' => $r['round'], 'v' => $r['v'], 'outcome' => $r['outcome'],
                    'outcome_at' => $r['outcome_at'], 'reason' => $r['reason']], $this->draftRounds($c)),
                'approvers'             => $this->approversOut($c),
                'signing_recipients'    => $this->signersOut($c),
                'signature_declined_at' => $c->signature_declined_at?->toJSON(),
                'clarifications'        => $this->clarificationsOut($c),
                'submitted_at'          => $c->submitted_at?->toJSON(),
                'org_name'              => $c->org_name,
                'agreement_type'        => $c->agreement_type,
                'eff_date'              => $c->eff_date?->toDateString(),
                'end_date'              => $c->end_date?->toDateString(),
            ];
        }
        return response()->json(['status' => true, 'data' => (object) $out]);
    }

    public function placeholderValues(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        [$model, $modelName] = $this->livePartyModel((string) $request->query('type', ''), $request->query('id'), (int) $user->client_id, $request->query('db_id'), $user->branch_id);
        if (!$model) return response()->json(['status' => true, 'data' => []]);

        $addr   = $model->primaryAddress;
        $vendor = $modelName === 'Vendor';
        $scalar = static fn($v) => $v === null ? '' : (is_object($v) ? (string) ($v->name ?? '') : (string) $v);
        $country = $scalar($addr?->country);
        $state   = $scalar($addr?->state);
        $pin     = $scalar($vendor ? ($addr?->pincode ?? null) : ($addr?->pin ?? null));
        $codeAttr = $modelName === 'Customer' ? 'customer_code' : ($modelName === 'Consignee' ? 'consignee_code' : 'vendor_code');

        $values = [
            'name'           => (string) ($model->company_name ?? ''),
            'code'           => (string) ($model->{$codeAttr} ?? ''),
            'company'        => (string) (($model->legal_name ?: $model->company_name) ?? ''),
            'contact_person' => (string) ($vendor ? ($addr?->contact_name ?? '') : ($addr?->cp_name ?? '')),
            'contact_designation' => (string) ($vendor ? ($addr?->designation ?? '') : ($addr?->cp_designation ?? '')),
            'phone'          => (string) ($vendor ? ($addr?->contact_no ?? '') : ($addr?->cp_contact ?? '')),
            'email'          => (string) ($model->primary_email ?? ''),
            'gst'            => '',
            'pan'            => '',
            'iec'            => '',
            'bank_account'   => '',
            'country'        => $country,
            'state'          => $state,
            'city'           => $scalar($addr?->city ?? null),
            'address'        => trim(implode(', ', array_filter([$addr?->address_line, $addr?->city, $state, $country, $pin]))),
            'zip_code'       => $pin,
            'delivery_address' => trim(implode(', ', array_filter([$addr?->address_line, $addr?->city, $state, $country, $pin]))),
        ];
        return response()->json(['status' => true, 'data' => $values]);
    }

    private function signedDocumentUrl(CtcContract $c): ?string
    {
        if (!$c->signature_request_id) return null;
        $sr = \App\Models\ClmSignatureRequest::find($c->signature_request_id);
        $paths = is_array($sr?->signed_document_paths) ? $sr->signed_document_paths : [];
        $first = $paths[0] ?? null;
        if (!is_array($first)) return null;
        return $first['file_url'] ?? $first['url'] ?? (isset($first['path']) ? file_url($first['path']) : null);
    }

    public function approverCandidates(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $branchFilter = ($user->branch_id ?: null) ?: ($request->integer('branch_id') ?: null);

        $query = User::where('client_id', $user->client_id)
            ->where('status', 'active')
            ->whereIn('user_type', ['branch_user', 'employee'])
            ->with('branch:id,name');

        if ($branchFilter) {
            $query->where('branch_id', $branchFilter);
        }

        $candidates = $query->get(['id', 'name', 'email', 'user_type', 'client_id', 'branch_id', 'department_id', 'designation', 'employee_code']);

        $clmUserIds = \App\Models\Permission::whereIn('user_id', $candidates->pluck('id'))
            ->where('can_view', true)
            ->whereHas('module', fn($m) => $m->where('slug', 'like', 'clm.%'))
            ->pluck('user_id')->unique()->flip();

        $employees = \App\Models\Employee::whereIn('user_id', $candidates->pluck('id'))
            ->with(['designation:id,name', 'department:id,name', 'primaryRole:id,name'])
            ->get(['id', 'user_id', 'emp_code', 'department_id', 'designation_id', 'primary_role_id'])
            ->keyBy('user_id');

        // Users without an employee record (or with an empty one) fall back to their own department.
        $userDeptIds = $candidates->pluck('department_id')->filter()->unique();
        $userDepts = $userDeptIds->isEmpty() ? collect()
            : \App\Models\Masters\Departments::whereIn('id', $userDeptIds)->pluck('name', 'id');

        $order = ['branch_user' => 0, 'employee' => 1];
        $rows = $candidates
            ->filter(fn($u) => $u->user_type === 'branch_user' || $clmUserIds->has($u->id))
            ->sortBy(fn($u) => [$order[$u->user_type] ?? 9, strtolower($u->name ?? '')])
            ->values()
            ->map(function ($u) use ($employees, $userDepts) {
                $emp = $employees->get($u->id);
                return [
                    'id'          => $u->id,
                    'name'        => $u->name,
                    'email'       => $u->email,
                    'user_type'   => $u->user_type,
                    'emp_code'    => $emp?->emp_code ?: ($u->employee_code ?: null),
                    'branch_name' => $u->branch->name ?? null,
                    'department'  => $emp?->department?->name ?: ($userDepts[$u->department_id] ?? null),
                    'designation' => $emp?->designation?->name ?: ($u->designation ?: null),
                    'role'        => $emp?->primaryRole?->name
                        ?: ($u->user_type === 'branch_user' ? 'Branch Admin' : null),
                ];
            });

        return response()->json(['status' => true, 'data' => $rows->values()]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if (!$user->client_id) return response()->json(['status' => false, 'message' => 'No tenant context'], 403);

        $data = $request->validate([
            'title'              => 'required|string|max:255',
            'agreement_type'     => 'nullable|string|max:255',
            'org_name'           => 'nullable|string|max:255',
            'org_short_code'     => 'nullable|string|max:64',
            'org_state'          => 'nullable|string|max:128',
            'org_country'        => 'nullable|string|max:128',
            'counterparties'     => 'nullable|array',
            'eff_date'           => 'nullable|date',
            'end_date'           => 'nullable|date|after:eff_date',
            'auto_renewal'       => 'nullable|boolean',
            'renewal_type'       => 'nullable|string|max:16',
            'content'            => 'nullable|string',
            'header_config'      => 'nullable|array',
            'page_config'        => 'nullable|array',
            'footer_config'      => 'nullable|array',
            'approvers'             => 'required|array|min:1',
            'approvers.*.name'      => 'required|string|max:255',
            'approvers.*.email'     => 'required|email|max:255|distinct:ignore_case',
            'approvers.*.role'      => 'nullable|string|max:128',
            'approvers.*.mandatory' => 'nullable|boolean',
            'days_to_approve'    => 'nullable|integer|min:0|max:365',
            'reminder_days'      => 'nullable|integer|min:0|max:365',
        ], [
            'approvers.required' => 'Add at least one approver.',
            'approvers.min'      => 'Add at least one approver.',
            'end_date.after'    => 'The end date must be after the effective date.',
        ]);

        $this->assertApprovers($data['approvers'], (int) $user->client_id, (int) $user->id);
        $this->assertNoSameAsCustomerConsignee($data['counterparties'] ?? [], (int) $user->client_id);
        if (isset($data['content'])) $data['content'] = \App\Support\PdfHtml::stripScripts($data['content']);

        $approvers = collect($data['approvers'] ?? [])->map(fn($a) => [
            'name'      => (string) ($a['name'] ?? ''),
            'email'     => strtolower((string) ($a['email'] ?? '')),
            'role'      => (string) ($a['role'] ?? ''),
            'mandatory' => (bool) ($a['mandatory'] ?? false),
            'status'    => 'pending',
            'acted_at'  => null,
            'remark'    => null,
        ])->values();
        $approvers = collect(CtcContract::enrichApprovers((int) $user->client_id, $approvers->all()));
        $primary = $approvers->first();

        $row = DB::transaction(function () use ($user, $data, $approvers, $primary) {
            DB::table('clients')->where('id', $user->client_id)->lockForUpdate()->first();
            // Highest number + 1, not count + 1: a count reused a code once one was missing (5 duplicates on dev).
            $code = $this->nextCode((int) $user->client_id, $user->branch_id);

            $v1 = [[
                'v'       => 1,
                'label'   => 'Agreement drafted & submitted for internal review',
                'status'  => 'Under Review',
                'date'    => now()->format('d M Y H:i'),
                'by'      => $user->name ?? '',
                'content' => $data['content'] ?? null,
            ]];

            return CtcContract::create([
                'client_id'          => $user->client_id,
                'branch_id'          => $user->branch_id ?? null,
                'code'               => $code,
                'title'              => $data['title'],
                'agreement_type'     => $data['agreement_type'] ?? null,
                'org_name'           => $data['org_name'] ?? null,
                'org_short_code'     => $data['org_short_code'] ?? null,
                'org_state'          => $data['org_state'] ?? null,
                'org_country'        => $data['org_country'] ?? null,
                'counterparties'     => $data['counterparties'] ?? [],
                'eff_date'           => $data['eff_date'] ?? null,
                'end_date'           => $data['end_date'] ?? null,
                'auto_renewal'       => $data['auto_renewal'] ?? false,
                'renewal_type'       => $data['renewal_type'] ?? null,
                'content'            => $data['content'] ?? null,
                'header_config'      => $data['header_config'] ?? null,
                'page_config'        => $data['page_config'] ?? null,
                'footer_config'      => $data['footer_config'] ?? null,
                'approvers'          => $approvers->all(),
                'approver_emails'    => $approvers->pluck('email')->filter()->values()->all(),
                'clarifications'     => [],
                'versions'           => $v1,
                'stage'              => 2,
                'approval_status'    => 'pending',
                'status'             => 'inprogress',
                'days_to_approve'    => $data['days_to_approve'] ?? null,
                'reminder_days'      => $data['reminder_days'] ?? null,
                'primary_approver_name'  => $primary['name'] ?? null,
                'primary_approver_email' => $primary['email'] ?? null,
                'created_by'         => $user->id,
                'created_by_name'    => $user->name ?? null,
                'submitted_at'       => now(),
            ]);
        });

        $this->broadcastApproval($row, 'submitted');
        $this->warmApproverPreview((int) $row->id);
        $row->load('agreementType:id,code,name');
        return response()->json(['status' => true, 'data' => $this->shapeList($row), 'code' => $row->code], 201);
    }

    public function update(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        // A counterparty decline (or an expired signing request) voids the request and leaves the contract at
        // stage 3: the drafter revises it (Save Draft here), then Resubmit sends it back for internal review.
        $cpDeclined = (int) $row->stage === 3 && $row->cp_declined;
        if ((int) $row->stage >= 3 && !$cpDeclined) $this->refuse('This agreement has been sent for signing and can no longer be edited.');
        // Under review (pending / clarification / approved) the approvers' draft must not change under them:
        // edits are for a rejected draft, then Resubmit starts the new version and round.
        if (!$cpDeclined && $row->approval_status !== 'rejected') {
            $this->refuse('This agreement is under review and cannot be edited now. You can edit it after a rejection, then resubmit it as a new version.');
        }

        $data = $request->validate([
            'title'          => 'sometimes|string|max:255',
            'agreement_type' => 'nullable|string|max:255',
            'content'        => 'nullable|string',
            'header_config'  => 'nullable|array',
            'page_config'    => 'nullable|array',
            'footer_config'  => 'nullable|array',
            'counterparties' => 'nullable|array',
            'eff_date'       => 'nullable|date',
            'end_date'       => 'nullable|date',
        ]);
        $eff = array_key_exists('eff_date', $data) ? $data['eff_date'] : $row->eff_date;
        $end = array_key_exists('end_date', $data) ? $data['end_date'] : $row->end_date;
        if ($eff && $end && \Illuminate\Support\Carbon::parse($end)->lte(\Illuminate\Support\Carbon::parse($eff))) {
            throw ValidationException::withMessages(['end_date' => 'The end date must be after the effective date.']);
        }
        if (array_key_exists('counterparties', $data)) $this->assertNoSameAsCustomerConsignee($data['counterparties'], (int) $row->client_id);
        if (isset($data['content'])) $data['content'] = \App\Support\PdfHtml::stripScripts($data['content']);
        $row->update($data);
        $this->warmApproverPreview((int) $row->id);
        return response()->json(['status' => true, 'data' => $this->shapeList($row->fresh()->load('agreementType:id,code,name'))]);
    }

    public function destroy(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        if ((int) $row->stage >= 4) $this->refuse('A signed agreement in the repository cannot be deleted.');
        $row->delete();
        return response()->json(['status' => true]);
    }

    /** Approve, reject and clarify: only an approver of this contract, only while its approval is open. */
    private function forApprover(Request $request, int $id): CtcContract
    {
        $user = $request->user();
        $row  = $this->findFor($request, $id);
        if (!$this->isApprover($row, $user)) {
            $this->refuse('You are not an approver for this agreement.', 403);
        }
        if ((int) $row->stage >= 3) $this->refuse('This agreement has already been sent for signing.');
        if ($row->approval_status === 'rejected') $this->refuse('This draft has been rejected. Wait for the revised draft.');
        if ($row->approval_status === 'approved') $this->refuse('This agreement has already been approved.');
        return $row;
    }

    /** An approver who already approved this draft cannot then reject it or raise a clarification on it. */
    private function refuseIfIActed(CtcContract $row, $user): void
    {
        $i = $this->myApproverIndex($row, $user);
        if ($i !== null && (array_values($row->approvers ?? [])[$i]['status'] ?? 'pending') === 'approved') {
            $this->refuse('You have already approved this draft.');
        }
    }

    /** Index of the user's own entry in approvers (by email, else the primary approver = first entry), or null. */
    private function myApproverIndex(CtcContract $row, $user): ?int
    {
        $email = strtolower(trim((string) $user->email));
        if ($email === '') return null;
        foreach (array_values($row->approvers ?? []) as $i => $a) {
            if (strtolower(trim((string) ($a['email'] ?? ''))) === $email) return $i;
        }
        return strtolower((string) $row->primary_approver_email) === $email && !empty($row->approvers) ? 0 : null;
    }

    private function approveReply(CtcContract $row, $user)
    {
        $row = $row->fresh()->load('agreementType:id,code,name');
        $rows = $this->approvalRoundsShaped($row, $user->name ?? '', $user->email ?? '');
        return response()->json(['status' => true, 'data' => $rows[0] ?? $this->shapeApprove($row, $user->name ?? '')]);
    }

    public function approve(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->forApprover($request, $id);
        $data = $request->validate(['remark' => 'nullable|string|max:1000']);
        $remark = trim((string) ($data['remark'] ?? '')) ?: null;

        $approvers = array_values($row->approvers ?? []);
        $i = $this->myApproverIndex($row, $user);
        if ($i === null) $this->refuse('You are not an approver for this agreement.', 403);
        if (($approvers[$i]['status'] ?? 'pending') === 'approved') $this->refuse('You have already approved this draft.');

        $approvers[$i]['status']   = 'approved';
        $approvers[$i]['acted_at'] = now()->format('d M Y H:i');
        $approvers[$i]['remark']   = $remark;
        $row->approvers = $approvers;

        $total    = count($approvers);
        $approved = collect($approvers)->filter(fn($a) => ($a['status'] ?? 'pending') === 'approved')->count();
        $derived  = $this->deriveApprovalStatus($row);
        $extra    = $remark !== null ? ['remark' => $remark] : [];

        if ($approved >= $total && $derived === 'approved') {
            $row->rejection_reason = null;
            $this->pushVersion($row, 'Approved by all ' . $total . ' approver' . ($total > 1 ? 's' : ''), 'Approved', $user->name ?? '', null, $extra);
        } else {
            $note = ($user->name ?? 'Approver') . ' approved (' . $approved . ' of ' . $total . ')'
                . ($derived === 'clarification'
                    ? ' — awaiting a response to an open clarification'
                    : ' — awaiting remaining approvers');
            $this->pushVersion($row, $note, 'Approving', $user->name ?? '', null, $extra);
        }
        $row->approval_status = $derived;
        $row->save();
        $this->broadcastApproval($row, 'approved');
        return $this->approveReply($row, $user);
    }

    public function reject(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->forApprover($request, $id);
        $this->refuseIfIActed($row, $user);
        $data = $request->validate(['reason' => 'required|string|max:1000']);

        $approvers = array_values($row->approvers ?? []);
        $i = $this->myApproverIndex($row, $user);
        if ($i !== null) {
            $approvers[$i]['status']   = 'rejected';
            $approvers[$i]['acted_at'] = now()->format('d M Y H:i');
            $approvers[$i]['remark']   = $data['reason'];
            $row->approvers = $approvers;
        }

        $row->approval_status = 'rejected';
        $row->status = 'inprogress';
        $row->rejection_reason = $data['reason'];
        $this->pushVersion($row, 'Rejected by ' . ($user->name ?? 'approver') . ' — ' . $data['reason'], 'Rejected', $user->name ?? '', null, ['reason' => $data['reason']]);
        $row->save();
        $this->broadcastApproval($row, 'rejected');
        return $this->approveReply($row, $user);
    }

    public function clarify(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->forApprover($request, $id);
        $this->refuseIfIActed($row, $user);
        $data = $request->validate([
            'query'        => 'required|string|max:2000',
            // Optional: the clarification this one follows up (an id on this agreement).
            'follow_up_of' => 'nullable|integer|min:1',
        ]);
        $thread = $row->clarifications ?? [];
        $followUp = $data['follow_up_of'] ?? null;
        if ($followUp !== null && !collect($thread)->contains(fn ($e) => (int) ($e['id'] ?? 0) === (int) $followUp)) {
            throw ValidationException::withMessages(['follow_up_of' => 'The clarification this follows up was not found on this agreement.']);
        }
        $thread[] = [
            'follow_up_of' => $followUp !== null ? (int) $followUp : null,
            'query'    => $data['query'],
            'by'       => $user->name ?: 'Approver',
            'by_email' => strtolower((string) $user->email),
            'date'     => now()->format('d M Y H:i'),
            'response' => '',
            'resolved' => false,
        ];
        $row->clarifications = $thread;
        $row->approval_status = $this->deriveApprovalStatus($row);
        $row->save();
        $this->broadcastApproval($row, 'clarification');
        return $this->approveReply($row, $user);
    }

    private function deriveApprovalStatus(CtcContract $row): string
    {
        if (($row->approval_status ?? '') === 'rejected') return 'rejected';

        $approvers = array_values($row->approvers ?? []);
        foreach ($approvers as $a) {
            if (($a['status'] ?? 'pending') === 'rejected') return 'rejected';
        }

        // Everyone approved: approved, even when a clarification is still unanswered (it stays open in the chat).
        if (!empty($approvers)) {
            $approved = collect($approvers)->filter(fn($a) => ($a['status'] ?? 'pending') === 'approved')->count();
            if ($approved >= count($approvers)) return 'approved';
        }

        $open = collect($row->clarifications ?? [])
            ->contains(fn($c) => trim((string) ($c['response'] ?? '')) === '');
        if ($open) return 'clarification';

        return 'pending';
    }

    public function respond(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        $data = $request->validate([
            'response'         => 'required|string|max:2000',
            // One clarification; without it every open one gets this response (as before).
            'clarification_id' => 'nullable|integer|min:1',
        ]);
        $thread = array_values($row->clarifications ?? []);
        $answeredAt = now()->format('d M Y H:i');
        $target = $data['clarification_id'] ?? null;
        if ($target !== null) {
            $hit = collect($thread)->search(fn ($e) => (int) ($e['id'] ?? 0) === (int) $target);
            if ($hit === false) $this->refuse('Clarification not found.', 404);
            if (trim((string) ($thread[$hit]['response'] ?? '')) !== '') $this->refuse('This clarification has already been answered.');
        }
        $answered = 0;
        foreach ($thread as $i => $entry) {
            if (trim((string) ($entry['response'] ?? '')) !== '') continue;
            if ($target !== null && (int) ($entry['id'] ?? 0) !== (int) $target) continue;
            $thread[$i]['response'] = $data['response'];
            $thread[$i]['response_date'] = $answeredAt;
            $thread[$i]['responded_by'] = $user->name ?? null;
            $thread[$i]['resolved'] = false;
            $answered++;
        }
        if (!$answered) $this->refuse('There is no open clarification to answer.');
        $row->clarifications = $thread;
        $before = $row->approval_status;
        $row->approval_status = $this->deriveApprovalStatus($row);
        if ($before !== 'approved' && $row->approval_status === 'approved') {
            $n = count($row->approvers ?? []);
            $row->rejection_reason = null;
            $this->pushVersion($row, 'Approved by all ' . $n . ' approver' . ($n > 1 ? 's' : ''), 'Approved', $user->name ?? '');
        }
        $row->save();
        $this->broadcastApproval($row, 'response');
        return response()->json(['status' => true, 'data' => $this->shapeSent($row->fresh()->load('agreementType:id,code,name'))]);
    }

    /** POST notes {text, audience?}: a note in the contract's chat, by the drafter, an approver or an admin. */
    public function addNote(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id);
        $data = $request->validate([
            'text'     => 'required|string|max:2000',
            'audience' => 'nullable|in:all,approvers,drafter',
        ]);
        $role = (int) $row->created_by === (int) $user->id ? 'drafter'
            : ($this->isApprover($row, $user) ? 'approver' : ($this->isAdminFor($user, $row) ? 'admin' : null));
        if ($role === null) $this->refuse('Only the drafter, an approver or an admin can add a note to this agreement.', 403);
        $notes = array_values($row->notes ?? []);
        $notes[] = [
            'text'     => trim($data['text']),
            'audience' => $data['audience'] ?? 'all',
            'by'       => $user->name ?? null,
            'by_email' => strtolower((string) $user->email),
            'by_role'  => $role,
            'date'     => now()->format('d M Y H:i'),
        ];
        $row->notes = $notes;
        $row->save();
        $this->broadcastApproval($row, 'note');
        return response()->json(['status' => true, 'data' => [
            'note'   => collect($this->notesOut($row))->last(),
            'notes'  => $this->notesOut($row),
            'noteCount' => (int) $row->note_count,
            'lastMessageAt' => $row->last_message_at?->setTimezone(self::DISPLAY_TZ)->toIso8601String(),
        ]], 201);
    }

    /** POST clarifications/{cid}/resolve {resolved?}: the approver who asked (or the drafter / an admin) marks the answer seen. */
    public function resolveClarification(Request $request, int $id, int $cid)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id);
        $data = $request->validate(['resolved' => 'nullable|boolean']);
        $thread = array_values($row->clarifications ?? []);
        $i = collect($thread)->search(fn ($e) => (int) ($e['id'] ?? 0) === $cid);
        if ($i === false) $this->refuse('Clarification not found.', 404);
        $asker = strtolower((string) ($thread[$i]['by_email'] ?? '')) === strtolower((string) $user->email);
        if (!$asker && !$this->canEdit($user, $row)) $this->refuse('Only the approver who asked can resolve this clarification.', 403);
        if (trim((string) ($thread[$i]['response'] ?? '')) === '') $this->refuse('This clarification has not been answered yet.');

        $resolved = $data['resolved'] ?? true;
        $thread[$i]['resolved']    = (bool) $resolved;
        $thread[$i]['resolved_at'] = $resolved ? now()->format('d M Y H:i') : null;
        $thread[$i]['resolved_by'] = $resolved ? ($user->name ?? null) : null;
        $row->clarifications = $thread;
        $row->save();
        $this->broadcastApproval($row, 'resolved');
        return response()->json(['status' => true, 'data' => [
            'clarification'  => $this->clarificationsOut($row)[$i],
            'clarifications' => $this->clarificationsOut($row),
            'clarCount' => (int) $row->clar_total,
            'clarOpen'  => (int) $row->clar_open,
        ]]);
    }

    /** GET timeline: the drawer's event list and the rounds, without the document. */
    public function timelineIndex(Request $request, int $id)
    {
        $row = $this->findFor($request, $id);
        return response()->json(['status' => true, 'data' => [
            'events'         => $this->timeline($row),
            'draft_rounds'   => $this->draftRounds($row),
            'approvers'      => $this->approversOut($row),
            'clarifications' => $this->clarificationsOut($row),
            'notes'          => $this->notesOut($row),
            'counts'         => [
                'currentVersion' => (int) $row->current_version, 'currentRound' => (int) $row->current_round,
                'clarCount' => (int) $row->clar_total, 'clarOpen' => (int) $row->clar_open, 'noteCount' => (int) $row->note_count,
                'lastMessageAt' => $row->last_message_at?->setTimezone(self::DISPLAY_TZ)->toIso8601String(),
                'reminderCount' => $this->reminderCount($row),
            ],
            'reminder_count' => $this->reminderCount($row),
        ]]);
    }

    /**
     * GET {id}/messages?page=1&per_page=10: the Clarification Chat, page by page.
     * Page 1 is the latest per_page messages, page 2 the ones before them, and so on (scroll up = next page).
     * Each page is in chat order, oldest first. Messages: question (or follow-up), response, note, approver decision.
     */
    public function messagesIndex(Request $request, int $id)
    {
        $data = $request->validate([
            'page'     => 'nullable|integer|min:1',
            'per_page' => 'nullable|integer|min:1|max:50',
        ]);
        $row     = $this->findFor($request, $id);
        $page    = (int) ($data['page'] ?? 1);
        $perPage = (int) ($data['per_page'] ?? 10);

        $clars = $this->clarificationsOut($row);
        $noOf  = [];
        foreach ($clars as $i => $q) if ($q['id'] !== null) $noOf[(int) $q['id']] = $i + 1;
        $drafter = $row->created_by_name ?? null;

        $msgs = [];
        // One reply sent to several open clarifications at once is stored on each of them: show it once.
        $replyAt = [];
        foreach ($clars as $i => $q) {
            $no   = $i + 1;
            $text = (string) $q['query'];
            $fuNo = $q['follow_up_of'] ? ($noOf[(int) $q['follow_up_of']] ?? null) : null;
            // Older entries carry the link only as a "Follow-up on #n:" prefix in the text.
            if (preg_match('/^Follow-up on #(\d+):\s*/', $text, $m)) {
                $fuNo ??= (int) $m[1];
                $text = substr($text, strlen($m[0]));
            }
            $parent = $fuNo ? ($clars[$fuNo - 1] ?? null) : null;
            $common = ['clarification_id' => $q['id'], 'clarification_no' => $no, 'follow_up_of' => $q['follow_up_of'], 'follow_up_of_no' => $fuNo];

            $msgs[] = $common + [
                'key' => 'q-' . ($q['id'] ?? $no), 'type' => $fuNo ? 'follow_up' : 'question', 'role' => 'approver',
                'text' => $text, 'by' => $q['by'], 'by_email' => $q['by_email'], 'at' => $q['date'], 'at_iso' => $q['date_iso'],
                'pending' => $q['response'] === '',
                'quote' => $parent ? preg_replace('/^Follow-up on #\d+:\s*/', '', (string) $parent['query']) : null,
            ];
            if ($q['response'] !== '') {
                $answer = ['clarification_id' => $q['id'], 'clarification_no' => $no, 'follow_up_of_no' => $fuNo, 'quote' => $text,
                    'asked_by' => $q['by'], 'asked_by_email' => $q['by_email'], 'resolved' => $q['resolved'], 'resolved_at' => $q['resolved_at'], 'resolved_by' => $q['resolved_by']];
                $same = implode('|', [$q['response'], $q['responded_by'] ?? '', $q['response_date'] ?? '']);
                if (isset($replyAt[$same])) {
                    $msgs[$replyAt[$same]]['answers'][] = $answer;
                    continue;
                }
                $replyAt[$same] = count($msgs);
                $msgs[] = $common + [
                    'key' => 'r-' . ($q['id'] ?? $no), 'type' => 'response', 'role' => 'drafter',
                    'text' => $q['response'], 'by' => $q['responded_by'] ?: $drafter, 'by_email' => null,
                    'at' => $q['response_date'] ?? $q['date'], 'at_iso' => $q['response_date_iso'] ?? $q['date_iso'],
                    'resolved' => $q['resolved'], 'resolved_at' => $q['resolved_at'], 'resolved_by' => $q['resolved_by'],
                    'quote' => $text, 'asked_by' => $q['by'], 'asked_by_email' => $q['by_email'],
                    'answers' => [$answer],
                ];
            }
        }
        foreach ($this->notesOut($row) as $n) {
            $msgs[] = [
                'key' => 'n-' . ($n['id'] ?? count($msgs)), 'type' => 'note', 'role' => $n['by_role'] ?: 'approver', 'note_id' => $n['id'],
                'audience' => $n['audience'], 'text' => $n['text'], 'by' => $n['by'], 'by_email' => $n['by_email'],
                'at' => $n['date'], 'at_iso' => $n['date_iso'],
            ];
        }
        foreach ($this->approversOut($row) as $a) {
            if (!in_array($a['status'], ['approved', 'rejected'], true) || !$a['acted_at_iso']) continue;
            $msgs[] = [
                'key' => 'a-' . ($a['email'] ?? $a['name']), 'type' => 'approver_' . $a['status'], 'role' => 'approver',
                'text' => $a['name'] . ' ' . $a['status'] . ' this contract', 'remark' => $a['remark'],
                'by' => $a['name'], 'by_email' => $a['email'], 'at' => $a['acted_at'], 'at_iso' => $a['acted_at_iso'],
            ];
        }
        // Oldest first; a response never sorts before its question (same order the drawer used).
        $seq = array_keys($msgs);
        array_multisort(array_map(fn ($m) => (string) $m['at_iso'], $msgs), SORT_ASC, SORT_STRING, $seq, SORT_ASC, $msgs);

        $total    = count($msgs);
        $lastPage = max(1, (int) ceil($total / $perPage));
        $end      = max(0, $total - ($page - 1) * $perPage);
        $start    = max(0, $end - $perPage);
        $slice    = $page > $lastPage ? [] : array_slice($msgs, $start, $end - $start);

        return response()->json([
            'status' => true,
            'data'   => array_values($slice),
            'meta'   => [
                'current_page' => $page, 'per_page' => $perPage, 'total' => $total, 'last_page' => $lastPage,
                'has_older'    => $start > 0,
            ],
            'summary' => [
                'clar_total'  => count($clars),
                // Waiting = no response yet; still open (approver view) = no response, or answered and not resolved.
                'waiting'     => count(array_filter($clars, fn ($q) => $q['response'] === '')),
                'still_open'  => count(array_filter($clars, fn ($q) => $q['response'] === '' || !$q['resolved'])),
                'note_count'  => count($this->notesOut($row)),
                // For the "Answers #n" picker: the clarifications that still need a response.
                'open_clarifications' => array_values(array_map(
                    fn ($q) => ['id' => $q['id'], 'no' => $noOf[(int) $q['id']] ?? null, 'query' => preg_replace('/^Follow-up on #\d+:\s*/', '', (string) $q['query']), 'by' => $q['by']],
                    array_filter($clars, fn ($q) => $q['response'] === '')
                )),
                'last_message_at' => $row->last_message_at?->setTimezone(self::DISPLAY_TZ)->toIso8601String(),
            ],
        ]);
    }

    /** GET next-code: the code a new agreement of this user's branch will get (shown on the form; store assigns it). */
    public function nextCodePreview(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        return response()->json(['status' => true, 'data' => ['code' => $this->nextCode((int) $user->client_id, $user->branch_id)]]);
    }

    public function resubmit(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        if ((int) $row->stage >= 4) $this->refuse('A signed agreement cannot be resubmitted.');

        $data = $request->validate([
            'content'        => 'nullable|string',
            'title'          => 'sometimes|string|max:255',
            'agreement_type' => 'nullable|string|max:255',
            'header_config'  => 'nullable|array',
            'page_config'    => 'nullable|array',
            'footer_config'  => 'nullable|array',
            'counterparties' => 'nullable|array',
            'eff_date'       => 'nullable|date',
            'end_date'       => 'nullable|date',
            'org_name'       => 'nullable|string|max:255',
            'org_short_code' => 'nullable|string|max:64',
            'org_state'      => 'nullable|string|max:128',
            'org_country'    => 'nullable|string|max:128',
            'approvers'             => 'nullable|array',
            'approvers.*.name'      => 'required_with:approvers|string|max:255',
            'approvers.*.email'     => 'required_with:approvers|email|max:255|distinct:ignore_case',
            'approvers.*.role'      => 'nullable|string|max:128',
            'approvers.*.mandatory' => 'nullable|boolean',
            'days_to_approve'   => 'nullable|integer|min:0|max:365',
            'reminder_days'     => 'nullable|integer|min:0|max:365',
        ]);
        $eff = array_key_exists('eff_date', $data) ? $data['eff_date'] : $row->eff_date;
        $end = array_key_exists('end_date', $data) ? $data['end_date'] : $row->end_date;
        if ($eff && $end && \Illuminate\Support\Carbon::parse($end)->lte(\Illuminate\Support\Carbon::parse($eff))) {
            throw ValidationException::withMessages(['end_date' => 'The end date must be after the effective date.']);
        }

        if (!empty($data['approvers'])) {
            $this->assertApprovers($data['approvers'], (int) $row->client_id, (int) $row->created_by);
            // Approvers of the earlier round stay on a resubmit: new ones can be added, old ones cannot be removed.
            $sent    = collect($data['approvers'])->map(fn($a) => strtolower((string) ($a['email'] ?? '')))->all();
            $missing = collect($row->approvers ?? [])->map(fn($a) => strtolower((string) (((array) $a)['email'] ?? '')))
                ->filter()->reject(fn($e) => in_array($e, $sent, true))->values();
            if ($missing->isNotEmpty()) {
                throw ValidationException::withMessages(['approvers' => 'Approvers of the earlier round cannot be removed.']);
            }
        }
        if (array_key_exists('counterparties', $data)) $this->assertNoSameAsCustomerConsignee($data['counterparties'], (int) $row->client_id);
        if (array_key_exists('content', $data))         $row->content = \App\Support\PdfHtml::stripScripts($data['content']);
        if (array_key_exists('title', $data))           $row->title = $data['title'];
        if (array_key_exists('agreement_type', $data))  $row->agreement_type = $data['agreement_type'];
        if (array_key_exists('header_config', $data))   $row->header_config = $data['header_config'];
        if (array_key_exists('page_config', $data))     $row->page_config   = $data['page_config'];
        if (array_key_exists('footer_config', $data))   $row->footer_config = $data['footer_config'];
        if (array_key_exists('counterparties', $data))  $row->counterparties = $data['counterparties'] ?? [];
        if (array_key_exists('eff_date', $data))         $row->eff_date = $data['eff_date'];
        if (array_key_exists('end_date', $data))         $row->end_date = $data['end_date'];
        if (array_key_exists('org_name', $data))         $row->org_name = $data['org_name'];
        if (array_key_exists('org_short_code', $data))   $row->org_short_code = $data['org_short_code'];
        if (array_key_exists('org_state', $data))        $row->org_state = $data['org_state'];
        if (array_key_exists('org_country', $data))      $row->org_country = $data['org_country'];
        if (array_key_exists('days_to_approve', $data))  $row->days_to_approve = $data['days_to_approve'];
        if (array_key_exists('reminder_days', $data))    $row->reminder_days = $data['reminder_days'];

        $wasDeclined = collect($row->signing_recipients ?? [])->contains(fn($r) => !empty($r['declined']));
        // The round being closed (approver decisions, counterparty signers), kept on the resubmit version so the
        // timelines still show it after the approvers are reset and the signers cleared below.
        $closedRound = [
            'sent_at'   => $row->getOriginal('submitted_at') ? $this->istStr((string) $row->getOriginal('submitted_at')) : null,
            'approvers' => $this->approversOut($row),
            'signers'   => $this->signersOut($row),
            'signing_sent_at' => collect(array_reverse(array_values($row->versions ?? [])))->first(fn ($v) => is_array($v) && ($v['status'] ?? '') === 'Sent for Signing')['date'] ?? null,
        ];

        if (!empty($data['approvers'])) {
            $approvers = collect($data['approvers'])->map(fn($a) => [
                'name'      => (string) ($a['name'] ?? ''),
                'email'     => strtolower((string) ($a['email'] ?? '')),
                'role'      => (string) ($a['role'] ?? ''),
                'mandatory' => (bool) ($a['mandatory'] ?? false),
                'status'    => 'pending',
                'acted_at'  => null,
                'remark'    => null,
            ])->values();
            $approvers = collect(CtcContract::enrichApprovers((int) $row->client_id, $approvers->all()));
            $row->approvers              = $approvers->all();
            $row->approver_emails        = $approvers->pluck('email')->filter()->values()->all();
            $primary                     = $approvers->first();
            $row->primary_approver_name  = $primary['name'] ?? null;
            $row->primary_approver_email = $primary['email'] ?? null;
        } else {
            $row->approvers = collect($row->approvers ?? [])->map(function ($a) {
                $a = (array) $a;
                $a['status']   = 'pending';
                $a['acted_at'] = null;
                $a['remark']   = null;
                return $a;
            })->values()->all();
        }

        $row->approval_status = 'pending';
        $row->status = 'inprogress';
        $row->stage = 2;
        $row->rejection_reason = null;
        $row->submitted_at = now();
        $row->signing_recipients   = [];
        $row->zoho_request_id      = null;
        $row->signature_request_id = null;
        $row->signature_declined_at = null;
        $label = $wasDeclined
            ? 'Draft revised after counterparty decline & resubmitted for internal review'
            : 'Revised draft resubmitted for internal review';
        $this->pushVersion($row, $label, 'Under Review', $user->name ?? '', null, ['closed_round' => $closedRound]);
        $row->save();

        $this->broadcastApproval($row, 'resubmitted');
        $this->warmApproverPreview((int) $row->id);
        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function sendForSigning(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        if ((int) $row->stage >= 3) $this->refuse('This agreement has already been sent for signing.');

        if ($row->approval_status !== 'approved') {
            return response()->json(['status' => false, 'message' => 'Agreement must be approved before sending for signing.'], 422);
        }

        $data = $request->validate([
            'recipients'             => 'required|array|min:1',
            'recipients.*.name'      => 'required|string|max:255',
            'recipients.*.email'     => 'nullable|email|max:255',
            'recipients.*.role'      => 'nullable|string|max:128',
            'recipients.*.contact'   => 'nullable|string|max:255',
            'days_to_sign'           => 'nullable|integer|min:1|max:365',
        ]);

        $recipients = collect($data['recipients'])->map(fn($r) => [
            'name'      => (string) ($r['name'] ?? ''),
            'email'     => strtolower((string) ($r['email'] ?? '')),
            'role'      => (string) ($r['role'] ?? ''),
            'contact'   => (string) ($r['contact'] ?? ''),
            'signed'    => false,
            'signed_at' => null,
        ])->values()->all();

        $row->signing_recipients = $recipients;
        $row->days_to_sign = $data['days_to_sign'] ?? null;
        $row->stage = 3;
        $row->status = 'inprogress';
        $this->pushVersion($row, 'Agreement sent to counterparty for signature & negotiation', 'Sent for Signing', $user->name ?? '');
        $row->save();
        $this->broadcastApproval($row, 'sent_for_signing');

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function recordSignature(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);

        $data = $request->validate([
            'index' => 'nullable|integer|min:0',
            'email' => 'nullable|string|max:255',
            'all'   => 'nullable|boolean',
        ]);

        $recipients = array_values($row->signing_recipients ?? []);
        if (!count($recipients)) {
            return response()->json(['status' => false, 'message' => 'No signing recipients to mark.'], 422);
        }

        $stamp = now()->format('d M Y H:i');
        if (!empty($data['all'])) {
            foreach ($recipients as &$r) {
                if (empty($r['signed'])) {
                    $r['signed'] = true;
                    $r['signed_at'] = $stamp;
                }
            }
            unset($r);
        } elseif (array_key_exists('index', $data) && $data['index'] !== null && isset($recipients[$data['index']])) {
            $recipients[$data['index']]['signed'] = true;
            $recipients[$data['index']]['signed_at'] = $stamp;
        } elseif (!empty($data['email'])) {
            $email = strtolower($data['email']);
            foreach ($recipients as &$r) {
                if (($r['email'] ?? '') === $email) {
                    $r['signed'] = true;
                    $r['signed_at'] = $stamp;
                }
            }
            unset($r);
        } else {
            return response()->json(['status' => false, 'message' => 'Specify which recipient signed.'], 422);
        }

        $row->signing_recipients = $recipients;
        $allSigned = collect($recipients)->every(fn($r) => !empty($r['signed']));
        if ($allSigned) {
            $row->cp_signed_date = now();
            $this->pushVersion($row, 'Agreement signed by all parties', 'Signed', $user->name ?? '');
        }
        $row->save();

        return response()->json(['status' => true, 'data' => $row->fresh(), 'allSigned' => $allSigned]);
    }

    public function moveToRepository(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id, true);
        if ((int) $row->stage >= 4) $this->refuse('This agreement is already in the repository.');

        $recipients = array_values($row->signing_recipients ?? []);
        $allSigned  = count($recipients) > 0 && collect($recipients)->every(fn($r) => !empty($r['signed']));
        if (!$allSigned) {
            return response()->json(['status' => false, 'message' => 'All parties must sign before moving to the repository.'], 422);
        }

        $row->stage = 4;
        $row->status = 'signed';
        if (!$row->cp_signed_date) $row->cp_signed_date = now();
        $this->pushVersion($row, 'Agreement stored in final contract repository', 'Signed', $user->name ?? '');
        $row->save();

        return response()->json(['status' => true, 'data' => $row->fresh()]);
    }

    public function versions(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id);
        // ?content=N: just that version's draft HTML (the form's Version History switches the draft to it).
        if ($request->filled('content')) {
            $v = $request->integer('content');
            if (!collect($row->versions ?? [])->firstWhere('v', $v)) abort(404);
            return response()->json(['status' => true, 'data' => ['v' => $v, 'content' => (string) ($row->contentAtVersion($v) ?? '')]]);
        }
        $stored  = array_values($row->versions ?? []);
        $entries = $this->istEntries(array_map(fn ($v) => array_diff_key((array) $v, ['content' => 1]), $stored));
        // date is shown in IST; date_iso is worked out from the stored UTC value.
        foreach ($stored as $i => $v) $entries[$i]['date_iso'] = $this->iso($v['date'] ?? null);
        return response()->json(['status' => true, 'data' => $entries, 'drafts' => $this->draftRounds($row)]);
    }

    public function downloadVersion(Request $request, int $id, int $v)
    {
        @ini_set('memory_limit', '1024M');
        @set_time_limit(300);

        $user = $request->user();
        if (!$user) abort(401);
        $row  = $this->findFor($request, $id);

        $versions = array_values($row->versions ?? []);
        $entry = collect($versions)->firstWhere('v', $v);
        if (!$entry) abort(404);

        $html = trim((string) ($row->contentAtVersion($v) ?? ''));
        if ($html === '') $html = '<p><em>No content saved for this version.</em></p>';
        $processedHtml = $this->normaliseEditorHtml($html);

        // Signed only when this version's draft was approved by then (an older or rejected draft prints unsigned).
        $round = collect($this->draftRounds($row))->first(fn ($r) => $v >= $r['v'] && $v <= $r['last_v']);
        $approved = $round && $round['approved_v'] !== null && $round['approved_v'] <= $v;
        $sigUri = $approved ? $this->orgSignatureDataUri($row) : null;
        $sigHtml = $sigUri
            ? '<img src="' . $sigUri . '" alt="Authorised Signatory" style="display:block;max-height:80px;max-width:210px;object-fit:contain;margin:8px 0 6px;" />'
            : '';
        $processedHtml = preg_replace('/\{\{\s*signature\s*\}\}/i', $sigHtml, $processedHtml);

        foreach ($this->orgBranchTokens($row) as $tok => $val) {
            $processedHtml = preg_replace('/\{\{\s*' . $tok . '\s*\}\}/i', e((string) $val), $processedHtml);
        }

        $processedHtml = $this->resolvePartyTokens($processedHtml, $row);
        $processedHtml = preg_replace('/\{\{[^{}]*\}\}/', '', $processedHtml);

        $headerConfig = is_array($row->header_config) ? $row->header_config : [];
        $footerConfig = is_array($row->footer_config) ? $row->footer_config : [];
        $client = \App\Models\Client::find($row->client_id);

        $urlPath = (isset($headerConfig['logo_url']) && preg_match('#/storage/(.+)$#', (string) $headerConfig['logo_url'], $m)) ? $m[1] : null;
        $headerLogoBase64 = '';
        foreach (array_filter([$headerConfig['logo_path'] ?? null, $urlPath, $client?->logo]) as $path) {
            try {
                if (Storage::disk('public')->exists($path)) {
                    $headerLogoBase64 = base64_encode(Storage::disk('public')->get($path));
                    break;
                }
            } catch (\Throwable $e) {
            }
        }

        $row->title = ($row->title ?: 'Agreement') . ' — v' . $v;

        if (strtolower((string) $request->query('format')) === 'docx') {
            return $this->renderVersionDocx($processedHtml, $row->title, ($row->code ?: 'CTC') . '-v' . $v);
        }

        $fingerprint = sha1(implode("\0", [
            $processedHtml,
            json_encode($headerConfig),
            json_encode($footerConfig),
            $headerLogoBase64,
            (string) $row->title,
            (string) ($row->name ?? ''),
            (string) ($client?->org_name ?? ''),
        ]));

        $fileName  = ($row->code ?: 'CTC') . '-v' . $v . '.pdf';
        $cacheDir  = 'ctc-version-pdf/' . $row->id;
        $cachePath = $cacheDir . '/v' . $v . '-' . $fingerprint . '.pdf';
        $disk = Storage::disk('local');

        // ?inline=1: shown in the viewer instead of saved.
        $disposition = $request->boolean('inline') ? 'inline' : 'attachment';
        if ($disk->exists($cachePath)) {
            return response()->download($disk->path($cachePath), $fileName, ['Content-Type' => 'application/pdf'], $disposition);
        }

        $processedHtml = \App\Support\PdfHtml::repairTableMarkup($processedHtml);
        $pdf = \Barryvdh\DomPDF\Facade\Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $row,
            'party'            => null,
            'modelName'        => '',
            'processedHtml'    => $processedHtml,
            'generatedDate'    => now()->format('d/m/Y'),
            'requestId'        => $row->code ?: 'CTC',
            'signers'          => [],
            'client'           => $client,
            'headerConfig'     => $headerConfig,
            'footerConfig'     => $footerConfig,
            'headerLogoBase64' => $headerLogoBase64,
        ])->setPaper('a4')->setOption('isPhpEnabled', true);

        $bytes = $pdf->output();

        try {
            foreach ($disk->files($cacheDir) as $old) {
                if (str_starts_with(basename($old), 'v' . $v . '-')) $disk->delete($old);
            }
            $disk->put($cachePath, $bytes);
        } catch (\Throwable $e) {
            report($e);
        }

        return response()->streamDownload(
            fn() => print($bytes),
            $fileName,
            ['Content-Type' => 'application/pdf'],
            $disposition
        );
    }

    public function previewLive(Request $request)
    {
        @ini_set('memory_limit', '1024M');
        /* 300, not 120: a 300-page table-heavy draft takes ~54s locally and
           longer on a busier server, and at 120 the request was killed - the
           panel then never showed the document at all. */
        @set_time_limit(300);

        $user = $request->user();
        if (!$user) abort(401);

        $data = $request->validate([
            'id'            => 'nullable|integer',
            'content'       => 'nullable|string',
            'page_config'   => 'nullable|array',
            'header_config' => 'nullable|array',
            'footer_config' => 'nullable|array',
            /* quick=1: render only the opening of a long draft (~0.9s instead of
               ~54s for 300 pages) so the panel shows something at once; the
               editor then asks for the full render and swaps it in. The reply
               says which it is in X-Preview-Partial. */
            'quick'         => 'nullable|boolean',
        ]);

        $row = null;
        if (!empty($data['id'])) {
            $row = CtcContract::where('client_id', $user->client_id)->find($data['id']);
            // Same access as the detail: another branch's agreement is not rendered for you.
            if ($row && !$this->canView($user, $row)) abort(404);
        }

        $html = trim((string) ($data['content'] ?? ($row->content ?? '')));
        $html = \App\Support\PdfHtml::stripScripts($html);
        if ($html === '') {
            $html = '<p><em>Nothing to preview yet — start typing in the editor.</em></p>';
        }
        $processedHtml = $this->normaliseEditorHtml($html);

        $processedHtml = preg_replace('/\{\{\s*signature\s*\}\}/i', '', $processedHtml);

        if ($row) {
            foreach ($this->orgBranchTokens($row) as $tok => $val) {
                $processedHtml = preg_replace('/\{\{\s*' . $tok . '\s*\}\}/i', e((string) $val), $processedHtml);
            }
            $processedHtml = $this->resolvePartyTokens($processedHtml, $row);
        }
        /* Preview only: a placeholder that has no value yet (a draft with no saved record, or a party not
           added) shows as a chip, as in the Trade Document and Agreement previews, instead of vanishing.
           The version download still drops empty ones. */
        $processedHtml = preg_replace_callback(
            '/(<[^>]*>)|\{\{\s*([^{}]+?)\s*\}\}/',
            fn ($m) => $m[1] !== '' ? $m[1] : '<span style="color:#0e7490;background:#ecfeff;border:1px solid #a5e6f1;border-radius:5px;padding:0 4px;font-size:9pt">{{' . e($m[2]) . '}}</span>',
            $processedHtml
        );

        $headerConfig = $data['header_config'] ?? (is_array($row->header_config ?? null) ? $row->header_config : []);
        $footerConfig = $data['footer_config'] ?? (is_array($row->footer_config ?? null) ? $row->footer_config : []);
        $pageConfig   = $data['page_config']   ?? (is_array($row->page_config   ?? null) ? $row->page_config   : []);
        $client = \App\Models\Client::find($user->client_id);

        $urlPath = (isset($headerConfig['logo_url']) && preg_match('#/storage/(.+)$#', (string) $headerConfig['logo_url'], $m)) ? $m[1] : null;
        $headerLogoBase64 = '';
        foreach (array_filter([$headerConfig['logo_path'] ?? null, $urlPath, $client?->logo]) as $path) {
            try {
                if (Storage::disk('public')->exists($path)) {
                    $headerLogoBase64 = base64_encode(Storage::disk('public')->get($path));
                    break;
                }
            } catch (\Throwable $e) {
            }
        }

        $document = $row ?: new CtcContract(['title' => 'Agreement (draft preview)']);

        $partial = false;
        if (!empty($data['quick'])) {
            $head = $this->previewHead($processedHtml, 45000);
            if ($head !== null) {
                $processedHtml = $head;
                $partial = true;
            }
        }

        $cacheKey = 'clm:ctcpreview:' . sha1(implode('|', [
            (int) $user->client_id,
            (string) ($row->code ?? 'DRAFT'),
            md5($processedHtml),
            md5(json_encode($headerConfig)),
            md5(json_encode($footerConfig)),
            md5(json_encode($pageConfig)),
            md5((string) $headerLogoBase64),
            $partial ? 'head' : 'full',
            now()->format('Y-m-d'),
        ]));
        $headers = [
            'Content-Type'        => 'application/pdf',
            'Content-Disposition' => 'inline; filename="ctc-preview.pdf"',
            'X-Preview-Partial'   => $partial ? '1' : '0',
        ];
        try {
            if ($hit = \Illuminate\Support\Facades\Cache::get($cacheKey)) {
                return response(base64_decode($hit), 200, $headers);
            }
        } catch (\Throwable $e) {
        }

        $processedHtml = \App\Support\PdfHtml::repairTableMarkup($processedHtml);
        $pdf = \Barryvdh\DomPDF\Facade\Pdf::loadView('pdf.clm-signature-document', [
            'document'         => $document,
            'party'            => null,
            'modelName'        => '',
            'processedHtml'    => $processedHtml,
            'generatedDate'    => now()->format('d/m/Y'),
            'requestId'        => $row->code ?? 'DRAFT',
            'signers'          => [],
            'client'           => $client,
            'headerConfig'     => $headerConfig,
            'footerConfig'     => $footerConfig,
            'pageConfig'       => $pageConfig,
            'headerLogoBase64' => $headerLogoBase64,
        ])->setPaper('a4')->setOption('isPhpEnabled', true);

        $bytes = $pdf->output();
        if (strlen($bytes) <= 5 * 1024 * 1024) {
            try {
                // 60 min, was 10: reopening an unchanged draft within the hour
                // skips the render entirely (same content = same key).
                \Illuminate\Support\Facades\Cache::put($cacheKey, base64_encode($bytes), now()->addMinutes(60));
            } catch (\Throwable $e) {
            }
        }

        return response($bytes, 200, $headers);
    }

    /**
     * The opening of a long draft for the quick preview: whole top-level blocks
     * (paragraphs, headings, lists, tables) up to roughly $budget bytes, never a
     * cut through the middle of a table or list. Returns null when the draft is
     * short enough that a quick pass would not save anything.
     */
    private function previewHead(string $html, int $budget): ?string
    {
        if (strlen($html) <= (int) ($budget * 1.5)) return null;
        try {
            $doc = new \DOMDocument();
            $prev = libxml_use_internal_errors(true);
            $doc->loadHTML('<?xml encoding="UTF-8"><html><body>' . $html . '</body></html>', LIBXML_NOERROR | LIBXML_NOWARNING);
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
            $body = $doc->getElementsByTagName('body')->item(0);
            if (!$body) return null;
            $out = '';
            foreach (iterator_to_array($body->childNodes) as $node) {
                $out .= $doc->saveHTML($node);
                if (strlen($out) >= $budget) break;
            }
            return trim($out) === '' ? null : $out;
        } catch (\Throwable $e) {
            return null;
        }
    }

    private function renderVersionDocx(string $html, string $title, string $baseName)
    {
        $phpWord = new \PhpOffice\PhpWord\PhpWord();
        $section = $phpWord->addSection();
        $section->addTitle(strip_tags($title), 1);

        $clean = preg_replace('/<img[^>]*src="data:[^"]*"[^>]*>/i', '', $html) ?? $html;
        $clean = preg_replace(
            '#<(br|hr|col|input|area|base|embed|link|meta|param|source|track|wbr)\b([^>]*?)/?>#i',
            '<$1$2/>',
            $clean
        ) ?? $clean;

        $before = count($section->getElements());
        $added  = false;
        try {
            \PhpOffice\PhpWord\Shared\Html::addHtml($section, $clean, false, false);
            $added = count($section->getElements()) > $before;
        } catch (\Throwable $e) {
            $added = false;
        }
        if (!$added) {
            foreach (preg_split('/<\/p>|<\/h[1-6]>|<\/tr>|<br\s*\/?>/i', $clean) ?: [] as $chunk) {
                $text = trim(html_entity_decode(strip_tags($chunk), ENT_QUOTES | ENT_HTML5));
                if ($text !== '') $section->addText($text);
            }
        }

        $writer = \PhpOffice\PhpWord\IOFactory::createWriter($phpWord, 'Word2007');
        return response()->streamDownload(function () use ($writer) {
            $writer->save('php://output');
        }, $baseName . '.docx', [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ]);
    }
}
