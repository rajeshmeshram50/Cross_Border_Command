<?php

namespace App\Http\Controllers\Api\CredVault\CriticalVault;

use App\Http\Controllers\Api\CredVault\CredVaultController;
use App\Models\CredVault\AccessRequest;
use App\Models\CredVault\Credential;
use App\Models\CredVault\Policy;
use App\Models\Employee;
use App\Models\User;
use App\Services\CredVault\EmailOtp;
use App\Services\CredVault\Totp;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Validation\Rule;

class AccessRequestController extends CredVaultController
{
    public function accessRequests(Request $request)
    {
        // Round trip 2: permission, the unlock sweep check and the company's active
        // admins (adminIds() for "to me", branchAdminIds() for each row's Approve button).
        $u = $this->tenantUser($request, ['sweep'], ['admins' => fn (User $x) => User::where('client_id', $x->client_id)->where('status', 'active')
            ->whereIn('user_type', ['client_admin', 'branch_user'])->orderBy('id')->select(['id', 'user_type', 'branch_id'])]);
        $admins = collect($this->memo['also:admins']);
        $this->memo["admins:{$u->client_id}"] = $admins->where('user_type', 'client_admin')->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
        $f = $request->validate($this->listRules(['all', 'pending', 'approved', 'rejected', 'mine', 'to_me']));
        $this->sweepUnlocks($u->client_id);

        $admin  = $this->isAdmin($u);
        $branch = $this->adminBranchOf($u);
        $base   = AccessRequest::where('client_id', $u->client_id);
        if (!$admin) {
            $base->where(function ($w) use ($u, $branch) {
                $w->where('requester_id', $u->id)->orWhere('admin_user_id', $u->id)->orWhere('manager_user_id', $u->id);
                if ($branch) {
                    $w->orWhereIn('requester_id', User::where('client_id', $u->client_id)->where('branch_id', $branch)->select('id'));
                }
            });
        }
        $search = clone $base;
        if ($term = $f['q'] ?? null) {
            $like  = $this->likeTerm($term);
            $types = collect(Credential::TYPES)->filter(fn ($x) => str_contains(mb_strtolower($x[0]), mb_strtolower(trim($term))))->keys()->all();
            $people = User::where('client_id', $u->client_id)->whereRaw('lower(name) like ?', [$like])->select('id');
            $deptUsers = $this->usersInDepartmentsLike($u->client_id, $like);
            $num = preg_match('/\d+/', $term, $m) ? (int) $m[0] : null;
            $durMins = $num !== null ? (preg_match('/\b(h|hr|hrs|hour)/i', $term) ? $num * 60 : $num) : null;
            $search->where(function ($w) use ($like, $u, $types, $people, $deptUsers, $durMins) {
                $w->whereRaw('lower(code) like ?', [$like])
                  ->orWhereRaw('lower(coalesce(reason, \'\')) like ?', [$like])
                  ->orWhereIn('credential_id', Credential::withTrashed()->where('client_id', $u->client_id)->where(function ($x) use ($like, $types) {
                      $x->whereRaw('lower(name) like ?', [$like])->orWhereRaw('lower(code) like ?', [$like])->orWhereRaw('lower(category_group) like ?', [$like]);
                      if ($types) $x->orWhereIn('type', $types);
                  })->select('id'))
                  ->orWhereIn('requester_id', $people)->orWhereIn('admin_user_id', $people)->orWhereIn('manager_user_id', $people)
                  ->orWhereIn('admin_decided_by', $people)
                  ->orWhereIn('requester_id', $deptUsers);
                if ($durMins !== null) $w->orWhere('duration_minutes', $durMins);
            });
        }

        $toMe = function ($q) use ($u, $admin) {
            return $q->where('status', 'pending')->where('requester_id', '!=', $u->id)->where(function ($w) use ($u, $admin) {
                $w->where(function ($a) use ($u, $admin) {
                    $a->where('admin_required', true)->where('admin_status', 'pending')
                      ->where(fn ($x) => $x->where('admin_user_id', $u->id)->when($admin, fn ($y) => $y->orWhereNull('admin_user_id')
                          ->orWhereNotIn('admin_user_id', $this->adminIds($u->client_id))));
                })->orWhere(function ($m) use ($u) {
                    $m->where('manager_status', 'pending')->where('manager_user_id', $u->id)
                      ->where(fn ($x) => $x->whereNull('admin_decided_by')->orWhere('admin_decided_by', '!=', $u->id));
                });
            });
        };
        $tabsFn = [
            'pending'  => fn ($q) => $q->where('status', 'pending'),
            'approved' => fn ($q) => $q->whereIn('status', ['approved', 'unlocked', 'locked'])
                ->where(fn ($w) => $w->whereNull('locked_reason')->orWhere('locked_reason', '!=', 'otp_failed')),
            'rejected' => fn ($q) => $q->where('status', 'rejected'),
            'mine'     => fn ($q) => $q->where('requester_id', $u->id),
            'to_me'    => $toMe,
        ];
        // All six tab badges in one round trip: each variant is the same query
        // the separate count() ran ($base narrowed by that tab's filter).
        $variants = ['all' => fn () => clone $base];
        foreach ($tabsFn as $k => $fn) $variants[$k] = fn () => $fn(clone $base);
        [$countQ, $aliases] = $this->countVariantsQuery($base, $variants);
        if (($tab = $f['tab'] ?? 'all') !== 'all') $tabsFn[$tab]($search);

        // Round trip 3: the badges, the page and everything its rows show — credential,
        // requester, the four approver / decider people and the requester's user info —
        // each read against the page itself as a sub-query (were six reads in a row).
        $per = (int) ($f['per_page'] ?? self::PAGE_SIZE);
        $pg  = (int) ($f['page'] ?? 1);
        $searching = (bool) ($f['q'] ?? null);
        $pageQ = fn () => (clone $search)->orderByDesc('id')->forPage($pg, $per);
        $col   = fn (string $c) => $pageQ()->select("credvault_access_requests.{$c}");
        $pageRead = $searching ? $pageQ()->select('credvault_access_requests.*')->selectRaw('count(*) over () as cv_page_total') : $pageQ();
        $credCols = ['id', 'client_id', 'branch_id', 'code', 'vault', 'name', 'type', 'category_group', 'risk', 'url', 'owner_id', 'twofa_method', 'twofa_email', 'deleted_at'];
        if ($searching) {
            // With a search the page is the expensive part (the term is matched against
            // credentials, people and departments), and every read below would run it again
            // as its sub-query (eight times). So the badges and the page come first and the
            // rest is read by the page's ids: one more round trip, the search once.
            $r = $this->fetchTogether(['counts' => $countQ, 'page' => $pageRead]);
            $pick = fn (array $cols) => array_values(array_unique(array_filter(array_merge(...array_map(
                fn ($c) => array_map(fn ($x) => $x[$c] ?? null, $r['page']), $cols)), fn ($v) => $v !== null)));
            $credIds = $pick(['credential_id']); $reqIds = $pick(['requester_id']);
            $peopleIds = $pick(['admin_user_id', 'manager_user_id', 'admin_decided_by', 'manager_decided_by']);
            $q = [];
            if ($credIds) $q['creds'] = Credential::withTrashed()->whereIn('id', $credIds)->select($credCols);
            if ($reqIds) {
                $q['requesters'] = User::whereIn('id', $reqIds)->select(['id', 'name', 'designation', 'department_id', 'branch_id', 'employee_code', 'client_id', 'user_type']);
                foreach ($this->userInfoQueries($reqIds) as $k => $iq) $q["ui.{$k}"] = $iq;
            }
            if ($peopleIds) $q['people'] = User::whereIn('id', $peopleIds)->select(['id', 'name', 'designation']);
            $r += ($q ? $this->fetchTogether($q) : []) + ['creds' => [], 'requesters' => [], 'people' => [], 'ui.users' => [], 'ui.emps' => [], 'ui.deps' => []];
        } else {
            $q = [
                'counts'     => $countQ,
                // Without a search term the page is that tab's badge query, so its total is
                // the badge.
                'page'       => $pageRead,
                // Each read against the page once (whereInOnce()), not once per row of its table.
                'creds'      => $this->whereInOnce(Credential::withTrashed(), 'id', $col('credential_id'))->select($credCols),
                'requesters' => $this->whereInOnce(User::query(), 'id', $col('requester_id'))->select(['id', 'name', 'designation', 'department_id', 'branch_id', 'employee_code', 'client_id', 'user_type']),
                'people'     => $this->whereInOnce(User::query(), 'id', \Illuminate\Support\Facades\DB::query()->fromSub($pageQ()->select(['admin_user_id', 'manager_user_id', 'admin_decided_by', 'manager_decided_by']), 'r')
                    ->selectRaw('unnest(array[r.admin_user_id, r.manager_user_id, r.admin_decided_by, r.manager_decided_by])'))->select(['id', 'name', 'designation']),
            ];
            foreach ($this->userInfoQueries($col('requester_id'), true) as $k => $iq) $q["ui.{$k}"] = $iq;
            $r = $this->fetchTogether($q);
        }

        $tabs  = $this->readCountVariants($r['counts'][0] ?? [], $aliases);
        $rows  = $this->hydrateRows(AccessRequest::class, $r['page']);
        $total = !$searching ? $tabs[$tab] : ($rows->isNotEmpty() ? (int) $rows->first()->cv_page_total : ($pg > 1 ? (clone $search)->count() : 0));
        if (!$total) $rows = $rows->take(0);
        $creds  = $this->hydrateRows(Credential::class, $r['creds'])->keyBy('id');
        $reqers = $this->hydrateRows(User::class, $r['requesters'])->keyBy('id');
        $people = $this->hydrateRows(User::class, $r['people'])->keyBy('id');
        $rows->each(function ($a) use ($creds, $reqers, $people) {
            if (array_key_exists('cv_page_total', $a->getAttributes())) $a->offsetUnset('cv_page_total');
            $a->setRelation('credential', $a->credential_id ? $creds->get((int) $a->credential_id) : null);
            $a->setRelation('requester', $a->requester_id ? $reqers->get((int) $a->requester_id) : null);
            foreach (self::REQUEST_PEOPLE as $rel => $fk) $a->setRelation($rel, $a->{$fk} ? $people->get((int) $a->{$fk}) : null);
        });
        $this->fillUserInfo(array_map(fn ($x) => (int) $x['id'], $r['ui.users']), ['users' => $r['ui.users'], 'emps' => $r['ui.emps'], 'deps' => $r['ui.deps']]);
        // branchAdminIds() for each row's branch, from the admins read with the permission check.
        foreach ($rows as $a) {
            $b = $this->requestBranch($a);
            if ($b && !array_key_exists("badmins:{$u->client_id}:{$b}", $this->memo)) {
                $this->memo["badmins:{$u->client_id}:{$b}"] = $admins->where('user_type', 'branch_user')->filter(fn ($x) => (int) $x['branch_id'] === $b)
                    ->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
            }
        }
        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $per, $pg, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);

