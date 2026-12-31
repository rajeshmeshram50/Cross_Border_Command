<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\SalesMeeting;
use App\Models\SalesReminder;
use Carbon\Carbon;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class SalesTodoController extends Controller
{
    private const LOCKED_MESSAGE = 'This meeting is Done or Cancelled and is locked. It cannot be edited or reopened.';

    /* Same window the meeting form offers (DAY_START / DAY_END in meetingModel.ts). */
    private const DAY_START = '07:00';
    private const DAY_END   = '21:00';
    private const EMAIL_PATTERN = '/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/';
    private const LINK_PATTERN  = '/^https?:\/\/\S+\.\S+$/';

    private const ATTACH_MAX_KB = 20 * 1024;
    private const ATTACH_MIMES  = 'png,jpg,jpeg,webp,pdf';

    public function listReminders(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $q = SalesReminder::query()
            ->with(['creator:id,name,email', 'reschedules.creator:id,name'])
            ->withCount('reschedules as times_rescheduled');

        $this->applyScope($q, $user, $request->query('scope', 'mine'));

        if ($status = $request->query('status')) {
            if (in_array($status, SalesReminder::STATUSES, true)) {
                $q->where('status', $status);
            }
        }
        /* Status as the list shows it: Upcoming / Due Today / Live / Overdue / Done. */
        if ($live = $request->query('live_status')) {
            $this->applyLiveStatusFilter($q, (string) $live);
        }
        /* Exact opportunity: only this opportunity's reminders (search below also matches subject and remark). */
        if (($opp = trim((string) $request->query('opp_id', ''))) !== '') {
            $q->where('opp_id', $opp);
        }
        if ($search = trim((string) $request->query('search', ''))) {
            $q->where(function ($w) use ($search) {
                $w->where('subject', 'ilike', "%{$search}%")
                  ->orWhere('opp_id', 'ilike', "%{$search}%")
                  ->orWhere('remark', 'ilike', "%{$search}%");
            });
        }

        $rows = $q->orderByDesc('set_date')->orderByDesc('id')->get();
        $this->withLeadNames($rows);
        return response()->json($rows);
    }

    public function storeReminder(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $data = $this->validateReminderPayload($request);
        $dueAt = $this->assertReminderInFuture($data['set_date'], $data['due_time'] ?? null);

        [$clientId, $branchId] = $this->resolveOwnership($user);
        $employeeId = $user->employee_id;

        \App\Support\SalesModuleAccess::authorize($user, 'can_add', \App\Support\SalesModuleAccess::WORKPLACE);

        $row = DB::transaction(function () use ($user, $data, $clientId, $branchId, $employeeId, $dueAt) {
            return SalesReminder::create([
                'client_id'           => $clientId,
                'branch_id'           => $branchId,
                'created_by_user_id'  => $user->id,
                'employee_id'         => $employeeId,
                'code'                => $this->nextReminderCode($clientId, $branchId),
                'opp_id'              => $data['opp_id'] ?? null,
                'opp_date'            => $data['opp_date'] ?? null,
                'subject'             => $data['subject'],
                'set_date'            => $data['set_date'],
                'due_time'            => $data['due_time'] ?? null,
                'due_at'              => $dueAt,
                'early_alert_minutes' => $data['early_alert_minutes'] ?? 0,
                'tat'                 => $data['tat'] ?? '24 Hours',
                'remark'              => $data['remark'] ?? null,
                'notes'               => $data['notes'] ?? null,
                'status'              => SalesReminder::STATUS_IN_PROGRESS,
            ]);
        });

        if ($request->hasFile('attachment')) {
            [$path, $orig] = $this->storeAttachment($request->file('attachment'), $clientId, 'reminder', $row->id);
            $row->update(['attachment_path' => $path, 'attachment_original_name' => $orig]);
        }

        $this->logTodoActivity($user, $row, 'remind', 'reminder', trim('Reminder set: ' . $row->subject
            . ' for ' . \Illuminate\Support\Carbon::parse($row->set_date)->format('d M Y') . ($row->due_time ? ' ' . substr((string) $row->due_time, 0, 5) : '')), "rem:{$row->id}:created");

        return response()->json($this->reminderResponse($row), 201);
    }

    public function updateReminder(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        \App\Support\SalesModuleAccess::authorize($user, 'can_edit', \App\Support\SalesModuleAccess::WORKPLACE);
        $row = $this->findReminderOrFail($user, $id);
        $this->assertReminderOpen($row);
        $data = $this->validateReminderPayload($request, $id);
        $before = $row->only(['set_date', 'due_time', 'early_alert_minutes']);

        $row->fill([
            'opp_id'   => $data['opp_id']   ?? $row->opp_id,
            'opp_date' => array_key_exists('opp_date', $data) ? $data['opp_date'] : $row->opp_date,
            'subject'  => $data['subject']  ?? $row->subject,
            'set_date' => $data['set_date'] ?? $row->set_date,
            'due_time' => array_key_exists('due_time', $data) ? $data['due_time'] : $row->due_time,
            'early_alert_minutes' => array_key_exists('early_alert_minutes', $data) ? $data['early_alert_minutes'] : $row->early_alert_minutes,
            'tat'      => $data['tat']      ?? $row->tat,
            'remark'   => array_key_exists('remark', $data) ? $data['remark'] : $row->remark,
            'notes'    => array_key_exists('notes', $data) ? $data['notes'] : $row->notes,
        ]);
        if (!$row->code) $row->code = $this->nextReminderCode($row->client_id, $row->branch_id);
        $row->edited_at = now();
        /* A new date, time or early alert is a reschedule: history row, alerts start again. */
        $scheduleChanged = $this->scheduleChanged($before, $row);
        if ($scheduleChanged) {
            $row->due_at = $this->assertReminderInFuture($row->set_date, $row->due_time);
        }

        if ($request->hasFile('attachment')) {
            $old = $row->attachment_path;
            [$path, $orig] = $this->storeAttachment($request->file('attachment'), $row->client_id, 'reminder', $row->id);
            $row->attachment_path = $path;
            $row->attachment_original_name = $orig;
            if ($old) Storage::disk('public')->delete($old);
        }

        DB::transaction(function () use ($row, $before, $scheduleChanged, $user, $request) {
            if ($scheduleChanged) {
                $this->recordReschedule($row, $before, $user->id, $request->input('reschedule_note'));
                $row->resetAlerts();
            }
            $row->save();
        });
        return response()->json($this->reminderResponse($row));
    }

    /** Reschedule (V3 "Reschedule"): new date, time and early alert, a note; alerts start again. */
    public function rescheduleReminder(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        \App\Support\SalesModuleAccess::authorize($user, 'can_edit', \App\Support\SalesModuleAccess::WORKPLACE);
        $row = $this->findReminderOrFail($user, $id);
        $this->assertReminderOpen($row);

        $data = $request->validate([
            'set_date'            => ['required', 'date'],
            'due_time'            => ['required', 'date_format:H:i'],
            'early_alert_minutes' => ['nullable', 'integer', Rule::in(SalesReminder::EARLY_ALERTS)],
            'note'                => ['nullable', 'string', 'max:300'],
        ]);
        $before = $row->only(['set_date', 'due_time', 'early_alert_minutes']);
        $row->fill([
            'set_date' => $data['set_date'],
            'due_time' => $data['due_time'],
            'early_alert_minutes' => array_key_exists('early_alert_minutes', $data) ? (int) $data['early_alert_minutes'] : $row->early_alert_minutes,
        ]);
        if (!$this->scheduleChanged($before, $row)) {
            throw ValidationException::withMessages(['set_date' => ['Pick a different date, time or early alert to reschedule.']]);
        }
        $row->due_at = $this->assertReminderInFuture($row->set_date, $row->due_time);
        $row->edited_at = now();

        DB::transaction(function () use ($row, $before, $user, $data) {
            $this->recordReschedule($row, $before, $user->id, $data['note'] ?? null);
            $row->resetAlerts();
            $row->save();
        });
        return response()->json($this->reminderResponse($row));
    }

    /** Mark as Done (V3): optional note; alerts stop and the bell row is marked read. Locked after. */
    public function markReminderDone(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        \App\Support\SalesModuleAccess::authorize($user, 'can_edit', \App\Support\SalesModuleAccess::WORKPLACE);
        $row = $this->findReminderOrFail($user, $id);
        $this->assertReminderOpen($row);
        $data = $request->validate(['note' => ['nullable', 'string', 'max:500']]);

        $this->completeReminder($row, $data['note'] ?? null);
        return response()->json($this->reminderResponse($row));
    }

    /** "Got it" on the alert popup: stops the repeat until the next phase (the due-time ring). */
    public function acknowledgeReminderAlert(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $row = $this->findReminderOrFail($user, $id);
        if (!$row->alert_read_at) {
            $row->markBellRead();
            $row->forceFill(['alert_read_at' => now()])->save();
        }
        return response()->json($this->reminderResponse($row));
    }

    public function setReminderStatus(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        \App\Support\SalesModuleAccess::authorize($user, 'can_edit', \App\Support\SalesModuleAccess::WORKPLACE);
        $row = $this->findReminderOrFail($user, $id);

        $data = $request->validate([
            'status' => ['required', Rule::in(SalesReminder::STATUSES)],
            'note'   => ['nullable', 'string', 'max:500'],
        ]);
        if ($data['status'] === $row->status) {
            return response()->json($this->reminderResponse($row));
        }
        /* Done is final (V3 locks a done reminder): no reopening. */
        $this->assertReminderOpen($row);
        $this->completeReminder($row, $data['note'] ?? null);
        return response()->json($this->reminderResponse($row));
    }

    public function destroyReminder(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        \App\Support\SalesModuleAccess::authorize($user, 'can_delete', \App\Support\SalesModuleAccess::WORKPLACE);
        $row = $this->findReminderOrFail($user, $id);
        $row->markBellRead();
        if ($row->attachment_path) {
            Storage::disk('public')->delete($row->attachment_path);
        }
        $row->delete();
        return response()->json(['message' => 'Reminder deleted', 'id' => $id]);
    }

    public function listMeetings(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        // Any grant on the module lets the user list it, even without add/edit/delete.
        if (!in_array(true, \App\Support\ClmMasterAccess::allowedActions($user, 'sales.productivity_tracker'), true)) {
            return response()->json(['status' => false, 'message' => 'You do not have permission to view meetings. Ask an administrator to grant it under Permissions.'], 403);
        }

        $q = SalesMeeting::query()
            ->with(['creator:id,name,email', 'canceller:id,name,email']);

        $this->applyMeetingScope($q, $user, $request->query('scope', 'mine'), $request->integer('branch_id') ?: null);

        if ($type = $request->query('type')) {
            if (in_array($type, SalesMeeting::TYPES, true)) {
                $q->where('type', $type);
            }
        }
        if ($status = $request->query('status')) {
            if (in_array($status, SalesMeeting::STATUSES, true)) {
                $q->where('status', $status);
            }
        }
        /* Exact opportunity: only this opportunity's meetings (search also matches it, as part of the text). */
        if (($opp = trim((string) $request->query('opp_id', ''))) !== '') {
            $q->where('opp_id', $opp);
        }
        if ($search = trim((string) $request->query('search', ''))) {
            // A typed % or _ is a character to find, not a wildcard.
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $q->where(function ($w) use ($like) {
                $w->where('customer', 'ilike', $like)
                  ->orWhere('opp_id', 'ilike', $like)
                  ->orWhere('code', 'ilike', $like)
                  ->orWhere('agenda', 'ilike', $like)
                  ->orWhere('person_name', 'ilike', $like)
                  ->orWhere('email', 'ilike', $like)
                  ->orWhere('venue', 'ilike', $like)
                  ->orWhere('platform', 'ilike', $like)
                  ->orWhere('contact', 'ilike', $like)
                  ->orWhere('link', 'ilike', $like)
                  // Date, times and status as the list shows them: 25-Mar-2027, 12:00 PM, Pending / Completed.
                  ->orWhereRaw("to_char(date, 'DD-Mon-YYYY') ilike ?", [$like])
                  ->orWhereRaw("to_char(start_time, 'HH12:MI AM') ilike ?", [$like])
                  ->orWhereRaw("to_char(end_time, 'HH12:MI AM') ilike ?", [$like])
                  ->orWhereRaw("(CASE status WHEN 'In Progress' THEN 'Pending' WHEN 'Done' THEN 'Completed' ELSE status END) ilike ?", [$like]);
            });
        }
        if ($request->filled('date_from')) {
            $q->whereDate('date', '>=', $request->validate(['date_from' => 'date'])['date_from']);
        }
        if ($request->filled('date_to')) {
            $q->whereDate('date', '<=', $request->validate(['date_to' => 'date'])['date_to']);
        }

        // Newest-added first, so a meeting just created is the top row whatever date it is for.
        // sort=date keeps latest meeting date first (the calendar's Up next reads the last pages for the soonest).
        if ($request->query('sort') === 'date') $q->orderByDesc('date');
        $q->orderByDesc('id');

        // Default page size is 10, capped at 200.
        $request->validate(['per_page' => 'nullable|integer', 'page' => 'nullable|integer|min:1']);
        $perPage = min(200, max(1, (int) $request->query('per_page', 10)));
        $total   = (clone $q)->reorder()->toBase()->count();
        $rows    = $q->forPage(max(1, (int) $request->query('page', 1)), $perPage)->get();
        $this->withManage($user, $rows);
        return response()->json([
            'status' => true,
            'data'   => $rows,
            'count'  => $rows->count(),
            'total'  => $total,
        ]);
    }

    public function nextMeetingCode(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $type = $request->query('type', SalesMeeting::TYPE_VIRTUAL);
        if (!in_array($type, SalesMeeting::TYPES, true)) {
            $type = SalesMeeting::TYPE_VIRTUAL;
        }

        [$clientId, $branchId] = $this->resolveOwnership($user);
        return response()->json([
            'status' => true,
            'data'   => ['code' => $this->peekNextCode($type, $clientId, $branchId)],
        ]);
    }

    /** The dropdown lists the meeting form and the status popups offer; the same lists the validation accepts. */
    public function meetingOptions(Request $request)
    {
        if (!$request->user()) abort(401);

        return response()->json([
            'status' => true,
            'data'   => [
                'platforms'        => SalesMeeting::PLATFORMS,
                'meeting_types'    => SalesMeeting::MEETING_TYPES,
                'cancel_reasons'   => SalesMeeting::CANCEL_REASONS,
                'postpone_reasons' => SalesMeeting::POSTPONE_REASONS,
            ],
        ]);
    }

    public function storeMeeting(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'sales.productivity_tracker', 'add')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $data = $this->validateMeetingPayload($request);
        if (($data['status'] ?? SalesMeeting::STATUS_IN_PROGRESS) !== SalesMeeting::STATUS_IN_PROGRESS) {
            throw ValidationException::withMessages(['status' => ['A new meeting starts as In Progress. Use the status action to change it.']]);
        }
        $saveBranch = \App\Support\ClmMasterAccess::saveBranchId($request, $user);

        return DB::transaction(function () use ($user, $data, $saveBranch) {
            [$clientId] = $this->resolveOwnership($user);
            $branchId = $saveBranch;
            $employeeId = $user->employee_id;

            $this->assertStartNotPast($data['date'], $data['start_time']);
            $this->assertNoScheduleConflict($data, $clientId, $branchId);

            $code = $this->allocateMeetingCode($data['type'], $clientId, $branchId);
            $isVirtual = $data['type'] === SalesMeeting::TYPE_VIRTUAL;

            $row = SalesMeeting::create([
                'client_id'          => $clientId,
                'branch_id'          => $branchId,
                'created_by_user_id' => $user->id,
                'employee_id'        => $employeeId,
                'code'               => $code,
                'opp_id'             => $data['opp_id'] ?? null,
                'customer'           => $data['customer'],
                'person_name'        => $data['person_name'] ?? null,
                'opp_date'           => $data['opp_date'] ?? null,
                'email'              => $data['email'] ?? null,
                'contact'            => $data['contact'] ?? null,
                'platform'           => $data['platform'] ?? null,
                'date'               => $data['date'],
                'start_time'         => $data['start_time'] ?? null,
                'end_time'           => $data['end_time'] ?? null,
                'link'               => $isVirtual ? ($data['link'] ?? null) : null,
                'venue'              => $isVirtual ? null : ($data['venue'] ?? null),
                'agenda'             => $data['agenda'] ?? null,
                'status'             => $data['status'] ?? SalesMeeting::STATUS_IN_PROGRESS,
                'type'               => $data['type'],
            ]);

            $row->refresh()->load('creator:id,name,email');
            $this->withManage($user, [$row]);
            $with = $row->person_name ?: $row->customer;
            $this->logTodoActivity($user, $row, 'meet', 'meeting', trim(ucfirst((string) $row->type) . ' meeting'
                . ($with ? " with {$with}" : '') . ($row->agenda ? ": {$row->agenda}" : '')), "meet:{$row->id}:created");
            return response()->json(['status' => true, 'data' => $row], 201);
        });
    }

    public function updateMeeting(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);
        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'sales.productivity_tracker', 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }

        $row = $this->findMeetingOrFail($user, $id);
        if ($this->isMeetingLocked($row)) {
            throw ValidationException::withMessages([
                'status' => [self::LOCKED_MESSAGE],
            ]);
        }
        if ($request->filled('status') && $request->input('status') !== $row->status) {
            throw ValidationException::withMessages(['status' => ['Use the status action to change a meeting\'s status.']]);
        }
        $data = $this->validateMeetingPayload($request, $id);

        // The code is issued once and kept when the type changes; the prefix is only the type at creation.
        if (isset($data['type'])) $row->type = $data['type'];

        foreach (['opp_id','customer','person_name','opp_date','email','contact','platform','start_time','end_time','link','venue','agenda'] as $f) {
            if (array_key_exists($f, $data)) $row->{$f} = $data[$f];
        }
        if (isset($data['date'])) $row->date = $data['date'];
        // A virtual meeting has no venue and a physical one has no link, so a type switch drops the old one.
        if ($row->type === SalesMeeting::TYPE_VIRTUAL) $row->venue = null;
        else                                           $row->link = null;

        $dateStr = $row->date instanceof \Carbon\Carbon ? $row->date->toDateString() : (string) $row->date;
        if ($row->isDirty(['date', 'start_time'])) {
            $this->assertStartNotPast($dateStr, (string) $row->start_time);
        }

        $this->assertNoScheduleConflict([
            'opp_id'     => $row->opp_id,
            'type'       => $row->type,
            'venue'      => $row->venue,
            'email'      => $row->email,
            'contact'    => $row->contact,
            'date'       => $dateStr,
            'start_time' => $row->start_time,
            'end_time'   => $row->end_time,
        ], $row->client_id, $row->branch_id, $row->id);

        $row->save();

        $row->load('creator:id,name,email');
        return $this->meetingResponse($row);
    }

    public function setMeetingStatus(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'sales.productivity_tracker', 'edit')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $row = $this->findMeetingOrFail($user, $id);
        $data = $request->validate([
            'status'         => ['required', Rule::in(SalesMeeting::STATUSES)],
            'outcome'        => ['nullable', 'string', 'max:1000'],
            'reason'         => ['nullable', 'string', 'max:100'],
            'note'           => ['nullable', 'string', 'max:500'],
            'new_date'       => ['nullable', 'date'],
            'new_start_time' => ['nullable', 'date_format:H:i'],
            'new_end_time'   => ['nullable', 'date_format:H:i'],
        ]);

        $target = $data['status'];
        if ($target === SalesMeeting::STATUS_IN_PROGRESS && $this->isMeetingLocked($row)) {
            throw ValidationException::withMessages(['status' => [self::LOCKED_MESSAGE]]);
        }
        if ($target === SalesMeeting::STATUS_IN_PROGRESS) {
            $row->update([
                'status'        => $target,
                'done_at'       => null,
                'cancel_reason' => null,
                'cancel_note'   => null,
                'cancelled_at'  => null,
                'cancelled_by'  => null,
                'cancelled_by_user_id' => null,
            ]);
            return $this->meetingResponse($row);
        }

        if ($this->isMeetingLocked($row)) {
            throw ValidationException::withMessages([
                'status' => [self::LOCKED_MESSAGE],
            ]);
        }

        if ($target === SalesMeeting::STATUS_DONE) {
            $start = Carbon::parse($row->date->toDateString() . ' ' . $row->start_time, 'Asia/Kolkata');
            if (now('Asia/Kolkata')->lt($start)) {
                throw ValidationException::withMessages(['status' => ['A meeting can be marked Done only after its scheduled time (' . $start->format('d M Y, H:i') . ' IST).']]);
            }
            $row->fill([
                'status'  => $target,
                'outcome' => trim((string) ($data['outcome'] ?? '')) ?: null,
                'done_at' => now(),
            ]);
        } elseif ($target === SalesMeeting::STATUS_CANCELLED) {
            $this->assertReasonAllowed($data['reason'] ?? '', SalesMeeting::CANCEL_REASONS, $data['note'] ?? null);
            $row->fill([
                'status'        => $target,
                'cancel_reason' => $data['reason'],
                'cancel_note'   => trim((string) ($data['note'] ?? '')) ?: null,
                'cancelled_at'  => now(),
                'cancelled_by'  => $user->name,
                'cancelled_by_user_id' => $user->id,
            ]);
        } else {
            $this->postponeMeeting($row, $data, $user);
        }

        $row->save();

        if ($target === SalesMeeting::STATUS_DONE) {
            // Time in the key: a reopened meeting completed again is a new event (the import uses the same key).
            $this->logTodoActivity($user, $row, 'meetdone', 'meeting', 'Meeting completed' . ($row->outcome ? ": {$row->outcome}" : ''),
                "meet:{$row->id}:done:" . \App\Support\SalesActivity::ts($row->done_at));
        } elseif ($target === SalesMeeting::STATUS_CANCELLED) {
            $this->logTodoActivity($user, $row, 'meetcx', 'meeting', 'Meeting cancelled. Reason: ' . $row->cancel_reason . ($row->cancel_note ? " ({$row->cancel_note})" : ''),
                "meet:{$row->id}:cancelled:" . \App\Support\SalesActivity::ts($row->cancelled_at));
        } else {
            $h = collect($row->history ?? [])->last() ?: [];
            $this->logTodoActivity($user, $row, 'meetpp', 'meeting', trim('Postponed from ' . ($h['from_date'] ?? '') . ' ' . ($h['from_start'] ?? '')
                . ' to ' . ($h['to_date'] ?? '') . ' ' . ($h['to_start'] ?? '') . (!empty($h['reason']) ? ". Reason: {$h['reason']}" : '') . (!empty($h['note']) ? " ({$h['note']})" : '')),
                'meet:' . $row->id . ':pp:' . max(0, count($row->history ?? []) - 1));
        }

        return $this->meetingResponse($row);
    }

    /** Activity Logs: a reminder / meeting event, on its opportunity when opp_id names one. */
    private function logTodoActivity($user, $row, string $action, string $type, string $detail, ?string $sourceKey = null): void
    {
        $lead = \App\Support\SalesActivity::leadForCode((int) $row->client_id, $row->opp_id);
        \App\Support\SalesActivity::log($user, $action, ($lead
            ? ['lead' => $lead, 'detail' => $detail]
            : ['client_id' => $row->client_id, 'branch_id' => $row->branch_id, 'record_type' => $type, 'record_id' => $row->id,
               'record_code' => $row->code, 'record_name' => $row->customer ?? null, 'detail' => $detail])
            + ['source_key' => $sourceKey]);
    }

    private function postponeMeeting(SalesMeeting $row, array $data, $user): void
    {
        $this->assertReasonAllowed($data['reason'] ?? '', SalesMeeting::POSTPONE_REASONS, $data['note'] ?? null);

        if (empty($data['new_date']) || empty($data['new_start_time']) || empty($data['new_end_time'])) {
            throw ValidationException::withMessages([
                'new_date' => ['Pick the new date and time for this meeting.'],
            ]);
        }

        $newDate  = Carbon::parse($data['new_date'])->toDateString();
        // Every wall-clock time here is IST; the app timezone is UTC, so the zone is passed explicitly.
        $newStart = Carbon::parse($newDate . ' ' . $data['new_start_time'], 'Asia/Kolkata');
        $newEnd   = Carbon::parse($newDate . ' ' . $data['new_end_time'], 'Asia/Kolkata');

        $this->assertInDayWindow($data['new_start_time'], 'new_start_time');
        $this->assertInDayWindow($data['new_end_time'], 'new_end_time');
        $this->assertStartNotPast($newDate, $data['new_start_time'], 'new_start_time');
        if ($newEnd->lte($newStart)) {
            throw ValidationException::withMessages(['new_end_time' => ['End Time must be greater than Start Time.']]);
        }

        $currentStart = Carbon::parse($row->date->toDateString() . ' ' . $row->start_time, 'Asia/Kolkata');
        if ($newStart->lte($currentStart)) {
            throw ValidationException::withMessages(['new_start_time' => ['The new slot must be later than the current schedule.']]);
        }

        $this->assertNoScheduleConflict([
            'opp_id'     => $row->opp_id,
            'type'       => $row->type,
            'venue'      => $row->venue,
            'email'      => $row->email,
            'contact'    => $row->contact,
            'date'       => $newDate,
            'start_time' => $data['new_start_time'],
            'end_time'   => $data['new_end_time'],
        ], $row->client_id, $row->branch_id, $row->id, 'new_start_time', 'new_start_time');

        $history = $row->history ?? [];
        $history[] = [
            'from_date'  => $row->date->toDateString(),
            'from_start' => substr((string) $row->start_time, 0, 5),
            'from_end'   => substr((string) $row->end_time, 0, 5),
            'to_date'    => $newDate,
            'to_start'   => $data['new_start_time'],
            'to_end'     => $data['new_end_time'],
            'reason'     => $data['reason'],
            'note'       => trim((string) ($data['note'] ?? '')) ?: null,
            'at'         => now()->toIso8601String(),
            'by'         => $user->name,
        ];

        $row->fill([
            'status'          => SalesMeeting::STATUS_POSTPONED,
            'date'            => $newDate,
            'start_time'      => $data['new_start_time'],
            'end_time'        => $data['new_end_time'],
            'postponed_count' => (int) $row->postponed_count + 1,
            'history'         => $history,
        ]);
    }

    private function isMeetingLocked(SalesMeeting $row): bool
    {
        return in_array($row->status, [SalesMeeting::STATUS_DONE, SalesMeeting::STATUS_CANCELLED], true);
    }

    private function assertReasonAllowed(string $reason, array $allowed, ?string $note): void
    {
        if (!in_array($reason, $allowed, true)) {
            throw ValidationException::withMessages(['reason' => ['Select a valid reason.']]);
        }
        if ($reason === 'Other' && trim((string) $note) === '') {
            throw ValidationException::withMessages(['note' => ['Remarks are required when the reason is Other.']]);
        }
    }

    private function meetingResponse(SalesMeeting $row)
    {
        $row->load(['creator:id,name,email', 'canceller:id,name,email']);
        if ($user = request()->user()) $this->withManage($user, [$row]);
        return response()->json(['status' => true, 'data' => $row]);
    }

    public function destroyMeeting(Request $request, int $id)
    {
        $user = $request->user();
        if (!$user) abort(401);

        if ($msg = \App\Support\ClmMasterAccess::accessDenial($user, 'sales.productivity_tracker', 'delete')) {
            return response()->json(['status' => false, 'message' => $msg], 403);
        }
        $row = $this->findMeetingOrFail($user, $id);
        if (in_array($row->status, [SalesMeeting::STATUS_DONE, SalesMeeting::STATUS_CANCELLED], true)) {
            return response()->json(['status' => false, 'message' => 'A Done or Cancelled meeting cannot be deleted. It is kept as a record.'], 422);
        }
        $row->delete();
        return response()->json(['status' => true, 'message' => 'Meeting deleted', 'data' => ['id' => $id]]);
    }

    private function safeTextRule(int $min, int $max): \Closure
    {
        return function (string $attribute, $value, $fail) use ($min, $max) {
            $v = trim((string) $value);
            if ($v === '') { return; }
            $label = ucfirst(str_replace('_', ' ', $attribute));
            // Letters include accents (José, Müller); marks cover combining accents.
            if (!preg_match('/^[\p{L}\p{M}\p{N} ,.\'\-&()\/:]+$/u', $v)) { $fail("Special characters are not allowed in $label."); return; }
            if (!preg_match('/\p{L}/u', $v)) { $fail("$label must contain letters."); return; }
            if (mb_strlen($v) < $min) { $fail("$label must be at least $min characters."); return; }
            if (mb_strlen($v) > $max) { $fail("$label cannot exceed $max characters."); return; }
        };
    }

    private function validateReminderPayload(Request $request, ?int $editingId = null): array
    {
        return $request->validate([
            'opp_id'     => 'nullable|string|max:60',
            'opp_date'   => 'nullable|date',
            'subject'    => ['required','string', $this->safeTextRule(3, 120)],
            'set_date'   => ['required','date'],
            'due_time'   => ['nullable','date_format:H:i'],
            'early_alert_minutes' => ['nullable','integer', Rule::in(SalesReminder::EARLY_ALERTS)],
            'tat'        => 'nullable|string|max:60',
            'remark'     => 'nullable|string|max:2000',
            'notes'      => 'nullable|string|max:500',
            'reschedule_note' => 'nullable|string|max:300',
            'attachment' => 'nullable|file|max:' . self::ATTACH_MAX_KB . '|mimes:' . self::ATTACH_MIMES,
        ], [
            'notes.max'   => 'Notes cannot exceed 500 characters.',
            'early_alert_minutes.in' => 'Early alert must be one of: none, 5, 10, 15, 30, 60, 120 minutes or 1 day.',
        ]);
    }

    /** Date + time (IST) must be later than now; returns the due instant. */
    private function assertReminderInFuture($date, ?string $time): Carbon
    {
        $dueAt = SalesReminder::dueAtFor($date, $time);
        if ($dueAt->lte(now())) {
            throw ValidationException::withMessages(['due_time' => ['Reminder date and time must be later than now.']]);
        }
        return $dueAt;
    }

    private function assertReminderOpen(SalesReminder $row): void
    {
        if ($row->status === SalesReminder::STATUS_DONE) {
            throw new HttpResponseException(response()->json([
                'message' => 'This reminder is Done and locked. It cannot be edited, rescheduled or reopened.',
            ], 422));
        }
    }

    private function scheduleChanged(array $before, SalesReminder $row): bool
    {
        $d = fn ($v) => $v ? substr($v instanceof \DateTimeInterface ? $v->format('Y-m-d') : (string) $v, 0, 10) : null;
        $t = fn ($v) => $v ? substr((string) $v, 0, 5) : null;
        return $d($before['set_date']) !== $d($row->set_date)
            || $t($before['due_time']) !== $t($row->due_time)
            || (int) $before['early_alert_minutes'] !== (int) $row->early_alert_minutes;
    }

    private function recordReschedule(SalesReminder $row, array $before, int $userId, ?string $note): void
    {
        \App\Models\SalesReminderReschedule::create([
            'sales_reminder_id' => $row->id,
            'from_date'         => $before['set_date'],
            'from_time'         => $before['due_time'] ?: SalesReminder::DEFAULT_TIME,
            'from_early_alert'  => $before['early_alert_minutes'],
            'to_date'           => $row->set_date,
            'to_time'           => $row->due_time ?: SalesReminder::DEFAULT_TIME,
            'to_early_alert'    => $row->early_alert_minutes,
            'note'              => $note !== null ? trim($note) : null,
            'created_by'        => $userId,
        ]);
    }

    private function completeReminder(SalesReminder $row, ?string $note): void
    {
        $row->markBellRead();
        $row->forceFill([
            'status'        => SalesReminder::STATUS_DONE,
            'done_at'       => now(),
            'done_note'     => $note !== null ? trim($note) : null,
            'alert_read_at' => $row->alert_read_at ?? now(),
        ])->save();
    }

    private function reminderResponse(SalesReminder $row): SalesReminder
    {
        $row->load(['creator:id,name,email', 'reschedules.creator:id,name'])
            ->loadCount('reschedules as times_rescheduled');
        $this->withLeadNames(collect([$row]));
        return $row;
    }

    /**
     * The opportunity each reminder is for (opp_id = the lead's opp_code). Codes are numbered per
     * branch, so the lead of the reminder's branch wins; otherwise the code must be unique in the company:
     * lead {id, opp_code, customer_name, lead_name, sender_company} and display_name — the mapped
     * customer, else the sender's company, else the sender's name. Null when there is no such lead.
     */
    private function withLeadNames($rows): void
    {
        $codes = $rows->pluck('opp_id')->filter()->unique()->values();
        $leads = $codes->isEmpty() ? collect() : \App\Models\Lead::query()
            ->whereIn('opp_code', $codes)
            ->whereIn('client_id', $rows->pluck('client_id')->filter()->unique()->values())
            ->with(['customer' => fn ($r) => $r->select('id', 'company_name')->withTrashed()])
            ->get(['id', 'client_id', 'branch_id', 'opp_code', 'customer_id', 'sender_name', 'sender_company'])
            ->groupBy(fn ($l) => $l->client_id . '|' . $l->opp_code);

        foreach ($rows as $r) {
            $same = $r->opp_id ? $leads->get($r->client_id . '|' . $r->opp_id, collect()) : collect();
            $l = $same->firstWhere('branch_id', $r->branch_id) ?? ($same->count() === 1 ? $same->first() : null);
            $customer = $l?->customer?->company_name;
            $r->setAttribute('lead', $l ? [
                'id'             => $l->id,
                'opp_code'       => $l->opp_code,
                'customer_name'  => $customer,
                'lead_name'      => $l->sender_name,
                'sender_company' => $l->sender_company,
            ] : null);
            $r->setAttribute('display_name', $l ? ($customer ?: ($l->sender_company ?: $l->sender_name)) : null);
        }
    }

    /** The list status in SQL, matching SalesReminder::getLiveStatusAttribute. */
    private function applyLiveStatusFilter($q, string $live): void
    {
        $open = fn ($w) => $w->where('status', SalesReminder::STATUS_IN_PROGRESS);
        $start = "due_at - (COALESCE(early_alert_minutes, 0) * interval '1 minute')";
        $todayEnd = now(SalesReminder::TZ)->endOfDay()->utc();
        match ($live) {
            SalesReminder::LIVE_DONE      => $q->where('status', SalesReminder::STATUS_DONE),
            SalesReminder::LIVE_OVERDUE   => $open($q->where('due_at', '<=', now())),
            SalesReminder::LIVE_LIVE      => $open($q->where('due_at', '>', now())->whereRaw("$start <= ?", [now()])),
            SalesReminder::LIVE_DUE_TODAY => $open($q->where('due_at', '>', now())->where('due_at', '<=', $todayEnd)->whereRaw("$start > ?", [now()])),
            SalesReminder::LIVE_UPCOMING  => $open($q->where(fn ($w) => $w->whereNull('due_at')
                                                ->orWhere(fn ($x) => $x->where('due_at', '>', $todayEnd)->whereRaw("$start > ?", [now()])))),
            default => null,
        };
    }

    private function validateMeetingPayload(Request $request, ?int $editingId = null): array
    {
        return $request->validate([
            'type'       => ['required', Rule::in(SalesMeeting::TYPES)],
            'opp_id'     => 'nullable|string|max:60',
            'customer'   => ['required','string','max:255', $this->safeTextRule(3, 255)],
            'person_name' => ['nullable','string','max:255', $this->safeTextRule(3, 255)],
            'opp_date'   => ['nullable','date_format:Y-m-d'],
            'email'      => ['required','string','max:191', $this->patternRule(self::EMAIL_PATTERN, 'Enter a valid email address.')],
            'contact'    => ['required','string','max:50','regex:/^\+?[\d\s\-]{10,20}$/',
                              function (string $attribute, $value, $fail) {
                                  $digits = preg_replace('/\D/', '', (string) $value);
                                  if (strlen($digits) < 10) $fail('Contact number must be at least 10 digits.');
                                  if (strlen($digits) > 15) $fail('Contact number cannot exceed 15 digits.');
                              }],
            'platform'   => ['required', Rule::in($request->input('type') === SalesMeeting::TYPE_PHYSICAL ? SalesMeeting::MEETING_TYPES : SalesMeeting::PLATFORMS)],
            'date'       => ['required','date', function (string $attribute, $value, $fail) use ($editingId) {
                // An edit may keep its existing past date; any other date must be today or later.
                $day = Carbon::parse($value)->toDateString();
                if ($editingId && SalesMeeting::whereKey($editingId)->value('date')?->toDateString() === $day) return;
                if ($day < now('Asia/Kolkata')->toDateString()) $fail('The meeting date cannot be in the past.');
            }],
            'start_time' => ['required','date_format:H:i', $this->dayWindowRule()],
            'end_time'   => ['required','date_format:H:i','after:start_time', $this->dayWindowRule()],
            'link'       => ['nullable','string','max:2048','required_if:type,virtual','url:http,https', $this->patternRule(self::LINK_PATTERN, 'Enter a valid link starting with http:// or https://.')],
            'venue'      => ['nullable','string','max:1000','required_if:type,physical',
                              function (string $attribute, $value, $fail) use ($request) {
                                  if ($request->input('type') === 'physical') {
                                      $closure = $this->safeTextRule(3, 1000);
                                      $closure($attribute, $value, $fail);
                                  }
                              }],
            'agenda'     => ['required','string','min:2','max:1000','regex:/^[^<>]*$/'],
            'status'     => ['nullable', Rule::in(SalesMeeting::STATUSES)],
        ], [
            'end_time.after' => 'End Time must be greater than Start Time.',
        ]);
    }

    private function assertNoScheduleConflict(array $data, $clientId, $branchId, ?int $ignoreId = null, string $venueField = 'venue', string $timeField = 'start_time'): void
    {
        $type  = $data['type'] ?? null;
        $venue = trim((string) ($data['venue'] ?? ''));
        if ($type === 'physical' && $venue !== ''
            && !empty($data['date']) && !empty($data['start_time']) && !empty($data['end_time'])) {
            $venueConflict = SalesMeeting::query()
                ->where('client_id', $clientId)
                ->when(
                    $branchId === null,
                    fn ($q) => $q->whereNull('branch_id'),
                    fn ($q) => $q->where('branch_id', $branchId),
                )
                ->where('type', 'physical')
                ->whereDate('date', $data['date'])
                ->whereRaw('LOWER(TRIM(venue)) = ?', [strtolower($venue)])
                ->where('status', '!=', SalesMeeting::STATUS_CANCELLED)
                ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
                ->where('start_time', '<', $data['end_time'])
                ->where('end_time', '>', $data['start_time'])
                ->exists();

            if ($venueConflict) {
                throw new HttpResponseException(response()->json([
                    'message' => 'Time and venue conflict identified',
                    'errors'  => [$venueField => ['Time and venue conflict identified']],
                ], 422));
            }
        }

        if (!empty($data['date']) && !empty($data['start_time']) && !empty($data['end_time'])) {
            $this->assertPersonFree($data, $clientId, $branchId, $ignoreId, $timeField);
        }

        $oppId = $data['opp_id'] ?? null;
        if (!$oppId || empty($data['date']) || empty($data['start_time']) || empty($data['end_time'])) {
            return;
        }

        $conflict = SalesMeeting::query()
            ->where('client_id', $clientId)
            ->when(
                $branchId === null,
                fn ($q) => $q->whereNull('branch_id'),
                fn ($q) => $q->where('branch_id', $branchId),
            )
            ->whereDate('date', $data['date'])
            ->where('opp_id', $oppId)
            ->where('status', '!=', SalesMeeting::STATUS_CANCELLED)
            ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->where('start_time', '<', $data['end_time'])
            ->where('end_time', '>', $data['start_time'])
            ->exists();

        if ($conflict) {
            throw new HttpResponseException(response()->json([
                'message' => 'Time Conflict: A meeting is already scheduled for this time slot.',
                'errors'  => [$timeField => ['Time Conflict: A meeting is already scheduled for this time slot.']],
            ], 422));
        }
    }

    /* A person is the email or phone on the meeting; two live meetings may not overlap for the same one. */
    private function assertPersonFree(array $data, $clientId, $branchId, ?int $ignoreId, string $timeField): void
    {
        $email  = strtolower(trim((string) ($data['email'] ?? '')));
        $digits = preg_replace('/\D/', '', (string) ($data['contact'] ?? ''));
        if ($email === '' && $digits === '') return;

        $overlaps = SalesMeeting::query()
            ->where('client_id', $clientId)
            ->when(
                $branchId === null,
                fn ($q) => $q->whereNull('branch_id'),
                fn ($q) => $q->where('branch_id', $branchId),
            )
            ->whereDate('date', $data['date'])
            ->where('status', '!=', SalesMeeting::STATUS_CANCELLED)
            ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
            ->where('start_time', '<', $data['end_time'])
            ->where('end_time', '>', $data['start_time'])
            ->get(['email', 'contact']);

        $taken = $overlaps->contains(fn ($m) =>
            ($email !== '' && strtolower(trim((string) $m->email)) === $email)
            || ($digits !== '' && preg_replace('/\D/', '', (string) $m->contact) === $digits));

        if ($taken) {
            $msg = 'This person already has a meeting at this time.';
            throw new HttpResponseException(response()->json([
                'message' => $msg,
                'errors'  => [$timeField => [$msg]],
            ], 422));
        }
    }

    /* Refuses a start time that is already behind the clock (IST), for a meeting on that date. */
    private function assertStartNotPast(string $date, string $startTime, string $field = 'start_time'): void
    {
        if (Carbon::parse($date . ' ' . $startTime, 'Asia/Kolkata')->lt(now('Asia/Kolkata'))) {
            throw ValidationException::withMessages([$field => ['This start time has already passed.']]);
        }
    }

    private function assertInDayWindow(string $time, string $field): void
    {
        if ($time < self::DAY_START || $time > self::DAY_END) {
            throw ValidationException::withMessages([$field => ['Meeting times must be between ' . self::DAY_START . ' and ' . self::DAY_END . '.']]);
        }
    }

    /* A closure, not 'regex:', because a comma in the pattern would split a string rule. */
    private function patternRule(string $pattern, string $message): \Closure
    {
        return function (string $attribute, $value, $fail) use ($pattern, $message) {
            if (!preg_match($pattern, (string) $value)) $fail($message);
        };
    }

    /* Used on the time fields in validateMeetingPayload; the format rule runs first, so the value is HH:mm. */
    private function dayWindowRule(): \Closure
    {
        return function (string $attribute, $value, $fail) {
            if (!preg_match('/^\d{2}:\d{2}$/', (string) $value)) return;
            if ($value < self::DAY_START || $value > self::DAY_END) {
                $fail('Meeting times must be between ' . self::DAY_START . ' and ' . self::DAY_END . '.');
            }
        };
    }

    private function resolveOwnership($user): array
    {
        if ($user->user_type === 'super_admin') {
            return [null, null];
        }
        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            return [$user->client_id, null];
        }
        if (in_array($user->user_type, ['branch_user', 'employee'], true)) {
            return [$user->client_id, $user->branch_id];
        }
        return [null, null];
    }

    /**
     * Meetings never cross a client. Branch users and employees also stay inside their branch.
     * Client admins may narrow to one branch with branch_id. Null-client rows are super-admin only.
     */
    private function applyMeetingScope($q, $user, string $scope, ?int $branchFilter = null): void
    {
        if ($user->user_type !== 'super_admin') {
            if (!$user->client_id) {
                $q->whereRaw('1 = 0');
                return;
            }
            $q->where('client_id', $user->client_id);

            if (in_array($user->user_type, ['branch_user', 'employee'], true)) {
                // Their branch, plus the meetings of anyone reporting to them (HOD, team lead, executive) wherever
                // that person sits.
                $reports = $this->reportUserIds($user);
                if (!$user->branch_id && !$reports) {
                    $q->whereRaw('1 = 0');
                    return;
                }
                $q->where(function ($w) use ($user, $reports) {
                    if ($user->branch_id) $w->where('branch_id', $user->branch_id);
                    if ($reports) $w->orWhereIn('created_by_user_id', $reports);
                });
            } elseif ($branchFilter) {
                $q->where('branch_id', $branchFilter);
            }
        } elseif ($branchFilter) {
            $q->where('branch_id', $branchFilter);
        }

        $scope = $scope === 'all' ? 'all' : 'mine';
        // "all" lists every row in the caller's scope; a branch user's scope is their own branch.
        if ($scope === 'all') {
            return;
        }
        $q->where('created_by_user_id', $user->id);
    }

    private function applyScope($q, $user, string $scope): void
    {
        $scope = $scope === 'all' ? 'all' : 'mine';

        if ($user->user_type !== 'super_admin') {
            if ($user->client_id) {
                $q->where(function ($w) use ($user) {
                    $w->whereNull('client_id')->orWhere('client_id', $user->client_id);
                });
            }
            if ($user->user_type === 'branch_user') {
                $q->where(function ($w) use ($user) {
                    $w->whereNull('branch_id')->orWhere('branch_id', $user->branch_id);
                });
            }
        }

        if ($scope === 'all') {
            $allowedAll = in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true);
            if ($allowedAll) return;
        }

        $q->where('created_by_user_id', $user->id);
    }

    private function findReminderOrFail($user, int $id): SalesReminder
    {
        $q = SalesReminder::query();
        $this->applyScope($q, $user, 'all');
        $row = $q->whereKey($id)->first();
        if (!$row) abort(404, 'Reminder not found.');
        $canTouchAnyone = in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true);
        if (!$canTouchAnyone && (int) $row->created_by_user_id !== (int) $user->id) {
            abort(403, 'You cannot modify another user\'s reminder.');
        }
        return $row;
    }

    private function findMeetingOrFail($user, int $id): SalesMeeting
    {
        $q = SalesMeeting::query();
        $this->applyMeetingScope($q, $user, 'all');
        $row = $q->whereKey($id)->first();
        if (!$row) abort(404, 'Meeting not found.');
        if (!$this->canManageMeeting($user, $row)) {
            abort(403, 'You cannot modify another user\'s meeting.');
        }
        return $row;
    }

    /**
     * Who may view, edit, complete, postpone, cancel or delete a meeting (on top of the module grant):
     * its creator; anyone above the creator in the reporting chain, at any level (HOD, team lead, executive);
     * the branch user, for the meetings of their branch; client admins and super admins, for all of their scope.
     */
    private function canManageMeeting($user, SalesMeeting $row): bool
    {
        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) return true;
        $owner = (int) $row->created_by_user_id;
        if ($owner === (int) $user->id) return true;
        if ($user->user_type === 'branch_user' && $user->branch_id && (int) $row->branch_id === (int) $user->branch_id) return true;
        return in_array($owner, $this->reportUserIds($user), true);
    }

    /** Marks each meeting with can_manage, so the page freezes the actions the server would refuse. */
    private function withManage($user, iterable $rows): void
    {
        foreach ($rows as $row) $row->setAttribute('can_manage', $this->canManageMeeting($user, $row));
    }

    /** @var array<int, int[]> users reporting to a user, per request */
    private array $reportIds = [];

    /**
     * Users who report to this user, directly or further down the chain (employees.reporting_manager_id /
     * reporting_manager_user_id), within the user's client. Same walk as PermissionController::subordinateUserIds,
     * without its active / employee-only filter: a manager keeps access to the meetings of someone who has left.
     */
    private function reportUserIds($user): array
    {
        $uid = (int) $user->id;
        if (isset($this->reportIds[$uid])) return $this->reportIds[$uid];
        if (!$user->client_id) return $this->reportIds[$uid] = [];

        $empId = $user->employee_id;
        $seed = $empId ? '(e.reporting_manager_id = ? OR e.reporting_manager_user_id = ?)' : 'e.reporting_manager_user_id = ?';
        $seedBindings = $empId ? [$empId, $uid] : [$uid];
        $rows = DB::select(
            "WITH RECURSIVE tree(id, lvl) AS (
                SELECT e.id, 0 FROM employees e
                 WHERE e.client_id = ? AND e.deleted_at IS NULL AND {$seed}
                UNION
                SELECT e.id, t.lvl + 1 FROM employees e
                  JOIN tree t ON e.reporting_manager_id = t.id
                 WHERE t.lvl < 19 AND e.client_id = ? AND e.deleted_at IS NULL
            )
            SELECT DISTINCT e.user_id AS id FROM employees e
             WHERE e.id IN (SELECT id FROM tree) AND e.user_id IS NOT NULL AND e.user_id <> ?",
            [$user->client_id, ...$seedBindings, $user->client_id, $uid]
        );
        return $this->reportIds[$uid] = array_map(fn ($r) => (int) $r->id, $rows);
    }

    /** REM-001, REM-002 ... per client and branch; the client row lock keeps two saves from taking one number. */
    private function nextReminderCode(?int $clientId, ?int $branchId): string
    {
        if ($clientId) DB::table('clients')->where('id', $clientId)->lockForUpdate()->first();
        $q = SalesReminder::withTrashed()->where('code', 'like', 'REM-%');
        if ($clientId !== null) $q->where('client_id', $clientId); else $q->whereNull('client_id');
        if ($branchId !== null) $q->where('branch_id', $branchId); else $q->whereNull('branch_id');
        $max = (int) $q->selectRaw("MAX(CAST(NULLIF(REGEXP_REPLACE(code, '\\D', '', 'g'), '') AS INTEGER)) AS n")->value('n');
        return 'REM-' . str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    private function allocateMeetingCode(string $type, ?int $clientId, ?int $branchId): string
    {
        $prefix = $type === SalesMeeting::TYPE_PHYSICAL ? 'PM-' : 'VM-';
        return $prefix . $this->nextMeetingNumber($prefix, $clientId, $branchId);
    }

    /* Highest number already used for this prefix in the tenant, in one query. The unique index on
       (client, branch, code) still refuses a duplicate if two saves race. */
    private function nextMeetingNumber(string $prefix, ?int $clientId, ?int $branchId): string
    {
        $q = SalesMeeting::withTrashed()->where('code', 'like', $prefix . '%');
        if ($clientId !== null) $q->where('client_id', $clientId);
        else                    $q->whereNull('client_id');
        if ($branchId !== null) $q->where('branch_id', $branchId);
        else                    $q->whereNull('branch_id');
        $max = (int) $q->selectRaw('MAX(CAST(SUBSTR(code, ?) AS INTEGER)) AS n', [strlen($prefix) + 1])->value('n');
        return str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    private function peekNextCode(string $type, ?int $clientId, ?int $branchId): string
    {
        $prefix = $type === SalesMeeting::TYPE_PHYSICAL ? 'PM-' : 'VM-';
        return $prefix . $this->nextMeetingNumber($prefix, $clientId, $branchId);
    }

    private function storeAttachment($file, ?int $clientId, string $kind, int $rowId): array
    {
        $tenantSeg = $clientId ? "c{$clientId}" : 'global';
        $dir = "sales-todo/{$kind}s/{$tenantSeg}/" . now()->format('Y/m');
        $orig = (string) $file->getClientOriginalName();
        $path = $file->store($dir, 'public');
        return [$path, $orig];
    }
}
