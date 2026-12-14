<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\HrDocumentSignature;
use Illuminate\Http\Request;
use App\Support\UnreadNotifications;

class NotificationController extends Controller
{
    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $limit = max(1, min(50, (int) $request->integer('limit', 20)));
        $rows = $user->notifications()
            ->latest()
            ->limit($limit)
            ->get(['id', 'type', 'data', 'read_at', 'created_at']);
        return response()->json(['data' => $this->withLiveSignatureState($rows, (int) $user->id)]);
    }

    private function withLiveSignatureState($rows, int $uid)
    {
        $ids = $rows
            ->filter(fn ($n) => in_array(($n->data['kind'] ?? ''), ['hr_signature_request', 'hr_signature_reminder'], true))
            ->map(fn ($n) => $n->data['document_id'] ?? null)
            ->filter()->unique()->values();
        if ($ids->isEmpty()) return $rows;

        $runs = HrDocumentSignature::query()
            ->leftJoin('hr_document_templates as t', 't.id', '=', 'hr_document_signatures.template_id')
            ->whereIn('hr_document_signatures.id', $ids)
            ->get([
                'hr_document_signatures.id', 'hr_document_signatures.status',
                'hr_document_signatures.signers', 'hr_document_signatures.current_index',
                't.signing_mode as __signing_mode',
            ])
            ->keyBy('id');

        return $rows->map(function ($n) use ($runs, $uid) {
            $docId = $n->data['document_id'] ?? null;
            $run = $docId ? $runs->get((int) $docId) : null;
            if (!$run) {
                if (!$docId) return $n;
                $data = $n->data;
                $data['my_turn'] = false;
                $data['run_status'] = null;
                $n->data = $data;
                return $n;
            }

            $signers = collect(is_array($run->signers) ? $run->signers : []);
            $settled = fn ($x) => in_array($x['status'] ?? 'Pending', ['Done', 'Skipped', 'Rejected'], true);
            $waiting = $signers->first(fn ($x) => !$settled($x));

            $mine = $signers->first(fn ($x) => (int) ($x['user_id'] ?? 0) === $uid);
            $open = in_array((string) $run->status, ['Pending', 'In Progress'], true);
            if (strtolower((string) ($run->__signing_mode ?? 'sequential')) === 'parallel') {
                $myTurn = $open && $signers->contains(fn ($x) => (int) ($x['user_id'] ?? 0) === $uid && !$settled($x));
            } else {
                $current = $signers->get((int) $run->current_index);
                $myTurn = $open && $current
                    && (int) ($current['user_id'] ?? 0) === $uid
                    && ($current['status'] ?? 'Pending') !== 'Done';
            }

            $data = $n->data;
            $data['my_turn']         = (bool) $myTurn;
            $data['my_status']       = $mine['status'] ?? null;
            $data['run_status']      = $run->status;
            $data['signed_count']    = $signers->filter($settled)->count();
            $data['signers_total']   = $signers->count();
            $data['pending_role']    = $waiting['role_name'] ?? null;
            $data['pending_name']    = $waiting['name'] ?? null;
            $data['pending_user_id'] = isset($waiting['user_id']) ? (int) $waiting['user_id'] : null;
            $n->data = $data;
            return $n;
        });
    }

    public function unreadCount(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        return response()->json(['data' => UnreadNotifications::counts($user)]);
    }

    public function markRead(Request $request, string $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $n = $user->notifications()->where('id', $id)->first();
        if (!$n) abort(404);
        if (!$n->read_at) {
            $n->markAsRead();
            UnreadNotifications::forget($user);
        }

        return response()->json(['data' => $n]);
    }

    public function markAllRead(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        $user->unreadNotifications->markAsRead();
        UnreadNotifications::forget($user);

        return response()->json(['data' => ['marked' => true]]);
    }
}