        return response()->json([
            'status' => true,
            'data'   => collect($page->items())->map(fn ($r) => $this->requestRow($r, $u))->values(),
            'tabs'   => $tabs,
            'meta'   => $this->pageMeta($page),
        ], 200);
    }

    public function accessRequest(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $this->sweepUnlocks($u->client_id);
        $r = $this->findRequest($u, $id);

        return response()->json(['status' => true, 'data' => $this->requestRow($r, $u)], 200);
    }

    public function requestAccess(Request $request, int $id)
    {
        // Round trip 2: the requester's whole vault context, the permission check and the
        // credential. Round trip 3: the access check plus everything the checks below
        // read — the company's active admins (branch pool, notify), the reporting manager,
        // an open request and today's wrong codes on this credential (were ~9 reads in a row).
        $me  = $request->user();
        $cid = (int) ($me?->client_id ?? 0);
        $mine = fn () => AccessRequest::where('credential_id', $id)->where('requester_id', $me?->id ?? 0);
        $extra = [
            'admins'  => User::where('client_id', $cid)->where('status', 'active')->whereIn('user_type', ['client_admin', 'branch_user'])
                ->orderBy('id')->select(['id', 'user_type', 'branch_id']),
            'open'    => $mine()->whereIn('status', AccessRequest::OPEN)->limit(1),
            'otp'     => $mine()->where('created_at', '>=', now()->subDay())->selectRaw('coalesce(sum(otp_attempts), 0) as n'),
        ];
        if ($me) {
            // managerOf(): the reporting manager's employee row and its resolved user id.
            $extra['mgr'] = Employee::where('client_id', $cid)->whereIn('id', $this->employeeOfQuery($me)->select('reporting_manager_id'))
                ->select(['id', 'user_id', 'emp_code', 'client_id'])
                ->selectSub(User::query()->select('users.id')->whereColumn('users.employee_code', 'employees.emp_code')->whereColumn('users.client_id', 'employees.client_id')->limit(1), '_resolved');
        }
        [$u, , $x] = $this->preloadCredential($request, $id, true, $extra);
        if ($x) $this->primeRequestAccess($u, $x);
        $d = $request->validate([
            'reason'           => ['nullable', 'string', 'max:300'],
            'duration_minutes' => ['nullable', 'integer', Rule::in(AccessRequest::DURATIONS)],
        ]);
        $this->sweepUnlocks($u->client_id);
        [$c] = $this->findInVault($u, $id, 'critical', self::RANK_VIEW,
            'Your access is Use Only — there is nothing for you to unlock on this credential.');
        if ($this->opensDirectly($u, $c)) {
            $this->reject('You are the Vault Admin for this branch — open this credential directly.', null, 409);
        }
        $pol = Policy::for($u->client_id);

        $steps       = $c->lockSteps();
        $adminStep   = in_array('admin', $steps, true);
        $managerStep = in_array('manager', $steps, true);
        $otpStep     = in_array('otp', $steps, true);
        if (!$steps) $this->reject('This credential is not locked — open it directly.', null, 409);

        $reason = trim((string) ($d['reason'] ?? ''));
        if ($adminStep && mb_strlen($reason) < 10) {
            $this->reject('Please give a reason (at least 10 characters).', 'reason');
        }
        if ($adminStep && empty($d['duration_minutes'])) {
            $this->reject('Choose how long you need access.', 'duration_minutes');
        }
        $d['duration_minutes'] = $adminStep ? (int) $d['duration_minutes'] : AccessRequest::DEFAULT_MINUTES;
        if ($d['duration_minutes'] > $pol['cp_max_minutes']) {
            $this->reject("Policy allows an unlock window of up to {$pol['cp_max_minutes']} minutes.", 'duration_minutes');
        }
        $otpToday = array_key_exists('pf.ra.otp', $this->memo) ? $this->memo['pf.ra.otp']
            : AccessRequest::where('credential_id', $c->id)->where('requester_id', $u->id)->where('created_at', '>=', now()->subDay())->sum('otp_attempts');
        if ($otpStep && $otpToday >= self::OTP_DAILY_LIMIT) {
            $this->reject('Too many wrong 2-step codes on this credential today. Try again tomorrow, or ask the owner to unlock it with you.', null, 429);
        }
        if ($otpStep && !$c->twoStepLinked()) {
            $this->reject('2-step verification for this credential has not been linked yet. Ask the owner to link it first.', null, 409);
        }

        $adminId = null;
        if ($adminStep) {
            $pool = array_values(array_diff($this->branchAdminIds($u->branch_id, $u->client_id), [$u->id]));
            if (!$pool) $this->reject('Your branch has no Branch Admin (Vault Admin) to approve this. Ask your administrator to assign one.', null, 409);
            $adminId = $c->lock_admin_user_id ?: ($pol['cp_admin_user_id'] ?: null);
            if (!in_array((int) $adminId, $pool, true)) $adminId = $pool[0];
        }
        $managerId = null;
        if ($managerStep) {
            $managerId = $c->lock_manager_user_id ?: $this->managerOf($u);
            if (!$managerId || $managerId === $u->id) {
                $this->reject('You have no reporting manager to approve this. Ask HR to set one, or the owner to change the protection steps.', null, 409);
            }
        }

        $open = array_key_exists('pf.ra.open', $this->memo) ? $this->memo['pf.ra.open']
            : AccessRequest::where('credential_id', $c->id)->where('requester_id', $u->id)->whereIn('status', AccessRequest::OPEN)->first();
        if ($open) {
            return response()->json([
                'status'  => false,
                'message' => "You already have an open request ({$open->code}) for this credential.",
                'data'    => $this->requestRow($this->loadRequestRelations($open), $u),
            ] + $this->detailPart($request, $u, $c->id), 409);
        }

        $req = $this->inTransaction('raise the access request', function () use ($u, $c, $d, $reason, $adminStep, $managerStep, $otpStep, $adminId, $managerId) {
            try {
                $req = AccessRequest::create([
                    'client_id'        => $u->client_id,
                    'branch_id'        => $u->branch_id,
                    'code'             => $this->nextCode('credvault_access_requests', 'REQ', $u->client_id, $u->branch_id),
                    'credential_id'    => $c->id,
                    'requester_id'     => $u->id,
                    'reason'           => $reason ?: null,
                    'duration_minutes' => $d['duration_minutes'],
                    'admin_required'   => $adminStep,
                    'admin_user_id'    => $adminId,
                    'admin_status'     => $adminStep ? 'pending' : null,
                    'manager_required' => $managerStep,
                    'manager_user_id'  => $managerId,
                    'manager_status'   => (!$adminStep && $managerStep) ? 'pending' : null,
                    'otp_required'     => $otpStep,
                    'status'           => ($adminStep || $managerStep) ? 'pending' : 'approved',
                ]);
            } catch (QueryException $e) {
                $this->reject('You already have an open request for this credential.', null, 409);
            }
            $this->audit($u, 'request', $c, "Access requested for {$d['duration_minutes']} min" . ($reason ? " — {$reason}" : ''),
                ['request_id' => $req->id], 'Critical Vault');
            $req->setRelation('credential', $c);
            $this->notifyStage($req, $u->name);

            return $req;
        });

        $this->loadRequestRelations($req);

        return response()->json(['status' => true, 'message' => "Request {$req->code} raised.", 'data' => $this->requestRow($req, $u)]
            + $this->detailPart($request, $u, $c->id) + $this->listPart($request, $u), 201);
    }

    /**
     * Hand requestAccess()'s prefetched rows to the memos its helpers read:
     * adminIds / branchAdminIds / liveAdmin (from the active admins), managerOf, and
     * the open-request and wrong-code checks. Anything not primed is read as before.
     */
    protected function primeRequestAccess(User $u, array $x): void
    {
        $cid    = (int) $u->client_id;
        $admins = collect($x['admins']);
        $this->memo["admins:{$cid}"] = $admins->where('user_type', 'client_admin')->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
        if ($u->branch_id) {
            $this->memo["badmins:{$cid}:{$u->branch_id}"] = $admins->where('user_type', 'branch_user')
                ->filter(fn ($a) => (int) $a['branch_id'] === (int) $u->branch_id)->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
        }
        // liveAdmin(): an active client admin or branch user of this company.
        foreach ($admins as $a) $this->memo["liveadmin:{$cid}:" . (int) $a['id']] = (int) $a['id'];

        $this->memo['pf.ra.open'] = $x['open'] ? $this->hydrateRows(AccessRequest::class, $x['open'])->first() : null;
        $this->memo['pf.ra.otp']  = (int) ($x['otp'][0]['n'] ?? 0);

        // managerOf(): reporting_manager_user_id when set, else the manager employee's resolved user.
        if (array_key_exists('mgr', $x) && !array_key_exists("mgr:{$u->id}", $this->memo)) {
            $e = $this->employeeOf($u);   // read with the permission check
            if (!$e) {
                $this->memo["mgr:{$u->id}"] = null;
            } elseif ($e->reporting_manager_user_id) {
                $this->memo["mgr:{$u->id}"] = (int) $e->reporting_manager_user_id;
            } elseif (!$e->reporting_manager_id) {
                $this->memo["mgr:{$u->id}"] = null;
            } else {
                $m = collect($x['mgr'])->firstWhere('id', (int) $e->reporting_manager_id);
                $this->memo["mgr:{$u->id}"] = !$m ? null
                    : ($m['user_id'] ? (int) $m['user_id'] : (empty($m['emp_code']) || $m['_resolved'] === null ? null : (int) $m['_resolved']));
            }
        }
    }

    public function approveRequest(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);
        $d = $request->validate(['note' => ['nullable', 'string', 'max:300']]);

        return $this->decide($u, $id, true, $d['note'] ?? null);
    }

    public function rejectRequest(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);
        $d = $request->validate(['note' => ['nullable', 'string', 'max:300']]);

        return $this->decide($u, $id, false, filled($d['note'] ?? null) ? trim($d['note']) : 'Not approved at this time');
    }

    public function raiseManager(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);

        $r = $this->inTransaction('forward to the reporting manager', function () use ($u, $id) {
            $r = $this->findRequest($u, $id, true);
            if ($r->requester_id !== $u->id)   $this->reject('Only the person who raised the request can forward it.', null, 403);
            if ($r->status !== 'pending')       $this->reject('This request is no longer open.', null, 409);
            if (!$r->manager_required)          $this->reject('This request has no reporting-manager step.', null, 409);
            if ($r->admin_required && $r->admin_status !== 'approved') $this->reject('The Vault Admin has not approved this yet.', null, 409);
            if ($r->manager_status === 'approved') $this->reject('The reporting manager has already approved this.', null, 409);
            if ($r->manager_status === 'pending')  $this->reject('This request is already with the reporting manager.', null, 409);

            $r->update(['manager_status' => 'pending']);
            $this->audit($u, 'forward_mgr', $r->credential, "Request {$r->code} forwarded to the reporting manager", ['request_id' => $r->id], 'Access Requests');
            $this->notifyStage($r, $r->requester?->name ?? 'A colleague');

            return $r;
        });

        return response()->json([
            'status'  => true,
            'message' => 'Forwarded to the reporting manager.',
            'data'    => $this->requestRow($this->writtenRequest($r), $u),
        ] + $this->detailPart($request, $u, $r->credential_id) + $this->listPart($request, $u), 200);
    }

    public function cancelRequest(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);

        $r = $this->inTransaction('cancel the request', function () use ($u, $id) {
            $r = $this->findRequest($u, $id, true);
            if ($r->requester_id !== $u->id) $this->reject('Only the person who raised a request can cancel it.', null, 403);
            if (!in_array($r->status, ['pending', 'approved'], true)) $this->reject('This request is no longer open.', null, 409);

            $r->update(['status' => 'cancelled']);
            EmailOtp::forgetUnlock($r->id);
            $this->audit($u, 'cancel', $r->credential, "Request {$r->code} cancelled by requester", ['request_id' => $r->id], 'Critical Vault');

            return $r;
        });

        return response()->json(['status' => true, 'message' => 'Request cancelled.', 'data' => $this->requestRow($this->writtenRequest($r), $u)]
            + $this->detailPart($request, $u, $r->credential_id) + $this->listPart($request, $u), 200);
    }

    public function sendOtp(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);
        $r = $this->findRequest($u, $id);
        if ($r->requester_id !== $u->id) $this->reject('Only the person who raised the request can ask for its code.', null, 403);
        if ($r->status !== 'approved' || $r->currentStage() !== 'otp') $this->reject('This request is not waiting for a 2-step code.', null, 409);

        $cred = Credential::find($r->credential_id, ['id', 'client_id', 'vault', 'name', 'twofa_method', 'twofa_email', 'twofa_linked_at']);
        if (!$cred || $cred->twofa_method !== 'email' || !$cred->twoStepLinked()) {
            $this->reject('This credential uses the authenticator app — enter the code it shows.', null, 409);
        }
        $sent = EmailOtp::sendUnlock($r, $cred, $u);
        $this->audit($u, 'otp_sent', $cred, "Email code sent for request {$r->code} · {$sent['sent_to']}", ['request_id' => $r->id], 'Critical Vault');

        return response()->json(['status' => true, 'message' => "Code sent to {$sent['sent_to']}.", 'data' => $sent], 200);
    }

    public function verifyOtp(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);
        $d = $request->validate(['code' => ['required', 'regex:/^\d{6}$/']], ['code.regex' => 'Enter the 6-digit code.']);

        [$r, $ok] = $this->inTransaction('verify the code', function () use ($u, $id, $d) {
            $r = $this->findRequest($u, $id, true);
            if ($r->requester_id !== $u->id) $this->reject('Only the person who raised the request can enter its code.', null, 403);
            if ($r->status !== 'approved' || $r->currentStage() !== 'otp') {
                $this->reject('This request is not waiting for a 2-step code.', null, 409);
            }
            $cred = Credential::withTrashed()->find($r->credential_id,
                ['id', 'client_id', 'vault', 'twofa_method', 'twofa_email', 'twofa_linked_at', 'totp_secret', 'totp_linked_at']);
            if (!$cred || !$cred->twoStepLinked()) $this->reject('2-step verification for this credential is no longer linked.', null, 409);

            if ($cred->twofa_method === 'email') {
                $match = EmailOtp::checkUnlock($r->id, $d['code']);
                if ($match === null) $this->reject('No live email code for this request. Press “Send code” to get one.', 'code', 409);
            } else {
                $step = Totp::matchStep($cred->totp_secret, $d['code']);
                if ($step !== null && !Cache::add("credvault:totp-used:{$cred->id}:{$step}", 1, now()->addMinutes(3))) {
                    $this->reject('That code was just used. Wait for the next code in your authenticator app.', 'code');
                }
                $match = $step !== null;
            }
            if (!$match) {
                $r->otp_attempts++;
                if ($r->otp_attempts >= AccessRequest::MAX_OTP_ATTEMPTS) {
                    $r->fill(['status' => 'locked', 'locked_at' => now(), 'locked_reason' => 'otp_failed']);
                    EmailOtp::forgetUnlock($r->id);
                    $this->audit($u, 'otp_failed', $r->credential, AccessRequest::MAX_OTP_ATTEMPTS . ' wrong 2-step codes — approvals reset', ['request_id' => $r->id], 'Critical Vault');
                    if ($r->credential && $r->credential->owner_id !== $u->id) {
                        $this->notify([$r->credential->owner_id], 'otp_failed', 'Wrong 2-step codes',
                            "{$u->name} entered " . AccessRequest::MAX_OTP_ATTEMPTS . " wrong codes for {$r->credential->name}.",
                            ['credential_id' => $r->credential_id, 'url' => '/credentials-vault/critical-vault']);
                    }
                }
                $r->save();

                return [$r, false];
            }

            $r->otp_verified_at = now();
            $this->unlock($r, $u);

            return [$r, true];
        });

        if (!$ok) {
            $left = AccessRequest::MAX_OTP_ATTEMPTS - $r->otp_attempts;
            $this->reject($left > 0
                ? "Incorrect or expired code. {$left} attempt" . ($left === 1 ? '' : 's') . ' left.'
                : 'Too many wrong codes — the approvals were reset. Request access again.', 'code', $left > 0 ? 422 : 423);
        }

        return response()->json([
            'status'  => true,
            'message' => "Unlocked for {$r->duration_minutes} min.",
            'data'    => $this->requestRow($this->writtenRequest($r), $u),
        ] + $this->detailPart($request, $u, $r->credential_id) + $this->listPart($request, $u), 200);
    }

    public function lockRequest(Request $request, int $id)
    {
        $u = $this->tenantUser($request, ['sweep', 'policy']);

        $r = $this->inTransaction('lock the credential', function () use ($u, $id) {
            $r = $this->findRequest($u, $id, true);
            if ($r->requester_id !== $u->id && !$this->isAdmin($u)) $this->reject('Only the requester or a Vault Admin can lock this.', null, 403);
            if ($r->status !== 'unlocked') $this->reject('This credential is not unlocked.', null, 409);

            $r->update(['status' => 'locked', 'locked_at' => now(), 'locked_reason' => 'manual']);
            $this->audit($u, 'lock', $r->credential, 'Credential locked again', ['request_id' => $r->id], 'Critical Vault');

            return $r;
        });

        return response()->json(['status' => true, 'message' => 'Locked.', 'data' => $this->requestRow($this->writtenRequest($r), $u)]
            + $this->listPart($request, $u), 200);
    }

    /** ['detail' => …] for the response when the caller asked for it (detailAlong()), else nothing. */
    protected function detailPart(Request $request, User $u, ?int $credentialId): array
    {
        $d = $this->detailAlong($request, $u, $credentialId);

        return $d === null ? [] : ['detail' => $d];
    }

    /** ['list' => …] when the vault page sent its list query as `_list` (listAlong()): the page
     *  shows it instead of reloading the list with a second request after the action. */
    protected function listPart(Request $request, User $u): array
    {
        // An access request's steps change no list tab or badge count.
        $l = $this->listAlong($request, $u, ['add' => []]);

        return $l === null ? [] : ['list' => $l];
    }
}
