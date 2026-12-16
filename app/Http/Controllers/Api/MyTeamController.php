<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AdvanceRequest;
use App\Models\Employee;
use App\Models\ExpenseClaim;
use App\Models\HrDocumentSignature;
use App\Models\LeaveRequest;
use App\Models\Module;
use App\Models\Permission;
use Illuminate\Http\Request;

class MyTeamController extends Controller
{
    private const EMP_COLUMNS = [
        'id', 'emp_code', 'display_name', 'first_name', 'last_name',
        'email', 'mobile', 'department_id', 'designation_id',
        'reporting_manager_id', 'reporting_manager_user_id', 'date_of_joining', 'status',
        'client_id', 'branch_id',
    ];

    private const EMP_WITH = [
        'department:id,name',
        'designation:id,name,level',
        'reportingManager:id,display_name,first_name,last_name,emp_code',
        // The manager is an Employee too: its appended photo_url ran one query per row (~400) without this.
        'reportingManager.photoDocument:id,employee_id,document_key,file_path',
        'reportingManagerUser:id,name',
        'branch:id,name',
        'photoDocument:id,employee_id,document_key,file_path',
    ];

    private function reportsToName($emp): ?string
    {
        if (!$emp) return null;
        $name = null;
        if ($emp->reportingManager) {
            $m = $emp->reportingManager;
            $name = $m->display_name ?: trim(($m->first_name ?? '') . ' ' . ($m->last_name ?? ''));
        }
        if (!$name && $emp->reportingManagerUser) {
            $name = $emp->reportingManagerUser->name;
        }
        return $name ?: null;
    }

    public function employees(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        if ($request->query('view') === 'list') {
            return $this->employeesList($request, $user);
        }

        $q = Employee::query()
            ->select(self::EMP_COLUMNS)
            ->with(self::EMP_WITH);

        $this->scopeForUser($q, $user);

        if ($search = $request->query('search')) {
            $q->where(function ($w) use ($search) {
                $w->where('display_name', 'ilike', "%{$search}%")
                  ->orWhere('emp_code',     'ilike', "%{$search}%")
                  ->orWhere('email',        'ilike', "%{$search}%");
            });
        }
        if ($status = $request->query('status')) $q->where('status', $status);

        $rows = $q->orderBy('display_name')->limit(500)->get();
        Employee::primeAppends($rows->merge($rows->pluck('reportingManager')->filter()));
        $employees = $rows->map(function ($e) {
            $name = null;
            if ($e->reportingManager) {
                $m = $e->reportingManager;
                $name = $m->display_name ?: trim(($m->first_name ?? '') . ' ' . ($m->last_name ?? ''));
            }
            if (!$name && $e->reportingManagerUser) {
                $name = $e->reportingManagerUser->name;
            }
            $arr = $e->toArray();
            $arr['reports_to'] = $name ?: null;
            return $arr;
        });

        return response()->json([
            'scope'      => $this->describeScope($user),
            'employees'  => $employees,
        ]);
    }

    private function employeesIn(array $models): array
    {
        $found = [];
        $walk = function ($m) use (&$walk, &$found) {
            if ($m instanceof \Illuminate\Support\Collection) { $m->each($walk); return; }
            if (!$m instanceof \Illuminate\Database\Eloquent\Model) return;
            if ($m instanceof Employee) {
                if (isset($found[spl_object_id($m)])) return;
                $found[spl_object_id($m)] = $m;
            }
            foreach ($m->getRelations() as $rel) $walk($rel);
        };
        foreach ($models as $m) $walk($m);
        return array_values($found);
    }

    private function employeesList(Request $request, $user)
    {
        $base = Employee::query()->select([
            'id', 'emp_code', 'display_name', 'first_name', 'last_name', 'email', 'status',
            'department_id', 'designation_id', 'branch_id', 'reporting_manager_id', 'reporting_manager_user_id',
        ]);
        $this->scopeForUser($base, $user);
        if ($status = $request->query('status')) $base->where('status', $status);

        $name = "COALESCE(NULLIF(e.display_name, ''), TRIM(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')))";
        $mgr = "COALESCE(NULLIF(COALESCE(NULLIF(m.display_name, ''), TRIM(COALESCE(m.first_name, '') || ' ' || COALESCE(m.last_name, ''))), ''), NULLIF(mu.name, ''))";
        $cols = [
            'employee'    => "{$name} || ' ' || COALESCE(e.email, '')",
            'code'        => "COALESCE(e.emp_code, '')",
            'designation' => "COALESCE(ds.name, '')",
            'department'  => "COALESCE(NULLIF(dp.name, ''), '—')",
            'branch'      => "COALESCE(NULLIF(b.name, ''), '—')",
            'reports_to'  => "COALESCE({$mgr}, '—')",
            'status'      => "COALESCE(NULLIF(e.status, ''), 'Active')",
        ];

        $q = \DB::query()->fromSub($base, 'e')
            ->leftJoin('master_departments as dp', 'dp.id', '=', 'e.department_id')
            ->leftJoin('master_designations as ds', 'ds.id', '=', 'e.designation_id')
            ->leftJoin('branches as b', fn ($j) => $j->on('b.id', '=', 'e.branch_id')->whereNull('b.deleted_at'))
            ->leftJoin('employees as m', fn ($j) => $j->on('m.id', '=', 'e.reporting_manager_id')->whereNull('m.deleted_at'))
            ->leftJoin('users as mu', fn ($j) => $j->on('mu.id', '=', 'e.reporting_manager_user_id')->whereNull('mu.deleted_at'));

        $needle = mb_strtolower(trim((string) $request->query('search', '')));
        if ($needle !== '') {
            $like = '%' . addcslashes($needle, '%_\\') . '%';
            $q->where(function ($w) use ($cols, $like) {
                foreach ($cols as $expr) $w->orWhereRaw("LOWER({$expr}) LIKE ?", [$like]);
            });
        }

        $sort = $cols[$request->query('sort')] ?? null;
        if ($sort) {
            $dir = strtolower((string) $request->query('dir')) === 'desc' ? 'desc' : 'asc';
            $q->orderByRaw("LOWER({$sort}) COLLATE \"C\" {$dir}");
        }
        $q->orderBy('e.display_name')->orderBy('e.id');

        $per = max(1, min(100, (int) $request->query('per_page', 10)));
        $pageNo = \Illuminate\Pagination\Paginator::resolveCurrentPage();
        $q->select([
            'e.id', 'e.emp_code', 'e.display_name', 'e.first_name', 'e.last_name', 'e.email', 'e.status',
            'dp.id as dp_id', 'dp.name as dp_name',
            'ds.id as ds_id', 'ds.name as ds_name', 'ds.level as ds_level',
            'b.id as b_id', 'b.name as b_name',
            \DB::raw("{$mgr} AS reports_to"),
            \DB::raw('COUNT(*) OVER() AS __total'),
        ]);
        $items = (clone $q)->forPage($pageNo, $per)->get();
        $total = $items->isNotEmpty() ? (int) $items->first()->__total : ($pageNo > 1 ? $q->getCountForPagination() : 0);

        $rows = $items->map(fn ($r) => [
            'id'           => $r->id,
            'emp_code'     => $r->emp_code,
            'display_name' => $r->display_name,
            'first_name'   => $r->first_name,
            'last_name'    => $r->last_name,
            'email'        => $r->email,
            'status'       => $r->status,
            'department'   => $r->dp_id ? ['id' => $r->dp_id, 'name' => $r->dp_name] : null,
            'designation'  => $r->ds_id ? ['id' => $r->ds_id, 'name' => $r->ds_name, 'level' => $r->ds_level] : null,
            'branch'       => $r->b_id ? ['id' => $r->b_id, 'name' => $r->b_name] : null,
            'reports_to'   => $r->reports_to,
        ]);

        return response()->json([
            'scope'        => $this->describeScope($user),
            'employees'    => $rows,
            'total'        => $total,
            'current_page' => $pageNo,
            'per_page'     => $per,
        ]);
    }

    private function subjectName($emp): string
    {
        if (!$emp) return '—';
        $name = trim((string) ($emp->display_name ?? ''));
        if ($name !== '') return $name;
        $name = trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? ''));
        if ($name !== '') return $name;
        return (string) ($emp->emp_code ?: '—');
    }
    public function approvals(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        if ($request->query('view') === 'inbox') {
            // Light mode: the inbox never renders the manager/creator chain, so
            // skip those relations — ~4 fewer queries per helper (QA 275).
            $pending = array_merge($this->pendingExpenseClaims($user, true), $this->pendingAdvanceRequests($user, true));
            Employee::primeAppends($this->employeesIn(array_column($pending, 'raw')));
            $history = array_merge($this->actedExpenseClaims($user, true), $this->actedAdvanceRequests($user, true));
            usort($history, fn ($a, $b) => strcmp((string) ($b['acted_at'] ?? ''), (string) ($a['acted_at'] ?? '')));
            return response()->json([
                'scope'     => $this->describeScope($user),
                'approvals' => $pending,
                'history'   => $history,
                'updates'   => $this->myUpdates($request)->getData(true)['updates'] ?? [],
            ]);
        }

        $items = [];

        $q = HrDocumentSignature::query()
            ->select('hr_document_signatures.*')
            ->selectRaw("(SELECT json_build_object('id', t.id, 'code', t.code, 'name', t.name, 'doc_type', t.doc_type)::text
                FROM hr_document_templates t WHERE t.id = hr_document_signatures.template_id AND t.deleted_at IS NULL) AS __tpl")
            ->selectRaw("(SELECT json_build_object(
                    'id', e.id, 'display_name', e.display_name, 'first_name', e.first_name, 'last_name', e.last_name,
                    'emp_code', e.emp_code, 'department_id', e.department_id,
                    'reporting_manager_id', e.reporting_manager_id, 'reporting_manager_user_id', e.reporting_manager_user_id,
                    '__dept', (SELECT json_build_object('id', d.id, 'name', d.name) FROM master_departments d WHERE d.id = e.department_id),
                    '__mgr', (SELECT json_build_object('id', m.id, 'display_name', m.display_name, 'first_name', m.first_name, 'last_name', m.last_name)
                        FROM employees m WHERE m.id = e.reporting_manager_id AND m.deleted_at IS NULL),
                    '__mu', (SELECT json_build_object('id', u.id, 'name', u.name)
                        FROM users u WHERE u.id = e.reporting_manager_user_id AND u.deleted_at IS NULL)
                )::text FROM employees e WHERE e.id = hr_document_signatures.employee_id) AS __emp")
            ->whereIn('status', ['Pending', 'In Progress'])
            ->whereRaw("((signers::jsonb -> current_index) ->> 'user_id') = ?", [(string) (int) $user->id]);

        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $q->where(function ($w) use ($user) {
                $w->whereNull('client_id')->orWhere('client_id', $user->client_id);
            });
        } elseif (in_array($user->user_type, ['branch_user', 'employee'], true)) {
            $q->where(function ($w) use ($user) {
                $w->where('client_id', $user->client_id)
                  ->orWhere('employee_id', $user->employee_id);
            });
        }

        foreach ($q->orderByDesc('id')->get() as $row) {
            $this->attachSignatureRelations($row);
            $signers = is_array($row->signers) ? $row->signers : [];
            $current = $signers[(int) $row->current_index] ?? null;
            if (!$current) continue;
            if ((int) ($current['user_id'] ?? 0) !== (int) $user->id) continue;
            if (($current['status'] ?? '') === 'Done') continue;

            $items[] = [
                'module'        => 'document_signature',
                'id'            => $row->id,
                'code'          => $row->code,
                'title'         => $row->template?->name ?? '(template removed)',
                'subject_name'  => $this->subjectName($row->employee),
                'subject_code'  => $row->employee?->emp_code ?: null,
                'subject_dept'  => $row->employee?->department?->name ?: '—',
                'subject_manager' => $this->reportsToName($row->employee) ?? '—',
                'action'        => $current['action'] ?? 'Sign',
                'status'        => $row->status,
                'days_left'     => isset($current['days']) ? (int) $current['days'] : null,
                'created_at'    => $row->created_at,
                'raw'           => $row,
            ];
        }

        if ($request->boolean('history')) {
            $history = array_merge($this->actedExpenseClaims($user), $this->actedAdvanceRequests($user));
            usort($history, fn ($a, $b) => strcmp((string) ($b['acted_at'] ?? ''), (string) ($a['acted_at'] ?? '')));
            return response()->json([
                'scope'     => $this->describeScope($user),
                'approvals' => $history,
            ]);
        }

        foreach ($this->pendingExpenseClaims($user) as $entry) {
            $items[] = $entry;
        }

        foreach ($this->pendingAdvanceRequests($user) as $entry) {
            $items[] = $entry;
        }

        foreach ($this->pendingLeaveRequests($user) as $entry) {
            $items[] = $entry;
        }

        Employee::primeAppends($this->employeesIn(array_column($items, 'raw')));

        return response()->json([
            'scope'      => $this->describeScope($user),
            'approvals'  => $items,
            'counts'     => [
                'total'              => count($items),
                'document_signature' => count(array_filter($items, fn ($i) => $i['module'] === 'document_signature')),
                'expense'            => count(array_filter($items, fn ($i) => $i['module'] === 'expense')),
                'advance'            => count(array_filter($items, fn ($i) => $i['module'] === 'advance')),
                'leave'              => count(array_filter($items, fn ($i) => $i['module'] === 'leave')),
            ],
        ]);
    }

    private function attachSignatureRelations(HrDocumentSignature $row): void
    {
        $attrs = $row->getAttributes();
        $tpl = isset($attrs['__tpl']) ? json_decode($attrs['__tpl'], true) : null;
        $emp = isset($attrs['__emp']) ? json_decode($attrs['__emp'], true) : null;
        unset($attrs['__tpl'], $attrs['__emp']);
        $row->setRawAttributes($attrs, true);

        $row->setRelation('template', $tpl ? tap((new \App\Models\HrDocumentTemplate)->setRawAttributes($tpl, true), fn ($t) => $t->exists = true) : null);

        $employee = null;
        if ($emp) {
            $dept = $emp['__dept'] ?? null;
            $mgr  = $emp['__mgr'] ?? null;
            $mu   = $emp['__mu'] ?? null;
            unset($emp['__dept'], $emp['__mgr'], $emp['__mu']);
            $employee = (new Employee)->setRawAttributes($emp, true);
            $employee->exists = true;
            $employee->setRelation('department', $dept ? (new \App\Models\Masters\Departments)->setRawAttributes($dept, true) : null);
            $employee->setRelation('reportingManager', $mgr ? tap((new Employee)->setRawAttributes($mgr, true), fn ($m) => $m->exists = true) : null);
            $employee->setRelation('reportingManagerUser', $mu ? tap((new \App\Models\User)->setRawAttributes($mu, true), fn ($u) => $u->exists = true) : null);
        }
        $row->setRelation('employee', $employee);
    }

    private function pendingLeaveRequests($user): array
    {
        $myEmployeeId = $user->employee_id;

        $q = LeaveRequest::query()
            ->with([
                'employee:id,emp_code,display_name,first_name,last_name,department_id,reporting_manager_id,reporting_manager_user_id',
                'employee.department:id,name',
                'employee.reportingManager:id,display_name,first_name,last_name',
                'employee.reportingManagerUser:id,name',
                'leaveType:id,name,short_code',
            ])
            ->where('status', 'Pending')
            ->orderByDesc('created_at');

        if ($user->user_type === 'super_admin') return [];
        if ($user->client_id) {
            $q->where('client_id', $user->client_id);
        }

        $uid = (int) $user->id;
        $eid = (int) ($myEmployeeId ?: 0);
        $q->where(function ($w) use ($myEmployeeId, $uid, $eid) {
            $w->orWhere('approval_chain', 'ilike', '%"approver_user_id":' . $uid . '%')
              ->orWhere('approval_chain', 'ilike', '%"approver_employee_id":' . $eid . '%');
            if ($myEmployeeId) {
                $w->orWhereIn('employee_id', function ($sub) use ($myEmployeeId) {
                    $sub->select('id')->from('employees')->where('reporting_manager_id', $myEmployeeId);
                });
            }
        });

        $leaveCtrl = app(LeaveRequestController::class);
        $items = [];
        foreach ($q->get() as $row) {
            $chain = is_array($row->approval_chain) ? $row->approval_chain : [];
            $idx   = max(0, ((int) ($row->current_approval_level ?? 1)) - 1);
            if (!$leaveCtrl->canActOnLevel($user, $chain, $idx, $row)) continue;
            $emp  = $row->employee;
            $name = $emp?->display_name
                ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? ''));
            $items[] = [
                'module'       => 'leave',
                'id'           => $row->id,
                'code'         => "LV-{$row->id}",
                'title'        => trim((($row->leaveType?->name ?? 'Leave') . ' · ' .
                                  (string) $row->from_date . ' → ' . (string) $row->to_date)),
                'subject_name' => $name ?: '—',
                'subject_dept' => $emp?->department?->name ?? '—',
                'subject_manager' => $this->reportsToName($emp) ?? '—',
                'action'       => 'Approve',
                'status'       => $row->status,
                'days_left'    => null,
                'created_at'   => $row->created_at,
                'raw'          => $row,
            ];
        }
        return $items;
    }

    private function pendingExpenseClaims($user, bool $light = false): array
    {
        $myEmployeeId = $user->employee_id;
        $canHrApprove = $this->userCanHrApproveExpense($user);
        if (!$myEmployeeId && !$canHrApprove) return [];

        // The inbox renders only name + department + category + amount; the
        // manager/creator relations it never shows are a wasted ~4 queries per
        // helper (QA 275). The full My Team page keeps them ($light = false).
        $with = [
            'employee:id,display_name,first_name,last_name,emp_code,department_id,branch_id,client_id,reporting_manager_id,reporting_manager_user_id',
            'employee.department:id,name',
            'category:id,name',
        ];
        if (!$light) {
            $with[] = 'employee.reportingManager:id,display_name,first_name,last_name';
            $with[] = 'employee.reportingManagerUser:id,name';
            $with[] = 'manager:id,display_name,first_name,last_name,emp_code';
            $with[] = 'creator:id,name';
        }
        $q = ExpenseClaim::query()
            ->with($with)
            ->where('status', 'pending')
            ->where(function ($w) use ($myEmployeeId, $canHrApprove) {
                if ($myEmployeeId) {
                    $w->orWhere(function ($wm) use ($myEmployeeId) {
                        $wm->where('manager_id', $myEmployeeId)
                           ->where('manager_status', 'pending');
                    });
                }
                if ($canHrApprove) {
                    $w->orWhere(function ($wm) {
                        $wm->whereNull('manager_id')
                           ->where('manager_status', 'pending');
                    });
                    $w->orWhere(function ($wh) {
                        $wh->where('manager_status', 'approved')
                           ->where('hr_status', 'pending');
                    });
                }
            });

        if ($myEmployeeId !== null) {
            $q->where('employee_id', '!=', $myEmployeeId);
        }

        $this->applyExpenseTenantScope($q, $user, $myEmployeeId);

        $out = [];
        foreach ($q->orderByDesc('id')->get() as $row) {
            $stage = null;
            if ($myEmployeeId
                && (int) $row->manager_id === (int) $myEmployeeId
                && $row->manager_status === 'pending') {
                $stage = 'manager';
            } elseif ($canHrApprove
                && $row->manager_id === null
                && $row->manager_status === 'pending') {
                $stage = 'manager';
            } elseif ($canHrApprove
                && $row->manager_status === 'approved'
                && $row->hr_status === 'pending') {
                $stage = 'hr';
            }
            if (!$stage) continue;

            $emp = $row->employee;
            $employeeName = $emp
                ? ($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? '')))
                : '—';

            $out[] = [
                'module'        => 'expense',
                'id'            => $row->id,
                'code'          => $row->claim_no,
                'title'         => $row->title ?: 'Expense Claim',
                'subject_name'  => $employeeName ?: '—',
                'subject_dept'  => $emp?->department?->name ?? '—',
                'subject_manager' => $light ? '—' : ($this->reportsToName($emp) ?? '—'),
                'action'        => 'Approve',
                'status'        => $row->status,
                'days_left'     => null,
                'created_at'    => $row->created_at,
                'raw'           => [
                    'stage'          => $stage,
                    'amount'         => (float) $row->amount,
                    'currency'       => $row->currency,
                    'expense_date'   => optional($row->expense_date)->format('Y-m-d'),
                    'category_name'  => $row->category?->name ?? $row->category_name,
                    'vendor'         => $row->vendor,
                    'project'        => $row->project,
                    'payment_method' => $row->payment_method,
                    'purpose'        => $row->purpose,
                    'manager_status' => $row->manager_status,
                    'hr_status'      => $row->hr_status,
                    'manager_name'   => $light ? null : ($this->reportsToName($emp)
                        ?: ($row->manager
                            ? ($row->manager->display_name
                                ?: trim(($row->manager->first_name ?? '') . ' ' . ($row->manager->last_name ?? '')))
                            : null)),
                    'employee_name'  => $employeeName,
                    'employee_code'  => $emp?->emp_code,
                    'department_name'=> $emp?->department?->name,
                    'creator_name'   => $light ? null : $row->creator?->name,
                ],
            ];
        }
        return $out;
    }

    private function actedExpenseClaims($user, bool $light = false): array
    {
        $myEmployeeId = $user->employee_id;
        $uid = (int) $user->id;

        // History rows render only name + category + amount, so the inbox
        // ($light) skips the manager chain it never shows (QA 275).
        $with = [
            'employee:id,display_name,first_name,last_name,emp_code,department_id,branch_id,client_id,reporting_manager_id,reporting_manager_user_id',
            'employee.department:id,name',
            'category:id,name',
        ];
        if (!$light) {
            $with[] = 'employee.reportingManager:id,display_name,first_name,last_name';
            $with[] = 'employee.reportingManagerUser:id,name';
            $with[] = 'manager:id,display_name,first_name,last_name,emp_code';
        }
        $q = ExpenseClaim::query()
            ->with($with)
            ->where(function ($w) use ($myEmployeeId, $uid) {
                if ($myEmployeeId) {
                    $w->orWhere(function ($wm) use ($myEmployeeId) {
                        $wm->where('manager_id', $myEmployeeId)
                           ->whereIn('manager_status', ['approved', 'rejected']);
                    });
                }
                $w->orWhere(function ($wh) use ($uid) {
                    $wh->where('hr_user_id', $uid)
                       ->whereIn('hr_status', ['approved', 'rejected']);
                });
            });

        $this->applyExpenseTenantScope($q, $user, $myEmployeeId);

        $out = [];
        foreach ($q->orderByDesc('updated_at')->limit(60)->get() as $row) {
            $stage = null; $verdict = null;
            if ($myEmployeeId && (int) $row->manager_id === (int) $myEmployeeId
                && in_array($row->manager_status, ['approved', 'rejected'], true)) {
                $stage = 'manager'; $verdict = $row->manager_status;
            } elseif ((int) $row->hr_user_id === $uid
                && in_array($row->hr_status, ['approved', 'rejected'], true)) {
                $stage = 'hr'; $verdict = $row->hr_status;
            }
            if (!$stage) continue;

            $emp = $row->employee;
            $employeeName = $emp ? ($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? ''))) : '—';

            $out[] = [
                'module'       => 'expense',
                'id'           => $row->id,
                'code'         => $row->claim_no,
                'title'        => $row->title ?: 'Expense Claim',
                'subject_name' => $employeeName ?: '—',
                'subject_dept' => $emp?->department?->name ?? '—',
                'subject_manager' => $light ? '—' : ($this->reportsToName($emp) ?? '—'),
                'verdict'      => $verdict,
                'acted_at'     => optional($row->updated_at)->toIso8601String(),
                'status'       => $row->status,
                'created_at'   => $row->created_at,
                'raw'          => [
                    'stage'         => $stage,
                    'amount'        => (float) $row->amount,
                    'currency'      => $row->currency,
                    'expense_date'  => optional($row->expense_date)->format('Y-m-d'),
                    'category_name' => $row->category?->name ?? $row->category_name,
                    'vendor'        => $row->vendor,
                    'purpose'       => $row->purpose,
                    'employee_name' => $employeeName,
                    'employee_code' => $emp?->emp_code,
                    'department_name' => $emp?->department?->name,
                ],
            ];
        }
        return $out;
    }

    private function pendingAdvanceRequests($user, bool $light = false): array
    {
        $myEmployeeId = $user->employee_id;
        $canHrApprove = $this->userCanHrApproveExpense($user);
        if (!$myEmployeeId && !$canHrApprove) return [];

        $with = [
            'employee:id,display_name,first_name,last_name,emp_code,department_id,branch_id,client_id,reporting_manager_id,reporting_manager_user_id',
            'employee.department:id,name',
        ];
        if (!$light) {
            $with[] = 'employee.reportingManager:id,display_name,first_name,last_name';
            $with[] = 'employee.reportingManagerUser:id,name';
            $with[] = 'manager:id,display_name,first_name,last_name,emp_code';
            $with[] = 'creator:id,name';
        }
        $q = AdvanceRequest::query()
            ->with($with)
            ->where('status', 'pending')
            ->where(function ($w) use ($myEmployeeId, $canHrApprove) {
                if ($myEmployeeId) {
                    $w->orWhere(function ($wm) use ($myEmployeeId) {
                        $wm->where('manager_id', $myEmployeeId)
                           ->where('manager_status', 'pending');
                    });
                }
                if ($canHrApprove) {
                    $w->orWhere(function ($wm) {
                        $wm->whereNull('manager_id')
                           ->where('manager_status', 'pending');
                    });
                    $w->orWhere(function ($wh) {
                        $wh->where('manager_status', 'approved')
                           ->where('hr_status', 'pending');
                    });
                }
            });

        if ($myEmployeeId !== null) {
            $q->where('employee_id', '!=', $myEmployeeId);
        }

        $this->applyExpenseTenantScope($q, $user, $myEmployeeId);

        $out = [];
        foreach ($q->orderByDesc('id')->get() as $row) {
            $stage = null;
            if ($myEmployeeId
                && (int) $row->manager_id === (int) $myEmployeeId
                && $row->manager_status === 'pending') {
                $stage = 'manager';
            } elseif ($canHrApprove
                && $row->manager_id === null
                && $row->manager_status === 'pending') {
                $stage = 'manager';
            } elseif ($canHrApprove
                && $row->manager_status === 'approved'
                && $row->hr_status === 'pending') {
                $stage = 'hr';
            }
            if (!$stage) continue;

            $emp = $row->employee;
            $employeeName = $emp
                ? ($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? '')))
                : '—';
            $typeLabel = $row->advance_type
                ? ('Advance · ' . $row->advance_type . ($row->advance_type_other ? ' · ' . $row->advance_type_other : ''))
                : 'Advance Request';

            $out[] = [
                'module'        => 'advance',
                'id'            => $row->id,
                'code'          => $row->advance_no,
                'title'         => $typeLabel,
                'subject_name'  => $employeeName ?: '—',
                'subject_dept'  => $emp?->department?->name ?? '—',
                'subject_manager' => $light ? '—' : ($this->reportsToName($emp) ?? '—'),
                'action'        => 'Approve',
                'status'        => $row->status,
                'days_left'     => null,
                'created_at'    => $row->created_at,
                'raw'           => [
                    'stage'          => $stage,
                    'amount'         => (float) $row->amount,
                    'currency'       => 'INR',
                    'advance_type'   => $row->advance_type,
                    'category_name'  => $row->advance_type,
                    'reason'         => $row->reason,
                    'manager_status' => $row->manager_status,
                    'hr_status'      => $row->hr_status,
                    'manager_name'   => $light ? null : ($this->reportsToName($emp)
                        ?: ($row->manager
                            ? ($row->manager->display_name
                                ?: trim(($row->manager->first_name ?? '') . ' ' . ($row->manager->last_name ?? '')))
                            : null)),
                    'employee_name'  => $employeeName,
                    'employee_code'  => $emp?->emp_code,
                    'department_name'=> $emp?->department?->name,
                    'creator_name'   => $light ? null : $row->creator?->name,
                ],
            ];
        }
        return $out;
    }

    private function actedAdvanceRequests($user, bool $light = false): array
    {
        $myEmployeeId = $user->employee_id;
        $uid = (int) $user->id;

        $with = [
            'employee:id,display_name,first_name,last_name,emp_code,department_id,branch_id,client_id,reporting_manager_id,reporting_manager_user_id',
            'employee.department:id,name',
        ];
        if (!$light) {
            $with[] = 'employee.reportingManager:id,display_name,first_name,last_name';
            $with[] = 'employee.reportingManagerUser:id,name';
            $with[] = 'manager:id,display_name,first_name,last_name,emp_code';
        }
        $q = AdvanceRequest::query()
            ->with($with)
            ->where(function ($w) use ($myEmployeeId, $uid) {
                if ($myEmployeeId) {
                    $w->orWhere(function ($wm) use ($myEmployeeId) {
                        $wm->where('manager_id', $myEmployeeId)
                           ->whereIn('manager_status', ['approved', 'rejected']);
                    });
                }
                $w->orWhere(function ($wh) use ($uid) {
                    $wh->where('hr_user_id', $uid)
                       ->whereIn('hr_status', ['approved', 'rejected']);
                });
            });

        $this->applyExpenseTenantScope($q, $user, $myEmployeeId);

        $out = [];
        foreach ($q->orderByDesc('updated_at')->limit(60)->get() as $row) {
            $stage = null; $verdict = null;
            if ($myEmployeeId && (int) $row->manager_id === (int) $myEmployeeId
                && in_array($row->manager_status, ['approved', 'rejected'], true)) {
                $stage = 'manager'; $verdict = $row->manager_status;
            } elseif ((int) $row->hr_user_id === $uid
                && in_array($row->hr_status, ['approved', 'rejected'], true)) {
                $stage = 'hr'; $verdict = $row->hr_status;
            }
            if (!$stage) continue;

            $emp = $row->employee;
            $employeeName = $emp ? ($emp->display_name ?: trim(($emp->first_name ?? '') . ' ' . ($emp->last_name ?? ''))) : '—';

            $out[] = [
                'module'       => 'advance',
                'id'           => $row->id,
                'code'         => $row->advance_no,
                'title'        => $row->advance_type
                    ? ('Advance · ' . $row->advance_type . ($row->advance_type_other ? ' · ' . $row->advance_type_other : ''))
                    : 'Advance Request',
                'subject_name' => $employeeName ?: '—',
                'subject_dept' => $emp?->department?->name ?? '—',
                'subject_manager' => $light ? '—' : ($this->reportsToName($emp) ?? '—'),
                'verdict'      => $verdict,
                'acted_at'     => optional($row->updated_at)->toIso8601String(),
                'status'       => $row->status,
                'created_at'   => $row->created_at,
                'raw'          => [
                    'stage'         => $stage,
                    'amount'        => (float) $row->amount,
                    'currency'      => 'INR',
                    'category_name' => $row->advance_type,
                    'reason'        => $row->reason,
                    'employee_name' => $employeeName,
                    'employee_code' => $emp?->emp_code,
                    'department_name' => $emp?->department?->name,
                ],
            ];
        }
        return $out;
    }

    public function myUpdates(Request $request)
    {
        $user = $request->user();
        if (!$user) abort(401);

        $myEmployeeId = $user->employee_id;
        if (!$myEmployeeId) {
            return response()->json(['updates' => []]);
        }

        $since = now()->subDays(30);
        $out = [];

        $claims = ExpenseClaim::query()
            ->with([
                'category:id,name',
                'manager:id,display_name,first_name,last_name',
                'hrUser:id,name',
            ])
            ->where('employee_id', $myEmployeeId)
            ->where(function ($w) {
                $w->whereIn('manager_status', ['approved', 'rejected'])
                  ->orWhereIn('hr_status', ['approved', 'rejected']);
            })
            ->where(function ($w) use ($since) {
                $w->where('manager_acted_at', '>=', $since)
                  ->orWhere('hr_acted_at', '>=', $since);
            })
            ->orderByDesc('id')
            ->limit(50)
            ->get();

        foreach ($claims as $row) {
            $stage = null;
            $actedAt = null;
            $actorName = null;
            $verdict = null;
            $comment = null;
            if ($row->hr_status !== 'pending' && $row->hr_acted_at) {
                $stage = 'hr';
                $actedAt = $row->hr_acted_at;
                $actorName = $row->hrUser?->name;
                $verdict = $row->hr_status;
                $comment = $row->hr_comment;
            } elseif ($row->manager_status !== 'pending' && $row->manager_acted_at) {
                $stage = 'manager';
                $actedAt = $row->manager_acted_at;
                $mgr = $row->manager;
                $actorName = $mgr
                    ? ($mgr->display_name ?: trim(($mgr->first_name ?? '') . ' ' . ($mgr->last_name ?? '')))
                    : null;
                $verdict = $row->manager_status;
                $comment = $row->manager_comment;
            }
            if (!$stage) continue;

            $out[] = [
                'module'      => 'expense',
                'id'          => $row->id,
                'code'        => $row->claim_no,
                'title'       => $row->title ?: 'Expense Claim',
                'amount'      => (float) $row->amount,
                'currency'    => $row->currency,
                'category'    => $row->category?->name ?? $row->category_name,
                'stage'       => $stage,
                'verdict'     => $verdict,
                'actor_name'  => $actorName,
                'comment'     => $comment,
                'acted_at'    => $actedAt,
                'final'       => $row->status !== 'pending',
            ];
        }

        $advances = AdvanceRequest::query()
            ->with([
                'manager:id,display_name,first_name,last_name',
                'hrUser:id,name',
            ])
            ->where('employee_id', $myEmployeeId)
            ->where(function ($w) {
                $w->whereIn('manager_status', ['approved', 'rejected'])
                  ->orWhereIn('hr_status', ['approved', 'rejected']);
            })
            ->where(function ($w) use ($since) {
                $w->where('manager_acted_at', '>=', $since)
                  ->orWhere('hr_acted_at', '>=', $since);
            })
            ->orderByDesc('id')
            ->limit(50)
            ->get();

        foreach ($advances as $row) {
            $stage = null; $actedAt = null; $actorName = null; $verdict = null; $comment = null;
            if ($row->hr_status !== 'pending' && $row->hr_acted_at) {
                $stage = 'hr';
                $actedAt = $row->hr_acted_at;
                $actorName = $row->hrUser?->name;
                $verdict = $row->hr_status;
                $comment = $row->hr_comment;
            } elseif ($row->manager_status !== 'pending' && $row->manager_acted_at) {
                $stage = 'manager';
                $actedAt = $row->manager_acted_at;
                $mgr = $row->manager;
                $actorName = $mgr
                    ? ($mgr->display_name ?: trim(($mgr->first_name ?? '') . ' ' . ($mgr->last_name ?? '')))
                    : null;
                $verdict = $row->manager_status;
                $comment = $row->manager_comment;
            }
            if (!$stage) continue;

            $out[] = [
                'module'      => 'advance',
                'id'          => $row->id,
                'code'        => $row->advance_no,
                'title'       => $row->advance_type
                    ? ('Advance · ' . $row->advance_type . ($row->advance_type_other ? ' · ' . $row->advance_type_other : ''))
                    : 'Advance Request',
                'amount'      => (float) $row->amount,
                'currency'    => 'INR',
                'category'    => $row->advance_type,
                'stage'       => $stage,
                'verdict'     => $verdict,
                'actor_name'  => $actorName,
                'comment'     => $comment,
                'acted_at'    => $actedAt,
                'final'       => $row->status !== 'pending',
            ];
        }

        usort($out, fn ($a, $b) => strcmp((string) $b['acted_at'], (string) $a['acted_at']));

        return response()->json(['updates' => $out]);
    }

    private function applyExpenseTenantScope($q, $user, ?int $myEmployeeId): void
    {
        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $q->where(function ($w) use ($user) {
                $w->whereNull('client_id')->orWhere('client_id', $user->client_id);
            });
            return;
        }

        if (in_array($user->user_type, ['branch_user', 'employee'], true)) {
            $clientId = $user->client_id;
            $branchId = $user->branch_id;

            $q->where(function ($w) use ($clientId, $branchId, $myEmployeeId) {
                $w->whereNull('client_id')
                  ->orWhere(function ($ww) use ($clientId, $branchId, $myEmployeeId) {
                      $ww->where('client_id', $clientId)
                         ->where(function ($wb) use ($branchId, $myEmployeeId) {
                             $wb->whereNull('branch_id')
                                ->orWhere('branch_id', $branchId);
                             if ($myEmployeeId) {
                                 $wb->orWhere('manager_id', $myEmployeeId);
                             }
                         });
                  });
            });
            return;
        }

        $q->whereRaw('1 = 0');
    }

    private function userCanHrApproveExpense($user): bool
    {
        if (!$user) return false;

        if (in_array($user->user_type, ['super_admin', 'client_admin', 'client_user'], true)) {
            return false;
        }

        /* Asked twice per approvals request (expense claims, then advances),
           and each time it read the module map and ran its own EXISTS. Now
           once per request, from the user's grants (one query, each row
           carrying its module slug; permissions is unique on user + module).
           The module map is read only when the user holds no hr.expense
           grant, to keep the old fallback: no such module -> branch users
           approve. */
        return \App\Support\RequestMemo::once("myteam:hr-approve-expense:{$user->id}", function () use ($user) {
            $grant = \App\Support\UserPermissions::forSlug((int) $user->id, 'hr.expense');
            if ($grant !== null) {
                return (bool) $grant->can_approve;
            }
            return Module::idForSlug('hr.expense') ? false : $user->user_type === 'branch_user';
        });
    }

    private function scopeForUser($q, $user): void
    {
        if ($user->user_type === 'super_admin') return;

        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            $q->where('client_id', $user->client_id);
            return;
        }

        if ($user->user_type === 'branch_user') {
            $q->where('client_id', $user->client_id)
              ->where('branch_id', $user->branch_id);
            return;
        }

        if ($user->user_type === 'employee') {
            $myEmpId = $user->employee_id;
            if (!$myEmpId) { $q->whereRaw('1=0'); return; }
            $q->where('reporting_manager_id', $myEmpId);
            return;
        }

        $q->whereRaw('1=0');
    }

    private function describeScope($user): array
    {
        if ($user->user_type === 'super_admin') {
            return ['kind' => 'all', 'label' => 'All employees across tenants'];
        }
        if (in_array($user->user_type, ['client_admin', 'client_user'], true)) {
            return ['kind' => 'client', 'label' => 'All branches in your organisation'];
        }
        if ($user->user_type === 'branch_user') {
            return ['kind' => 'branch', 'label' => 'Employees in your branch'];
        }
        if ($user->user_type === 'employee') {
            return ['kind' => 'reports', 'label' => 'Employees reporting to you'];
        }
        return ['kind' => 'none', 'label' => 'No team'];
    }
}
