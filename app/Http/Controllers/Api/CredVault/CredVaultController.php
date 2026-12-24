<?php

namespace App\Http\Controllers\Api\CredVault;

use App\Http\Controllers\Controller;
use App\Mail\CredVaultShareMail;
use App\Mail\PasswordChangedMail;
use App\Models\Branch;
use App\Models\CredVault\AccessRequest;
use App\Models\CredVault\AuditLog;
use App\Models\CredVault\Credential;
use App\Models\CredVault\CredentialShare;
use App\Models\CredVault\Policy;
use App\Models\CredVault\Transfer;
use App\Models\Employee;
use App\Models\Masters\Departments;
use App\Models\Masters\Designations;
use App\Models\Module;
use App\Models\Permission;
use App\Models\User;
use App\Services\CredVault\EmailOtp;
use App\Services\CredVault\ExcelLock;
use App\Services\CredVault\ImportTemplate;
use App\Services\CredVault\PasswordGenerator;
use App\Services\CredVault\Totp;
use App\Services\CredVault\VaultFile;
use App\Support\BrandingResolver;
use App\Support\Settings;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class CredVaultController extends Controller
{
    protected const RANK_USE  = 0;
    protected const RANK_VIEW = 1;
    protected const RANK_COPY = 2;
    protected const RANK_FULL = 3;
    protected const OTP_DAILY_LIMIT = 6;

    protected const PAGE_SIZE   = 10;
    protected const IMPORT_TTL  = 1800;
    protected const FIELD_FILE_TYPES = 'pdf,jpg,jpeg,png,pem,crt,cer,pfx';
    protected const ATTACH_TYPES     = 'pdf,png,jpg,jpeg,webp,doc,docx,xls,xlsx,csv,txt';
    protected const FILE_MAX_KB = 10240;
    protected const MAX_EXTRA_ATTACHMENTS = 5;

    protected const LIGHT_COLUMNS = [
        'id', 'client_id', 'branch_id', 'code', 'vault', 'type', 'category_group', 'name', 'scope', 'owner_id', 'department_id',
        'url', 'username', 'risk', 'strength', 'has_password', 'twofa', 'twofa_method', 'twofa_email', 'rotation_days',
        'password_changed_at', 'secret_hash', 'lock_admin', 'lock_manager', 'lock_otp',
        'totp_linked_at', 'twofa_linked_at', 'created_at', 'updated_at',
    ];

    protected const REQUEST_RELATIONS = [
        'credential:id,client_id,branch_id,code,vault,name,type,category_group,risk,url,owner_id,twofa_method,twofa_email,deleted_at',
        'requester:id,name,designation,department_id,branch_id,employee_code,client_id,user_type',
        'adminUser:id,name,designation', 'managerUser:id,name,designation',
        'adminDecider:id,name,designation', 'managerDecider:id,name,designation',
    ];

    protected array $memo = [];

    public function meta(Request $request)
    {
        $u   = $this->tenantUser($request, ['policy', 'emp']);
        $pol = Policy::for($u->client_id);

        $types = array_map(fn ($k) => Credential::typeDef($k), array_keys(Credential::TYPES));

        return response()->json(['status' => true, 'data' => [
            'types'       => $types,
            'groups'      => collect(Credential::GROUPS)->map(fn ($g) => [
                'name' => $g, 'description' => Credential::GROUP_INFO[$g][0], 'icon' => Credential::GROUP_INFO[$g][1],
                'types' => collect($types)->where('group', $g)->pluck('key')->values(),
            ]),
            'risks'       => [
                ['key' => 'low', 'label' => 'Low'], ['key' => 'medium', 'label' => 'Medium'],
                ['key' => 'high', 'label' => 'High'], ['key' => 'critical', 'label' => 'Critical — needs approval to view'],
            ],
            'vaults'      => [
                ['key' => 'normal', 'label' => 'My Vault', 'prefix' => Credential::VAULT_PREFIX['normal'], 'risks' => ['low', 'medium', 'high'], 'two_step' => 'recorded'],
                ['key' => 'critical', 'label' => 'Critical Vault', 'prefix' => Credential::VAULT_PREFIX['critical'], 'risks' => ['critical'], 'two_step' => 'enforced'],
            ],
            'two_step_methods' => [
                ['key' => 'google', 'label' => 'Google Authenticator', 'description' => 'A 6-digit code from Google / Microsoft Authenticator or Authy'],
                ['key' => 'email',  'label' => 'Email code', 'description' => 'A 6-digit code sent by email', 'default_email' => EmailOtp::defaultInbox()],
            ],
            'rotations'   => array_merge([['days' => null, 'label' => 'No rotation']],
                array_map(fn ($d) => ['days' => $d, 'label' => "Every {$d} days"], Credential::ROTATIONS)),
            'strengths'   => Credential::STRENGTH_LABELS,
            'permissions' => [
                ['key' => 'use',  'label' => 'Use Only',    'description' => 'Launch / autofill, password hidden'],
                ['key' => 'view', 'label' => 'View',        'description' => 'Reveal the password'],
                ['key' => 'copy', 'label' => 'Copy',        'description' => 'Reveal and copy'],
                ['key' => 'full', 'label' => 'Full Access', 'description' => 'Edit, share and delete'],
            ],
            'share_durations'  => collect([[1, '1 day'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'No expiry']])
                ->filter(fn ($d) => $pol['share_max_days'] ? ($d[0] && $d[0] <= $pol['share_max_days']) : $d[0] !== 90)
                ->map(fn ($d) => ['days' => $d[0] ?: null, 'label' => $d[1], 'critical_allowed' => $d[0] !== 0])->values(),
            'unlock_durations' => array_values(array_filter(AccessRequest::DURATIONS, fn ($m) => $m <= $pol['cp_max_minutes'])),
            'audit_actions'    => collect(AuditLog::ACTIONS)->map(fn ($v, $k) => ['key' => $k, 'label' => $v[0], 'severity' => $v[1], 'verb' => AuditLog::VERBS[$k] ?? $v[0]])->values(),
            'file_types'       => ['attachments' => explode(',', self::ATTACH_TYPES), 'file_fields' => explode(',', self::FIELD_FILE_TYPES), 'max_mb' => self::FILE_MAX_KB / 1024, 'max_attachments' => self::MAX_EXTRA_ATTACHMENTS],
            'policy'           => $pol,
            'bin_days'         => ['normal' => Policy::binDays($pol, $this->binBranchFor($u)), 'critical' => Policy::binDays($pol, $this->binBranchFor($u))],
            'me'               => [
                'id'              => $u->id,
                'name'            => $u->name,
                'is_vault_admin'  => $this->isAdmin($u),
                'department_id'   => $this->deptOf($u),
                'manager_user_id' => $this->managerOf($u),
            ],
        ]], 200);
    }

    public function index(Request $request)
    {
        return $this->listCredentials($request, null);
    }

    public function devTotp(Request $request)
    {
        abort_unless(app()->environment('local'), 404);
        $u = $this->tenantUser($request);

        $rows = Credential::where('client_id', $u->client_id)->where('vault', 'critical')
            ->where('twofa_method', 'google')->whereNotNull('totp_secret')
            ->get(['id', 'code', 'name', 'totp_secret'])
            ->map(fn ($c) => ['id' => $c->id, 'code' => $c->code, 'name' => $c->name, 'totp' => Totp::code($c->totp_secret)])
            ->values();

        return response()->json([
            'status' => true,
            'note'   => 'LOCAL dev helper — live 2FA codes, valid ~30s. Never enable outside local.',
            'data'   => $rows,
        ], 200);
    }

    protected function listCredentials(Request $request, ?string $vault)
    {
        $u = $this->tenantUser($request, true);
        $f = $request->validate($this->listRules(['all', 'mine', 'team', 'shared', 'others']) + [
            'vault'              => ['nullable', Rule::in(Credential::VAULTS)],
            'risk'               => ['nullable', Rule::in(Credential::RISKS)],
            'type'               => ['nullable', Rule::in(array_keys(Credential::TYPES))],
            'group'              => ['nullable', Rule::in(Credential::GROUPS)],
            'department_id'      => ['nullable', 'integer', 'min:1'],
            'member_id'          => ['nullable', 'integer', 'min:1'],
            'member_employee_id' => ['nullable', 'integer', 'min:1'],
        ]);
        $this->sweepUnlocks($u->client_id);
        $tab = $f['tab'] ?? 'all';
        // Tab badge counts don't change when the user only switches tab or page,
        // so the client can ask to skip them (with_counts=0) and reuse the set it
        // already has — that drops the per-call count query on those navigations.
        // Absent param = true, so every existing caller is unaffected.
        $withCounts = !$request->has('with_counts') || $request->boolean('with_counts');

        $vault = $vault ?? ($f['vault'] ?? null);

        $member = $this->memberFilter($u, $f);
        $memberShareIds = null;
        if ($member) {
            $memberDept = $this->teamShareDept($member);
            $memberShareIds = CredentialShare::live()->where('client_id', $u->client_id)
                ->where(function ($s) use ($member, $memberDept) {
                    $s->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $member->id));
                    if ($memberDept) $s->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $memberDept));
                })->select('credential_id');
        }
        $memberFull = $member && $this->managesMember($u, $member);
        $base = $memberFull
            ? Credential::where('credvault_credentials.client_id', $u->client_id)
                ->where(fn ($w) => $w->where('owner_id', $member->id)->orWhereIn('credvault_credentials.id', $memberShareIds))
            : $this->visibleQuery($u, $vault === 'critical');
        if ($vault) $base->where('vault', $vault);
        if (!empty($f['risk']))  $base->where('risk', $f['risk']);
        if (!empty($f['type']))  $base->where('type', $f['type']);
        if (!empty($f['group'])) $base->where('category_group', $f['group']);
        $this->credentialSearch($base, $u, $f['q'] ?? null, $f['tz'] ?? null);

        $teamSide = clone $base;
        if (!empty($f['department_id'])) $teamSide->where('department_id', $f['department_id']);
        if ($member && !$memberFull) {
            $teamSide->where(fn ($w) => $w->where('owner_id', $member->id)
                ->orWhereIn('credvault_credentials.id', $memberShareIds));
        }

        $sharedIds = $this->sharedWithMeIds($u);
        $overseen = $this->overseenUserIds($u);
        $views = [
            'all'    => fn () => (clone $teamSide),
            'mine'   => fn () => (clone $base)->where('owner_id', $u->id),
            'team'   => fn () => $member ? (clone $teamSide)
                : (clone $teamSide)
                    ->where(fn ($w) => $w->where('scope', 'team')->when($overseen, fn ($q) => $q->orWhereIn('owner_id', $overseen)))
                    ->where('owner_id', '!=', $u->id)->whereNotIn('credvault_credentials.id', $sharedIds),
            'shared' => fn () => (clone $teamSide)->where('owner_id', '!=', $u->id)->whereIn('credvault_credentials.id', $sharedIds),
            'others' => fn () => (clone $teamSide)->where('owner_id', '!=', $u->id),
        ];
        $q = $views[$tab]();
        $q->select(self::LIGHT_COLUMNS)->orderByDesc('updated_at')->orderByDesc('id');
        $per = (int) ($f['per_page'] ?? self::PAGE_SIZE);
        $pg  = (int) ($f['page'] ?? 1);

        $tabs = [];
        $page = null;
        $known = $request->attributes->get('cv_known_tabs');
        if ($withCounts && is_array($known) && isset($known[$tab]) && !$member && empty($f['department_id'])) {
            // A list sent back with a write (listAlong) whose badge counts are already known:
            // the page rows only, no count of the whole view.
            $tabs = $known;
            $total = (int) $known[$tab];
            $rows = $total ? $this->fetchTogether(['page' => $this->pageRowsQuery($views[$tab](), $pg, $per)])['page'] : [];
            $page = new \Illuminate\Pagination\LengthAwarePaginator($rows ? $this->hydrateRows(Credential::class, $rows) : collect(), $total, $per, $pg, [
                'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
            ]);
        } elseif ($withCounts) {
            $sharedBy = CredentialShare::live()->where('client_id', $u->client_id)
                ->whereIn('credential_id', Credential::where('client_id', $u->client_id)->where('owner_id', $u->id)->select('id'));
            $this->shareSearch($sharedBy, $u, $f['q'] ?? null);
            // The Shared By Me badge rides along in the tab-count query (as a sub-select).
            $counted = $this->tabCountsQuery($teamSide, $u, $member, $overseen, $sharedIds, !empty($f['department_id']), $sharedBy, $views);
            if ($counted) {
                // The badges and the page in ONE round trip (were two, or seven with a
                // member picked). The active tab's badge IS the page total (same view
                // query), as paginate() was given.
                [$countQueries, $read] = $counted;
                $r = $this->fetchTogether($countQueries + ['page' => $this->pageRowsQuery($views[$tab](), $pg, $per)]);
                $tabs = $read($r, $base);
                $total = $tabs[$tab] ?? 0;
                $page = new \Illuminate\Pagination\LengthAwarePaginator($total ? $this->hydrateRows(Credential::class, $r['page']) : collect(), $total, $per, $pg, [
                    'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
                ]);
            } else {
                $tabs = $this->tabCounts($views, $teamSide, $base, $u, $member, $overseen, $sharedIds, !empty($f['department_id']), $sharedBy);
            }
        }

        $page ??= $withCounts
            ? $q->paginate($per, ['*'], 'page', $pg, $tabs[$tab] ?? null)
            : $this->credentialPage($views[$tab](), $pg, $per);

        $items  = collect($page->items());
        // Owner + department (the eager loads) and the page's share reads, in one round trip.
        $this->prefetchPage($u, $items);
        $access = $this->accessMap($items, $u, true);
        $reqs   = $this->openRequestsFor($u, $items->filter(fn ($c) => $c->isProtected())->pluck('id')->all());
        $shares = $this->liveShareCounts($items->pluck('id')->all());
        $pol    = Policy::for($u->client_id);
        $this->primeSharedToMeBy($u, array_keys($access));

        return response()->json([
            'status' => true,
            'data'   => $items->map(fn ($c) => $this->row($c, $u, $pol, $access[$c->id] ?? null, $reqs[$c->id] ?? null, $shares[$c->id]['n'] ?? 0))->values(),
            'tabs'   => $tabs,
            'member' => $member ? ['id' => $member->id, 'name' => $member->name, 'designation' => $member->designation] : null,
            'meta'   => $this->pageMeta($page),
        ], 200);
    }

    /**
     * The five tab badge counts (all / mine / team / shared / others) in ONE
     * database round-trip instead of five, using Postgres `count(*) filter`.
     *
     * The remote DB makes every query a network hop, and these badges were five
     * of them on every list load, tab switch and search keystroke. The FILTER
     * predicates mirror the $views closures EXACTLY, so the numbers are
     * identical — only the round-trip count changes.
     *
     * Two deliberate fallbacks keep it provably correct:
     *   · when a member is being viewed ($member), that path adds extra scoping
     *     to each view, so we keep the exact per-view counting there;
     *   · `mine` reads from $base, which equals $teamSide only when no
     *     department filter is applied — with one, `mine` is counted separately.
     *
     * $sharedIds / $overseen are credential/user ids sourced from the database,
     * so inlining them as an integer list is injection-safe and avoids threading
     * sub-query bindings through the FILTER clauses twice.
     */
    protected function tabCounts(array $views, Builder $teamSide, Builder $base, User $u, ?User $member, array $overseen, Builder $sharedIds, bool $hasDept, ?Builder $sharedBy = null): array
    {
        if ($member) {
            $out = array_map(fn ($v) => $v()->count(), $views);
            if ($sharedBy) $out['sharedby'] = $sharedBy->count();
            return $out;
        }

        [$queries, $read] = $this->tabCountsQuery($teamSide, $u, null, $overseen, $sharedIds, $hasDept, $sharedBy);

        return $read(['counts' => [(array) $queries['counts']->toBase()->first()]], $base);
    }

    /**
     * tabCounts()' single count query, unrun, and the reader that turns its row into
     * the badges — so a caller can send it with the page (fetchTogether). Null on the
     * member path, which counts each view on its own.
     */
    protected function tabCountsQuery(Builder $teamSide, User $u, ?User $member, array $overseen, Builder $sharedIds, bool $hasDept, ?Builder $sharedBy = null, array $views = []): ?array
    {
        if ($member) {
            if (!$views) return null;
            // The member path counts each view on its own (as tabCounts() does); the counts
            // still go to the database together: one query per view, one round trip.
            $queries = [];
            foreach ($views as $k => $v) $queries["count.{$k}"] = $v()->toBase()->selectRaw('count(*) as n');
            if ($sharedBy) $queries['count.sharedby'] = (clone $sharedBy)->toBase()->selectRaw('count(*) as n');
            $read = function (array $rows) use ($views, $sharedBy): array {
                $out = [];
                foreach ($views as $k => $_) $out[$k] = (int) ($rows["count.{$k}"][0]['n'] ?? 0);
                if ($sharedBy) $out['sharedby'] = (int) ($rows['count.sharedby'][0]['n'] ?? 0);

                return $out;
            };

            return [$queries, $read];
        }

        $uid     = (int) $u->id;
        $intList = static function (array $ids): string {
            $ids = array_values(array_filter(array_map('intval', $ids), fn ($n) => $n > 0));
            return implode(',', $ids);
        };

        // "Shared with me" as the same sub-query the tab views use (credential_id is
        // NOT NULL, so NOT IN behaves as it did over the id list read beforehand) —
        // one round trip fewer than reading the ids first.
        $sharedSub   = (clone $sharedIds)->toBase();
        $inShared    = "credvault_credentials.id in ({$sharedSub->toSql()})";
        $notInShared = "credvault_credentials.id not in ({$sharedSub->toSql()})";
        $overseenOr  = $overseen ? ' or owner_id in (' . $intList($overseen) . ')'  : '';

        $select = [
            'count(*) as all_c',
            "count(*) filter (where owner_id <> $uid) as others_c",
            "count(*) filter (where owner_id <> $uid and $inShared) as shared_c",
            "count(*) filter (where (scope = 'team'$overseenOr) and owner_id <> $uid and $notInShared) as team_c",
        ];
        if (!$hasDept) {
            $select[] = "count(*) filter (where owner_id = $uid) as mine_c";
        }

        // Bindings in textual order: the sub-query appears in shared_c, then in team_c.
        $countQ = (clone $teamSide)->selectRaw(implode(', ', $select), array_merge($sharedSub->getBindings(), $sharedSub->getBindings()));
        if ($sharedBy) $countQ->selectSub((clone $sharedBy)->selectRaw('count(*)'), 'sharedby_c');

        $read = function (array $rows, Builder $base) use ($hasDept, $u, $sharedBy): array {
            $row = (array) ($rows['counts'][0] ?? []);
            $out = [
                'all'    => (int) ($row['all_c'] ?? 0),
                'mine'   => $hasDept ? (clone $base)->where('owner_id', $u->id)->count() : (int) ($row['mine_c'] ?? 0),
                'team'   => (int) ($row['team_c'] ?? 0),
                'shared' => (int) ($row['shared_c'] ?? 0),
                'others' => (int) ($row['others_c'] ?? 0),
            ];
            if ($sharedBy) $out['sharedby'] = (int) ($row['sharedby_c'] ?? 0);

            return $out;
        };

        return [['counts' => $countQ], $read];
    }

    protected function memberFilter(User $u, array $f): ?User
    {
        if (!empty($f['member_employee_id'])) {
            $e = Employee::where('client_id', $u->client_id)->find($f['member_employee_id'], ['id', 'user_id', 'emp_code', 'client_id'])
                ?? $this->reject('That person is not part of your company.', 'member_employee_id', 404);
            $f['member_id'] = $e->resolved_user_id
                ?? $this->reject('This person has no CredVault login yet, so nothing is shared with them.', 'member_employee_id', 422);
        }
        if (empty($f['member_id'])) return null;

        return User::where('client_id', $u->client_id)->find($f['member_id'], ['id', 'name', 'designation', 'department_id', 'branch_id', 'client_id', 'employee_code', 'user_type'])
            ?? $this->reject('That person is not part of your company.', 'member_id', 404);
    }

    protected function credentialSearch(Builder $q, User $u, ?string $term, ?string $tz = null): void
    {
        if ($term === null || trim($term) === '') return;
        $like  = $this->likeTerm($term);
        $needle = mb_strtolower(trim($term));
        $types = collect(Credential::TYPES)->filter(fn ($t) => str_contains(mb_strtolower($t[0]), $needle))->keys()->all();
        $risks  = array_values(array_filter(Credential::RISKS, fn ($r) => str_contains($r, $needle)));
        $levels = array_keys(array_filter(Credential::STRENGTH_LABELS, fn ($l) => $l !== '' && str_contains(mb_strtolower($l), $needle)));
        $twofa  = array_keys(array_filter(['yes' => 'enabled', 'no' => 'disabled', 'na' => 'n/a'], fn ($l) => str_contains($l, $needle)));
        $scopes = array_values(array_filter(['personal', 'team'], fn ($s) => str_contains($s, $needle)));
        // The date match formats two timestamps on every row, the costliest part of a search
        // on a large vault, so it runs only when the term could appear in a shown date at all.
        $dates  = $this->couldBeShownDate($needle)
            ? array_map(fn ($col) => $this->shownDateSql("credvault_credentials.{$col}", $tz ?? self::AUDIT_TZ), ['created_at', 'updated_at'])
            : [];

        $q->where(function ($w) use ($like, $types, $risks, $levels, $twofa, $scopes, $dates, $u) {
            foreach (['name', 'code', 'username', 'url', 'category_group'] as $col) {
                $w->orWhereRaw("lower(coalesce(credvault_credentials.{$col}, '')) like ?", [$like]);
            }
            foreach ($dates as $sql) $w->orWhereRaw("{$sql} like ?", [$like]);
            if ($types) $w->orWhereIn('credvault_credentials.type', $types);
            if ($risks) $w->orWhereIn('credvault_credentials.risk', $risks);
            if ($levels) $w->orWhere(fn ($s) => $s->where('credvault_credentials.has_password', true)->whereIn('credvault_credentials.strength', $levels));
            if ($twofa) $w->orWhereIn('credvault_credentials.twofa', $twofa);
            if ($scopes) $w->orWhereIn('credvault_credentials.scope', $scopes);
            $w->orWhereIn('owner_id', User::where('client_id', $u->client_id)->whereRaw('lower(name) like ?', [$like])->select('id'));
        });
    }

    /**
     * Whether $needle (lower-cased) can be part of a date as shownDateSql() renders it
     * ("13/11/2026 13 nov 2026 12:18"): only digits, '/', ':', spaces and the letters of
     * one three-letter month. False means no row's date can match, so the date clause is
     * skipped and the search returns exactly what it did with it.
     */
    protected function couldBeShownDate(string $needle): bool
    {
        if ($needle === '' || preg_match('~[^0-9/: a-z]~', $needle)) return false;
        $months = 'jan feb mar apr may jun jul aug sep oct nov dec';
        foreach (preg_split('~[^a-z]+~', $needle, -1, PREG_SPLIT_NO_EMPTY) as $run) {
            if (strlen($run) > 3) return false;
            $hit = false;
            foreach (explode(' ', $months) as $m) if (str_contains($m, $run)) { $hit = true; break; }
            if (!$hit) return false;
        }

        return true;
    }

    /** A UTC timestamp column as the table shows it in the viewer's zone, lower-cased:
     *  "13/11/2026 13 nov 2026 12:18" (Credential ID date, then Last Updated date and time). */
    protected function shownDateSql(string $col, string $tz): string
    {
        if (DB::getDriverName() === 'pgsql') {
            $local = "(({$col} AT TIME ZONE 'UTC') AT TIME ZONE " . DB::getPdo()->quote($tz) . ')';
            return "lower(to_char({$local}, 'DD/MM/YYYY DD Mon YYYY HH24:MI'))";
        }
        $offset = DB::getPdo()->quote(now($tz)->format('P'));
        return "lower(date_format(convert_tz({$col}, '+00:00', {$offset}), '%d/%m/%Y %d %b %Y %H:%i'))";
    }

    public function show(Request $request, int $id)
    {
        // Round trip 2: permission, vault context and the credential row itself.
        $u = $this->tenantUser($request, ['sweep', 'policy', 'teamdept'], [
            'cred' => fn (User $x) => $this->credentialRowQuery($x, $id),
        ]);
        $this->sweepUnlocks($u->client_id);
        $c = $this->credentialFromRow($this->memo['also:cred'][0] ?? null) ?? $this->reject('Credential not found.', null, 404);
        // Round trip 3: everything the access check and the detail read about it
        // (was 10–18 reads one after another). The logic below is unchanged; it finds
        // each answer in the memo its helper already checks.
        $this->prefetchDetail($u, $c);
        [$c, $acc] = $this->findCredential($u, $id);
        $d = $this->detail($c, $u, $acc, true);

        $body = ['status' => true, 'data' => $d];
        // ?with_activity=1 (the details drawer): an unlocked credential's first activity page rides
        // along, so the drawer does not ask for it with a second request after this one.
        if ($request->boolean('with_activity') && empty($d['locked']) && ($a = $this->activityAlong($u, $id))) {
            $body['activity'] = $a;
        }

        return response()->json($body, 200);
    }

    /**
     * GET credentials/{id}/activity (page 1) for show(), read by a new controller instance:
     * the same answer as that request, with its own access check. Null when it cannot be
     * read (the drawer then asks for it as before).
     */
    protected function activityAlong(User $u, int $id): ?array
    {
        $sub = Request::create("/api/credvault/credentials/{$id}/activity", 'GET', ['page' => 1]);
        $sub->setUserResolver(fn () => $u);
        try {
            $res = app(self::class)->activity($sub, $id);
            return $res->getStatusCode() === 200 ? $res->getData(true) : null;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Round trip 2 of a single-credential endpoint: the permission check, $warm context
     * and the credential row, together. A non-owner's access check (accessMap) is then
     * read in ONE more round trip, with any $extra queries (key => query) the endpoint
     * needs; their rows are returned. findCredential() afterwards uses the row and the
     * primed memos, and still rejects exactly as before (a missing row falls through to
     * its own query and 404).
     */
    protected function preloadCredential(Request $request, int $id, bool|array $warm = ['teamdept'], array $extra = []): array
    {
        $u = $this->tenantUser($request, $warm, ['cred' => fn (User $x) => $this->credentialRowQuery($x, $id)]);
        $c = $this->credentialFromRow($this->memo['also:cred'][0] ?? null);
        if (!$c) return [$u, null, []];

        [$q, $info] = $this->accessQueries($u, $c);
        $infoMissing = $this->userInfoMissing(array_values(array_unique($info)));
        foreach ($infoMissing ? $this->userInfoQueries($infoMissing) : [] as $k => $iq) $q["pf.ui.{$k}"] = $iq;
        foreach ($extra as $k => $eq) $q["x.{$k}"] = $eq;
        if (!$q) return [$u, $c, []];

        $r = $this->fetchTogether($q);
        $this->primeAccess($u, $c, $r, $infoMissing);
        $out = [];
        foreach ($extra as $k => $_) $out[$k] = $r["x.{$k}"];

        return [$u, $c, $out];
    }

    /** The reads accessMap() makes for one credential a non-owner opens; [queries, userInfo ids]. */
    protected function accessQueries(User $u, Credential $c): array
    {
        if ($c->owner_id === $u->id) return [[], []];
        $q = $this->contextQueries($u, ['emp', 'tree', 'heads', 'overseen', 'teamdept']);
        $q['pf.myshares'] = $this->mySharesQuery([$c->id], $u, $this->teamShareDept($u), false);
        $info = [];
        if ($c->scope === 'team' && !$this->isAdmin($u)) {
            $q['pf.owners'] = User::whereKey($c->owner_id)->select(self::TEAM_OWNER_COLUMNS);
            $info[] = (int) $c->owner_id;
        }
        if (!in_array($u->user_type, self::ADMIN_TYPES, true)) $info[] = (int) $u->id;   // levelOfUser($u)

        return [$q, $info];
    }

    /** Hand accessQueries() rows (and userInfo rows under pf.ui.*) to the memos accessMap() reads. */
    protected function primeAccess(User $u, Credential $c, array $r, array $infoMissing): void
    {
        $this->primeContext($u, $r);
        if ($infoMissing) $this->fillUserInfo($infoMissing, ['users' => $r['pf.ui.users'], 'emps' => $r['pf.ui.emps'], 'deps' => $r['pf.ui.deps']]);
        if (isset($r['pf.myshares'])) $this->memo[$this->mySharesKey([$c->id], $this->teamShareDept($u), false)] = $this->hydrateRows(CredentialShare::class, $r['pf.myshares']);
        if (isset($r['pf.owners'])) $this->memo['pf.owners:' . $c->owner_id] = $this->hydrateRows(User::class, $r['pf.owners'])->keyBy('id');
    }

    /** credential:… columns of a share's credential relation (detail's share list). */
    protected const SHARE_CREDENTIAL_COLUMNS = ['id', 'code', 'name', 'type', 'risk', 'url', 'category_group', 'updated_at'];

    /**
     * findCredential()'s row with its owner (live users only, as the owner:id,name
     * eager load), the owner's branch (opensDirectly) and the department name in the
     * same row.
     */
    protected function credentialRowQuery(User $u, int $id): Builder
    {
        $t = 'credvault_credentials';
        $owner = fn (string $col) => User::query()->select("users.{$col}")->whereColumn('users.id', "{$t}.owner_id")->limit(1);
        $dept  = fn (string $col) => Departments::query()->select($col)->whereColumn((new Departments)->getQualifiedKeyName(), "{$t}.department_id")->limit(1);

        return Credential::where("{$t}.client_id", $u->client_id)->whereKey($id)->select("{$t}.*")
            ->selectSub($owner('id'), '_pf_owner_id')->selectSub($owner('name'), '_pf_owner_name')->selectSub($owner('branch_id'), '_pf_owner_branch')
            ->selectSub($dept('id'), '_pf_dept_id')->selectSub($dept('name'), '_pf_dept_name')
            ->limit(1);
    }

    /**
     * Credential::where(client)->with(['owner:id,name', 'department:id,name'])->find($id)
     * in one query: owner / department read as sub-selects of the row, set as the same
     * relations (id + name; null for a missing or deleted row), and stripped from the
     * attributes with the original re-synced, so the model saves exactly as a plain find().
     */
    protected function loadCredentialRow(User $u, int $id): ?Credential
    {
        $c = $this->credentialRowQuery($u, $id)->first();
        if (!$c) return null;
        $attrs = $c->getAttributes();
        $x = [];
        foreach ($attrs as $k => $v) {
            if (str_starts_with($k, '_pf_')) { $x[substr($k, 4)] = $v; unset($attrs[$k]); }
        }
        $c->setRawAttributes($attrs, true);
        $c->setRelation('owner', $x['owner_id'] !== null ? (new User)->newFromBuilder(['id' => $x['owner_id'], 'name' => $x['owner_name']]) : null);
        $c->setRelation('department', $c->department_id && $x['dept_id'] !== null ? (new Departments)->newFromBuilder(['id' => $x['dept_id'], 'name' => $x['dept_name']]) : null);

        return $c;
    }

    /** A credentialRowQuery() row as the model findCredential() would load; null when there is none. */
    protected function credentialFromRow(?array $row): ?Credential
    {
        if (!$row) return null;
        $x = [];
        foreach ($row as $k => $v) {
            if (str_starts_with($k, '_pf_')) { $x[substr($k, 4)] = $v; unset($row[$k]); }
        }
        $c = $this->hydrateRows(Credential::class, [$row])->first();
        $c->setRelation('owner', $x['owner_id'] !== null ? (new User)->newFromBuilder(['id' => $x['owner_id'], 'name' => $x['owner_name']]) : null);
        $c->setRelation('department', $c->department_id && $x['dept_id'] !== null ? (new Departments)->newFromBuilder(['id' => $x['dept_id'], 'name' => $x['dept_name']]) : null);
        $this->memo["ownerbranch:{$c->owner_id}"] = (int) ($x['owner_branch'] ?? 0);

        return $this->memo["pf.cred:{$c->id}"] = $c;
    }

    /**
     * Models from fetchTogether() rows, as Eloquent builds them from PDO: row_to_json
     * hands a json column back decoded, so it is encoded again for the array cast;
     * timestamps arrive ISO formatted and parse to the same instant.
     */
    protected function hydrateRows(string $class, array $rows): Collection
    {
        return $class::hydrate(array_map(fn ($r) => array_map(fn ($v) => is_array($v) ? json_encode($v) : $v, $r), $rows));
    }

    /** A model holding only these attributes of $from (an eager load with a column list). */
    protected function partialModel(\Illuminate\Database\Eloquent\Model $from, array $columns): \Illuminate\Database\Eloquent\Model
    {
        return $from->newFromBuilder(array_intersect_key($from->getAttributes(), array_flip($columns)));
    }

    /**
     * Everything show() reads about one credential, in ONE round trip, handed to the
     * memos the helpers already consult: the access check for a non-owner (context,
     * my shares, the team owner, user info), the open and last access requests with
     * their people, share counts, who shared it with me, approvers, the reporting
     * manager, the share list and the user briefs. Reads that turn out not to be
     * needed cost nothing extra; anything not primed is read by the helper as before.
     */
    protected function prefetchDetail(User $u, Credential $c): void
    {
        $cid   = (int) $u->client_id;
        $pol   = Policy::for($cid);
        $steps = $c->lockSteps();
        $owner = $c->owner_id === $u->id;
        $dept  = $this->teamShareDept($u);
        $mine  = fn ($q) => $q->where(function ($w) use ($u, $dept) {
            $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
            if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
        });
        // findCredential() → accessMap() for a non-owner.
        [$q, $info] = $this->accessQueries($u, $c);

        // detail() → row() / unlockPlan() / last request / share list.
        $q['pf.breakdown'] = $this->shareBreakdownQuery([$c->id]);
        if (!array_key_exists("sharedby:{$u->id}:{$c->id}", $this->memo)) {
            $by = fn () => $mine(CredentialShare::live()->where('client_id', $cid)->where('credential_id', $c->id))
                ->whereNotNull('shared_by')->where('shared_by', '!=', $u->id);
            $q['pf.sharedby'] = $by()->select(['id', 'shared_by']);
            $q['pf.sharers']  = User::whereIn('id', $by()->select('shared_by'))->select(['id', 'name']);
        }
        $briefs = array_filter([$c->updated_by, $c->lock_admin_user_id, $c->lock_manager_user_id]);
        $mgrEmp = null;
        if ($steps) {
            $reqs = fn () => AccessRequest::where('credential_id', $c->id)->where('requester_id', $u->id);
            $q['pf.openreq'] = $reqs()->whereIn('status', AccessRequest::OPEN)->orderByRaw("case when status = 'unlocked' then 0 else 1 end");
            $q['pf.lastreq'] = $reqs()->orderByDesc('id')->limit(1);
            $q['pf.reqpeople'] = User::whereIn('id', DB::query()->fromSub($reqs()->select(['admin_user_id', 'manager_user_id', 'admin_decided_by', 'manager_decided_by']), 'r')
                ->selectRaw('unnest(array[r.admin_user_id, r.manager_user_id, r.admin_decided_by, r.manager_decided_by])'))->select(['id', 'name', 'designation']);
            $info[] = (int) $u->id;   // requestRow() of the last request
            if (in_array('admin', $steps, true)) {
                $q['pf.admins'] = User::where('client_id', $cid)->where('status', 'active')->whereIn('user_type', ['client_admin', 'branch_user'])
                    ->orderBy('id')->select(['id', 'name', 'designation', 'user_type', 'branch_id']);
            }
            if (in_array('manager', $steps, true) && !array_key_exists("mgr:{$u->id}", $this->memo)) {
                $e = $this->employeeOf($u);   // read with the permission check (teamdept)
                if ($e?->reporting_manager_user_id) {
                    $briefs[] = (int) $e->reporting_manager_user_id;
                } elseif ($e?->reporting_manager_id) {
                    $mgrEmp = (int) $e->reporting_manager_id;
                    // Employee::find() + resolved_user_id (user_id, else the live user with that employee code).
                    $q['pf.mgr'] = Employee::where('client_id', $cid)->whereKey($mgrEmp)->select(['id', 'user_id', 'emp_code', 'client_id'])
                        ->selectSub(User::query()->select('users.id')->whereColumn('users.employee_code', 'employees.emp_code')
                            ->whereColumn('users.client_id', 'employees.client_id')->limit(1), '_resolved');
                    $q['pf.mgrbrief'] = User::whereIn('id', Employee::where('client_id', $cid)->whereKey($mgrEmp)->selectRaw(
                        "coalesce(employees.user_id, case when coalesce(employees.emp_code, '') not in ('', '0') then (select u2.id from users u2 where u2.employee_code = employees.emp_code and u2.client_id = employees.client_id and u2.deleted_at is null limit 1) end)"
                    ))->select(['id', 'name', 'designation']);
                }
            }
        }
        $live = fn () => CredentialShare::live()->where('credential_id', $c->id);
        $q['pf.shares'] = $live()->orderByDesc('id');
        $q['pf.shareusers'] = User::whereIn('id', $live()->whereNotNull('recipient_user_id')->select('recipient_user_id'))->select(['id', 'name', 'designation', 'branch_id']);
        $q['pf.sharebranches'] = Branch::whereIn('id', User::whereIn('id', $live()->whereNotNull('recipient_user_id')->select('recipient_user_id'))
            ->whereNotNull('branch_id')->select('branch_id'))->select(['id', 'name']);
        $q['pf.sharedepts'] = Departments::whereIn('id', $live()->whereNotNull('recipient_department_id')->select('recipient_department_id'))->select(['id', 'name']);
        if (!array_key_exists("members:{$cid}:all", $this->memo)) {
            $q['pf.members'] = Employee::where('client_id', $cid)->where('status', 'Active')->whereNotNull('department_id')->where('onboarding_stage_completed', '>=', 6)
                ->selectRaw('department_id, count(*) as n')->groupBy('department_id');
        }
        $briefs = array_values(array_unique(array_filter($briefs, fn ($id) => !array_key_exists("ubrief:{$id}", $this->memo))));
        if ($briefs) $q['pf.briefs'] = User::whereIn('id', $briefs)->select(['id', 'name', 'designation']);
        $info = array_values(array_unique($info));
        $infoMissing = $this->userInfoMissing($info);
        foreach ($infoMissing ? $this->userInfoQueries($infoMissing) : [] as $k => $iq) $q["pf.ui.{$k}"] = $iq;

        $r = $this->fetchTogether($q);

        // ---- hand each read to its memo ----
        $this->primeAccess($u, $c, $r, $infoMissing);
        $this->memo['pf.breakdown:' . $c->id] = $this->breakdownFrom($r['pf.breakdown']);
        if (isset($r['pf.sharedby'])) {
            $names = array_column($r['pf.sharers'], 'name', 'id');
            $map = [];
            foreach ($r['pf.sharedby'] as $s) $map[(int) $s['shared_by']] = $names[$s['shared_by']] ?? 'Someone';
            $this->memo["sharedby:{$u->id}:{$c->id}"] = $map;
        }
        $brief = fn (array $rows) => $this->hydrateRows(User::class, array_map(fn ($x) => array_intersect_key($x, array_flip(['id', 'name', 'designation'])), $rows));
        foreach ($briefs as $id) $this->memo["ubrief:{$id}"] = null;
        foreach ($brief($r['pf.briefs'] ?? []) as $x) $this->memo["ubrief:{$x->id}"] = $x;

        if ($steps) {
            $people = $brief($r['pf.reqpeople'])->keyBy('id');
            $setPeople = function (AccessRequest $a, array $rels) use ($people) {
                foreach ($rels as $rel) {
                    $fk = self::REQUEST_PEOPLE[$rel];
                    $a->setRelation($rel, $a->{$fk} ? $people->get((int) $a->{$fk}) : null);
                }
            };
            // openRequestsFor(): ->with(adminUser, managerUser), the first row per credential.
            $open = $this->hydrateRows(AccessRequest::class, $r['pf.openreq'])->first();
            if ($open) {
                $setPeople($open, ['adminUser', 'managerUser']);
                $open->setRelation('credential', $c);   // what the lazy load would return (otpLabel)
            }
            $this->memo["pf.openreq:{$u->id}:{$c->id}"] = $open ? [$c->id => $open] : [];
            // detail()'s last request: REQUEST_RELATIONS (credential / requester columns) + its four people.
            $last = $this->hydrateRows(AccessRequest::class, $r['pf.lastreq'])->first();
            if ($last) {
                $last->setRelation('credential', $this->partialModel($c, ['id', 'client_id', 'branch_id', 'code', 'vault', 'name', 'type', 'category_group', 'risk', 'url', 'owner_id', 'twofa_method', 'twofa_email', 'deleted_at']));
                $last->setRelation('requester', $this->partialModel($u, ['id', 'name', 'designation', 'department_id', 'branch_id', 'employee_code', 'client_id', 'user_type']));
                $setPeople($last, array_keys(self::REQUEST_PEOPLE));
            }
            $this->memo["pf.lastreq:{$u->id}:{$c->id}"] = $last;

            if (isset($r['pf.admins'])) {
                $admins = collect($r['pf.admins']);
                $this->memo["admins:{$cid}"] = $admins->where('user_type', 'client_admin')->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
                $b = $u->branch_id ? (int) $u->branch_id : null;
                if ($b) $this->memo["badmins:{$cid}:{$b}"] = $admins->where('user_type', 'branch_user')->filter(fn ($x) => (int) $x['branch_id'] === $b)->pluck('id')->map(fn ($i) => (int) $i)->values()->all();
                $cand = ($b ? ($this->memo["badmins:{$cid}:{$b}"][0] ?? null) : null) ?: $pol['cp_admin_user_id'];
                if ($cand) {
                    $hit = $admins->first(fn ($x) => (int) $x['id'] === (int) $cand);
                    $this->memo["liveadmin:{$cid}:" . (int) $cand] = $hit ? (int) $cand : null;
                    if ($hit && !array_key_exists('ubrief:' . (int) $cand, $this->memo)) $this->memo['ubrief:' . (int) $cand] = $brief([$hit])->first();
                }
            }
            if ($mgrEmp !== null) {
                $m = $r['pf.mgr'][0] ?? null;
                $mid = !$m ? null : ($m['user_id'] ? (int) $m['user_id'] : (empty($m['emp_code']) || $m['_resolved'] === null ? null : (int) $m['_resolved']));
                $this->memo["mgr:{$u->id}"] = $mid;
                if ($mid !== null) $this->memo["ubrief:{$mid}"] = $brief($r['pf.mgrbrief'])->firstWhere('id', $mid);
            }
        }

        // detail()'s share list: shares with recipientUser (+ branch), recipientDepartment and the credential columns.
        $users = $this->hydrateRows(User::class, $r['pf.shareusers'])->keyBy('id');
        $branches = $this->hydrateRows(Branch::class, $r['pf.sharebranches'])->keyBy('id');
        foreach ($users as $x) $x->setRelation('branch', $x->branch_id ? $branches->get((int) $x->branch_id) : null);
        $depts = $this->hydrateRows(Departments::class, $r['pf.sharedepts'])->keyBy('id');
        $shareCred = $this->partialModel($c, self::SHARE_CREDENTIAL_COLUMNS);
        $this->memo["pf.shares:{$c->id}"] = $this->hydrateRows(CredentialShare::class, $r['pf.shares'])->each(function ($s) use ($users, $depts, $shareCred) {
            $s->setRelation('recipientUser', $s->recipient_user_id ? $users->get((int) $s->recipient_user_id) : null);
            $s->setRelation('recipientDepartment', $s->recipient_department_id ? $depts->get((int) $s->recipient_department_id) : null);
            $s->setRelation('credential', $shareCred);
        });
        if (isset($r['pf.members'])) {
            $this->memo["members:{$cid}:all"] = collect($r['pf.members'])->mapWithKeys(fn ($x) => [$x['department_id'] => (int) $x['n']])->all();
        }
    }

    protected function endOrphanedShares(User $actor, Credential $c): void
    {
        for ($round = 0; $round < 10; $round++) {
            $ended = 0;
            $live  = CredentialShare::live()->where('credential_id', $c->id)->where('shared_by', '!=', $c->owner_id)->get();
            foreach ($live->groupBy('shared_by') as $by => $shares) {
                $holder = User::find($by);
                if ($holder && ($this->accessMap(collect([$c]), $holder)[$c->id][0] ?? -1) >= self::RANK_FULL) continue;
                foreach ($shares as $s) {
                    $s->forceFill(['revoked_at' => now(), 'revoked_by' => $actor->id])->save();
                    $this->audit($actor, 'revoke', $c, 'Share ended — ' . ($holder->name ?? 'the person who shared it') . ' no longer has Full Access',
                        ['share_id' => $s->id]);
                    $ended++;
                }
            }
            if (!$ended) return;
        }
    }

    protected function ownShareEnd(User $u, Credential $c): ?Carbon
    {
        $dept = $this->teamShareDept($u);
        $ends = CredentialShare::live()->where('credential_id', $c->id)->where('permission', 'full')
            ->where(function ($w) use ($u, $dept) {
                $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
                if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
            })->pluck('expires_at');

        return $ends->isEmpty() || $ends->contains(null) ? null : Carbon::parse($ends->max());
    }

    protected function protectionChange(Request $r, Credential $c): ?string
    {
        $on = fn ($v) => filter_var($v, FILTER_VALIDATE_BOOLEAN);
        if ($r->filled('totp_secret') || $r->filled('totp_code') || $r->filled('email_otp_token')) return '2-step verification';
        if ($r->has('twofa_method') && $r->input('twofa_method') !== $c->twofa_method) return '2-step method';
        if ($r->has('twofa_email') && Str::lower(trim((string) $r->input('twofa_email'))) !== Str::lower((string) $c->twofa_email)) return '2-step email';
        if ($r->has('risk') && $r->input('risk') !== $c->risk) return 'risk level';
        foreach (['twofa', 'fields.twofa'] as $k) {
            if ($r->has($k) && $on($r->input($k)) !== ($c->twofa === 'yes')) return 'two-factor setting';
        }
        if ($r->has('scope') && $r->input('scope') !== $c->scope) return 'vault';
        if ($r->has('department_id') && (int) $r->input('department_id') !== (int) $c->department_id) return 'team';
        foreach (['lock_admin', 'lock_manager', 'lock_otp'] as $k) {
            if ($r->has($k) && $on($r->input($k)) !== (bool) $c->{$k}) return 'protection steps';
        }
        foreach (['lock_admin_user_id', 'lock_manager_user_id'] as $k) {
            if ($r->has($k) && (int) $r->input($k) !== (int) $c->{$k}) return 'approvers';
        }
        return null;
    }

    protected function binCredential(Request $request, int $id, string $vault)
    {
        // The bin's retention policy and the credential row (as show() reads it) are read with
        // the permission check: one round trip. findInVault() takes the row from the memo.
        // Its live shares ride along (Shared By Me badge after the bin, without a recount).
        $u = $this->tenantUser($request, $this->writeWarm($request, ['policy']), ['cred' => fn (User $x) => $this->credentialRowQuery($x, $id)
            ->selectSub(CredentialShare::live()->where('credvault_shares.client_id', $x->client_id)
                ->whereColumn('credvault_shares.credential_id', 'credvault_credentials.id')->selectRaw('count(*)'), '_pf_live_shares')]);
        $liveShares = (int) ($this->memo['also:cred'][0]['_pf_live_shares'] ?? 0);
        $this->credentialFromRow($this->memo['also:cred'][0] ?? null);
        [$c, $acc] = $this->findInVault($u, $id, $vault);

        if ($acc[1] === 'share') {
            $mine = CredentialShare::live()->where('credential_id', $c->id)->where('recipient_type', 'user')->where('recipient_user_id', $u->id)->get();
            if ($mine->isEmpty()) {
                $this->reject('This credential is shared with your whole team. Ask the owner to remove the team share.', null, 409);
            }
            $this->inTransaction('remove the credential from your vault', function () use ($mine, $u, $c) {
                CredentialShare::whereIn('id', $mine->pluck('id'))->update(['revoked_at' => now(), 'revoked_by' => $u->id, 'updated_at' => now()]);
                $this->audit($u, 'revoke', $c, 'Removed from their vault by the recipient', ['share_ids' => $mine->pluck('id')->all()]);
                $this->endOrphanedShares($u, $c);
            });

            return response()->json(['status' => true, 'message' => "“{$c->name}” removed from your vault. The owner's copy is unchanged.", 'data' => ['id' => $c->id, 'removed_share' => true]]
                + (($list = $this->listAlong($request, $u)) ? ['list' => $list] : []), 200);
        }
        if ($acc[0] < self::RANK_FULL) {
            $this->reject('Only the owner, a Vault Admin or someone with Full Access can delete this credential.', null, 403);
        }

        if ($c->isCriticalVault() && !in_array($acc[1], ['owner', 'admin', 'branch'], true)) {
            $this->reject('A critical credential can only be moved to the bin by its owner, a Vault Admin or the Branch Admin.', null, 403);
        }

        $pol = Policy::for($u->client_id);
        $wasBinned = $c->trashed();
        $this->inTransaction('move the credential to the bin', function () use ($c, $u) {
            // Who deleted it and when in one update (was a save of deleted_by, then the soft
            // delete's own update of deleted_at; Credential has no model event listeners).
            $c->forceFill(['deleted_by' => $u->id, $c->getDeletedAtColumn() => $c->freshTimestamp()]);
            $c->saveQuietly();
            AccessRequest::where('credential_id', $c->id)->whereIn('status', AccessRequest::OPEN)
                ->update(['status' => 'cancelled', 'updated_at' => now()]);
            $this->audit($u, 'bin', $c, 'Moved to Recycle Bin');
        });

        $days = Policy::binDays($pol, $this->binBranchOfCredential($c));

        return response()->json([
            'status'  => true,
            'message' => "“{$c->name}” moved to the Recycle Bin. It can be restored for {$days} days"
                . ($c->vault === 'critical' ? ' — by the Branch Admin.' : '.'),
            'data'    => ['id' => $c->id, 'vault' => $c->vault, 'purges_at' => now()->addDays($days)->toIso8601String()],
        ] + (($list = $this->listAlong($request, $u, !$wasBinned && (int) $c->owner_id === (int) $u->id
            // The owner's own credential leaves All and Mine (when the list showed it) and its
            // live shares leave Shared By Me; anyone else's: count as before.
            ? ['credential' => $c, 'add' => ['all' => -1, 'mine' => -1], 'add_always' => ['sharedby' => -$liveShares]]
            : null
        )) ? ['list' => $list] : []), 200);
    }

    public function reveal(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'action' => ['required', Rule::in(['reveal', 'copy'])],
            'field'  => ['nullable', 'string', 'max:40'],
        ]);
        $this->sweepUnlocks($u->client_id);

        [$c, $acc] = $this->findCredential($u, $id, self::RANK_VIEW,
            'Your access is Use Only — you can sign in with this credential, but not see its secret.');
        if ($d['action'] === 'copy' && $acc[0] < self::RANK_COPY) {
            $this->reject('Your access lets you view this credential but not copy it.', 'action', 403);
        }
        $this->assertUnlocked($c, $u);

        $def   = Credential::typeDef($c->type);
        $field = $d['field'] ?? $def['sec'];
        if ($field === 'recovery_key') {
            $label = 'Recovery key';
            $value = $c->fields['_recovery_key'] ?? null;
        } else {
            $spec = collect($def['fields'])->firstWhere('key', $field);
            if (!$spec || !$spec['secret']) $this->reject('That is not a secret field of this credential.', 'field');
            $label = $spec['label'];
            $value = $field === $def['sec'] ? ($c->secret ?? $c->fields[$field] ?? null) : ($c->fields[$field] ?? null);
        }
        if ($value === null || $value === '') $this->reject("No {$label} is stored on this credential.", 'field', 404);

        $this->audit($u, $d['action'], $c, $label . ($d['action'] === 'copy' ? ' copied' : ' revealed'),
            ['field' => $field], $c->isProtected() ? 'Critical Vault' : 'My Vault');
        if ($c->isCriticalVault() && $c->owner_id !== $u->id) {
            $this->notify([$c->owner_id], 'critical_revealed', 'Critical credential ' . ($d['action'] === 'copy' ? 'copied' : 'revealed'),
                "{$u->name} " . ($d['action'] === 'copy' ? 'copied' : 'revealed') . " the {$label} of “{$c->name}”.",
                ['credential_id' => $c->id, 'url' => '/credentials-vault/critical-vault']);
        }

        return response()->json(['status' => true, 'data' => [
            'field'                 => $field,
            'label'                 => $label,
            'value'                 => $value,
            'hide_after_seconds'    => 30,
            'clear_clipboard_after' => 30,
        ]], 200);
    }

    public function logEvent(Request $request, int $id)
    {
        [$u] = $this->preloadCredential($request, $id);
        $d = $request->validate([
            'action' => ['required', Rule::in(['view', 'launch', 'copy'])],
            'field'  => ['required_if:action,copy', 'nullable', 'string', 'max:40'],
        ]);
        [$c] = $this->findCredential($u, $id);

        $detail = match ($d['action']) {
            'launch' => $c->url ? 'Launched ' . $c->url : $this->reject('This credential has no website to launch.', 'action'),
            'view'   => 'Opened credential details',
            'copy'   => $this->plainFieldLabel($c, (string) $d['field']) . ' copied',
        };
        $this->audit($u, $d['action'] === 'copy' ? 'view' : $d['action'], $c, $detail, array_filter(['field' => $d['field'] ?? null]));

        return response()->json(['status' => true, 'message' => 'Recorded.'], 201);
    }

    protected function plainFieldLabel(Credential $c, string $field): string
    {
        $extras = ['reg_email' => 'Registered email', 'reg_phone' => 'Registered phone', 'url' => 'Website', 'username' => 'Username'];
        if (isset($extras[$field])) return $extras[$field];

        $spec = collect(Credential::typeDef($c->type)['fields'])->firstWhere('key', $field)
            ?? $this->reject('That is not a field of this credential.', 'field');
        if ($spec['secret']) $this->reject('Copy a secret through /reveal.', 'field');

        return $spec['label'];
    }

    public function activity(Request $request, int $id)
    {
        // The page, its people and their user info ride with the credential's access
        // check (one round trip after the permission check; was 6–10 one after another).
        // Built from the raw query values; validation below still rejects bad ones first.
        $per  = max(1, (int) ($request->query('per_page') ?: 50));
        $pg   = max(1, (int) ($request->query('page') ?: 1));
        $cid  = $request->user()?->client_id;
        $logs = fn () => AuditLog::where('client_id', $cid)->where('credential_id', $id)
            ->whereNot(fn ($w) => $w->where('action', 'reveal')->where('detail', 'All stored values returned by the detail API'));
        $who  = fn () => AuditLog::where('client_id', $cid)->where('credential_id', $id)->whereNotNull('user_id')->select('user_id');
        $extra = ['page' => $logs()->orderByDesc('id')->select('credvault_audit_logs.*')->selectRaw('count(*) over () as cv_page_total')->forPage($pg, $per),
            'users' => User::whereIn('id', $who())->select(['id', 'name', 'user_type', 'designation'])];
        foreach ($this->userInfoQueries($who()) as $k => $iq) $extra["ui.{$k}"] = $iq;
        [$u, , $x] = $this->preloadCredential($request, $id, ['teamdept'], $extra);

        $f = $request->validate(['page' => ['nullable', 'integer', 'min:1'], 'per_page' => ['nullable', 'integer', 'min:1', 'max:100']]);
        [$c] = $this->findCredential($u, $id);

        if (!$x) {
            $page = AuditLog::where('client_id', $u->client_id)->where('credential_id', $c->id)
                ->whereNot(fn ($w) => $w->where('action', 'reveal')->where('detail', 'All stored values returned by the detail API'))
                ->with('user:id,name,user_type,designation')->orderByDesc('id')->select('credvault_audit_logs.*');
            // Rows and their total in one query (count(*) over ()), not a separate count first.
            $page = $this->paginateWithTotal($page, (int) ($f['per_page'] ?? 50), (int) ($f['page'] ?? 1));

            return response()->json(['status' => true, 'data' => $this->eventRows(collect($page->items()), $u), 'meta' => $this->pageMeta($page)], 200);
        }

        // As paginateWithTotal() + with('user:…') + eventRows()'s credential and user-info reads.
        $rows  = $this->hydrateRows(AuditLog::class, $x['page']);
        $total = $rows->isNotEmpty() ? (int) $rows->first()->cv_page_total : ($pg > 1 ? $logs()->count() : 0);
        $users = $this->hydrateRows(User::class, $x['users'])->keyBy('id');
        $rows->each(function ($e) use ($users) {
            $e->offsetUnset('cv_page_total');
            $e->setRelation('user', $e->user_id ? $users->get((int) $e->user_id) : null);
        });
        $this->fillUserInfo(array_map(fn ($r) => (int) $r['id'], $x['ui.users']), ['users' => $x['ui.users'], 'emps' => $x['ui.emps'], 'deps' => $x['ui.deps']]);
        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $per, $pg, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);

        return response()->json([
            'status' => true,
            'data'   => $this->eventRows($rows, $u, null, collect([$c->id => $c])),
            'meta'   => $this->pageMeta($page),
        ], 200);
    }

    public function attachment(Request $request, int $id, string $key)
    {
        $u = $this->tenantUser($request);
        [$c] = $this->findCredential($u, $id, self::RANK_VIEW, 'Your access is Use Only — attachments are not included.');
        $this->assertUnlocked($c, $u);

        $file = collect($c->attachments ?? [])->firstWhere('key', $key)
            ?? $this->reject('That attachment does not exist.', null, 404);
        if (!Storage::disk('local')->exists($file['path'])) $this->reject('The file is missing from storage.', null, 404);

        $this->audit($u, 'view', $c, 'Attachment opened: ' . $file['name']);

        return Storage::disk('local')->download($file['path'], $file['name']);
    }

    protected function initials(?string $name): string
    {
        $parts = preg_split('/\s+/', trim((string) $name)) ?: [];
        return strtoupper(mb_substr($parts[0] ?? '', 0, 1) . mb_substr(count($parts) > 1 ? end($parts) : '', 0, 1));
    }

    public function shareRecipients(Request $request)
    {
        // Every read rides with the permission check (one round trip; were five). The
        // search term is taken raw for the query; validation below still rejects a bad one.
        $term  = is_string($request->query('q')) ? $request->query('q') : null;
        $cand  = fn (User $x) => $this->shareBranchOf($x) ?: ($request->integer('branch_id') ?: null);
        $members = fn (User $x, ?int $b) => Employee::where('client_id', $x->client_id)->where('status', 'Active')->whereNotNull('department_id')->where('onboarding_stage_completed', '>=', 6)
            ->when($b, fn ($q) => $q->where('branch_id', $b))->selectRaw('department_id, count(*) as n')->groupBy('department_id');
        $u = $this->tenantUser($request, false, [
            'users'      => fn (User $x) => User::where('client_id', $x->client_id)->where('status', 'active')->where('id', '!=', $x->id)
                ->when($this->shareBranchOf($x), fn ($q, $b) => $q->where('branch_id', $b))
                ->where(fn ($q) => $this->onboardedOrAdmin($q))
                ->when($term, fn ($q, $t) => $this->applySearch($q, $t, ['name', 'email']))
                ->orderBy('name')->limit(200)->select(['id', 'name', 'email', 'user_type', 'designation']),
            'branch'     => fn (User $x) => Branch::where('client_id', $x->client_id)->whereKey($cand($x) ?? 0)->select('id')->limit(1),
            'members'    => fn (User $x) => $members($x, null),
            'members.b'  => fn (User $x) => $members($x, $cand($x) ?? 0),
            'deps'       => fn (User $x) => $this->clientDepartmentsQuery($x),
        ]);
        $d = $request->validate(['q' => ['nullable', 'string', 'max:100']]);

        $users = collect($this->memo['also:users'])->map(fn ($x) => (object) $x);
        // teamBranchFor(): the candidate branch when it exists in this company.
        $teamBranch = $cand($u) && $this->memo['also:branch'] !== [] ? $cand($u) : null;
        $this->memo["members:{$u->client_id}:" . ($teamBranch ?? 'all')] = collect($this->memo[$teamBranch ? 'also:members.b' : 'also:members'])
            ->mapWithKeys(fn ($x) => [$x['department_id'] => (int) $x['n']])->all();
        $this->memo["deps:{$u->client_id}"] = $this->hydrateRows(Departments::class, $this->memo['also:deps']);
        $counts = $this->memberCounts($u->client_id, $teamBranch);
        $teams  = $this->clientDepartments($u)->filter(fn ($dep) => ($counts[$dep->id] ?? 0) > 0)
            ->when($d['q'] ?? null, fn ($c, $t) => $c->filter(fn ($dep) => Str::contains(Str::lower($dep->name), Str::lower($t))))
            ->map(fn ($dep) => ['id' => $dep->id, 'name' => $dep->name, 'members' => $counts[$dep->id] ?? 0])->values();

        return response()->json(['status' => true, 'data' => [
            'users' => $users->map(fn ($x) => ['id' => $x->id, 'name' => $x->name, 'email' => $x->email, 'designation' => $x->designation, 'user_type' => $x->user_type]),
            'teams' => $teams,
        ]], 200);
    }

    public function share(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'recipient_type' => ['required', Rule::in(CredentialShare::RECIPIENTS)],
            'recipient_id'   => ['required', 'integer', 'min:1'],
            'permission'     => ['required', Rule::in(CredentialShare::PERMISSIONS)],
            'duration_days'  => ['nullable', 'integer', Rule::in([1, 7, 30, 90]), 'prohibits:expires_at'],
            'expires_at'     => ['nullable', 'date_format:Y-m-d', 'after_or_equal:today'],
            'reason'         => ['nullable', 'string', 'max:500'],
        ]);
        [$c, $acc] = $this->findCredential($u, $id, self::RANK_FULL, 'Only the owner or someone with Full Access can share this credential.');
        $pol = Policy::for($u->client_id);

        $until = match (true) {
            !empty($d['expires_at'])    => Carbon::createFromFormat('Y-m-d', $d['expires_at'])->endOfDay(),
            !empty($d['duration_days']) => now()->addDays($d['duration_days']),
            default                     => null,
        };

        $capped = null;
        if ($acc[1] === 'share' && ($cap = $this->ownShareEnd($u, $c)) !== null && (!$until || $until->gt($cap))) {
            $until  = $cap->copy();
            $capped = $cap;
        }

        if ($c->isCriticalVault()) {
            if (!$pol['share_critical']) $this->reject('Sharing critical credentials is turned off in CredVault Policies.', null, 403);
            if ($d['permission'] === 'full') $this->reject('A critical credential cannot be shared with Full Access.', 'permission');
            if (!$until) $this->reject('A critical credential must be shared with an end date.', 'expires_at');
        }
        if ($pol['share_max_days'] > 0) {
            if (!$until) $this->reject("Policy allows shares of up to {$pol['share_max_days']} days — pick an end date.", 'expires_at');
            if ($until->gt(now()->addDays($pol['share_max_days'])->endOfDay())) {
                $this->reject("Policy allows shares of up to {$pol['share_max_days']} days.", 'expires_at');
            }
        }
        $reason = trim((string) ($d['reason'] ?? ''));
        if ($pol['share_reason'] && mb_strlen($reason) < 5) {
            $this->reject('Give a reason for sharing (at least 5 characters).', 'reason');
        }

        if ($d['recipient_type'] === 'user') {
            $to = User::where('client_id', $u->client_id)->where('status', 'active')->find($d['recipient_id'])
                ?? $this->reject('That person is not an active user of your company.', 'recipient_id', 404);
            if ($to->id === $c->owner_id) $this->reject('That person owns this credential already.', 'recipient_id');
            if ($to->id === $u->id) $this->reject('You cannot share a credential with yourself.', 'recipient_id');
            if (!User::whereKey($to->id)->where(fn ($q) => $this->onboardedOrAdmin($q))->exists()) {
                $this->reject("{$to->name} has not finished onboarding yet. Credentials can be shared once their onboarding is complete.", 'recipient_id');
            }
            $branch = $this->shareBranchOf($u);
            if ($branch && (int) $to->branch_id !== $branch) $this->reject("{$to->name} is not in your branch. Share only with people in your branch.", 'recipient_id');
            if (isset($this->sharedToMeBy($u, $c)[$to->id])) $this->reject("{$to->name} shared this credential with you — it can't be shared back to them.", 'recipient_id');
            $toName  = $to->name;
            $members = collect([$to]);
            $teamSize = null;
        } else {
            $dep = $this->clientDepartments($u)->firstWhere('id', $d['recipient_id'])
                ?? $this->reject('That team does not exist.', 'recipient_id', 404);
            $toName  = $dep->name;
            $all      = $this->teamMembers($u->client_id, $dep->id, $this->teamBranchFor($request, $u));
            $teamSize = $all->count();
            $members  = $all->where('id', '!=', $u->id)->values();
        }

        $share = $this->inTransaction('share the credential', function () use ($c, $u, $d, $until, $reason, $toName, $members) {
            $match = fn ($q) => $q->where('credential_id', $c->id)->where('recipient_type', $d['recipient_type'])
                ->where($d['recipient_type'] === 'user' ? 'recipient_user_id' : 'recipient_department_id', $d['recipient_id'])
                ->whereNull('revoked_at');

            $share = $match(CredentialShare::query())->lockForUpdate()->first() ?? new CredentialShare([
                'client_id'               => $u->client_id,
                'credential_id'           => $c->id,
                'recipient_type'          => $d['recipient_type'],
                'recipient_user_id'       => $d['recipient_type'] === 'user' ? $d['recipient_id'] : null,
                'recipient_department_id' => $d['recipient_type'] === 'team' ? $d['recipient_id'] : null,
            ]);
            $renewed = $share->exists;
            if (!$share->exists) $share->shared_by = $u->id;
            $share->fill(['permission' => $d['permission'], 'expires_at' => $until, 'reason' => $reason ?: null]);

            try {
                $share->save();
            } catch (QueryException $e) {
                $this->reject("This credential was just shared with {$toName}. Refresh and try again.", null, 409);
            }
            if ($renewed) $this->endOrphanedShares($u, $c);

            $this->audit($u, 'share', $c, ($renewed ? 'Share renewed for ' : 'Shared with ') . $toName
                . ' · ' . ucfirst($d['permission']) . ($until ? ' until ' . $until->format('d/m/Y') : ' · no expiry'),
                ['share_id' => $share->id, 'permission' => $d['permission']]);
            $this->notify($members->pluck('id')->all(), 'shared', $renewed ? 'Share updated' : 'Credential shared with ' . ($share->recipient_type === 'team' ? "your team {$toName}" : 'you'),
                "{$u->name} shared “{$c->name}” with " . ($share->recipient_type === 'team' ? "your team {$toName}" : 'you')
                . ' (' . ucfirst($d['permission']) . ($until ? ', until ' . $until->format('d/m/Y') : '') . ').',
                ['credential_id' => $c->id, 'url' => '/credentials-vault/my-vault']);

            return [$share, $renewed];
        });

        [$row, $renewed] = $share;
        $row->load(['credential:id,code,name,type,risk,url,category_group,updated_at', 'recipientUser:id,name,designation,branch_id', 'recipientUser.branch:id,name', 'recipientDepartment:id,name']);
        $mail = $this->mailShare($request, $u, $c, $row, $members, $renewed, $toName, $teamSize);

        return response()->json([
            'status'  => true,
            'message' => ($renewed ? 'Share updated for ' : 'Shared with ') . $toName . '.'
                . ($capped ? ' It ends on ' . $capped->format('d/m/Y') . ', when your own access does.' : '')
                . ($mail['sent'] ? ' Email sent to ' . $mail['sent'] . ' ' . Str::plural('person', $mail['sent']) . '.' : ''),
            'data'    => $this->shareRow($row, $u->client_id) + ['mail' => $mail],
        ], $renewed ? 200 : 201);
    }

    /**
     * The branch a team's members are counted and emailed in: the user's own
     * branch, or for an admin the branch picked in the switcher (checked to be
     * the client's). Null = the whole client.
     */
    protected function teamBranchFor(Request $request, User $u): ?int
    {
        $b = $this->shareBranchOf($u) ?: ($request->integer('branch_id') ?: null);

        return $b && Branch::where('client_id', $u->client_id)->whereKey($b)->exists() ? $b : null;
    }

    protected function teamMembers(int $clientId, int $deptId, ?int $branchId = null): Collection
    {
        $emps = Employee::where('client_id', $clientId)->where('department_id', $deptId)->get(['user_id', 'emp_code']);
        $ids = $emps->pluck('user_id')->filter()->all();
        // Employee codes repeat across branches, so match by code only for HR rows not yet linked to a user.
        $codes = $emps->whereNull('user_id')->pluck('emp_code')->filter()->all();

        return User::where('client_id', $clientId)->where('status', 'active')->where(fn ($q) => $this->onboardedOrAdmin($q))
            ->when($branchId, fn ($q) => $q->where('branch_id', $branchId))
            ->where(fn ($w) => $w->where('department_id', $deptId)
                ->orWhere(fn ($x) => $x->whereNull('department_id')->where(fn ($y) => $y->whereIn('id', $ids)->orWhereIn('employee_code', $codes))))
            ->orderBy('name')->get(['id', 'name', 'email', 'designation']);
    }

    protected function mailShare(Request $request, User $u, Credential $c, CredentialShare $s, Collection $members, bool $renewed, string $toName, ?int $teamSize = null): array
    {
        $to = $members->filter(fn ($m) => filter_var($m->email, FILTER_VALIDATE_EMAIL))->values();
        $copy = filter_var((string) config('services.credvault.share_copy_email'), FILTER_VALIDATE_EMAIL) ?: null;
        if ($copy && $to->contains(fn ($m) => strcasecmp($m->email, $copy) === 0)) $copy = null;
        $out = ['status' => 'sent', 'recipients' => $to->count(), 'sent' => 0, 'failed' => 0, 'copy_to' => $copy];
        if (!$to->count()) return ['status' => 'no_recipients'] + $out;
        if (!Settings::shouldSendMail()) return ['status' => 'mail_off'] + $out;

        $def  = Credential::typeDef($c->type);
        $team = $s->recipient_type === 'team' ? ['name' => $toName, 'members' => $teamSize ?? $members->count()] : null;
        $data = [
            'credential' => ['code' => $c->code, 'name' => $c->name, 'type_label' => $def['label'] ?? $c->type, 'group' => $c->category_group,
                             'detail' => $c->username ?: $this->host($c->url), 'risk' => $c->risk],
            'permission' => $s->permission,
            'until'      => $s->expires_at?->format('d/m/Y'),
            'reason'     => $s->reason,
            'shared_by'  => ['name' => $u->name, 'designation' => $u->designation],
            'shared_at'  => now('Asia/Kolkata')->format('d M Y, h:i A'),
            'team'       => $team,
            'renewed'    => $renewed,
            'open_url'   => str_replace('/login', '/credentials-vault/my-vault', PasswordChangedMail::resolveLoginUrl($request)),
        ];
        $brand = BrandingResolver::forUser($u);

        $send = function (callable $fn, int $n) use (&$out, $c) {
            try {
                $fn();
                $out['sent'] += $n;
            } catch (\Throwable $e) {
                $out['failed'] += $n;
                Log::warning('CredVault: share email not sent', ['credential_id' => $c->id, 'error' => $e->getMessage()]);
            }
        };
        if (!$team) {
            $m = $to->first();
            $send(fn () => Mail::to($m->email, $m->name)->cc($copy ? [$copy] : [])->send(new CredVaultShareMail($data, $m->name, $brand)), 1);
        } else {
            foreach ($to->chunk(50)->values() as $i => $batch) {
                $send(fn () => Mail::to((string) config('mail.from.address'), "{$toName} team")
                    ->cc($copy && $i === 0 ? [$copy] : [])
                    ->bcc($batch->map(fn ($m) => ['email' => $m->email, 'name' => $m->name])->values()->all())
                    ->send(new CredVaultShareMail($data, null, $brand)), $batch->count());
            }
        }
        if ($out['failed']) $out['status'] = $out['sent'] ? 'partly_sent' : 'failed';
        $this->audit($u, 'share', $c, "Share email to {$toName}: {$out['sent']} sent" . ($out['failed'] ? ", {$out['failed']} failed" : '') . ($copy ? ", copy to {$copy}" : ''),
            ['share_id' => $s->id, 'mail' => $out]);

        return $out;
    }

    public function sharedByMe(Request $request)
    {
        $u = $this->tenantUser($request);
        $f = $request->validate($this->listRules(['all', 'active', 'soon', 'expired', 'revoked']) + [
            'credential_id'  => ['nullable', 'integer', 'min:1'],
            'permission'     => ['nullable', 'string', 'regex:/^(use|view|copy|full)(,(use|view|copy|full))*$/'],
            'recipient_type' => ['nullable', Rule::in(CredentialShare::RECIPIENTS)],
            'recipient_id'   => ['nullable', 'integer', 'min:1'],
            'vault'          => ['nullable', Rule::in(Credential::VAULTS)],
            'risk'           => ['nullable', Rule::in(Credential::RISKS)],
            'type'           => ['nullable', Rule::in(array_keys(Credential::TYPES))],
            'group'          => ['nullable', Rule::in(Credential::GROUPS)],
            'shared_from'    => ['nullable', 'date_format:Y-m-d'],
            'shared_to'      => ['nullable', 'date_format:Y-m-d', 'after_or_equal:shared_from'],
            'expires_from'   => ['nullable', 'date_format:Y-m-d'],
            'expires_to'     => ['nullable', 'date_format:Y-m-d', 'after_or_equal:expires_from'],
            'sort'           => ['nullable', Rule::in(['status', 'shared_at', 'expires_at', 'name'])],
            'dir'            => ['nullable', Rule::in(['asc', 'desc'])],
            'tz'             => ['nullable', 'timezone:all_with_bc'],
        ], ['permission.regex' => 'Permission is use, view, copy or full (comma-separated for several).']);
        if (!empty($f['recipient_id']) && empty($f['recipient_type'])) $this->reject('Say whether recipient_id is a user or a team (recipient_type).', 'recipient_type');
        $tz = $f['tz'] ?? config('app.timezone');

        // Shares of the company's live credentials that I own, or that I made: one EXISTS on
        // the credential (its primary key) instead of two `credential_id in (<every
        // credential>)` lists. With 400,000 credentials those lists did not fit in work_mem,
        // and Postgres scanned them once per share (dev: past 120 s). Same rows.
        $base = CredentialShare::where('client_id', $u->client_id)
            ->whereExists(fn ($q) => $q->select(DB::raw(1))->from('credvault_credentials as cv_own')
                ->whereColumn('cv_own.id', 'credvault_shares.credential_id')
                ->where('cv_own.client_id', $u->client_id)->whereNull('cv_own.deleted_at')
                ->where(fn ($w) => $w->where('cv_own.owner_id', $u->id)->orWhere('credvault_shares.shared_by', $u->id)));
        if (!empty($f['credential_id'])) $base->where('credential_id', $f['credential_id']);

        $soon = now()->addDays(3);
        $states = [
            'revoked' => fn ($q) => $q->whereNotNull('revoked_at'),
            'expired' => fn ($q) => $q->whereNull('revoked_at')->where('expires_at', '<=', now()),
            'soon'    => fn ($q) => $q->whereNull('revoked_at')->where('expires_at', '>', now())->where('expires_at', '<', $soon),
            'active'  => fn ($q) => $q->whereNull('revoked_at')->where(fn ($w) => $w->whereNull('expires_at')->orWhere('expires_at', '>=', $soon)),
        ];
        // The five tab badges in one pass over the shares: each state's own conditions (as in
        // $states above) as a FILTER on one scan. Was one sub-query per badge, each reading
        // the shares and the credentials again (3.6 s for 100,000 shares).
        $now = now();
        $countQ = (clone $base)->toBase()->selectRaw(
            'count(*) as c0'
            . ', count(*) filter (where credvault_shares.revoked_at is not null) as c1'
            . ', count(*) filter (where credvault_shares.revoked_at is null and credvault_shares.expires_at <= ?) as c2'
            . ', count(*) filter (where credvault_shares.revoked_at is null and credvault_shares.expires_at > ? and credvault_shares.expires_at < ?) as c3'
            . ', count(*) filter (where credvault_shares.revoked_at is null and (credvault_shares.expires_at is null or credvault_shares.expires_at >= ?)) as c4',
            [$now, $now, $soon, $soon]);
        $aliases = ['c0' => 'all', 'c1' => 'revoked', 'c2' => 'expired', 'c3' => 'soon', 'c4' => 'active'];

        // Whether anything below narrows the page beyond the tab: if not, the page
        // total is that tab's badge and the paginator need not count again.
        $narrowed = trim((string) ($f['q'] ?? '')) !== '' || !empty($f['permission']) || !empty($f['recipient_type'])
            || array_filter(['vault' => $f['vault'] ?? null, 'risk' => $f['risk'] ?? null, 'type' => $f['type'] ?? null, 'category_group' => $f['group'] ?? null])
            || !empty($f['shared_from']) || !empty($f['shared_to']) || !empty($f['expires_from']) || !empty($f['expires_to']);

        $this->shareSearch($base, $u, $f['q'] ?? null);
        if (($tab = $f['tab'] ?? 'all') !== 'all') $states[$tab]($base);

        if (!empty($f['permission'])) $base->whereIn('permission', array_unique(explode(',', $f['permission'])));
        if (!empty($f['recipient_type'])) {
            $base->where('recipient_type', $f['recipient_type']);
            if (!empty($f['recipient_id'])) $base->where($f['recipient_type'] === 'user' ? 'recipient_user_id' : 'recipient_department_id', $f['recipient_id']);
        }
        $credFilter = array_filter(['vault' => $f['vault'] ?? null, 'risk' => $f['risk'] ?? null, 'type' => $f['type'] ?? null, 'category_group' => $f['group'] ?? null]);
        if ($credFilter) $base->whereIn('credential_id', Credential::where('client_id', $u->client_id)->where($credFilter)->select('id'));
        $day = fn (string $d, bool $end) => Carbon::createFromFormat('Y-m-d', $d, $tz)->{$end ? 'endOfDay' : 'startOfDay'}()->utc();
        if (!empty($f['shared_from']))  $base->where('created_at', '>=', $day($f['shared_from'], false));
        if (!empty($f['shared_to']))    $base->where('created_at', '<=', $day($f['shared_to'], true));
        if (!empty($f['expires_from'])) $base->where('expires_at', '>=', $day($f['expires_from'], false));
        if (!empty($f['expires_to']))   $base->where('expires_at', '<=', $day($f['expires_to'], true));

        $dir = $f['dir'] ?? null;
        match ($f['sort'] ?? 'status') {
            'shared_at'  => $base->orderBy('created_at', $dir ?? 'desc'),
            'expires_at' => $base->orderByRaw('expires_at is null')->orderBy('expires_at', $dir ?? 'asc'),
            'name'       => $base->orderBy(Credential::select('name')->whereColumn('credvault_credentials.id', 'credvault_shares.credential_id')->limit(1), $dir ?? 'asc'),
            default      => $base->orderByRaw('case when revoked_at is not null then 3 when expires_at is not null and expires_at <= ? then 2 when expires_at is not null and expires_at < ? then 0 else 1 end', [now(), $soon]),
        };
        $base->orderByDesc('created_at')->orderByDesc('id');

        // The badges, the page and its relations (credential, recipient user + branch,
        // recipient team, team sizes) in ONE round trip, each relation read against the
        // page as a sub-query (were four or five reads one after another).
        $per   = (int) ($f['per_page'] ?? self::PAGE_SIZE);
        $pg    = (int) ($f['page'] ?? 1);
        $pageQ = fn () => (clone $base)->forPage($pg, $per);
        $q = [
            'counts'   => $countQ,
            'page'     => $narrowed ? $pageQ()->select('credvault_shares.*')->selectRaw('count(*) over () as cv_page_total') : $pageQ(),
        ];
        if (!array_key_exists("members:{$u->client_id}:all", $this->memo)) {
            $q['members'] = Employee::where('client_id', $u->client_id)->where('status', 'Active')->whereNotNull('department_id')->where('onboarding_stage_completed', '>=', 6)
                ->selectRaw('department_id, count(*) as n')->groupBy('department_id');
        }
        $r = $this->fetchTogether($q);
        // The page's relations (credential, recipient user + branch, recipient team) by the
        // page's own ids, in a second round trip. As sub-queries of the page they re-ran its
        // sort over every share once per relation (4 more times).
        $ids = fn (string $c) => array_values(array_unique(array_filter(array_map(fn ($s) => $s[$c] ?? null, $r['page']))));
        $userIds = $ids('recipient_user_id');
        $r += $this->fetchTogether([
            'creds'    => Credential::withTrashed()->whereIn('id', $ids('credential_id') ?: [0])
                ->select(['id', 'code', 'vault', 'name', 'type', 'risk', 'url', 'username', 'category_group', 'created_at', 'updated_at']),
            'users'    => User::whereIn('id', $userIds ?: [0])->select(['id', 'name', 'designation', 'branch_id']),
            'branches' => Branch::whereIn('id', User::whereIn('id', $userIds ?: [0])->whereNotNull('branch_id')->select('branch_id'))->select(['id', 'name']),
            'depts'    => Departments::whereIn('id', $ids('recipient_department_id') ?: [0])->select(['id', 'name']),
        ]);
        $tabs = $this->readCountVariants($r['counts'][0] ?? [], $aliases);
        $tabs['live'] = $tabs['active'] + $tabs['soon'];

        $rows  = $this->hydrateRows(CredentialShare::class, $r['page']);
        $total = !$narrowed ? $tabs[$tab] : ($rows->isNotEmpty() ? (int) $rows->first()->cv_page_total : ($pg > 1 ? (clone $base)->count() : 0));
        if (!$total) $rows = $rows->take(0);
        $creds    = $this->hydrateRows(Credential::class, $r['creds'])->keyBy('id');
        $branches = $this->hydrateRows(Branch::class, $r['branches'])->keyBy('id');
        $people   = $this->hydrateRows(User::class, $r['users'])->keyBy('id')
            ->each(fn ($x) => $x->setRelation('branch', $x->branch_id ? $branches->get((int) $x->branch_id) : null));
        $depts    = $this->hydrateRows(Departments::class, $r['depts'])->keyBy('id');
        $rows->each(function ($s) use ($creds, $people, $depts) {
            if (array_key_exists('cv_page_total', $s->getAttributes())) $s->offsetUnset('cv_page_total');
            $s->setRelation('credential', $s->credential_id ? $creds->get((int) $s->credential_id) : null);
            $s->setRelation('recipientUser', $s->recipient_user_id ? $people->get((int) $s->recipient_user_id) : null);
            $s->setRelation('recipientDepartment', $s->recipient_department_id ? $depts->get((int) $s->recipient_department_id) : null);
        });
        if (isset($r['members'])) {
            $this->memo["members:{$u->client_id}:all"] = collect($r['members'])->mapWithKeys(fn ($x) => [$x['department_id'] => (int) $x['n']])->all();
        }
        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $per, $pg, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);
        $from = ($page->currentPage() - 1) * $page->perPage();

        return response()->json([
            'status'  => true,
            'data'    => collect($page->items())->values()->map(fn ($s, $i) => ['sr_no' => $from + $i + 1] + $this->shareRow($s, $u->client_id, $tz, $u))->values(),
            'tabs'    => $tabs,
            'filters' => array_filter(array_intersect_key($f, array_flip(['tab', 'q', 'credential_id', 'permission', 'recipient_type', 'recipient_id', 'vault', 'risk', 'type', 'group',
                'shared_from', 'shared_to', 'expires_from', 'expires_to', 'sort', 'dir'])), fn ($v) => $v !== null && $v !== ''),
            'meta'    => $this->pageMeta($page),
        ], 200);
    }

    protected function shareSearch(Builder $base, User $u, ?string $term): void
    {
        if ($term === null || trim($term) === '') return;
        $like  = $this->likeTerm($term);
        $t     = mb_strtolower(trim($term));
        $perms = collect(['use' => 'use only', 'view' => 'view', 'copy' => 'copy', 'full' => 'full access'])->filter(fn ($l) => str_contains($l, $t))->keys()->all();
        $types = collect(Credential::TYPES)->filter(fn ($x) => str_contains(mb_strtolower($x[0]), $t))->keys()->all();
        $base->where(function ($w) use ($like, $u, $perms, $types) {
            $w->whereRaw('lower(coalesce(reason, \'\')) like ?', [$like])
              ->orWhereIn('credential_id', Credential::where('client_id', $u->client_id)->where(function ($x) use ($like, $types) {
                  $x->whereRaw('lower(name) like ?', [$like])->orWhereRaw('lower(code) like ?', [$like])
                    ->orWhereRaw('lower(category_group) like ?', [$like]);
                  if ($types) $x->orWhereIn('type', $types);
              })->select('id'))
              ->orWhereIn('recipient_user_id', User::where('client_id', $u->client_id)->whereRaw('lower(name) like ?', [$like])->select('id'))
              ->orWhereIn('recipient_department_id', Departments::whereRaw('lower(name) like ?', [$like])->select('id'));
            if ($perms) $w->orWhereIn('permission', $perms);
        });
    }

    public function revokeShare(Request $request, int $id)
    {
        $u = $this->tenantUser($request);

        $share = CredentialShare::where('client_id', $u->client_id)->with('credential')->find($id)
            ?? $this->reject('Share not found.', null, 404);
        $c = $share->credential;
        $allowed = $c && ($c->owner_id === $u->id || $share->shared_by === $u->id
            || ($c->scope === 'team' && in_array($this->accessMap(collect([$c]), $u)[$c->id][1] ?? null, ['admin', 'branch', 'manager', 'hod'], true)));
        if (!$allowed) $this->reject('Only the owner, the person who shared it, a Vault Admin or a manager above the owner can revoke this share.', null, 403);

        $fresh = $this->inTransaction('revoke the share', function () use ($share, $u, $c) {
            $fresh = CredentialShare::lockForUpdate()->find($share->id);
            if ($fresh->revoked_at) $this->reject('This share was already revoked.', null, 409);
            $fresh->forceFill(['revoked_at' => now(), 'revoked_by' => $u->id])->save();

            $to = $fresh->recipient_type === 'user'
                ? User::whereKey($fresh->recipient_user_id)->value('name')
                : Departments::whereKey($fresh->recipient_department_id)->value('name');
            $this->audit($u, 'revoke', $c, 'Access revoked for ' . ($to ?? 'recipient'), ['share_id' => $fresh->id]);

            $this->endOrphanedShares($u, $c);

            return $fresh;
        });
        $fresh->load(['credential:id,code,name,type,risk,url,category_group,updated_at', 'recipientUser:id,name,designation,branch_id', 'recipientUser.branch:id,name', 'recipientDepartment:id,name']);

        return response()->json(['status' => true, 'message' => 'Access revoked.', 'data' => $this->shareRow($fresh, $u->client_id)], 200);
    }

    protected const LEVELS = [
        'admin'  => 'Admin',
        'hod'    => 'HOD',
        'tl'     => 'Team Lead',
        'exec'   => 'Executive',
        'emp'    => 'Employee',
        'intern' => 'Intern',
    ];

    protected function levelOf(?string $designation): string
    {
        $d = mb_strtolower((string) $designation);
        return match (true) {
            str_contains($d, 'head of department') || str_contains($d, 'hod') => 'hod',
            str_contains($d, 'team lead')                                      => 'tl',
            str_contains($d, 'executive')                                      => 'exec',
            str_contains($d, 'intern') || str_contains($d, 'trainee')          => 'intern',
            default                                                            => 'emp',
        };
    }

    public function teamDepartments(Request $request)
    {
        // Every read here depends only on the signed-in user, so all of them ride with
        // the permission check: ONE round trip (were seven or eight one after another).
        $credsQ = fn (User $x) => Credential::where('client_id', $x->client_id)->where('scope', 'team')
            ->when($this->teamBranchOf($x) !== null, fn ($q) => $q->where('branch_id', $this->teamBranchOf($x)))
            ->selectRaw('department_id, count(*) as n, sum(case when risk = ? then 1 else 0 end) as crit', ['critical'])
            ->groupBy('department_id');
        $u = $this->tenantUser($request, false, [
            'levels' => fn (User $x) => $this->levelCountsQuery((int) $x->client_id, $this->teamBranchOf($x)),
            'creds'  => $credsQ,
            'deps'   => fn (User $x) => $this->clientDepartmentsQuery($x),
            'heads'  => fn (User $x) => $this->deptHeadsQuery((int) $x->client_id, $this->hodBranchOf($x)),
            'admins' => fn (User $x) => User::where('client_id', $x->client_id)->where('user_type', 'client_admin')->where('status', 'active')->select(['id', 'name']),
        ]);
        $d = $request->validate(['q' => ['nullable', 'string', 'max:100']]);

        $branch = $this->teamBranchOf($u);
        $this->memo["levels:{$u->client_id}:" . ($branch ?? 'all')] = $this->levelCountsFrom($this->memo['also:levels']);
        $this->memo["deps:{$u->client_id}"] = $this->hydrateRows(Departments::class, $this->memo['also:deps']);
        $this->memo["deptHeads:{$u->client_id}:" . ($this->hodBranchOf($u) ?? 'all')] = $this->deptHeadsFrom($this->memo['also:heads']);
        $this->memo["admins:{$u->client_id}"] = array_map(fn ($a) => (int) $a['id'], $this->memo['also:admins']);
        $levels = $this->levelCounts($u->client_id, $branch);
        $creds  = collect($this->memo['also:creds'])->map(fn ($r) => (object) $r)->keyBy('department_id');

        $deps = $this->clientDepartments($u)->filter(fn ($x) => isset($levels[$x->id]) || isset($creds[$x->id]));
        $heads = $this->deptHeads($u->client_id, $this->hodBranchOf($u));

        $rows = $deps->map(fn ($x) => [
            'id'                   => $x->id,
            'name'                 => $x->name,
            'hod'                  => $this->hodOf($x, $u->client_id, $this->hodBranchOf($u)),
            'members'              => array_sum($levels[$x->id] ?? []),
            'levels'               => $this->levelList($levels[$x->id] ?? []),
            'credentials'          => (int) ($creds[$x->id]->n ?? 0),
            'critical_credentials' => (int) ($creds[$x->id]->crit ?? 0),
        ])->when($d['q'] ?? null, fn ($c, $t) => $c->filter(
            fn ($r) => Str::contains(Str::lower($r['name'] . ' ' . ($r['hod']['name'] ?? '')), Str::lower($t))
        ))->values();

        $admins = User::hydrate($this->memo['also:admins']);
        $all = [];
        foreach ($levels as $byLevel) foreach ($byLevel as $lv => $n) $all[$lv] = ($all[$lv] ?? 0) + $n;
        $all['admin'] = $admins->count();

        return response()->json(['status' => true, 'data' => [
            'admin' => [
                'admins'      => $admins->map(fn ($a) => ['id' => $a->id, 'name' => $a->name, 'initials' => $this->initials($a->name), 'role' => 'Vault Administrator']),
                'members'     => array_sum($all),
                'departments' => $deps->count(),
                'hods'        => $deps->filter(fn ($x) => isset($heads[(int) $x->id]))->count(),
                'levels'      => $this->levelList($all),
            ],
            'departments' => $rows,
        ]], 200);
    }

    public function teamDepartment(Request $request, int $id)
    {
        // Everything the hierarchy reads rides with the permission check (one round trip).
        $u   = $this->tenantUser($request, false, $this->hierarchyQueries($id));
        $this->memo["deps:{$u->client_id}"] = $this->hydrateRows(Departments::class, $this->memo['also:h.deps']);
        $dep = $this->clientDepartments($u)->firstWhere('id', $id) ?? $this->reject('Department not found.', null, 404);

        return response()->json(['status' => true, 'data' => $this->hierarchy($u, $dep)], 200);
    }

    public function teamOrganisation(Request $request)
    {
        $u = $this->tenantUser($request, false, $this->hierarchyQueries(null));
        $this->memo["deps:{$u->client_id}"] = $this->hydrateRows(Departments::class, $this->memo['also:h.deps']);

        return response()->json(['status' => true, 'data' => $this->hierarchy($u, null)], 200);
    }

    /** The members of the hierarchy (one department, or every department), before any filter by state. */
    protected function hierarchyEmployees(User $u, ?int $depId): Builder
    {
        $branch = $this->teamBranchOf($u);

        return $this->onTeam(Employee::where('employees.client_id', $u->client_id))
            ->when($branch !== null, fn ($q) => $q->where('employees.branch_id', $branch))
            ->when($depId, fn ($q) => $q->where('employees.department_id', $depId), fn ($q) => $q->whereNotNull('employees.department_id'));
    }

    /**
     * hierarchy()'s reads as tenantUser() `also` queries (key => fn (User) => query):
     * members with their designation (the designation:id,name eager load as columns),
     * users matched by employee code, departments, admins, team-credential counts and,
     * for one department, its head.
     */
    protected function hierarchyQueries(?int $depId): array
    {
        return [
            'h.emps'   => fn (User $x) => $this->hierarchyEmployees($x, $depId)
                ->select(['employees.id', 'employees.user_id', 'employees.emp_code', 'employees.first_name', 'employees.last_name', 'employees.display_name',
                    'employees.department_id', 'employees.designation_id', 'employees.reporting_manager_id', 'employees.reporting_manager_user_id'])
                ->selectSub(Designations::query()->select((new Designations)->getQualifiedKeyName())->whereColumn((new Designations)->getQualifiedKeyName(), 'employees.designation_id')->limit(1), '_designation_id')
                ->selectSub(Designations::query()->select('name')->whereColumn((new Designations)->getQualifiedKeyName(), 'employees.designation_id')->limit(1), '_designation'),
            // As whereIn('employee_code', <codes of members without a user_id, blanks dropped>).
            'h.codes'  => fn (User $x) => User::where('client_id', $x->client_id)->whereIn('employee_code', $this->hierarchyEmployees($x, $depId)
                ->whereNull('employees.user_id')->whereNotNull('employees.emp_code')->whereNotIn('employees.emp_code', ['', '0'])->select('employees.emp_code'))
                ->select(['id', 'employee_code']),
            'h.deps'   => fn (User $x) => $this->clientDepartmentsQuery($x),
            'h.admins' => fn (User $x) => User::where('client_id', $x->client_id)->where('user_type', 'client_admin')->where('status', 'active')->orderBy('id')->select(['id', 'name']),
            'h.creds'  => fn (User $x) => Credential::where('client_id', $x->client_id)->where('scope', 'team')
                ->when($this->teamBranchOf($x) !== null, fn ($q) => $q->where('branch_id', $this->teamBranchOf($x)))
                ->when($depId, fn ($q) => $q->where('department_id', $depId))
                ->selectRaw('count(*) as n, sum(case when risk = ? then 1 else 0 end) as crit', ['critical']),
        ] + ($depId ? ['h.heads' => fn (User $x) => $this->deptHeadsQuery((int) $x->client_id, $this->hodBranchOf($x))] : []);
    }

    protected function hierarchy(User $u, ?Departments $dep): array
    {
        $branch = $this->teamBranchOf($u);
        if (array_key_exists('also:h.emps', $this->memo)) {
            // Read with the permission check (hierarchyQueries).
            $emps = $this->hydrateRows(Employee::class, array_map(fn ($e) => array_diff_key($e, ['_designation_id' => 1, '_designation' => 1]), $this->memo['also:h.emps']));
            foreach ($emps as $i => $e) {
                $row = $this->memo['also:h.emps'][$i];
                $e->setRelation('designation', $row['_designation_id'] !== null ? (new Designations)->newFromBuilder(['id' => $row['_designation_id'], 'name' => $row['_designation']]) : null);
            }
            $byCode = collect($this->memo['also:h.codes'])->pluck('id', 'employee_code');
            if ($dep) $this->memo["deptHeads:{$u->client_id}:" . ($this->hodBranchOf($u) ?? 'all')] = $this->deptHeadsFrom($this->memo['also:h.heads']);
        } else {
            $emps = $this->onTeam(Employee::where('employees.client_id', $u->client_id))
                ->when($branch !== null, fn ($q) => $q->where('employees.branch_id', $branch))
                ->when($dep, fn ($q) => $q->where('department_id', $dep->id), fn ($q) => $q->whereNotNull('department_id'))
                ->with('designation:id,name')
                ->get(['id', 'user_id', 'emp_code', 'first_name', 'last_name', 'display_name', 'department_id', 'designation_id', 'reporting_manager_id', 'reporting_manager_user_id']);
            $byCode = User::where('client_id', $u->client_id)->whereIn('employee_code', $emps->whereNull('user_id')->pluck('emp_code')->filter()->all())
                ->pluck('id', 'employee_code');
        }
        $ids    = $emps->pluck('id')->all();
        $deps   = $this->clientDepartments($u)->keyBy('id');

        $members = $emps->map(function ($e) use ($byCode, $ids, $deps) {
            $name = trim($e->display_name ?: ($e->first_name . ' ' . $e->last_name));
            $level = $this->levelOf($e->designation?->name);
            return [
                'employee_id'         => $e->id,
                'user_id'             => $e->user_id ?: ($byCode[$e->emp_code] ?? null),
                'name'                => $name,
                'initials'            => $this->initials($name),
                'designation'         => $e->designation?->name,
                'level'               => $level,
                'level_label'         => self::LEVELS[$level],
                'department'          => ['id' => $e->department_id, 'name' => $deps[$e->department_id]->name ?? null],
                'manager_employee_id' => in_array($e->reporting_manager_id, $ids, true) ? $e->reporting_manager_id : null,
                'manager_user_id'     => $e->reporting_manager_user_id,
            ];
        })->values();
        $counts = $members->countBy('level')->all();
        $prefetched = array_key_exists('also:h.admins', $this->memo);
        $admins = $prefetched ? User::hydrate($this->memo['also:h.admins'])
            : User::whereIn('id', $this->adminIds($u->client_id))->orderBy('id')->get(['id', 'name']);
        $counts = ['admin' => $admins->count()] + $counts;

        $creds = $prefetched ? (object) ($this->memo['also:h.creds'][0] ?? ['n' => 0, 'crit' => 0])
            : Credential::where('client_id', $u->client_id)->where('scope', 'team')
                ->when($branch !== null, fn ($q) => $q->where('branch_id', $branch))
                ->when($dep, fn ($q) => $q->where('department_id', $dep->id))
                ->selectRaw('count(*) as n, sum(case when risk = ? then 1 else 0 end) as crit', ['critical'])->first();

        return [
            'department' => $dep ? ['id' => $dep->id, 'name' => $dep->name, 'hod' => $this->hodOf($dep, $u->client_id, $this->hodBranchOf($u))] : null,
            'stats'      => [
                'members'              => $members->count(),
                'levels'               => count($counts),
                'teams'                => $counts['tl'] ?? 0,
                'departments'          => $dep ? 1 : $members->pluck('department.id')->unique()->count(),
                'hods'                 => $counts['hod'] ?? 0,
                'credentials'          => (int) $creds->n,
                'critical_credentials' => (int) $creds->crit,
            ],
            'levels'  => $this->levelList($counts),
            'members' => $members,
            'tree'    => $this->hierarchyTree($members, $admins, $dep),
        ];
    }

    protected function hierarchyTree(Collection $members, Collection $admins, ?Departments $dep): array
    {
        $rank = array_flip(array_keys(self::LEVELS));
        $kids = $members->groupBy(fn ($m) => $m['manager_employee_id'] ?? 0);
        $seen = [];
        $build = function (array $m) use (&$build, $kids, $rank, &$seen): array {
            $seen[$m['employee_id']] = true;
            $children = collect($kids[$m['employee_id']] ?? [])->reject(fn ($c) => isset($seen[$c['employee_id']]))
                ->sortBy([fn ($a, $b) => ($rank[$a['level']] ?? 9) <=> ($rank[$b['level']] ?? 9), fn ($a, $b) => strcasecmp($a['name'], $b['name'])])
                ->map(fn ($c) => $build($c))->values()->all();

            return ['type' => 'member', 'employee_id' => $m['employee_id'], 'user_id' => $m['user_id'], 'name' => $m['name'], 'initials' => $m['initials'],
                    'designation' => $m['designation'], 'level' => $m['level'], 'level_label' => $m['level_label'], 'department' => $m['department'],
                    'children_count' => count($children), 'team_size' => array_sum(array_map(fn ($c) => 1 + $c['team_size'], $children)), 'children' => $children];
        };
        $sortRoots = fn ($c) => $c->sortBy([fn ($a, $b) => ($rank[$a['level']] ?? 9) <=> ($rank[$b['level']] ?? 9), fn ($a, $b) => strcasecmp($a['name'], $b['name'])]);
        $roots = $sortRoots(collect($kids[0] ?? []));

        if ($dep) {
            $children = $roots->map(fn ($m) => $build($m))->values()->all();
        } else {
            $children = $roots->groupBy(fn ($m) => $m['department']['id'])->map(function ($g) use ($build, $members) {
                $nodes = $g->map(fn ($m) => $build($m))->values()->all();
                $d = $g->first()['department'];
                return ['type' => 'department', 'department_id' => $d['id'], 'name' => $d['name'], 'initials' => $this->initials($d['name']),
                        'members' => $members->where('department.id', $d['id'])->count(),
                        'children_count' => count($nodes), 'team_size' => array_sum(array_map(fn ($c) => 1 + $c['team_size'], $nodes)), 'children' => $nodes];
            })->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values()->all();
        }
        $a = $admins->first();

        return ['type' => 'admin', 'user_id' => $a?->id, 'name' => $a?->name ?? 'Vault Admin', 'initials' => $this->initials($a?->name ?? 'Vault Admin'),
                'designation' => 'Vault Administrator', 'level' => 'admin', 'level_label' => self::LEVELS['admin'] ?? 'Admin',
                'children_count' => count($children), 'team_size' => array_sum(array_map(fn ($c) => ($c['type'] === 'department' ? 0 : 1) + $c['team_size'], $children)),
                'children' => $children];
    }

    protected function teamBranchOf(User $u): ?int
    {
        return $u->user_type === 'branch_user' ? (int) ($u->branch_id ?? 0) : null;
    }

    /**
     * The branch whose HOD to show. Unlike the member and credential lists,
     * which stay client-wide for everyone but a branch user, a head only means
     * anything per branch — so the viewer's own branch wins, and the client
     * tier falls back to the team's. Same rule as the department master, so
     * the two screens name the same person.
     */
    protected function hodBranchOf(User $u): ?int
    {
        return $u->branch_id ? (int) $u->branch_id : $this->teamBranchOf($u);
    }

    protected function onboardedOrAdmin($q)
    {
        $emp = fn ($e) => $e->select(DB::raw(1))->from('employees')
            ->whereColumn('employees.client_id', 'users.client_id')->whereNull('employees.deleted_at');
        $own = fn ($e) => $emp($e)->whereColumn('employees.user_id', 'users.id');

        return $q->whereIn('users.user_type', self::ADMIN_TYPES)
            ->orWhereExists(fn ($e) => $own($e)->where('employees.onboarding_stage_completed', '>=', 6))
            ->orWhere(fn ($w) => $w->whereNotExists($own)
                ->whereExists(fn ($e) => $emp($e)->whereNull('employees.user_id')
                    ->whereColumn('employees.emp_code', 'users.employee_code')
                    ->where('employees.onboarding_stage_completed', '>=', 6)));
    }

    protected function teamShareDept(User $u): ?int
    {
        return $this->memo("teamdept:{$u->id}", function () use ($u) {
            $dept = $this->deptOf($u);
            if (!$dept) return null;
            return $this->onboardedQuery($u)->exists() ? $dept : null;
        });
    }

    protected function onboardedQuery(User $u): Builder
    {
        return User::whereKey($u->id)->where(fn ($q) => $this->onboardedOrAdmin($q))->select('users.id')->limit(1);
    }

    protected function onTeam(Builder $q): Builder
    {
        return $q->where('employees.status', 'Active')
            ->where('employees.onboarding_stage_completed', '>=', 6)
            ->whereDoesntHave('exit', fn ($x) => $x->whereNull('rehired_at')
                ->where(fn ($w) => $w->where('exit_case_status', 'Closed')->orWhere('final_employee_status', 'Exited')));
    }

    protected function levelCounts(int $clientId, ?int $branchId = null): array
    {
        return $this->memo("levels:{$clientId}:" . ($branchId ?? 'all'), fn () => $this->levelCountsFrom($this->levelCountsQuery($clientId, $branchId)->get()));
    }

    protected function levelCountsQuery(int $clientId, ?int $branchId): Builder
    {
        return $this->onTeam(Employee::where('employees.client_id', $clientId))->whereNotNull('employees.department_id')
            ->when($branchId !== null, fn ($q) => $q->where('employees.branch_id', $branchId))
            ->leftJoin('master_designations as d', 'd.id', '=', 'employees.designation_id')
            ->selectRaw('employees.department_id, d.name as designation, count(*) as n')
            ->groupBy('employees.department_id', 'd.name');
    }

    /** @param iterable<object|array> $rows rows of levelCountsQuery() */
    protected function levelCountsFrom(iterable $rows): array
    {
        $out = [];
        foreach ($rows as $r) {
            $lv = $this->levelOf(data_get($r, 'designation'));
            $out[data_get($r, 'department_id')][$lv] = ($out[data_get($r, 'department_id')][$lv] ?? 0) + (int) data_get($r, 'n');
        }

        return $out;
    }

    protected function levelList(array $counts): array
    {
        return collect(self::LEVELS)->map(fn ($label, $key) => ['level' => $key, 'label' => $label, 'count' => $counts[$key] ?? 0])
            ->filter(fn ($l) => $l['count'] > 0)->values()->all();
    }

    public function health(Request $request)
    {
        // The vault's change stamp rides the context round trip (healthIndexCached()).
        $u = $this->tenantUser($request, true, $this->healthStampQueries());
        if ($request->query('tab') === 'resolved') $request->merge(['tab' => 'fixed']);
        $f = $request->validate($this->listRules(['all', 'weak', 'reused', 'twofa', 'rotation', 'shared', 'fixed']));
        $pol = Policy::for($u->client_id);

        $tab  = $f['tab'] ?? 'all';
        $per  = $f['per_page'] ?? self::PAGE_SIZE;
        $pg   = $f['page'] ?? 1;
        $term = mb_strtolower(trim((string) ($f['q'] ?? '')));

        // The issues as compact entries (healthIndex); full issue arrays are built only
        // for the page returned. Same counts, order and rows as building every issue.
        // Kept while the vault is unchanged, so a tab, page or search reuses it.
        $hx = $this->healthIndexCached($u, $pol);
        if ($term === '') {
            // Without a search the badges and each tab's list come with the index.
            $matched = $hx['order'];
            $tabs = $hx['tabs'];
        } else {
            $matched = array_values(array_filter($hx['order'],
                fn ($s) => str_contains($hx['text'][$hx['iss'][$s] >> 9] . ' ' . mb_strtolower(self::HEALTH_TITLES[$hx['iss'][$s] & 7]), $term)));
            $tabs = ['all' => count($matched)];
            foreach (self::HEALTH_TYPES as $t) $tabs[$t] = 0;
            foreach ($matched as $s) $tabs[self::HEALTH_TYPES[($hx['iss'][$s] >> 6) & 7]]++;
        }
        $resolved = AuditLog::where('client_id', $u->client_id)->where('action', 'health_fixed')
            ->where(fn ($w) => $this->whereIds($w->where('user_id', $u->id), 'credential_id', $hx['ids'], 'or'));
        // The Resolved badge without a search is kept with the index: a resolution is only
        // written while a credential is saved, which moves the vault's change stamp.
        $fixedKey = $term === '' && isset($this->memo['health.key']) ? $this->memo['health.key'] . ':fixed' : null;
        $fixedN = $fixedKey ? $this->healthCacheGet($fixedKey) : null;
        if ($term !== '') {
            $like = $this->likeTerm($term);
            $resolved->where(fn ($w) => $w->whereRaw('lower(coalesce(credential_name, \'\')) like ?', [$like])
                ->orWhereRaw('lower(coalesce(credential_code, \'\')) like ?', [$like])
                ->orWhereRaw('lower(coalesce(detail, \'\')) like ?', [$like]));
        }

        if ($tab === 'fixed') {
            $tabs['fixed'] = is_int($fixedN) ? $fixedN : (clone $resolved)->count();
            $page  = $resolved->with('user:id,name')->orderByDesc('id')->paginate($per, ['*'], 'page', $pg);
            $now   = Credential::withTrashed()->whereIn('id', collect($page->items())->pluck('credential_id')->filter()->all())
                ->with('owner:id,name')->get(['id', 'code', 'name', 'type', 'category_group', 'url', 'risk', 'scope', 'owner_id'])->keyBy('id');
            $data = collect($page->items())->map(function ($e) use ($now, $u) {
                $c = $now->get($e->credential_id);
                return [
                    'credential'  => $this->issueCredential($c, $e),
                    'type'        => $e->meta['type'] ?? null,
                    'severity'    => $e->meta['severity'] ?? null,
                    'issue'       => $e->meta['issue'] ?? $e->detail,
                    'detail'      => $e->meta['detail'] ?? null,
                    'resolved_at' => $e->created_at->toIso8601String(),
                    'resolved_by' => $e->user_id === $u->id ? 'You' : $e->user?->name,
                ];
            });
            $meta = $this->pageMeta($page);
        } else {
            $ti   = array_search($tab, self::HEALTH_TYPES, true);
            $list = $tab === 'all' ? $matched : ($term === '' ? $hx['by_type'][$ti]
                : array_values(array_filter($matched, fn ($s) => (($hx['iss'][$s] >> 6) & 7) === $ti)));
            // The Resolved badge (when not kept) is counted in the same round trip as the page's reads.
            [$issues, $more] = $this->healthPageIssues($u, $pol, $hx, array_slice($list, ($pg - 1) * $per, $per),
                is_int($fixedN) ? [] : ['fixed' => (clone $resolved)->selectRaw('count(*) as n')]);
            $tabs['fixed'] = is_int($fixedN) ? $fixedN : (int) ($more['fixed'][0]['n'] ?? 0);
            if ($fixedKey && !is_int($fixedN)) $this->healthCachePut($fixedKey, $tabs['fixed']);
            $data = collect($issues);
            $meta = ['current_page' => $pg, 'per_page' => $per, 'total' => count($list), 'last_page' => max(1, (int) ceil(count($list) / $per))];
        }

        return response()->json([
            'status'  => true,
            'summary' => $hx['summary'],
            'data'    => $data,
            'tabs'    => $tabs,
            'meta'    => $meta,
        ], 200);
    }

    public function healthSummaryView(Request $request)
    {
        $u = $this->tenantUser($request, true, $this->healthStampQueries());
        $pol = Policy::for($u->client_id);

        return response()->json(['status' => true, 'data' => $this->healthIndexCached($u, $pol)['summary']], 200);
    }

    /** How long a computed Password Health index is reused at most (rotation ages and share expiry move with time). */
    protected const HEALTH_CACHE_SECONDS = 120;

    /**
     * The vault's change stamp, read with tenantUser()'s context: the newest updated_at
     * of the client's credentials and of its shares, with how many rows carry it. Every
     * CredVault write moves it (insert, edit, bin, restore, share, revoke: Eloquent stamps
     * updated_at, soft deletes too), via the (client_id, updated_at) indexes.
     */
    protected function healthStampQueries(): array
    {
        $stamp = fn (string $table) => fn (User $u) => DB::table($table)->where('client_id', $u->client_id)->whereNotNull('updated_at')
            ->selectRaw('updated_at, count(*) as n')->groupBy('updated_at')->orderByDesc('updated_at')->limit(1);

        return ['hstamp.cred' => $stamp('credvault_credentials'), 'hstamp.share' => $stamp('credvault_shares')];
    }

    /**
     * healthIndex() (with search text), reused for HEALTH_CACHE_SECONDS while nothing it
     * reads has changed: the key holds the viewer, the policy, the viewer's access context
     * (the org / team reads of tenantUser(true)) and the vault's change stamp. A tab, page
     * or search then costs no scan of the vault. The local file store keeps the index off
     * the database; each app server keeps its own copy under the same key.
     */
    protected function healthIndexCached(User $u, array $pol): array
    {
        $cred  = $this->memo['also:hstamp.cred'] ?? null;
        $share = $this->memo['also:hstamp.share'] ?? null;
        $ctx   = $this->memo['ctx.hash'] ?? null;
        if ($cred === null || $share === null || $ctx === null) return $this->healthIndexFull($u, $pol);

        $key = "credvault:health:{$u->client_id}:{$u->id}:" . md5(json_encode([$cred, $share, $ctx, $pol]));
        $this->memo['health.key'] = $key;
        $hit = $this->healthCacheGet($key);
        if (is_array($hit) && isset($hit['iss'], $hit['order'], $hit['text'], $hit['summary'], $hit['tabs'], $hit['by_type'], $hit['crank'])) return $hit;

        $hx = $this->healthIndexFull($u, $pol);
        $this->healthCachePut($key, $hx);

        return $hx;
    }

    /**
     * healthIndex() with search text plus what follows from it alone: the summary
     * (healthSummaryIndex()), the badges without a search and each tab's issue list.
     */
    protected function healthIndexFull(User $u, array $pol): array
    {
        $hx = $this->healthIndex($u, $pol, true);
        $hx['summary'] = $this->healthSummaryIndex($hx);
        $hx['tabs'] = ['all' => count($hx['order'])];
        $hx['by_type'] = [];
        foreach (self::HEALTH_TYPES as $i => $t) { $hx['tabs'][$t] = 0; $hx['by_type'][$i] = []; }
        foreach ($hx['order'] as $s) {
            $ti = ($hx['iss'][$s] >> 6) & 7;
            $hx['tabs'][self::HEALTH_TYPES[$ti]]++;
            $hx['by_type'][$ti][] = $s;
        }

        return $hx;
    }

    protected function healthCacheGet(string $key): mixed
    {
        try { return Cache::store('file')->get($key); } catch (\Throwable) { return null; }
    }

    protected function healthCachePut(string $key, mixed $value): void
    {
        try { Cache::store('file')->put($key, $value, self::HEALTH_CACHE_SECONDS); } catch (\Throwable) {}
    }

    /** Password Health names at most this many "same password as" credentials per issue. */
    protected const REUSE_LISTED = 50;

    protected const HEALTH_TITLES = ['Weak password', 'Password below the policy minimum', 'Password reused', '2FA not enabled',
        'Rotation overdue', 'Rotation due soon', 'Shared too widely'];
    protected const HEALTH_SLIM_COLUMNS = ['id', 'client_id', 'branch_id', 'code', 'vault', 'type', 'scope', 'owner_id', 'department_id', 'risk',
        'strength', 'has_password', 'twofa', 'rotation_days', 'password_changed_at', 'secret_hash', 'created_at', 'updated_at'];

    /**
     * Password Health as compact entries, for a vault of any size. What healthScopeRows()
     * + healthIssuesRows() decide — the same credentials in scope (the same access check,
     * run on 5,000 rows at a time), the same issues with the same severity and title, in
     * the same order — but each issue is one integer instead of a full array with its
     * credential card, and share counts / exposure are counted by the database. 220,000
     * credentials took 37 s and 1.3 GB that way (now ~5 s and under 128 MB); the page's
     * full issues are built by healthPageIssues(), the summary by healthSummaryIndex().
     *
     * Returns: 'ids' (credentials in scope), 'order' (issue keys, sorted as before),
     * 'iss' per issue key (credential index << 9 | HEALTH_TYPES index << 6 | SEVERITY_RANK
     * << 3 | HEALTH_TITLES index), per credential index 'cid', 'hash' (reused passwords
     * only), 'fix' (can_fix) and, with $withText, 'text' (the card fields search reads),
     * plus the summary counts.
     */
    /**
     * The share counts healthKindsOfRow() needs, for fetchTogether(): 'live' (live shares and
     * Full Access ones per credential) and 'expo' (exposureRows(): distinct recipients since
     * the password's last change). Only credentials that can reach "Shared too widely" are
     * returned: at least the policy's limit of shares, or a Full Access one. Any other
     * credential's counts cannot reach the limit, so they are read as 0, as before in effect.
     */
    protected function healthShareQueries(User $u, array $pol, ?array $ids = null): array
    {
        $limit = (int) $pol['overshare_limit'];
        // $ids: only these credentials — the rest are not read.
        $only = fn ($q, string $col) => $ids === null ? $q : $this->whereIds($q, $col, $ids);
        $live = $only(CredentialShare::live()->where('client_id', $u->client_id), 'credential_id')
            ->selectRaw("credential_id, count(*) as n, count(*) filter (where permission = 'full') as f")->groupBy('credential_id')
            ->havingRaw("count(*) >= ? or count(*) filter (where permission = 'full') > 0", [$limit]);
        // exposureRows(): distinct recipients whose share was not revoked / expired before
        // the password's last change (password_changed_at, else created_at) — for the
        // credentials with at least $limit share rows, the only ones it can reach the limit on.
        $since = 'coalesce(c.password_changed_at, c.created_at)';
        $expo = DB::table('credvault_shares as s')->join('credvault_credentials as c', 'c.id', '=', 's.credential_id')
            ->whereIn('s.credential_id', $only(DB::table('credvault_shares')->where('client_id', $u->client_id), 'credential_id')
                ->groupBy('credential_id')->havingRaw('count(*) >= ?', [$limit])->select('credential_id'))
            ->whereRaw("not ({$since} is not null and ((s.revoked_at is not null and s.revoked_at <= {$since}) or (s.expires_at is not null and s.expires_at <= {$since})))")
            ->selectRaw("s.credential_id, count(distinct s.recipient_type || ':' || coalesce(s.recipient_user_id::text, s.recipient_department_id::text, '')) as n")
            ->groupBy('s.credential_id');

        return ['live' => $live, 'expo' => $expo];
    }

    /** healthShareQueries()' rows as [credential id => [live, full], credential id => exposed]. */
    protected function healthShareCounts(array $r): array
    {
        $sh = []; foreach ($r['live'] as $x) $sh[(int) $x['credential_id']] = [(int) $x['n'], (int) $x['f']];
        $ex = []; foreach ($r['expo'] as $x) $ex[(int) $x['credential_id']] = (int) $x['n'];

        return [$sh, $ex];
    }

    protected function healthIndex(User $u, array $pol, bool $withText): array
    {
        $scope = $this->visibleQuery($u)->where(fn ($w) => $w->where('credvault_credentials.owner_id', $u->id)->orWhere('credvault_credentials.scope', 'team'));
        // Passwords used more than once in the wider set (own + team, before the access
        // check): only these can be "reused" in scope, so only their hashes are kept below.
        $dups = (clone $scope)->toBase()->where('credvault_credentials.has_password', true)->whereNotNull('credvault_credentials.secret_hash')
            ->groupBy('credvault_credentials.secret_hash')->havingRaw('count(*) > 1')->select('credvault_credentials.secret_hash as h');
        $r = $this->fetchTogether($this->healthShareQueries($u, $pol) + ['dups' => $dups]);
        [$sh, $ex] = $this->healthShareCounts($r);
        $dup = []; foreach ($r['dups'] as $x) $dup[$x['h']] = true;
        unset($r);

        $cols = self::HEALTH_SLIM_COLUMNS;
        if ($withText) array_push($cols, 'name', 'category_group');
        $auth = ['owner' => 1, 'admin' => 1, 'branch' => 1, 'manager' => 1, 'hod' => 1, 'team' => 1];
        $hx = ['ids' => [], 'cid' => [], 'code' => [], 'hash' => [], 'fix' => [], 'text' => [], 'owner' => [], 'kinds' => [],
            'total' => 0, 'with_pw' => 0, 'twofa_of' => 0, 'rotation_of' => 0];
        $hashN = [];
        $names = $withText ? [] : null;

        // $acc: the row's access, [rank, via] as accessMapRows() gives it.
        $add = function (array $a, array $acc) use (&$hx, &$hashN, &$names, $pol, $sh, $ex, $dup, $withText) {
                $k = count($hx['cid']);
                $id = (int) $a['id'];
                $hasPw = isset($a['has_password']) && (bool) $a['has_password'];
                $hx['cid'][$k]  = $id;
                $hx['code'][$k] = $a['code'] ?? null;
                $hx['fix'][$k]  = ($acc[0] ?? self::RANK_FULL) >= self::RANK_FULL;
                $hx['hash'][$k] = $hasPw && ($a['secret_hash'] ?? null) && isset($dup[$a['secret_hash']]) ? $a['secret_hash'] : null;
                if ($hx['hash'][$k] !== null) $hashN[$hx['hash'][$k]] = ($hashN[$hx['hash'][$k]] ?? 0) + 1;
                // healthSummaryRows()' three credential counts.
                $hx['total']++;
                if ($hasPw) { $hx['with_pw']++; if ((int) ($a['rotation_days'] ?? 0) > 0) $hx['rotation_of']++; }
                if (($a['twofa'] ?? null) !== 'na' && in_array($a['risk'] ?? null, $pol['twofa_risks'], true)) $hx['twofa_of']++;
                [$n, $f] = $sh[$id] ?? [0, 0];
                // One integer per credential (10 bits per issue: 1 | type << 1 | severity << 4 |
                // title << 6) instead of an array of arrays: ~300 MB less at 220,000 credentials.
                $packed = 0; $shift = 0;
                foreach ($this->healthKindsOfRow($a, $pol, $n, $f, $ex[$id] ?? 0) as [$t, $sev, $title]) {
                    $packed |= (1 | $t << 1 | $sev << 4 | $title << 6) << $shift;
                    $shift += 10;
                }
                $hx['kinds'][$k] = $packed;
                if ($withText) {
                    $type = $a['type'] ?? null;
                    $hx['text'][$k] = [$a['code'] ?? null, $a['name'] ?? null, ($type !== null ? (Credential::typeDef($type)['label'] ?? null) : null) ?? $type, $a['category_group'] ?? null];
                    $hx['owner'][$k] = $a['owner_id'] ?? null;
                    if ($a['owner_id'] ?? null) $names[(int) $a['owner_id']] = true;
                }
        };
        // accessMapRows() answers [RANK_FULL, 'owner'] for the viewer's own credential before
        // anything else, so only other people's rows go through it, 5,000 at a time (its
        // per-row decision does not depend on the other rows it is given).
        $own = [self::RANK_FULL, 'owner'];
        $take = function (array $chunk) use ($add, $u, $auth, $own) {
            $others = array_filter($chunk, fn ($a) => ($a['owner_id'] ?? null) !== $u->id);
            $acc = $others ? $this->accessMapRows($others, $u) : [];
            foreach ($chunk as $a) {
                $x = ($a['owner_id'] ?? null) === $u->id ? $own : ($acc[$a['id']] ?? null);
                if ($x && isset($auth[$x[1]])) $add($a, $x);
            }
        };
        $chunk = [];
        foreach ((clone $scope)->select($cols)->toBase()->cursor() as $row) {
            $chunk[] = (array) $row;
            if (count($chunk) === 5000) { $take($chunk); $chunk = []; }
        }
        if ($chunk) $take($chunk);
        unset($chunk, $sh, $ex, $dup);
        $hx['ids'] = $hx['cid'];

        // Issues in insertion order (credential, then weak / reused / twofa / rotation /
        // shared), sorted by severity then credential code; ties keep insertion order.
        // The sort key is one integer: severity, then the credential's place in code order
        // (string order; equal codes keep credential order), then insertion order.
        asort($hx['code'], SORT_STRING);
        $codeRank = []; $i = 0;
        foreach ($hx['code'] as $k => $_) $codeRank[$k] = $i++;
        unset($hx['code']);
        // Each issue is one integer in 'iss': credential index << 9 | type << 6 | severity << 3 | title.
        $keys = []; $hx['iss'] = [];
        foreach ($hx['cid'] as $k => $id) {
            $reused = $hx['hash'][$k] !== null && $hashN[$hx['hash'][$k]] > 1;
            for ($x = $hx['kinds'][$k]; $x; $x >>= 10) {
                $b = $x & 1023; $t = ($b >> 1) & 7; $sev = ($b >> 4) & 3; $title = ($b >> 6) & 7;
                if ($t === 1 && !$reused) continue;
                $s = count($hx['iss']);
                $hx['iss'][$s] = ($k << 9) | ($t << 6) | ($sev << 3) | $title;
                $keys[] = ($sev << 50) | ($codeRank[$k] << 25) | $s;
            }
            if ($reused === false) unset($hx['hash'][$k]);
        }
        // Each credential's place in code order, kept for Health attention's sort.
        $hx['crank'] = $codeRank;
        unset($hx['kinds'], $codeRank, $hashN);
        sort($keys, SORT_NUMERIC);
        foreach ($keys as $i => $key) $keys[$i] = $key & 0x1FFFFFF;
        $hx['order'] = $keys;
        unset($keys);

        if ($withText) {
            $owners = $names ? User::whereIn('id', array_keys($names))->pluck('name', 'id')->all() : [];
            foreach ($hx['text'] as $k => $parts) {
                $o = $hx['owner'][$k];
                $parts[] = $o ? ($owners[$o] ?? '') : '';
                $hx['text'][$k] = mb_strtolower(implode(' ', $parts));
            }
        }

        return $hx;
    }

    /**
     * issuesOfRow()'s issues for one credential as [type index, severity rank, title
     * index] — the same conditions, severities and titles. A 'reused' entry is listed when
     * the password has one, and kept only when another credential in scope shares it.
     */
    protected function healthKindsOfRow(array $a, array $pol, int $live, int $full, int $exposed): array
    {
        $risk = $a['risk'] ?? null; $twofa = $a['twofa'] ?? null;
        $hasPw = isset($a['has_password']) ? (bool) $a['has_password'] : null;
        $strength = isset($a['strength']) ? (int) $a['strength'] : null;
        $crit = $risk === 'critical';
        $sv = self::SEVERITY_RANK;
        $out = [];

        if ($hasPw && $strength < $pol['min_strength']) {
            $out[] = [0, ($crit || $strength <= 2) ? $sv['critical'] : $sv['high'], $strength <= 2 ? 0 : 1];
        }
        if ($hasPw && ($a['secret_hash'] ?? null)) $out[] = [1, $crit ? $sv['critical'] : $sv['high'], 2];
        if ($twofa === 'no' && in_array($risk, $pol['twofa_risks'], true)) {
            $out[] = [2, ($crit || $risk === 'high') ? $sv['critical'] : $sv['high'], 3];
        }
        $rot = $this->healthRotation($a, $pol);
        if ($rot === 'over') $out[] = [3, $crit ? $sv['critical'] : $sv['high'], 4];
        elseif ($rot === 'soon') $out[] = [3, $sv['medium'], 5];
        if (($sev = $this->healthSharedKind($crit, $pol, $live, $full, $exposed)) !== null) $out[] = [4, $sev, 6];

        return $out;
    }

    /** "Shared too widely" (issuesOfRow()'s rule): its severity rank, or null when not raised. */
    protected function healthSharedKind(bool $crit, array $pol, int $live, int $full, int $exposed): ?int
    {
        $exposed = max($exposed, $live);
        if ($exposed >= $pol['overshare_limit'] || ($crit && $full > 0)) return $crit ? self::SEVERITY_RANK['high'] : self::SEVERITY_RANK['medium'];

        return null;
    }

    /**
     * rotationStateRow()'s 'state' only: the same age (whole days since password_changed_at,
     * else updated_at) and thresholds, with "now" read once per request and without the due
     * date it formats. A value its fast path does not take goes to rotationStateRow().
     */
    protected function healthRotation(array $a, array $pol): ?string
    {
        $hasPw = isset($a['has_password']) ? (bool) $a['has_password'] : null;
        $rotDays = isset($a['rotation_days']) ? (int) $a['rotation_days'] : null;
        if (!$hasPw || !$rotDays) return null;

        $raw = $a['password_changed_at'] ?? null;
        if ($raw === null) $raw = $a['updated_at'] ?? null;
        $ctx = $this->memo['health.now'] ??= (function () {
            $now = now(); $zone = $this->appZone();
            return ['fast' => $zone['fixed'] && $this->fixedOffset($now), 'offset' => $zone['offset'],
                'sec' => $now->getTimestamp(), 'micro' => (int) $now->format('u') / 1e6];
        })();
        if (!$ctx['fast'] || !is_string($raw) || !preg_match('/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/', $raw, $m)) {
            return $this->rotationStateRow($a, $pol)['state'];
        }
        $ts  = gmmktime((int) $m[4], (int) $m[5], (int) $m[6], (int) $m[2], (int) $m[3], (int) $m[1]) - $ctx['offset'];
        $age = (int) ((($ctx['sec'] - $ts) + $ctx['micro']) / 86400);

        return $age > $rotDays ? 'over' : ($rotDays - $age <= $pol['rotation_warn'] ? 'soon' : 'ok');
    }

    /**
     * The full issues (as healthIssuesRows() + withReuse() return them) for the given
     * issue keys of a healthIndex(): their credentials' rows, owners, share breakdown,
     * exposure and reuse lists are read for those credentials only.
     */
    /**
     * Returns [issues, rows of $extra]: $extra (key => query) is read in the same round
     * trip as the page's own reads.
     */
    protected function healthPageIssues(User $u, array $pol, array $hx, array $keys, array $extra = [], bool $capReuse = true): array
    {
        // !$capReuse (Health attention): every other credential with the password is named,
        // in the index's order, as healthIssuesRows() + withReuse() name them.
        $ks  = array_values(array_unique(array_map(fn ($s) => $hx['iss'][$s] >> 9, $keys)));
        $ids = array_map(fn ($k) => $hx['cid'][$k], $ks);
        $hashes = array_values(array_unique(array_filter(array_map(fn ($k) => $hx['hash'][$k] ?? null, $ks))));
        $members = [];

        // The page's credentials, their owners, share breakdown and share rows (exposure)
        // and the other credentials with the same password, in ONE round trip (were five).
        $q = $extra;
        if ($ids) {
            $q['hp.rows']      = Credential::whereIn('id', $ids)->select(self::LIGHT_COLUMNS);
            $q['hp.owners']    = User::whereIn('id', Credential::whereIn('id', $ids)->whereNotNull('owner_id')->select('owner_id'))->select(['id', 'name']);
            $q['hp.breakdown'] = $this->shareBreakdownQuery($ids);
            $q['hp.expo']      = $this->whereIds(CredentialShare::query(), 'credential_id', $ids)
                ->select(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']);
            if ($hashes) {
                // Who else in scope has the same password is in the index already: hash[k] is
                // kept for exactly the in-scope credentials with a password whose hash is
                // reused (the set the old visibleQuery + secret_hash read returned, filtered
                // to scope). Only the names the page shows are read: the first REUSE_LISTED
                // others by id (was every match: 37,500 rows on a vault with 45,000).
                $want = array_flip($hashes);
                foreach ($hx['hash'] as $k => $h) {
                    if ($h !== null && isset($want[$h])) $members[$h][] = (int) $hx['cid'][$k];
                }
                $named = [];
                foreach ($members as $h => $list) {
                    if ($capReuse) sort($list, SORT_NUMERIC);
                    $members[$h] = $list;
                    foreach ($capReuse ? array_slice($list, 0, self::REUSE_LISTED + 1) : $list as $id) $named[$id] = true;
                }
                $q['hp.reuse'] = Credential::whereIn('id', array_keys($named))->select(['id', 'code', 'name']);
            }
        }
        $r = $q ? $this->fetchTogether($q) : [];
        $more = array_intersect_key($r, $extra);
        if (!$ids) return [[], $more];

        // As PDO returns them: row_to_json writes timestamps ISO formatted ("T").
        $rows = [];
        foreach ($r['hp.rows'] as $a) {
            foreach ($a as $c => $v) {
                if (is_string($v) && strlen($v) === 19 && $v[10] === 'T' && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/', $v)) $a[$c] = str_replace('T', ' ', $v);
            }
            $rows[(int) $a['id']] = $a;
        }
        $owners = array_column($r['hp.owners'], 'name', 'id');
        $breakdown = $this->breakdownFrom($r['hp.breakdown']);
        $exposure  = $this->exposureRows(array_values($rows), CredentialShare::hydrate($r['hp.expo']));

        // The other credentials in scope with the same password (reuseOthers()), by id.
        $names = [];
        foreach ($r['hp.reuse'] ?? [] as $o) $names[(int) $o['id']] = ['id' => (int) $o['id'], 'code' => $o['code'], 'name' => $o['name']];

        $out = [];
        foreach ($keys as $s) {
            $k = $hx['iss'][$s] >> 9; $id = $hx['cid'][$k]; $a = $rows[$id] ?? null;
            if (!$a) continue;
            $hash = $hx['hash'][$k] ?? null;
            $group = $hash ? ($members[$hash] ?? []) : [];
            // A password used by thousands of credentials named all of them on every row
            // (18 MB for one page on dev): the first REUSE_LISTED are named, with the total.
            $othersTotal = count($group) - (in_array((int) $id, $group, true) ? 1 : 0);
            $others = [];
            foreach ($group as $oid) {
                if ($oid === (int) $id || !isset($names[$oid])) continue;
                $others[] = $names[$oid];
                if ($capReuse && count($others) === self::REUSE_LISTED) break;
            }
            $type = self::HEALTH_TYPES[($hx['iss'][$s] >> 6) & 7];
            foreach ($this->issuesOfRow($a, $pol, $others, $breakdown[$id] ?? [], $exposure[$id] ?? 0) as $i) {
                if ($i['type'] !== $type) continue;
                if ($capReuse && $type === 'reused' && $othersTotal > self::REUSE_LISTED) {
                    $i['detail'] .= ' and ' . ($othersTotal - self::REUSE_LISTED) . ' more';
                    $i['details']['same_as_total'] = $othersTotal;
                }
                $owner = $a['owner_id'] ? ($owners[$a['owner_id']] ?? null) : null;
                $out[] = $i + ['credential' => $this->issueCredentialRow($a, $owner), 'can_fix' => $hx['fix'][$k]];
                break;
            }
        }

        return [$out, $more];
    }

    /** healthSummaryRows() from a healthIndex(): the same structure and numbers. */
    protected function healthSummaryIndex(array $hx): array
    {
        $total = $hx['total'];
        $pct = fn ($n, $of) => $of ? (int) round($n / $of * 100) : 0;
        $perCred = []; $byType = []; $critByType = []; $credsByType = []; $critical = 0;
        foreach ($hx['iss'] as $v) {
            $k = $v >> 9;
            $t = self::HEALTH_TYPES[($v >> 6) & 7];
            $perCred[$k] = ($perCred[$k] ?? 0) + 1;
            $byType[$t] = ($byType[$t] ?? 0) + 1;
            $credsByType[$t][$k] = true;
            if ((($v >> 3) & 7) === self::SEVERITY_RANK['critical']) { $critByType[$t] = ($critByType[$t] ?? 0) + 1; $critical++; }
        }
        $failed = count($perCred);
        $passed = $total - $failed;
        $score  = $total ? (int) round($passed / $total * 100) : 100;
        $issuesN = count($hx['iss']);
        $of = ['weak' => $hx['with_pw'], 'reused' => $hx['with_pw'], 'twofa' => $hx['twofa_of'], 'rotation' => $hx['rotation_of'], 'shared' => $total];
        $card = [
            'weak'     => ['Weak passwords', 'passwords below policy'],
            'reused'   => ['Reused passwords', 'share a password'],
            'twofa'    => ['Missing 2FA', 'credentials that need 2FA have it off'],
            'rotation' => ['Rotation due', 'passwords past or near policy age'],
            'shared'   => ['Over-shared', 'credentials shared too widely'],
        ];
        $cards = [];
        foreach (self::HEALTH_TYPES as $t) {
            $n = count($credsByType[$t] ?? []);
            $cards[$t] = [
                'key' => $t, 'label' => $card[$t][0],
                'failed'      => $n,
                'passed'      => max(0, $of[$t] - $n),
                'of'          => $of[$t],
                'pct'         => $pct($n, $of[$t]),
                'issues'      => $byType[$t] ?? 0,
                'critical'    => $critByType[$t] ?? 0,
                'sub'         => "{$n} of {$of[$t]} {$card[$t][1]}",
                'pct_of_attention' => $pct($n, $failed),
            ];
        }
        $multiple = count(array_filter($perCred, fn ($n) => $n > 1));

        return [
            'score'           => $score,
            'level'           => $score >= 80 ? 'Good' : ($score >= 60 ? 'Fair' : 'At risk'),
            'checked'         => $total,
            'total'           => $total,
            'passed'          => $passed,
            'failed'          => $failed,
            'with_passwords'  => $hx['with_pw'],
            'open_issues'     => $issuesN,
            'at_risk'         => $failed,
            'critical_issues' => $critical,
            'safe'            => $passed,
            'pct'             => [
                'passed'          => $pct($passed, $total),
                'failed'          => $pct($failed, $total),
                'with_passwords'  => $pct($hx['with_pw'], $total),
                'at_risk'         => $pct($failed, $total),
                'critical_issues' => $pct($critical, $issuesN),
                'safe'            => $pct($passed, $total),
            ],
            'attention'       => [
                'total'      => $failed,
                'issues'     => $issuesN,
                'single'     => count(array_filter($perCred, fn ($n) => $n === 1)),
                'multiple'   => $multiple,
                'by_type'    => collect($cards)->mapWithKeys(fn ($c, $t) => [$t => $c['failed']])->all(),
                'label'      => "{$failed} need attention",
                'note'       => $failed && $multiple
                    ? 'A credential can have more than one issue, so the five counts add up to more than ' . $failed . '.'
                    : null,
            ],
            'cards'           => array_values($cards),
        ];
    }

    public function healthAttention(Request $request)
    {
        $u = $this->tenantUser($request, true, $this->healthStampQueries());
        $f = $request->validate($this->listRules(array_merge(['all'], self::HEALTH_TYPES)));
        $pol = Policy::for($u->client_id);
        if (trim((string) ($f['q'] ?? '')) === '') return $this->healthAttentionIndexed($u, $pol, $f);
        $creds = $this->healthScopeRows($u);
        $issues = collect($this->healthIssuesRows($creds, $pol, $u, true));

        // 'issues' keeps the full issue (reuse marker included) until the page is cut;
        // only the page's rows get their reuse lists and are trimmed to the public keys.
        $rows = $issues->groupBy('credential.id')->map(function (Collection $list) {
            $types = $list->pluck('type')->unique()->values()->all();
            $sev = $list->pluck('severity')->sortBy(fn ($s) => self::SEVERITY_RANK[$s] ?? 9)->first();
            return [
                'credential'  => $list->first()['credential'],
                'can_fix'     => $list->first()['can_fix'],
                'issue_count' => $list->count(),
                'types'       => $types,
                'severity'    => $sev,
                'issues'      => $list->values()->all(),
            ];
        })->sortBy(fn ($r) => [self::SEVERITY_RANK[$r['severity']] ?? 9, -$r['issue_count'], $r['credential']['code']])->values();

        $tab  = $f['tab'] ?? 'all';
        $term = mb_strtolower(trim((string) ($f['q'] ?? '')));
        $matched = $term === '' ? $rows : $rows->filter(fn ($r) => str_contains(mb_strtolower(implode(' ', [
            $r['credential']['code'], $r['credential']['name'], $r['credential']['type_label'], $r['credential']['owner'],
            implode(' ', array_column($r['issues'], 'issue')),
        ])), $term))->values();
        $counts = ['all' => $matched->count()];
        foreach (self::HEALTH_TYPES as $t) $counts[$t] = $matched->filter(fn ($r) => in_array($t, $r['types'], true))->count();

        $list = $matched->when($tab !== 'all', fn ($c) => $c->filter(fn ($r) => in_array($tab, $r['types'], true)))->values();
        $per = $f['per_page'] ?? self::PAGE_SIZE;
        $pg  = $f['page'] ?? 1;

        return response()->json([
            'status' => true,
            'data'   => $list->slice(($pg - 1) * $per, $per)->values()->map(fn ($r) => array_replace($r, ['issues' => array_map(
                fn ($i) => array_intersect_key($this->withReuse($i), array_flip(['type', 'severity', 'issue', 'detail', 'details', 'action'])), $r['issues'])])),
            'tabs'   => $counts,
            'meta'   => ['current_page' => $pg, 'per_page' => $per, 'total' => $list->count(), 'last_page' => max(1, (int) ceil($list->count() / $per))],
        ], 200);
    }

    /**
     * healthAttention() without a search, from the Password Health index (kept while the
     * vault is unchanged): the same credentials, grouping, order, badges and page, but the
     * full issues are built for the page's credentials only (was every issue of the vault:
     * ~6 s for 60,000 credentials). The search reads each issue's text, so it keeps the
     * full path above.
     */
    protected function healthAttentionIndexed(User $u, array $pol, array $f)
    {
        $hx = $this->healthIndexCached($u, $pol);
        // Per credential, its issue keys in the index's order (severity, code), as groupBy() kept them.
        $groups = [];
        foreach ($hx['order'] as $s) $groups[$hx['iss'][$s] >> 9][] = $s;
        $sortKey = []; $types = [];
        foreach ($groups as $k => $list) {
            $sev = 9; $ts = [];
            foreach ($list as $s) {
                $v = $hx['iss'][$s];
                $sev = min($sev, ($v >> 3) & 7);
                $ts[self::HEALTH_TYPES[($v >> 6) & 7]] = true;
            }
            $types[$k] = array_keys($ts);
            $sortKey[$k] = [$sev, -count($list), $hx['crank'][$k]];
        }
        // sortBy([severity, -issue_count, code]): the code's place in code order (equal
        // codes in credential order, as the groups came); asort keeps ties in group order.
        asort($sortKey);
        $rows = array_keys($sortKey);
        unset($sortKey);

        $tab = $f['tab'] ?? 'all';
        $counts = ['all' => count($rows)];
        foreach (self::HEALTH_TYPES as $t) $counts[$t] = 0;
        foreach ($rows as $k) foreach ($types[$k] as $t) $counts[$t]++;
        $list = $tab === 'all' ? $rows : array_values(array_filter($rows, fn ($k) => in_array($tab, $types[$k], true)));
        $per = $f['per_page'] ?? self::PAGE_SIZE;
        $pg  = $f['page'] ?? 1;

        $page = array_slice($list, ($pg - 1) * $per, $per);
        $keys = [];
        foreach ($page as $k) array_push($keys, ...$groups[$k]);
        [$issues] = $this->healthPageIssues($u, $pol, $hx, $keys, [], false);
        $byCred = [];
        foreach ($issues as $i) $byCred[$i['credential']['id']][] = $i;
        $sevName = array_flip(self::SEVERITY_RANK);
        $data = [];
        foreach ($page as $k) {
            $mine = $byCred[$hx['cid'][$k]] ?? [];
            if (!$mine) continue;
            $sev = 9; foreach ($mine as $i) $sev = min($sev, self::SEVERITY_RANK[$i['severity']] ?? 9);
            $data[] = [
                'credential'  => $mine[0]['credential'],
                'can_fix'     => $mine[0]['can_fix'],
                'issue_count' => count($mine),
                'types'       => $types[$k],
                'severity'    => $sevName[$sev] ?? null,
                'issues'      => array_map(fn ($i) => array_intersect_key($i, array_flip(['type', 'severity', 'issue', 'detail', 'details', 'action'])), $mine),
            ];
        }

        return response()->json([
            'status' => true,
            'data'   => $data,
            'tabs'   => $counts,
            'meta'   => ['current_page' => $pg, 'per_page' => $per, 'total' => count($list), 'last_page' => max(1, (int) ceil(count($list) / $per))],
        ], 200);
    }

    protected const HEALTH_TYPES = ['weak', 'reused', 'twofa', 'rotation', 'shared'];
    protected const SEVERITY_RANK = ['critical' => 0, 'high' => 1, 'medium' => 2];

    protected function healthSummary(Collection $creds, Collection $issues, array $pol): array
    {
        return $this->healthSummaryRows($creds->map(fn ($c) => $c->getAttributes())->all(), $issues, $pol);
    }

    /** healthSummary() from raw rows. */
    protected function healthSummaryRows(array $rows, Collection $issues, array $pol): array
    {
        $creds   = $rows;
        $total   = count($rows);
        $risky   = $issues->pluck('credential.id')->unique();
        $failed  = $risky->count();
        $passed  = $total - $failed;
        $score   = $total ? (int) round($passed / $total * 100) : 100;
        $pct     = fn ($n, $of) => $of ? (int) round($n / $of * 100) : 0;
        // One pass over the raw rows for the three credential counts (were three
        // collection scans through the model's attribute lookup). has_password and
        // rotation_days get their boolean / integer casts as before.
        $withPwN = 0; $twofaOf = 0; $rotationOf = 0;
        foreach ($creds as $a) {
            if (isset($a['has_password']) && (bool) $a['has_password']) {
                $withPwN++;
                if ((int) ($a['rotation_days'] ?? 0) > 0) $rotationOf++;
            }
            if (($a['twofa'] ?? null) !== 'na' && in_array($a['risk'] ?? null, $pol['twofa_risks'], true)) $twofaOf++;
        }
        $of = [
            'weak'     => $withPwN,
            'reused'   => $withPwN,
            'twofa'    => $twofaOf,
            'rotation' => $rotationOf,
            'shared'   => $total,
        ];
        $card = [
            'weak'     => ['Weak passwords', 'passwords below policy'],
            'reused'   => ['Reused passwords', 'share a password'],
            'twofa'    => ['Missing 2FA', 'credentials that need 2FA have it off'],
            'rotation' => ['Rotation due', 'passwords past or near policy age'],
            'shared'   => ['Over-shared', 'credentials shared too widely'],
        ];
        $perCred = $issues->groupBy('credential.id')->map(fn ($l) => $l->pluck('type')->unique()->count());

        $cards = [];
        foreach (self::HEALTH_TYPES as $t) {
            $ofType = $issues->where('type', $t);
            $n = $ofType->pluck('credential.id')->unique()->count();
            $cards[$t] = [
                'key' => $t, 'label' => $card[$t][0],
                'failed'      => $n,
                'passed'      => max(0, $of[$t] - $n),
                'of'          => $of[$t],
                'pct'         => $pct($n, $of[$t]),
                'issues'      => $ofType->count(),
                'critical'    => $ofType->where('severity', 'critical')->count(),
                'sub'         => "{$n} of {$of[$t]} {$card[$t][1]}",
                'pct_of_attention' => $pct($n, $failed),
            ];
        }

        return [
            'score'           => $score,
            'level'           => $score >= 80 ? 'Good' : ($score >= 60 ? 'Fair' : 'At risk'),
            'checked'         => $total,
            'total'           => $total,
            'passed'          => $passed,
            'failed'          => $failed,
            'with_passwords'  => $withPwN,
            'open_issues'     => $issues->count(),
            'at_risk'         => $failed,
            'critical_issues' => $issues->where('severity', 'critical')->count(),
            'safe'            => $passed,
            'pct'             => [
                'passed'          => $pct($passed, $total),
                'failed'          => $pct($failed, $total),
                'with_passwords'  => $pct($withPwN, $total),
                'at_risk'         => $pct($failed, $total),
                'critical_issues' => $pct($issues->where('severity', 'critical')->count(), $issues->count()),
                'safe'            => $pct($passed, $total),
            ],
            'attention'       => [
                'total'      => $failed,
                'issues'     => $issues->count(),
                'single'     => $perCred->filter(fn ($n) => $n === 1)->count(),
                'multiple'   => $perCred->filter(fn ($n) => $n > 1)->count(),
                'by_type'    => collect($cards)->mapWithKeys(fn ($c, $t) => [$t => $c['failed']])->all(),
                'label'      => "{$failed} need attention",
                'note'       => $failed && $perCred->filter(fn ($n) => $n > 1)->count()
                    ? 'A credential can have more than one issue, so the five counts add up to more than ' . $failed . '.'
                    : null,
            ],
            'cards'           => array_values($cards),
        ];
    }

    public function policies(Request $request)
    {
        // The vault's change stamp rides the context round trip, so the insights can reuse
        // a kept Password Health index (healthIndexCached()).
        $u   = $this->tenantUser($request, true, $this->healthStampQueries());
        $row = Policy::where('client_id', $u->client_id)->first();
        $pol = Policy::for($u->client_id);
        $admins = User::whereIn('id', $this->adminIds($u->client_id))->get(['id', 'name']);

        return response()->json(['status' => true, 'data' => [
            'settings'   => $pol,
            'labels'     => collect(array_keys(Policy::DEFAULTS))->mapWithKeys(fn ($k) => [$k => Policy::format($k, $pol[$k], $admins->firstWhere('id', $pol[$k])?->name)]),
            'defaults'   => Policy::DEFAULTS,
            'sections'   => collect(Policy::SECTIONS)->map(fn ($s, $k) => [
                'key' => $k, 'title' => $s[0], 'subtitle' => $s[1],
                'rules' => collect(Policy::CATALOG)->filter(fn ($r) => $r[0] === $k)->keys()->values(),
            ])->values(),
            'rules'      => Policy::catalog(),
            'admins'     => $admins->map(fn ($a) => ['id' => $a->id, 'name' => $a->name, 'initials' => $this->initials($a->name)]),
            'can_edit'   => $this->isAdmin($u),
            'warnings'   => $this->policyWarnings($pol),
            'rule_count' => count(Policy::DEFAULTS),
            'updated_at' => $row?->updated_at?->toIso8601String(),
            'updated_by' => $row?->updated_by ? User::whereKey($row->updated_by)->value('name') : null,
            'insights'   => $this->policyInsights($u, $pol),
            'history'    => $this->policyHistoryStats($u),
        ]], 200);
    }

    protected function policyWarnings(array $pol): array
    {
        return !$pol['cp_admin'] && !$pol['cp_manager'] && !$pol['cp_otp']
            ? [['key' => 'critical_unprotected', 'section' => 'critical', 'message' => 'With every check off, critical credentials open without any approval.']]
            : [];
    }

    protected function policyInsights(User $u, array $pol): array
    {
        // The same credentials as healthScope() (own + team, the same access check) and the
        // same issue counts as healthIssues(), taken from the Password Health index (kept
        // while the vault is unchanged) instead of loading every credential as a model and
        // building every issue (~30 s for a 60,000-credential vault). The per-credential
        // counts are counted by the database for those credentials, in one round trip.
        $hx  = $this->healthIndexCached($u, $pol);
        $ids = array_values($hx['ids']);
        $r = $ids ? $this->fetchTogether([
            'mix'    => $this->whereIds(DB::table('credvault_credentials'), 'id', $ids)
                ->selectRaw('risk, twofa, has_password, strength, count(*) as n')->groupBy('risk', 'twofa', 'has_password', 'strength'),
            'crit'   => $this->whereIds(DB::table('credvault_credentials'), 'id', $ids)->where('risk', 'critical')->select('id'),
            'shares' => $this->shareBreakdownQuery($ids),
        ]) : ['mix' => [], 'crit' => [], 'shares' => []];
        $shares  = collect($this->breakdownFrom($r['shares']))->map(fn ($p) => ['n' => array_sum($p), 'full' => $p['full'] ?? 0])->all();
        $critIds = array_map(fn ($x) => (int) $x['id'], $r['crit']);
        $mix = array_map(fn ($m) => ['risk' => $m['risk'], 'twofa' => $m['twofa'], 'pw' => (bool) $m['has_password'],
            'strength' => $m['strength'] === null ? null : (int) $m['strength'], 'n' => (int) $m['n']], $r['mix']);
        unset($r);
        // How many credentials pass $keep — Collection::where() on each credential, as before.
        $count = fn (callable $keep) => array_sum(array_map(fn ($m) => $keep($m) ? $m['n'] : 0, $mix));
        $bin   = $this->dashboardBin($u, $pol, true);
        $admin = $this->isAdmin($u);
        $reqs  = AccessRequest::where('client_id', $u->client_id)
            ->when(!$admin, fn ($q) => $q->where(fn ($w) => $w->where('requester_id', $u->id)->orWhere('admin_user_id', $u->id)->orWhere('manager_user_id', $u->id)));
        $top   = collect($shares)->sortByDesc('n')->take(3);
        $cards = $top->isEmpty() ? [] : DB::table('credvault_credentials')->whereIn('id', $top->keys()->all())->get(['id', 'code', 'name', 'risk'])->keyBy('id')->all();

        return [
            'password' => [
                'strength_mix'  => collect([4 => 'strong', 3 => 'good', 2 => 'fair', 1 => 'weak'])->mapWithKeys(fn ($k, $s) => [$k => $count(fn ($m) => $m['pw'] && $m['strength'] == $s)]),
                'with_password' => $count(fn ($m) => $m['pw']),
                'below_policy'  => $count(fn ($m) => $m['pw'] && $m['strength'] < $pol['min_strength']),
                'rotation_due'  => $hx['tabs']['rotation'],
            ],
            'twofa' => [
                'by_risk' => collect(Policy::RISK_ORDER)->map(fn ($r) => [
                    'risk'     => $r,
                    'required' => in_array($r, $pol['twofa_risks'], true),
                    'enabled'  => $count(fn ($m) => $m['risk'] == $r && $m['twofa'] == 'yes'),
                    'applies'  => $count(fn ($m) => $m['risk'] == $r && in_array($m['twofa'], ['yes', 'no'])),
                    'total'    => $count(fn ($m) => $m['risk'] == $r),
                ])->values(),
                'enabled'            => $count(fn ($m) => $m['twofa'] == 'yes'),
                'missing'            => $hx['tabs']['twofa'],
                'in_required_levels' => $count(fn ($m) => in_array($m['risk'], $pol['twofa_risks'])),
            ],
            'sharing' => [
                'active_shares'      => array_sum(array_column($shares, 'n')),
                'shares_on_critical' => array_sum(array_column(array_intersect_key($shares, array_flip($critIds)), 'n')),
                'over_shared'        => $hx['tabs']['shared'],
                'most_shared'        => $top->map(function ($s, $id) use ($cards, $pol) {
                    $c = $cards[$id] ?? null;
                    return ['id' => $id, 'code' => $c?->code, 'name' => $c?->name, 'risk' => $c?->risk, 'shares' => $s['n'], 'over_limit' => $s['n'] >= $pol['overshare_limit']];
                })->values(),
            ],
            'critical' => [
                'critical_credentials' => count($critIds),
                'pending_requests'     => (clone $reqs)->where('status', 'pending')->count(),
                'unlocked_now'         => (clone $reqs)->where('status', 'unlocked')->where('expires_at', '>', now())->count(),
                'checks'               => count(array_filter([$pol['cp_admin'], $pol['cp_manager'], $pol['cp_otp']])),
            ],
            'bin' => [
                'bin_items'          => $bin['n'],
                'expiring_soon'      => $bin['soon'],
                'critical_items'     => $bin['critical'],
                'next_bin_deletions' => $bin['next'],
            ],
        ];
    }

    public function updatePolicies(Request $request)
    {
        $u = $this->tenantUser($request);
        $this->assertAdmin($u);

        $o = Policy::OPTIONS;
        $d = $request->validate([
            'min_strength'     => ['sometimes', 'integer', Rule::in($o['min_strength'])],
            'rotation_default' => ['sometimes', 'nullable', 'integer', Rule::in(array_filter($o['rotation_default']))],
            'rotation_warn'    => ['sometimes', 'integer', Rule::in($o['rotation_warn'])],
            'twofa_risks'      => ['sometimes', 'array'],
            'twofa_risks.*'    => ['distinct', Rule::in(Credential::RISKS)],
            'share_critical'   => ['sometimes', 'boolean'],
            'share_max_days'   => ['sometimes', 'integer', Rule::in($o['share_max_days'])],
            'share_reason'     => ['sometimes', 'boolean'],
            'overshare_limit'  => ['sometimes', 'integer', Rule::in($o['overshare_limit'])],
            'cp_admin'         => ['sometimes', 'boolean'],
            'cp_admin_user_id' => ['sometimes', 'nullable', 'integer', Rule::in($this->adminIds($u->client_id))],
            'cp_manager'       => ['sometimes', 'boolean'],
            'cp_otp'           => ['sometimes', 'boolean'],
            'cp_max_minutes'   => ['sometimes', 'integer', Rule::in($o['cp_max_minutes'])],
            'bin_days'         => ['sometimes', 'integer', Rule::in($o['bin_days'])],
            'bin_purge'        => ['sometimes', 'boolean'],
        ], ['cp_admin_user_id.in' => 'The default Vault Admin must be a company admin.']);

        return $this->savePolicies($u, $d);
    }

    public function resetPolicies(Request $request)
    {
        $u = $this->tenantUser($request);
        $this->assertAdmin($u);

        return $this->savePolicies($u, Policy::DEFAULTS);
    }

    public function policyHistory(Request $request)
    {
        $u = $this->tenantUser($request);
        $f = $request->validate(['page' => ['nullable', 'integer', 'min:1'], 'per_page' => ['nullable', 'integer', 'min:1', 'max:100']]);

        $page = AuditLog::where('client_id', $u->client_id)->where('action', 'policy')->with('user:id,name')
            ->orderByDesc('id')->paginate($f['per_page'] ?? 20, ['*'], 'page', $f['page'] ?? 1);

        return response()->json([
            'status' => true,
            'data'   => collect($page->items())->map(function ($e) use ($u) {
                $k = $e->meta['key'] ?? null;
                return [
                    'id'         => $e->id,
                    'key'        => $k,
                    'label'      => Policy::CATALOG[$k][1] ?? $k,
                    'section'    => Policy::CATALOG[$k][0] ?? null,
                    'area'       => isset(Policy::CATALOG[$k]) ? Policy::SECTIONS[Policy::CATALOG[$k][0]][0] : null,
                    'from'       => $e->meta['from'] ?? null,
                    'to'         => $e->meta['to'] ?? null,
                    'from_label' => $e->meta['from_label'] ?? ($k ? Policy::format($k, $e->meta['from'] ?? null) : null),
                    'to_label'   => $e->meta['to_label'] ?? ($k ? Policy::format($k, $e->meta['to'] ?? null) : null),
                    'by'         => $e->user_id === $u->id ? 'You' : $e->user?->name,
                    'by_id'      => $e->user_id,
                    'at'         => $e->created_at->toIso8601String(),
                ];
            }),
            // The page counted the same rows (client, action 'policy') as the stats' total.
            'stats'  => $this->policyHistoryStats($u, $page->total()),
            'meta'   => $this->pageMeta($page),
        ], 200);
    }

    protected function policyHistoryStats(User $u, ?int $total = null): array
    {
        $q = AuditLog::where('client_id', $u->client_id)->where('action', 'policy');

        return [
            'total'  => $total ?? (clone $q)->count(),
            'today'  => (clone $q)->where('created_at', '>=', now()->startOfDay())->count(),
            'people' => (clone $q)->distinct()->count('user_id'),
            'latest' => ($latest = (clone $q)->max('created_at')) ? Carbon::parse($latest)->toIso8601String() : null,
        ];
    }

    protected const AUDIT_TZ = 'Asia/Kolkata';

    public function auditLogs(Request $request)
    {
        $u = $this->tenantUser($request, ['emp', 'tree']);
        $f = $request->validate($this->auditRules(), $this->auditMessages());
        $f['tz'] ??= self::AUDIT_TZ;
        $ranged = $this->auditQuery($u, array_diff_key($f, array_flip(['tab', 'page', 'per_page'])));

        // Summary, most active user (with the name) and the tab's events per day are
        // independent of the page, so they come back in ONE round trip (were 4 queries:
        // summary, top, top's name, and the day groups after the page).
        $day = "to_char((credvault_audit_logs.created_at AT TIME ZONE 'UTC') AT TIME ZONE ?, 'YYYY-MM-DD')";
        // The page and what its rows show (people as with('user:id,name,user_type'),
        // credentials, user info) ride in the same round trip, read against the page
        // as a sub-query (were three more reads one after another).
        $per   = (int) ($f['per_page'] ?? 15);
        $pg    = (int) ($f['page'] ?? 1);
        $pageQ = fn () => $this->auditQuery($u, $f)->orderByDesc('created_at')->orderByDesc('id')->forPage($pg, $per);
        // With a search the page is the expensive read (a text match over the range), and
        // each read of what its rows show would run it again as its sub-query (six more
        // times). Then the page comes with the summary and the rest is read by its ids.
        $searching = trim((string) ($f['q'] ?? '')) !== '';
        $pageReads = ['page' => $pageQ()];
        if (!$searching) {
            $pageReads['users'] = $this->whereInOnce(User::query(), 'id', $pageQ()->select('credvault_audit_logs.user_id'))->select(['id', 'name', 'user_type']);
            $pageReads['creds'] = $this->whereInOnce(Credential::withTrashed(), 'id', $pageQ()->select('credvault_audit_logs.credential_id'))->select(['id', 'risk', 'type', 'vault']);
            foreach ($this->userInfoQueries($pageQ()->select('credvault_audit_logs.user_id'), true) as $k => $iq) $pageReads["ui.{$k}"] = $iq;
        }
        $pre = $this->fetchTogether($pageReads + [
            'summary' => (clone $ranged)->selectRaw(
                "count(*) as total,
                 sum(case when user_id = ? then 1 else 0 end) as by_me,
                 sum(case when action in ('view','reveal') then 1 else 0 end) as views,
                 sum(case when action in ('copy','export') then 1 else 0 end) as copies,
                 sum(case when action in ('share','revoke','request','approve','reject') then 1 else 0 end) as access_changes,
                 sum(case when severity = 'critical' then 1 else 0 end) as alerts,
                 count(distinct case when user_id <> ? then user_id end) as team_members", [$u->id, $u->id]
            ),
            'top' => (clone $ranged)->whereNotNull('user_id')
                ->selectRaw('user_id, count(*) as n, (select name from users where users.id = credvault_audit_logs.user_id and users.deleted_at is null) as name')
                ->groupBy('user_id')->orderByDesc('n')->limit(1),
            'days' => $this->auditQuery($u, $f)->selectRaw("{$day} as d, count(*) as n", [$f['tz']])->groupBy('d'),
        ]);
        if ($searching) {
            $ids = fn (string $c) => array_values(array_unique(array_filter(array_column($pre['page'], $c), fn ($v) => $v !== null)));
            $userIds = $ids('user_id'); $credIds = $ids('credential_id');
            $more = [];
            if ($userIds) {
                $more['users'] = User::whereIn('id', $userIds)->select(['id', 'name', 'user_type']);
                foreach ($this->userInfoQueries($userIds) as $k => $iq) $more["ui.{$k}"] = $iq;
            }
            if ($credIds) $more['creds'] = Credential::withTrashed()->whereIn('id', $credIds)->select(['id', 'risk', 'type', 'vault']);
            $pre += ($more ? $this->fetchTogether($more) : []) + ['users' => [], 'creds' => [], 'ui.users' => [], 'ui.emps' => [], 'ui.deps' => []];
        }
        $summary = (object) ($pre['summary'][0] ?? []);
        $top = isset($pre['top'][0]) ? (object) $pre['top'][0] : null;
        $dayCounts = array_column($pre['days'], 'n', 'd');

        // The tab badges come from the summary row above instead of four more
        // count queries over the same range (each a remote-DB round trip):
        //   all    = every row in range                    = total
        //   mine   = user_id = me                           = by_me
        //   team   = user_id is null OR user_id <> me       = total - by_me
        //   alerts = severity = 'critical'                  = alerts
        $tabs = [
            'all'    => (int) $summary->total,
            'mine'   => (int) $summary->by_me,
            'team'   => (int) $summary->total - (int) $summary->by_me,
            'alerts' => (int) $summary->alerts,
        ];

        // The page query is $ranged plus the tab filter, so its total is that
        // tab's badge — handed to the paginator rather than counted again.
        // (No rows when it is 0, as paginate() did.)
        $total  = $tabs[$f['tab'] ?? 'all'];
        $events = $total ? $this->hydrateRows(AuditLog::class, $pre['page']) : new \Illuminate\Database\Eloquent\Collection();
        $people = User::hydrate($pre['users'])->keyBy('id');
        foreach ($events as $e) $e->setRelation('user', $e->user_id ? $people->get($e->user_id) : null);
        $this->fillUserInfo(array_map(fn ($x) => (int) $x['id'], $pre['ui.users']), ['users' => $pre['ui.users'], 'emps' => $pre['ui.emps'], 'deps' => $pre['ui.deps']]);
        $page = new \Illuminate\Pagination\LengthAwarePaginator($events, $total, $per, $pg, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);
        $topName = $top?->name;
        $rows = $this->eventRows($events, $u, $f['tz'], Credential::hydrate($pre['creds'])->keyBy('id'));

        return response()->json([
            'status'  => true,
            'summary' => [
                'events'          => (int) $summary->total,
                'by_me'           => (int) $summary->by_me,
                'team_members'    => (int) $summary->team_members,
                'views_reveals'   => (int) $summary->views,
                'copies_exports'  => (int) $summary->copies,
                'access_changes'  => (int) $summary->access_changes,
                'security_alerts' => (int) $summary->alerts,
                'most_active'     => $top ? ['user_id' => $top->user_id, 'name' => $topName, 'is_me' => $top->user_id === $u->id,
                                             'label' => $top->user_id === $u->id ? "You ({$topName})" : $topName, 'events' => (int) $top->n] : null,
                'range'           => ['range' => $f['range'] ?? '30d', 'from' => $f['from'] ?? null, 'to' => $f['to'] ?? null, 'tz' => $f['tz']],
            ],
            'data'    => $rows,
            'groups'  => $this->auditDayGroups($u, $f, $rows->pluck('date')->unique()->values()->all(), $dayCounts),
            'tabs'    => $tabs,
            'meta'    => $this->pageMeta($page),
        ], 200);
    }

    protected function auditDayGroups(User $u, array $f, array $dates, ?array $counts = null): array
    {
        if (!$dates) return [];
        $tz = $f['tz'];
        $day = "to_char((credvault_audit_logs.created_at AT TIME ZONE 'UTC') AT TIME ZONE ?, 'YYYY-MM-DD')";
        $counts ??= $this->auditQuery($u, $f)->selectRaw("{$day} as d, count(*) as n", [$tz])
            ->whereRaw("{$day} in (" . implode(',', array_fill(0, count($dates), '?')) . ')', array_merge([$tz], $dates))
            ->groupBy('d')->pluck('n', 'd')->all();
        $today = now($tz)->toDateString();
        $yday  = now($tz)->subDay()->toDateString();

        return array_map(function ($d) use ($counts, $today, $yday) {
            $c = Carbon::createFromFormat('Y-m-d', $d);
            $n = (int) ($counts[$d] ?? 0);
            return [
                'date' => $d, 'date_display' => $c->format('d/m/Y'),
                'label' => $d === $today ? 'Today' : ($d === $yday ? 'Yesterday' : $c->format('l')),
                'heading' => ($d === $today ? 'Today' : ($d === $yday ? 'Yesterday' : $c->format('l') . ',')) . ' ' . $c->format('d/m/Y'),
                'events' => $n, 'events_label' => $n . ' ' . Str::plural('event', $n),
            ];
        }, $dates);
    }

    public function exportAuditLogs(Request $request)
    {
        $u = $this->tenantUser($request);
        $f = $request->validate($this->auditRules() + ['format' => ['nullable', Rule::in(['csv', 'xlsx'])]], $this->auditMessages());
        $f['tz'] ??= self::AUDIT_TZ;
        $fmt = $f['format'] ?? 'csv';

        $rows = $this->auditQuery($u, $f)->with('user:id,name')->orderByDesc('created_at')->orderByDesc('id')->limit(10000)->get();
        if ($rows->isEmpty()) $this->reject('There are no events in this view to export.', null, 422);
        $this->userInfo($rows->pluck('user_id')->filter()->unique()->all());
        $risks = Credential::withTrashed()->whereIn('id', $rows->pluck('credential_id')->filter()->unique()->all())->pluck('risk', 'id');

        $cols = ['Event ID', 'Date', 'Time', 'User', 'Role', 'Action', 'Credential ID', 'Credential', 'Risk', 'Details', 'Module', 'Severity', 'IP'];
        $data = $rows->map(function ($e) use ($f, $risks) {
            $t = $e->created_at->copy()->setTimezone($f['tz']);
            return [
                'Event ID'      => 'EVT-' . $e->id,
                'Date'          => $t->format('d/m/Y'),
                'Time'          => $t->format('H:i:s'),
                'User'          => $e->user?->name ?? 'System',
                'Role'          => $e->user_id ? ($this->userInfo([$e->user_id])[$e->user_id]['role_line'] ?? '') : 'CredVault',
                'Action'        => AuditLog::ACTIONS[$e->action][0] ?? $e->action,
                'Credential ID' => $e->credential_code,
                'Credential'    => $e->credential_name ?? 'Vault settings',
                'Risk'          => isset($risks[$e->credential_id]) ? ucfirst($risks[$e->credential_id]) : '',
                'Details'       => $e->detail,
                'Module'        => $e->module,
                'Severity'      => AuditLog::SEVERITY_LABELS[$e->severity] ?? $e->severity,
                'IP'            => $e->ip,
            ];
        })->all();
        $body = $fmt === 'xlsx'
            ? VaultFile::xlsx([['name' => 'Audit Logs', 'head' => true, 'freeze' => true, 'widths' => [12, 11, 9, 24, 26, 20, 14, 30, 10, 50, 18, 10, 14],
                'rows' => array_merge([$cols], array_map('array_values', $data))]])
            : VaultFile::build($cols, $data, 'csv');

        $this->writeAudit($u->client_id, $u->id, $u->branch_id, 'export', null, 'Audit log exported · ' . $rows->count() . ' events', ['rows' => $rows->count(), 'kind' => 'audit_log'], 'Audit Logs', 'info');
        $tab = ['all' => 'all-activity', 'mine' => 'my-activity', 'team' => 'team-activity', 'alerts' => 'security-alerts'][$f['tab'] ?? 'all'];

        return $this->download($body, "credvault-audit-log-{$tab}-" . now($f['tz'])->format('Ymd') . ".{$fmt}", $this->mime($fmt), ['X-CredVault-Count' => (string) $rows->count()]);
    }

    protected const IMPORT_EXAMPLE = [
        ['Zoho Books Admin', 'https://books.zoho.in', 'admin@inorbvict.com', 'Zoho#Books2026!', 'Finance', 'Main accounting login'],
        ['Canva Team', 'https://www.canva.com', 'design@inorbvict.com', 'Canva!Team#2026x', 'Marketing', 'Shared design workspace'],
    ];
    protected const IMPORT_TRY_EXTRA = [
        ['Old Intranet', 'http://intranet.local', 'admin', 'admin@123', 'IT', 'Legacy server'],
        ['Practo Doctor Portal', 'https://practo.com', 'clinic@inhpl.com', 'Pr@cto_Clinic26!', 'Healthcare', ''],
        ['Tally Backup FTP', 'ftp://backup.inorbvict.com', 'tally_bk', '', 'IT', 'Password not stored'],
    ];
    protected const IMPORT_COLUMNS = ['name', 'url', 'username', 'password', 'category', 'notes'];

    public function importPreview(Request $request)
    {
        $u = $this->tenantUser($request);
        if ($request->filled('type')) return $this->importPreviewTyped($request, $u);
        $request->validate([
            'sample' => ['sometimes', 'boolean'],
            'file'   => ['required_unless:sample,true,1', 'file', 'max:5120', 'extensions:xlsx,xls,csv,tsv,txt,json,xml'],
        ], ['file.extensions' => 'Upload an Excel (.xlsx), CSV, TSV, JSON or Excel XML file.', 'file.required_unless' => 'Choose a file to import.']);

        if ($request->boolean('sample')) {
            $raw = array_map(fn ($r) => array_combine(self::IMPORT_COLUMNS, $r), array_merge(self::IMPORT_EXAMPLE, self::IMPORT_TRY_EXTRA));
            $fileName = 'Sample data';
            $fmt = 'sample';
        } else {
            $file = $request->file('file');
            $ext  = strtolower($file->getClientOriginalExtension());
            try {
                $raw = VaultFile::read($file->getRealPath(), $ext);
            } catch (\RuntimeException $e) {
                $this->reject($e->getMessage(), 'file');
            }
            $fileName = $file->getClientOriginalName();
            $fmt = $ext === 'xls' ? 'xml' : $ext;
        }
        if (!$raw) $this->reject('The file has no rows to import.', 'file');

        $headers = array_map(fn ($h) => Str::lower(trim($h)), array_keys($raw[0]));
        $map     = $this->importColumnMap($headers);
        if (!isset($map['password']) || (!isset($map['name']) && !isset($map['url']))) {
            $this->reject('The file needs a password column and a name or URL column. Download the sample to see the layout.', 'file');
        }

        $pol    = Policy::for($u->client_id);
        $source = $fmt === 'sample' ? 'Sample data' : ($this->detectSource($headers) ?: (Transfer::FORMAT_LABELS[$fmt] ?? strtoupper($fmt)) . ' file');
        $existing = $this->healthScope($u)->values();
        // Duplicate lookup: the same "first existing credential with this name +
        // username, or this website host + username" as before, found through two
        // indexes built once. Was a scan of every existing credential for every file
        // row (2,000 rows x 3,000 credentials timed out at 30 s on dev).
        [$byName, $byHost] = $this->importDupIndex($existing);
        $seen = [];
        $rows = [];
        foreach ($raw as $i => $r) {
            $r    = array_change_key_case($r, CASE_LOWER);
            $get  = fn ($k) => isset($map[$k]) ? trim((string) ($r[$map[$k]] ?? '')) : '';
            $url  = $get('url');
            $name = $get('name') ?: ($this->host($url) ?? '');
            $user = $get('username');
            $pw   = $get('password');

            $flags = [];
            if ($name === '') $flags[] = 'invalid';
            if ($pw === '')   $flags[] = 'nopw';
            $dupOf = $this->importDupOf($existing, $byName, $byHost, $name, $user, $url);
            $key = Str::lower($name . '|' . $user);
            if ($dupOf) $flags[] = 'dup';
            elseif (isset($seen[$key])) $flags[] = 'dupfile';
            $seen[$key] = true;
            $strength = Credential::strengthOf($pw);
            if ($pw !== '' && $strength < $pol['min_strength']) $flags[] = 'weak';

            $ok = !array_intersect($flags, ['invalid', 'nopw']);
            $rows[] = [
                'index' => $i, 'name' => Str::limit($name, 150, ''), 'url' => Str::limit($url, 500, ''), 'username' => Str::limit($user, 191, ''),
                'password' => $pw, 'category' => Str::limit($get('category'), 100, ''), 'notes' => Str::limit($get('notes'), 2000, ''),
                'strength' => $strength, 'strength_label' => Credential::STRENGTH_LABELS[$strength] ?? '', 'flags' => $flags,
                'dup_of' => $dupOf ? ['id' => $dupOf->id, 'code' => $dupOf->code, 'name' => $dupOf->name] : null,
                'ok' => $ok, 'ready' => $ok && !$flags,
                'selected' => $ok && !array_intersect($flags, ['dup', 'dupfile']),
            ];
        }

        $token = Str::random(40);
        Cache::put($this->importCacheKey($u, $token), Crypt::encrypt(['rows' => $rows, 'file_name' => $fileName, 'format' => $fmt, 'source' => $source]), self::IMPORT_TTL);
        $c = collect($rows);

        return response()->json(['status' => true, 'data' => [
            'token'      => $token,
            'expires_in' => self::IMPORT_TTL,
            'file_name'  => $fileName,
            'format'     => $fmt,
            'format_label' => Transfer::FORMAT_LABELS[$fmt] ?? strtoupper($fmt),
            'source'     => $source,
            'columns'    => $map,
            'demo'       => $fmt === 'sample',
            'stats'      => [
                'rows'       => $c->count(),
                'ready'      => $c->where('ready', true)->count(),
                'duplicates' => $c->filter(fn ($r) => array_intersect(['dup', 'dupfile'], $r['flags']))->count(),
                'weak'       => $c->filter(fn ($r) => in_array('weak', $r['flags'], true))->count(),
                'cannot'     => $c->where('ok', false)->count(),
                'selected'   => $c->where('selected', true)->count(),
            ],
            'rows' => $c->map(fn ($r) => collect($r)->except(['password', 'notes'])->put('has_password', $r['password'] !== '')->all())->values(),
        ]], 200);
    }

    /**
     * Position of the first existing credential per lower(name)|lower(username), and
     * per website host|lower(username) (only credentials whose URL has a host).
     */
    protected function importDupIndex(Collection $existing): array
    {
        $byName = []; $byHost = [];
        foreach ($existing as $pos => $m) {
            $user = Str::lower((string) $m->username);
            $byName[Str::lower((string) $m->name) . "\0" . $user] ??= $pos;
            if ($h = $this->host($m->url)) $byHost[$h . "\0" . $user] ??= $pos;
        }

        return [$byName, $byHost];
    }

    /**
     * The first existing credential (in $existing order) with the same name and
     * username, or with a URL on the same host and the same username — what the
     * old per-row scan returned.
     */
    protected function importDupOf(Collection $existing, array $byName, array $byHost, string $name, string $user, string $url): ?Credential
    {
        $u  = Str::lower($user);
        $p1 = $byName[Str::lower($name) . "\0" . $u] ?? null;
        $p2 = ($url && ($h = $this->host($url))) ? ($byHost[$h . "\0" . $u] ?? null) : null;
        $pos = $p1 === null ? $p2 : ($p2 === null ? $p1 : min($p1, $p2));

        return $pos === null ? null : $existing[$pos];
    }

    protected bool $importing = false;

    protected ?array $importBatch = null;

    /**
     * An imported credential, ready to save, held for the batch insert: it gets an id now
     * (from the ids runTypedImport reserved in one round trip) and its timestamps, as save()
     * would give it. Its attributes are already in stored form (encrypted / JSON casts are
     * applied when they are set), so they are inserted as they are.
     */
    protected function queueImportRow(Credential $c): void
    {
        $c->id = array_shift($this->importBatch['ids'])
            ?? (int) DB::selectOne("select nextval(pg_get_serial_sequence('credvault_credentials', 'id')) as id")->id;
        $now = $c->freshTimestamp();
        $c->setCreatedAt($now);
        $c->setUpdatedAt($now);
        $c->exists = true;
        $this->importBatch['rows'][] = $c->getAttributes();
    }

    /** The queued import rows, written together (insertCredentialRows). */
    protected function flushImportRows(): void
    {
        $this->insertCredentialRows($this->importBatch['rows'] ?? []);
        $this->importBatch['rows'] = [];
    }

    /**
     * Credential rows (attributes in stored form) in multi-row inserts, 200 a statement. Rows
     * may set different columns (one with notes, one without): a column a row does not set is
     * sent as DEFAULT, which stores exactly what leaving it out does, so all go in one statement
     * (was one statement per column set).
     */
    protected function insertCredentialRows(array $rows): void
    {
        if (!$rows) return;
        $cols = [];
        foreach ($rows as $row) $cols += array_fill_keys(array_keys($row), true);
        ksort($cols);
        $default = DB::raw('DEFAULT');
        $full = array_map(function ($row) use ($cols, $default) {
            $out = [];
            foreach ($cols as $k => $_) $out[$k] = array_key_exists($k, $row) ? $row[$k] : $default;
            return $out;
        }, $rows);
        foreach (array_chunk($full, 200) as $chunk) DB::table('credvault_credentials')->insert($chunk);
    }

    protected function importPreviewTyped(Request $request, User $u)
    {
        $d = $request->validate([
            'type' => ['required', Rule::in(array_keys(Credential::TYPES))],
            'file' => ['required', 'file', 'max:5120', 'extensions:xlsx,csv,tsv,txt'],
        ], ['type.in' => 'Choose one of the 25 credential types.', 'file.required' => 'Choose a file to import.',
            'file.extensions' => 'Upload the Excel (.xlsx) or CSV sheet of this category — download the sample to see the layout.']);
        $type = $d['type'];
        $def  = Credential::typeDef($type);
        $file = $request->file('file');
        $ext  = strtolower($file->getClientOriginalExtension());

        try {
            $sheet = '';
            if ($ext === 'xlsx') {
                $sheets = VaultFile::xlsxSheets($file->getRealPath());
                $named  = collect(array_keys($sheets))->first(fn ($n) => ImportTemplate::typeOfSheet($n) === $type);
                $other  = collect(array_keys($sheets))->first(fn ($n) => ($t = ImportTemplate::typeOfSheet($n)) && $t !== $type);
                if (!$named && $other && count($sheets) > 2) {
                    $this->reject("This workbook has no “" . ImportTemplate::sheetName($type) . "” tab. Pick the category of the tab you filled, or upload that tab's sheet.", 'file');
                }
                [$sheet, $raw] = VaultFile::readXlsxSheet($file->getRealPath(), fn ($n) => $named ? $n === $named : ImportTemplate::norm($n) !== ImportTemplate::norm('How to fill'));
            } else {
                $raw = VaultFile::read($file->getRealPath(), $ext);
            }
        } catch (\RuntimeException $e) {
            $this->reject($e->getMessage(), 'file');
        }
        if (!$raw) $this->reject('The sheet has no rows to import. Add one credential per row under the header.', 'file');

        [$map, $missing, $unknown] = ImportTemplate::mapHeaders($type, array_keys($raw[0]));
        if ($missing) {
            $this->reject("The sheet is not a {$def['label']} sheet — missing column" . (count($missing) > 1 ? 's' : '') . ': ' . implode(', ', $missing)
                . '. Download the sample for this category and keep its header row.', 'file');
        }

        $pol  = Policy::for($u->client_id);
        $cols = collect(ImportTemplate::columns($type))->keyBy('key');
        // My credentials of this type by lower(trimmed name), the last one winning as keyBy() did:
        // plain rows, not models (200,000 models took ~10 s to build on a large account), and
        // only those that can match a name in the file (ownNamesQuery()).
        $keys = [];
        foreach ($raw as $r) $keys[] = Str::lower(trim((string) (ImportTemplate::toPayload($type, $r, $map)['name'] ?? '')));
        $mine = [];
        foreach ($this->ownNamesQuery($u, $type, $keys)->toBase()->get(['id', 'code', 'name']) as $c) {
            $mine[Str::lower(trim((string) $c->name))] = $c;
        }
        $mine = collect($mine);
        $metaRules = array_intersect_key($this->credentialRules(true), array_flip(['name', 'risk', 'rotation_days', 'notes', 'reg_email', 'reg_phone', 'recovery_key']));
        $metaRules['risk'] = ['nullable', Rule::in(['low', 'medium', 'high'])];
        $label = fn (string $k) => $k === 'name' ? ImportTemplate::NAME : ($cols[$k]['label'] ?? ($cols[str_replace('fields.', '', $k)]['label'] ?? $k));

        $this->importing = true;
        $seen = [];
        $rows = [];
        foreach ($raw as $i => $r) {
            $p = ImportTemplate::toPayload($type, $r, $map);
            $errors = [];
            $v = Validator::make($p, $metaRules, [
                'name.required' => 'Enter the Credential Name.', 'name.min' => 'The Credential Name needs at least 2 characters.',
                'risk.in' => 'Risk is Low, Medium or High.', 'rotation_days.in' => 'Rotation is 30, 60, 90 or 180 days.',
                'reg_phone.regex' => 'Enter a phone number of 10 to 16 digits.', 'reg_email.email' => 'Enter a valid Registered Email.',
            ]);
            foreach ($v->errors()->messages() as $k => $m) $errors[] = ['field' => $k, 'label' => $label($k), 'message' => $m[0]];
            try {
                $fields = $this->validateTypeFields($def, array_diff_key($p['fields'], ['twofa' => 1]), [], $request, null);
            } catch (ValidationException $e) {
                $fields = [];
                foreach ($e->errors() as $k => $m) $errors[] = ['field' => str_replace('fields.', '', $k), 'label' => $label(str_replace('fields.', '', $k)), 'message' => $m[0]];
            }

            $name  = trim((string) ($p['name'] ?? ''));
            $key   = Str::lower($name);
            $dupOf = $name !== '' ? $mine->get($key) : null;
            $flags = [];
            if ($dupOf) $flags[] = 'dup';
            elseif ($name !== '' && isset($seen[$key])) $flags[] = 'dupfile';
            if ($name !== '') $seen[$key] = true;
            $secret   = $def['sec'] ? ($fields[$def['sec']] ?? null) : null;
            $strength = Credential::secretIsPassword($type) && $secret ? Credential::strengthOf($secret) : null;
            if ($strength !== null && $strength < $pol['min_strength']) $flags[] = 'weak';
            $valid = !$errors;
            $notes = array_map(fn ($f) => "Attach the {$f['label']} in the form after the import.", array_filter(ImportTemplate::fileFields($type), fn ($f) => $f['required']));

            $rows[] = [
                'index' => $i, 'row' => $i + 2, 'name' => Str::limit($name, 150, ''), 'status' => $valid ? 'valid' : 'failed',
                'errors' => $errors, 'flags' => $flags, 'notes' => $valid ? array_values($notes) : [],
                'strength' => $strength !== null ? (Credential::STRENGTH_LABELS[$strength] ?? null) : null,
                'dup_of' => $dupOf ? ['id' => $dupOf->id, 'code' => $dupOf->code, 'name' => $dupOf->name] : null,
                'selected' => $valid && !array_intersect($flags, ['dup', 'dupfile']),
                'payload' => $p,
            ];
        }
        $this->importing = false;

        $token  = Str::random(40);
        $format = $ext === 'txt' ? 'tsv' : $ext;
        Cache::put($this->importCacheKey($u, $token), Crypt::encrypt(['typed' => true, 'type' => $type, 'rows' => $rows,
            'file_name' => $file->getClientOriginalName(), 'format' => $format, 'source' => ImportTemplate::sheetName($type) . ' sheet']), self::IMPORT_TTL);
        $c = collect($rows);
        $public = fn ($r) => collect($r)->except('payload')->all();

        return response()->json(['status' => true, 'data' => [
            'token'        => $token,
            'expires_in'   => self::IMPORT_TTL,
            'type'         => $type,
            'type_label'   => $def['label'],
            'file_name'    => $file->getClientOriginalName(),
            'sheet'        => $sheet ?: null,
            'format'       => $format,
            'format_label' => Transfer::FORMAT_LABELS[$format] ?? strtoupper($format),
            'columns'      => ['matched' => $map, 'ignored' => $unknown],
            'stats'        => [
                'rows'       => $c->count(),
                'valid'      => $c->where('status', 'valid')->count(),
                'failed'     => $c->where('status', 'failed')->count(),
                'duplicates' => $c->filter(fn ($r) => array_intersect(['dup', 'dupfile'], $r['flags']))->count(),
                'weak'       => $c->filter(fn ($r) => in_array('weak', $r['flags'], true))->count(),
                'selected'   => $c->where('selected', true)->count(),
            ],
            'rows'   => $c->map($public)->values(),
            'failed' => $c->where('status', 'failed')->map(fn ($r) => ['row' => $r['row'], 'name' => $r['name'], 'errors' => $r['errors']])->values(),
        ]], 200);
    }

    public function import(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'token'         => ['required', 'string', 'size:40'],
            'rows'          => ['required', 'array', 'min:1', 'max:' . VaultFile::MAX_ROWS],
            'rows.*'        => ['integer', 'min:0', 'distinct'],
            'duplicates'    => ['required', Rule::in(['skip', 'copy'])],
            'scope'         => ['nullable', Rule::in(Credential::SCOPES)],
            'department_id' => ['nullable', 'integer', 'min:1'],
        ]);

        $scope  = $d['scope'] ?? 'personal';
        $deptId = $scope === 'team' ? $this->teamDepartmentFor($u, $d['department_id'] ?? null) : null;

        $cacheKey = $this->importCacheKey($u, $d['token']);
        [$payload, $release] = $this->claimImportPayload($cacheKey);

        $done = false;
        try {
            if (!$payload) $this->reject('This preview has expired or was already imported. Upload the file again.', 'token', 410);
            $payload = Crypt::decrypt($payload);
            $pol     = Policy::for($u->client_id);

            $result = !empty($payload['typed'])
                ? $this->runTypedImport($u, $d, $payload, $scope, $deptId)
                : $this->runImport($u, $d, $payload, $pol, $scope, $deptId);
            $done = true;
        } finally {
            $release($done);
        }
        return $result;
    }

    /**
     * Take this import's preview payload so a second submit cannot run it too. Returns
     * [the cached value or null, release(bool $done)]: release(true) drops the payload,
     * release(false) puts it back so the user can try again (as before).
     *
     * On the database cache store the payload is claimed by renaming its row in ONE statement
     * (UPDATE … RETURNING) and dropped with one more: 2 round trips where the running flag
     * (2), the read (1) and two deletes (2) were 5. Other stores: the running flag as before.
     */
    protected function claimImportPayload(string $cacheKey): array
    {
        $store = Cache::getStore();
        if (!$store instanceof \Illuminate\Cache\DatabaseStore) {
            if (!Cache::add("{$cacheKey}:running", 1, 120)) $this->reject('This import is already running.', 'token', 409);
            $payload = Cache::get($cacheKey);
            return [$payload, function (bool $done) use ($cacheKey) {
                if ($done) Cache::forget($cacheKey);
                Cache::forget("{$cacheKey}:running");
            }];
        }

        [$conn, $table] = (fn () => [$this->connection, $this->table])->call($store);
        $key   = $store->getPrefix() . $cacheKey;
        $claim = "{$key}:claimed:" . time() . ':' . Str::random(8);
        $row   = $conn->selectOne("update {$table} set key = ? where key = ? and expiration > ? returning value", [$claim, $key, time()]);
        if (!$row) {
            // Not there: another submit holds it (claimed within the last 2 minutes), or it expired.
            $like = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $key) . ':claimed:%';
            foreach ($conn->table($table)->where('key', 'like', $like)->pluck('key') as $k) {
                if ((int) explode(':', substr($k, strlen($key) + 9), 2)[0] > time() - 120) $this->reject('This import is already running.', 'token', 409);
            }
            return [null, fn (bool $done) => null];
        }
        $payload = (fn ($v) => $this->unserialize($v))->call($store, $row->value);

        return [$payload, function (bool $done) use ($conn, $table, $key, $claim) {
            $done
                ? $conn->table($table)->where('key', $claim)->delete()
                : $conn->table($table)->where('key', $claim)->update(['key' => $key]);
        }];
    }

    /**
     * The match key of a credential name: its ASCII letters and digits only, A-Z lowered by
     * hand (no locale), with the two characters PHP lowercases to ASCII (İ U+0130, Kelvin
     * sign U+212A) mapped first. Two names equal under Str::lower(trim()) always have the
     * same key (every other character PHP lowers stays non-ASCII and is dropped on both
     * sides), so a lookup by key misses no duplicate; the caller re-checks the rows it gets
     * in PHP. Indexed by cv_cred_owner_namekey2 (migration 2026_12_22_000003): keep
     * NAME_KEY_SQL and nameKey() in step with it.
     */
    public const NAME_KEY_SQL = "regexp_replace(translate(coalesce(name, ''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\u{0130}\u{212A}', 'abcdefghijklmnopqrstuvwxyzik'), '[^a-z0-9]+', '', 'g')";

    public static function nameKey(string $name): string
    {
        return preg_replace('/[^a-z0-9]+/', '', strtr($name, ["\u{0130}" => 'i', "\u{212A}" => 'k'] + array_combine(range('A', 'Z'), range('a', 'z'))));
    }

    /**
     * The user's live credentials of a type that can match one of $names (as in the file, or
     * already lowered and trimmed), oldest first: a superset of the exact matches, which the
     * caller still checks in PHP (see NAME_KEY_SQL). On a large account this reads a handful
     * of rows off an index instead of every credential of the type (300,000 names on dev).
     */
    protected function ownNamesQuery(User $u, string $type, array $names): Builder
    {
        $keys = array_values(array_unique(array_map(fn ($n) => self::nameKey((string) $n), $names)));

        return Credential::where('client_id', $u->client_id)->where('owner_id', $u->id)->where('type', $type)
            ->whereRaw(self::NAME_KEY_SQL . ' = any(array[' . implode(',', array_fill(0, max(1, count($keys)), '?')) . ']::text[])', $keys ?: [''])
            ->orderBy('id');
    }

    protected function runTypedImport(User $u, array $d, array $payload, string $scope, ?int $deptId)
    {
        $picked = array_flip($d['rows']);
        $def    = Credential::typeDef($payload['type']);
        $failed = [];
        $items  = $weak = 0;
        $codes  = [];

        $t = $this->inTransaction('import the credentials', function () use ($u, $d, $payload, $scope, $deptId, $picked, &$failed, &$items, &$weak, &$codes) {
            $transferCode = null;
            $this->importing = true;
            $prefix = Credential::VAULT_PREFIX['normal'];
            // The client lock, then in ONE round trip after it: the next credential code and the
            // next import code (both under the lock, as nextCode() reads them), the names this
            // import can clash with, the reserved ids and the importer's role line for the answer
            // (were five round trips and a second lock).
            DB::table('clients')->where('id', $u->client_id)->lockForUpdate()->value('id');
            $uiMissing = $this->userInfoMissing([$u->id]);
            $got = $this->fetchTogether([
                'code'  => $this->credentialCodeQuery($prefix, (int) $u->client_id, $u->branch_id === null ? null : (int) $u->branch_id),
                'tcode' => DB::table('credvault_transfers')->where('client_id', $u->client_id)->where('code', 'like', 'IM-%')
                    ->orderByDesc('id')->limit(1)->select('code'),
                // Only the names this import can save: each row's name and its "(imported)" copy.
                'names' => $this->ownNamesQuery($u, $payload['type'], collect($payload['rows'])->flatMap(fn ($r) => [
                        Str::lower(trim((string) ($r['payload']['name'] ?? ''))),
                        Str::lower(trim(Str::limit((string) ($r['payload']['name'] ?? ''), 139, '') . ' (imported)')),
                    ])->all())->select('name'),
                // Rows are queued and inserted together (queueImportRow / flushImportRows); their ids
                // are reserved here, one per picked row (unused ones are skipped).
                'ids'   => DB::query()->fromRaw('generate_series(1, ?) as g', [max(1, count($picked))])
                    ->selectRaw("nextval(pg_get_serial_sequence('credvault_credentials', 'id')) as id"),
            ] + collect($uiMissing ? $this->userInfoQueries($uiMissing) : [])->mapWithKeys(fn ($q, $k) => ["ui.{$k}" => $q])->all());
            if ($uiMissing) {
                $this->fillUserInfo($uiMissing, collect($got)->filter(fn ($_, $k) => str_starts_with($k, 'ui.'))->mapWithKeys(fn ($v, $k) => [substr($k, 3) => $v])->all());
            }
            $tcode = $got['tcode'][0]['code'] ?? null;
            $transferCode = sprintf('IM-%04d', ($tcode ? (int) substr($tcode, 3) : 0) + 1);
            $this->importBatch = [
                'prefix' => $prefix,
                'next'   => $this->codeNumberFrom($got['code'][0] ?? null, $prefix) + 1,
                'names'  => collect($got['names'])->mapWithKeys(fn ($r) => [Str::lower(trim((string) $r['name'])) => true])->all(),
                'audit'  => [],
                'rows'   => [],
                'ids'    => array_map(fn ($r) => (int) $r['id'], $got['ids']),
            ];
            try {
                foreach ($payload['rows'] as $row) {
                    if ($row['status'] === 'failed') { $failed[] = ['row' => $row['row'], 'name' => $row['name'], 'errors' => $row['errors']]; continue; }
                    if (!isset($picked[$row['index']])) continue;
                    $isDup = (bool) array_intersect(['dup', 'dupfile'], $row['flags']);
                    if ($isDup && $d['duplicates'] === 'skip') continue;

                    $p = $row['payload'] + ['scope' => $scope] + ($deptId ? ['department_id' => $deptId] : []);
                    if ($isDup) $p['name'] = Str::limit($p['name'], 139, '') . ' (imported)';
                    $auditMark = count($this->importBatch['audit']);
                    try {
                        $res = $this->persistCredential(Request::create('/', 'POST', $p), $u, null, 'normal');
                        $codes[] = $res->getData(true)['data']['code'] ?? null;
                        $this->importBatch['next']++;
                        $this->importBatch['names'][Str::lower(trim($p['name']))] = true;
                        $items++;
                        if (in_array('weak', $row['flags'], true)) $weak++;
                    } catch (ValidationException $e) {
                        array_splice($this->importBatch['audit'], $auditMark);
                        $failed[] = ['row' => $row['row'], 'name' => $row['name'], 'errors' => collect($e->errors())->map(fn ($m, $k) => ['field' => str_replace('fields.', '', $k), 'label' => $k, 'message' => $m[0]])->values()->all()];
                    } catch (HttpResponseException $e) {
                        array_splice($this->importBatch['audit'], $auditMark);
                        $b = $e->getResponse()->getData(true);
                        $failed[] = ['row' => $row['row'], 'name' => $row['name'], 'errors' => [['field' => array_key_first($b['errors'] ?? []) ?? 'row', 'label' => '', 'message' => $b['message'] ?? 'Could not be imported.']]];
                    }
                }
                $this->flushImportRows();
                foreach (array_chunk($this->importBatch['audit'], 500) as $chunk) AuditLog::insert($chunk);
            } finally {
                $this->importing = false;
                $this->importBatch = null;
            }

            $all = collect($payload['rows']);
            $t = Transfer::create([
                'client_id' => $u->client_id, 'kind' => 'import', 'code' => $transferCode,
                'user_id' => $u->id, 'scope' => $scope === 'team' ? 'team' : 'mine', 'format' => $payload['format'],
                'file_name' => Str::limit($payload['file_name'], 191, ''), 'source' => Str::limit($payload['source'], 40, ''), 'credential_type' => $payload['type'],
                'items' => $items, 'skipped' => $all->count() - $items, 'weak' => $weak,
                'duplicates' => $all->filter(fn ($r) => array_intersect(['dup', 'dupfile'], $r['flags']))->count(),
                'failed' => count($failed), 'failed_rows' => array_slice($failed, 0, 500),
                'status' => $items ? 'done' : 'failed', 'failure_reason' => $items ? null : 'No row could be imported',
            ]);
            $this->audit($u, 'importx', null, "{$t->code} · {$items} {$payload['type']} credentials imported" . ($failed ? ' · ' . count($failed) . ' failed' : ''),
                ['transfer' => $t->code, 'items' => $items, 'weak' => $weak, 'failed' => count($failed)], 'Import & Recovery');

            return $t;
        });
        // The importer is the signed-in user: no read of their name.
        $t->setRelation('user', (new User)->newFromBuilder(['id' => $u->id, 'name' => $u->name]));
        $to = $scope === 'team' ? 'Team Vault' : 'My Vault';

        return response()->json([
            'status'  => (bool) $items,
            'message' => $items
                ? "{$items} {$def['label']} " . Str::plural('credential', $items) . " imported to {$to}" . ($failed ? ' · ' . count($failed) . ' failed — see the failed list' : '')
                    . ($weak ? " · {$weak} with weak passwords — see Password Health" : '') . '.'
                : 'Nothing was imported — every picked row failed. See the failed list.',
            'data'    => $this->transferRow($t, $u) + ['imported_codes' => array_values(array_filter($codes)), 'failed_rows' => $failed],
        ], $items ? 201 : 422);
    }

    protected function runImport(User $u, array $d, array $payload, array $pol, string $scope, ?int $deptId)
    {
        $result = $this->inTransaction('import the credentials', function () use ($u, $d, $payload, $pol, $scope, $deptId) {
            $picked = array_flip($d['rows']);
            $code   = $this->nextCode('credvault_credentials', 'CRD', $u->client_id, $u->branch_id);
            $n      = (int) substr($code, 4);
            $items  = 0;
            $weak   = 0;
            $batch  = [];

            foreach ($payload['rows'] as $row) {
                if (!isset($picked[$row['index']]) || !$row['ok']) continue;
                $isDup = in_array('dup', $row['flags'], true);
                $isDupFile = in_array('dupfile', $row['flags'], true);
                if (($isDup || $isDupFile) && $d['duplicates'] === 'skip') continue;

                $type = $row['url'] ? 'login' : 'password';
                $def  = Credential::typeDef($type);
                $name = $isDup ? Str::limit($row['name'], 139, '') . ' (imported)' : $row['name'];
                // Built as Credential::create() would build it, inserted with the others below.
                $m = new Credential([
                    'client_id' => $u->client_id, 'branch_id' => $u->branch_id,
                    'code' => sprintf('CRD-%04d', $n++), 'type' => $type, 'category_group' => $def['group'],
                    'name' => $name, 'scope' => $scope, 'owner_id' => $u->id, 'department_id' => $deptId,
                    'url' => $row['url'] ?: null, 'username' => $row['username'] ?: null,
                    'secret' => $row['password'], 'secret_hash' => Credential::hashSecret($row['password']),
                    'fields' => array_filter(['url' => $row['url'], 'username' => $row['username'], 'password' => $row['password']]),
                    'notes' => trim(($row['category'] ? "Category: {$row['category']}\n" : '') . $row['notes']) ?: null,
                    'risk' => 'medium', 'strength' => $row['strength'], 'has_password' => true, 'twofa' => 'no',
                    'rotation_days' => $pol['rotation_default'], 'password_changed_at' => now(),
                    'created_by' => $u->id, 'updated_by' => $u->id,
                ]);
                $now = $m->freshTimestamp();
                $m->setCreatedAt($now);
                $m->setUpdatedAt($now);
                $batch[] = $m->getAttributes();
                $items++;
                if (in_array('weak', $row['flags'], true)) $weak++;
            }
            if (!$items) $this->reject('None of the selected rows could be imported.', 'rows');
            $this->insertCredentialRows($batch);

            $all = collect($payload['rows']);
            $t = Transfer::create([
                'client_id' => $u->client_id, 'kind' => 'import',
                'code' => $this->nextCode('credvault_transfers', 'IM', $u->client_id),
                'user_id' => $u->id, 'scope' => $scope === 'team' ? 'team' : 'mine', 'format' => $payload['format'],
                'file_name' => Str::limit($payload['file_name'], 191, ''), 'source' => $payload['source'],
                'items' => $items, 'skipped' => $all->count() - $items, 'weak' => $weak,
                'duplicates' => $all->filter(fn ($r) => array_intersect(['dup', 'dupfile'], $r['flags']))->count(),
            ]);
            $this->audit($u, 'importx', null, "{$t->code} · {$items} credentials imported from {$payload['source']}",
                ['transfer' => $t->code, 'items' => $items, 'weak' => $weak], 'Import & Recovery');

            return $t;
        });

        return response()->json([
            'status'  => true,
            'message' => "{$result->items} credentials imported to My Vault" . ($result->weak ? " · {$result->weak} have weak passwords — see Password Health" : '') . '.',
            'data'    => $this->transferRow($result->load('user:id,name'), $u),
        ], 201);
    }

    public function imports(Request $request)
    {
        return $this->transferHistory($request, 'import');
    }

    public function importShow(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $t = Transfer::where('client_id', $u->client_id)->where('kind', 'import')
            ->when(!$this->isAdmin($u), fn ($q) => $q->where('user_id', $u->id))->with('user:id,name')->find($id)
            ?? $this->reject('Import not found.', null, 404);

        return response()->json(['status' => true, 'data' => $this->transferRow($t, $u) + ['failed_rows' => $t->failed_rows ?? []]], 200);
    }

    public function importTypes(Request $request)
    {
        $this->tenantUser($request);

        return response()->json(['status' => true, 'data' => collect(array_keys(Credential::TYPES))->map(function ($t) {
            $def = Credential::typeDef($t);
            return [
                'key' => $t, 'label' => $def['label'], 'group' => $def['group'], 'icon' => $def['icon'], 'sheet' => ImportTemplate::sheetName($t),
                'columns' => array_map(fn ($c) => array_intersect_key($c, array_flip(['key', 'header', 'label', 'required', 'kind', 'options', 'hint'])), ImportTemplate::columns($t)),
                'attach_later' => ImportTemplate::fileFields($t),
            ];
        })->values(), 'meta' => ['formats' => ['xlsx' => 'Excel', 'csv' => 'CSV'], 'max_rows' => VaultFile::MAX_ROWS, 'max_mb' => 5]], 200);
    }

    public function importSample(Request $request)
    {
        $this->tenantUser($request);
        $d = $request->validate([
            'format' => ['nullable', Rule::in(['csv', 'json', 'xlsx'])],
            'type'   => ['nullable', Rule::in(array_keys(Credential::TYPES))],
            'layout' => ['nullable', Rule::in(['types', 'simple'])],
        ], ['type.in' => 'Choose one of the 25 credential types.']);
        $fmt = $d['format'] ?? 'xlsx';

        if (($d['layout'] ?? 'types') === 'types' && $fmt !== 'json') {
            $types = !empty($d['type']) ? [$d['type']] : array_keys(Credential::TYPES);
            $one   = count($types) === 1;
            $base  = $one ? 'credvault-import-sample-' . $types[0] : 'credvault-import-sample';
            if ($fmt === 'xlsx') {
                $sheets = array_map(fn ($t) => ImportTemplate::sheet($t, ImportTemplate::sampleRows($t)), $types);
                $sheets[] = ImportTemplate::guideSheet($types);

                return $this->download(VaultFile::xlsx($sheets), "{$base}.xlsx", $this->mime('xlsx'), ['X-CredVault-Sheets' => (string) count($sheets)]);
            }
            $csv = fn ($t) => VaultFile::csv(array_column(ImportTemplate::columns($t), 'header'),
                array_map(fn ($r) => array_map(fn ($c) => $r[$c['key']] ?? '', ImportTemplate::columns($t)), ImportTemplate::sampleRows($t)));
            if ($one) return $this->download($csv($types[0]), "{$base}.csv", $this->mime('csv'));

            $files = [];
            foreach ($types as $i => $t) $files[sprintf('%02d-%s.csv', $i + 1, Str::slug(ImportTemplate::sheetName($t)))] = $csv($t);
            $guide = ImportTemplate::guideSheet($types)['rows'];
            $files['how-to-fill.csv'] = VaultFile::csv(array_shift($guide), $guide);

            return $this->download(VaultFile::bundle($files), "{$base}-csv.zip", 'application/zip', ['X-CredVault-Sheets' => (string) count($files)]);
        }

        $body = match ($fmt) {
            'csv'  => VaultFile::csv(self::IMPORT_COLUMNS, self::IMPORT_EXAMPLE),
            'json' => json_encode(['format' => 'CredVault import', 'credentials' => array_map(fn ($r) => array_combine(self::IMPORT_COLUMNS, $r), self::IMPORT_EXAMPLE)],
                JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            default => VaultFile::xlsx([
                ['name' => 'Credentials', 'rows' => array_merge([self::IMPORT_COLUMNS], self::IMPORT_EXAMPLE), 'head' => true, 'freeze' => true, 'widths' => [26, 32, 30, 22, 16, 32]],
                ['name' => 'How to fill', 'head' => true, 'widths' => [14, 14, 70], 'rows' => [
                    ['Column', 'Required', 'What to enter'],
                    ['name', 'Yes', 'A short name, e.g. “Zoho Books Admin”'],
                    ['url', 'Recommended', 'Website or login address'],
                    ['username', 'Recommended', 'Login name or email'],
                    ['password', 'Yes', 'The password (it is encrypted as soon as it is imported)'],
                    ['category', 'No', 'Any label, e.g. Finance, IT'],
                    ['notes', 'No', 'Anything useful for your team'],
                    ['', '', ''],
                    ['Tip', '', 'Keep the first row as it is. Delete the two example rows and add one credential per row.'],
                ]],
            ]),
        };

        return $this->download($body, 'credvault-import-sample.' . $fmt, $this->mime($fmt));
    }

    public function backup(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'format'                => ['required', Rule::in(['csv', 'json', 'xlsx'])],
            'scope'                 => ['required', Rule::in(['mine', 'team', 'all'])],
            'include_passwords'     => ['required', 'boolean'],
            'lock'                  => ['required', 'boolean'],
            'password'              => ['exclude_unless:lock,true,1', 'required', 'string', 'min:8', 'max:128'],
            'password_confirmation' => ['exclude_unless:lock,true,1', 'required', 'string'],
            'account_password'      => ['nullable', 'string'],
        ], ['password.required' => 'Set a password for the backup file, or turn the lock off.', 'password.min' => 'Use 8+ characters with letters, numbers & symbols for the backup password.']);
        $d['include_passwords'] = (bool) $d['include_passwords'];
        $d['lock'] = (bool) $d['lock'];
        $fmtLabel = Transfer::FORMAT_LABELS[$d['format']];
        $scopeLabel = Transfer::SCOPE_LABELS[$d['scope']];

        $fail = function (string $why, string $field) use ($u, $d, $fmtLabel, $scopeLabel) {
            $this->inTransaction('record the failed backup', function () use ($u, $d, $why, $fmtLabel, $scopeLabel) {
                $t = Transfer::create([
                    'client_id' => $u->client_id, 'kind' => 'backup', 'code' => $this->nextCode('credvault_transfers', 'BK', $u->client_id),
                    'user_id' => $u->id, 'scope' => $d['scope'], 'format' => $d['format'], 'include_passwords' => $d['include_passwords'],
                    'locked' => $d['lock'], 'status' => 'failed', 'failure_reason' => $why,
                ]);
                $this->audit($u, 'backupfail', null, "{$t->code} · {$fmtLabel} · {$scopeLabel} · {$why}", ['transfer' => $t->code], 'Import & Recovery');
            });
            $this->reject($why . '.', $field);
        };
        if ($d['lock'] && $d['format'] !== 'xlsx') {
            $this->reject('A ' . $fmtLabel . ' file cannot hold a password. Choose Excel to lock the backup, or turn the lock off.', 'lock');
        }
        if ($d['lock'] && Credential::strengthOf($d['password']) < 3) {
            $this->reject('Use 8+ characters with letters, numbers & symbols for the backup password.', 'password');
        }
        if ($d['lock'] && $d['password'] !== $d['password_confirmation']) $fail('Passwords did not match', 'password_confirmation');
        if ($d['include_passwords'] && !$d['lock']) {
            if (!filled($d['account_password'] ?? null)) $this->reject('A backup with readable passwords needs your account password. Or lock the file with a password.', 'account_password');
            if (!Hash::check((string) $d['account_password'], $u->password)) $fail('Account password incorrect', 'account_password');
        }

        $creds = $this->fileScope($u, $d['scope']);
        if ($creds->isEmpty()) $this->reject('There are no credentials in this vault to back up.', 'scope');

        [$keys, $rows, $withheld] = $this->backupRows($creds, $d['include_passwords']);
        $typeSheets = $d['format'] === 'xlsx' ? $this->backupTypeSheets($creds, $d['include_passwords']) : [];
        $name  = "credvault-{$d['scope']}-backup-" . now()->format('Ymd');
        $build = fn (string $code) => match ($d['format']) {
            'csv'  => VaultFile::csv(array_values($keys), array_map(fn ($r) => array_values(array_intersect_key(array_replace($keys, $r), $keys)), $rows)),
            'json' => json_encode(['format' => 'CredVault backup', 'id' => $code, 'created' => now()->toIso8601String(), 'by' => $u->name,
                'scope' => $scopeLabel, 'count' => count($rows), 'credentials' => $rows], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            default => VaultFile::xlsx(array_merge([
                ['name' => 'Credentials', 'head' => true, 'freeze' => true,
                    'widths' => array_values(array_map(fn ($k) => ['name' => 28, 'url' => 30, 'username' => 28, 'password' => 22, 'notes' => 30, 'category' => 16][$k] ?? 14, array_keys($keys))),
                    'rows' => array_merge([array_values($keys)], array_map(fn ($r) => array_values(array_intersect_key(array_replace($keys, $r), $keys)), $rows))],
            ], $typeSheets, [
                ['name' => 'About', 'head' => true, 'widths' => [22, 60], 'rows' => [
                    ['CredVault backup', ''], ['Backup ID', $code], ['Created', now()->format('d/m/Y, H:i:s')], ['Created by', $u->name],
                    ['Vault', $scopeLabel], ['Credentials', (string) count($rows)], ['Passwords included', $d['include_passwords'] ? 'Yes' : 'No'],
                    ['Recovery', 'Each type tab uses the import layout: choose that category on Import & Recovery and upload this file to restore it.'],
                ]],
            ])),
        };
        $file = "{$name}.{$d['format']}";
        $body = null;

        $t = $this->inTransaction('record the backup', function () use ($u, $d, $rows, $build, $name, $file, &$body, $fmtLabel, $scopeLabel) {
            $code = $this->nextCode('credvault_transfers', 'BK', $u->client_id);
            $body = $build($code);
            if ($d['lock']) $body = ExcelLock::encrypt($body, $d['password']);
            $t = Transfer::create([
                'client_id' => $u->client_id, 'kind' => 'backup', 'code' => $code,
                'user_id' => $u->id, 'scope' => $d['scope'], 'format' => $d['format'], 'file_name' => $file,
                'items' => count($rows), 'size_bytes' => strlen($body), 'include_passwords' => $d['include_passwords'], 'locked' => $d['lock'],
            ]);
            $this->audit($u, 'backup', null, "{$t->code} · {$fmtLabel} · {$scopeLabel} · " . count($rows) . ' items · ' . ($d['lock'] ? 'password-locked' : 'not password-locked'),
                ['transfer' => $t->code], 'Import & Recovery');

            return $t;
        });

        return $this->download($body, $file, $this->mime($d['format']), [
            'X-CredVault-Code'     => $t->code,
            'X-CredVault-Items'    => (string) count($rows),
            'X-CredVault-Withheld' => (string) $withheld,
        ]);
    }

    public function backups(Request $request)
    {
        $u = $this->tenantUser($request, ['emp', 'tree', 'heads', 'overseen', 'teamdept']);
        // A Vault Admin's three scope counts are one SQL count: it rides with the page.
        $extraRows = [];
        $res = $this->transferHistory($request, 'backup', $this->isAdmin($u) ? ['scopes' => $this->fileScopeCountsQuery($u)] : [], $extraRows)->getData(true);
        $counts = isset($extraRows['scopes']) ? $this->fileScopeCountsFrom((array) ($extraRows['scopes'][0] ?? [])) : $this->fileScopeCounts($u);
        $res['scopes'] = collect(['mine', 'team', 'all'])->map(fn ($s) => ['scope' => $s, 'label' => Transfer::SCOPE_LABELS[$s], 'count' => $counts[$s]])->values();
        $res['columns'] = ['with_passwords' => array_values(self::BACKUP_KEYS), 'without_passwords' => array_values(array_diff_key(self::BACKUP_KEYS, ['password' => 1]))];
        $res['lock_note'] = 'Locked with Excel’s own password (AES-256) — Excel asks for it when the file opens. Only Excel backups can be locked.';

        return response()->json($res, 200);
    }

    protected function exportRules(): array
    {
        return [
            'tab'           => ['nullable', Rule::in(['mine', 'team'])],
            'scope'         => ['nullable', Rule::in(['team', 'personal', 'mine'])],
            'department_id' => ['nullable', 'integer', 'min:1'],
            'vault'         => ['nullable', Rule::in(Credential::VAULTS)],
            'risk'          => ['nullable', Rule::in(Credential::RISKS)],
            'type'          => ['nullable', Rule::in(array_keys(Credential::TYPES))],
            'q'             => ['nullable', 'string', 'max:100'],
            'groups'        => ['nullable', 'array'],
            'groups.*'      => ['distinct', Rule::in(Credential::GROUPS)],
        ];
    }

    protected function exportTab(array $d): string
    {
        return $d['tab'] ?? (in_array($d['scope'] ?? 'team', ['personal', 'mine'], true) ? 'mine' : 'team');
    }

    protected function exportSet(User $u, array $d, bool $light = false): Collection
    {
        $q = $this->exportQuery($u, $d)->with(['owner:id,name', 'department:id,name']);
        $all = $q->orderBy('code')->get($light ? self::LIGHT_COLUMNS : ['*']);
        $acc = $this->accessMap($all, $u);

        return $all->each(fn ($c) => $c->setAttribute('_rank', $acc[$c->id][0] ?? self::RANK_USE)->setAttribute('_via', $acc[$c->id][1] ?? null))->values();
    }

    /** The credentials an export of $d covers (exportSet() without loading them). */
    protected function exportQuery(User $u, array $d): Builder
    {
        $tab = $this->exportTab($d);
        $q = $this->visibleQuery($u);
        foreach (['vault' => 'vault', 'risk' => 'risk', 'type' => 'type'] as $k => $col) {
            if (!empty($d[$k])) $q->where("credvault_credentials.{$col}", $d[$k]);
        }
        if ($tab === 'mine') {
            $q->where('owner_id', $u->id);
        } else {
            $overseen = $this->overseenUserIds($u);
            $q->where(fn ($w) => $w->where('scope', 'team')->when($overseen, fn ($x) => $x->orWhereIn('owner_id', $overseen)))
                ->where('owner_id', '!=', $u->id)->whereNotIn('credvault_credentials.id', $this->sharedWithMeIds($u));
            if (!empty($d['department_id'])) $q->where('department_id', $d['department_id']);
        }
        $this->credentialSearch($q, $u, $d['q'] ?? null);

        return $q;
    }

    public function exportPreview(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate($this->exportRules());
        $tab = $this->exportTab($d);
        // Counted by the database in one round trip: the export's credentials per category
        // group with how many are protected (isProtected(): a critical-vault credential with a
        // lock step the policy turns on), and both tabs' totals. It loaded every credential of
        // the export three times to count them (12 s at 45,000 credentials). Same numbers.
        $pol  = Policy::for($u->client_id);
        $lock = array_keys(array_filter(['lock_admin' => $pol['cp_admin'], 'lock_manager' => $pol['cp_manager'], 'lock_otp' => $pol['cp_otp']]));
        $prot = $lock ? "credvault_credentials.vault = 'critical' and ("
            . implode(' or ', array_map(fn ($c) => "coalesce(credvault_credentials.{$c}, false)", $lock)) . ')' : 'false';
        $r = $this->fetchTogether([
            'groups' => $this->exportQuery($u, $d)->toBase()
                ->selectRaw("credvault_credentials.category_group as g, count(*) as n, count(*) filter (where {$prot}) as p")
                ->groupBy('credvault_credentials.category_group'),
            'mine'   => $this->exportQuery($u, ['tab' => 'mine'] + $d)->toBase()->selectRaw('count(*) as n'),
            'team'   => $this->exportQuery($u, ['tab' => 'team'] + $d)->toBase()->selectRaw('count(*) as n'),
        ]);
        $picks = $d['groups'] ?? [];
        $byGroup = []; $total = 0; $selected = 0; $protected = 0;
        foreach ($r['groups'] as $x) {
            $total += (int) $x['n'];
            if ($x['g'] !== null) $byGroup[$x['g']] = (int) $x['n'];
            if (!$picks || in_array($x['g'], $picks)) { $selected += (int) $x['n']; $protected += (int) $x['p']; }
        }

        return response()->json(['status' => true, 'data' => [
            'tab'       => $tab,
            'scope'     => $tab === 'mine' ? 'personal' : 'team',
            'filters'   => array_filter(array_intersect_key($d, array_flip(['department_id', 'vault', 'risk', 'type', 'q', 'groups'])), fn ($v) => $v !== null && $v !== '' && $v !== []),
            'total'     => $total,
            'selected'  => $selected,
            'groups'    => collect(Credential::GROUPS)->map(fn ($g) => ['group' => $g, 'count' => $byGroup[$g] ?? 0,
                'selected' => empty($d['groups']) || in_array($g, $d['groups'], true)])->values(),
            'protected' => $protected,
            'tabs'      => ['mine' => (int) ($r['mine'][0]['n'] ?? 0), 'team' => (int) ($r['team'][0]['n'] ?? 0)],
            'columns'   => ['always' => self::EXPORT_COLUMNS, 'with_passwords' => 'Password / Secret', 'with_notes' => 'Notes'],
        ]], 200);
    }

    public function export(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate($this->exportRules() + [
            'format'            => ['required', Rule::in(['csv', 'json'])],
            'include_notes'     => ['sometimes', 'boolean'],
            'include_passwords' => ['required', 'boolean'],
            'acknowledge'       => ['exclude_unless:include_passwords,true,1', 'accepted'],
            'account_password'  => ['exclude_unless:include_passwords,true,1', 'required', 'string'],
        ], ['acknowledge.accepted' => 'Confirm you understand the risk of exporting readable passwords.', 'account_password.required' => 'Enter your account password to export readable passwords.']);

        if ($d['include_passwords'] && !Hash::check((string) $d['account_password'], $u->password)) {
            $this->reject('Your account password is incorrect.', 'account_password');
        }

        if (empty($d['tab']) && empty($d['scope'])) $this->reject('Choose what to export: tab mine (My Credentials) or team (Team Credentials).', 'tab');
        $tab = $this->exportTab($d);
        $d['scope'] = $tab === 'mine' ? 'personal' : 'team';
        $creds = $this->exportSet($u, $d)
            ->when(!empty($d['groups']), fn ($c) => $c->whereIn('category_group', $d['groups']))->values();
        if ($creds->isEmpty()) $this->reject('No credentials match this selection.', 'groups');

        [$cols, $rows, $withheld] = $this->exportRows($creds, $d['include_passwords'], $d['include_notes'] ?? true);
        $file = ($tab === 'team' ? 'team' : 'my') . '-credentials-' . now()->format('Ymd') . '.' . $d['format'];
        $body = VaultFile::build($cols, $rows, $d['format']);

        $t = $this->inTransaction('record the export', function () use ($u, $d, $rows, $body, $file) {
            $t = Transfer::create([
                'client_id' => $u->client_id, 'kind' => 'export', 'code' => $this->nextCode('credvault_transfers', 'EX', $u->client_id),
                'user_id' => $u->id, 'scope' => $d['scope'] === 'team' ? 'team' : 'mine', 'format' => $d['format'], 'file_name' => $file,
                'items' => count($rows), 'size_bytes' => strlen($body), 'include_passwords' => $d['include_passwords'],
            ]);
            $this->audit($u, 'export', null, count($rows) . ' credentials exported as ' . strtoupper($d['format']) . ($d['include_passwords'] ? ' with passwords' : ''), ['transfer' => $t->code], 'Team Vault');

            return $t;
        });

        return $this->download($body, $file, $this->mime($d['format']), [
            'X-CredVault-Code' => $t->code, 'X-CredVault-Count' => (string) count($rows), 'X-CredVault-Withheld' => (string) $withheld,
        ]);
    }

    public function exports(Request $request)
    {
        return $this->transferHistory($request, 'export');
    }

    /**
     * Several counts in ONE database round trip.
     *
     * Each variant is a complete query (built with the same helpers the old
     * per-count queries used) and must be a subset of $outer. It is counted as
     * `count(*) filter (where id in (<variant>))` over the outer rows, which is
     * exactly (variant)->count() — the variant's own conditions are reused
     * verbatim, only the number of round trips changes.
     *
     * @param  array<string, callable(): Builder>  $variants
     * @return array<string, int>
     */
    protected function countVariants(Builder $outer, array $variants): array
    {
        [$query, $aliases] = $this->countVariantsQuery($outer, $variants);

        return $this->readCountVariants((array) ($query->toBase()->first() ?? []), $aliases);
    }

    /**
     * The one-row query behind countVariants(), unrun, so a caller can send it
     * in the same round trip as other reads (fetchTogether). Returns the query
     * and the alias => variant-name map readCountVariants() needs.
     */
    protected function countVariantsQuery(Builder $outer, array $variants): array
    {
        $key = $outer->getModel()->getQualifiedKeyName();
        $parts = [];
        $bindings = [];
        $aliases = [];
        $i = 0;
        foreach ($variants as $name => $build) {
            $alias = 'c' . $i++;
            $aliases[$alias] = $name;
            $sub = $build()->select($key)->toBase();
            $parts[] = "count(*) filter (where {$key} in ({$sub->toSql()})) as {$alias}";
            array_push($bindings, ...$sub->getBindings());
        }

        return [(clone $outer)->selectRaw(implode(', ', $parts), $bindings), $aliases];
    }

    /**
     * countVariantsQuery() for variants that are $outer plus a few more conditions: each
     * $filters entry adds those conditions to an empty query, and they are counted as
     * `count(*) filter (where <conditions>)` over ONE scan of $outer. The same counts as
     * `id in (<variant>)`, without running every variant as a sub-query of its own.
     *
     * @param  array<string, callable(Builder): mixed>  $filters
     */
    protected function countFiltersQuery(Builder $outer, array $filters): array
    {
        $parts = []; $bindings = []; $aliases = []; $i = 0;
        foreach ($filters as $name => $apply) {
            $q = $outer->getModel()->newQueryWithoutScopes();
            $apply($q);
            $base  = $q->toBase();
            $where = $base->wheres ? preg_replace('/^where /i', '', $base->getGrammar()->compileWheres($base)) : 'true';
            $alias = 'c' . $i++;
            $aliases[$alias] = $name;
            $parts[] = "count(*) filter (where {$where}) as {$alias}";
            array_push($bindings, ...$base->getBindings());
        }

        return [(clone $outer)->selectRaw(implode(', ', $parts), $bindings), $aliases];
    }

    protected function readCountVariants(array $row, array $aliases): array
    {
        $out = [];
        foreach ($aliases as $alias => $name) $out[$name] = (int) ($row[$alias] ?? 0);

        return $out;
    }

    protected function binSearch(Builder $q, User $u, ?string $term, ?string $tz = null): void
    {
        if ($term === null || trim($term) === '') return;
        $like   = $this->likeTerm($term);
        $types  = collect(Credential::TYPES)->filter(fn ($x) => str_contains(mb_strtolower($x[0]), mb_strtolower(trim($term))))->keys()->all();
        $people = User::where('client_id', $u->client_id)->whereRaw('lower(name) like ?', [$like])->select('id');
        // The Deleted On column as the viewer sees it: "24 Nov 2026", "24/11/2026" or a "13:05" time.
        $deleted = $this->shownDateSql('credvault_credentials.deleted_at', $tz ?? self::AUDIT_TZ);
        $q->where(function ($w) use ($like, $types, $people, $deleted) {
            foreach (['name', 'code', 'category_group'] as $col) $w->orWhereRaw("lower(coalesce(credvault_credentials.{$col}, '')) like ?", [$like]);
            $w->orWhereRaw("{$deleted} like ?", [$like]);
            if ($types) $w->orWhereIn('type', $types);
            $w->orWhereIn('owner_id', $people)->orWhereIn('deleted_by', $people);
        });
    }

    public function recycleBin(Request $request)
    {
        // Round trip 1: user context, policy and the retention branch's name.
        $u = $this->tenantUser($request, ['policy'], [
            'bin_branch' => fn (User $u) => Branch::whereKey($this->binBranchFor($u) ?? 0)->select('name'),
        ]);
        if ($request->query('tab') === 'expiring') $request->merge(['tab' => 'soon']);
        $f = $request->validate($this->listRules(['all', 'mine', 'team', 'soon']) + ['vault' => ['nullable', Rule::in(Credential::VAULTS)]]);
        $pol    = Policy::for($u->client_id);
        $vault  = $f['vault'] ?? 'normal';
        $days   = Policy::binDays($pol, $this->binBranchFor($u));
        $term   = $f['q'] ?? null;
        $tz     = $f['tz'] ?? null;

        // Every badge, every summary number and the page total in ONE query (was
        // 13 separate counts). Each variant is the same query the old count ran;
        // all are subsets of binQuery($u) — both vaults, no search.
        // Each badge is binQuery($u, vault) [+ search] + its own condition, i.e. binQuery($u)
        // plus those conditions: counted as FILTERs over one scan of the bin (countFiltersQuery).
        $searched = function (Builder $q, string $v) use ($u, $term, $tz): Builder {
            $q->where('vault', $v);
            $this->binSearch($q, $u, $term, $tz);
            return $q;
        };
        $variants = [];
        foreach (Credential::VAULTS as $v) {
            $variants["{$v}.all"]  = fn (Builder $q) => $searched($q, $v);
            $variants["{$v}.mine"] = fn (Builder $q) => $searched($q, $v)->where('deleted_by', $u->id);
            $variants["{$v}.team"] = fn (Builder $q) => $searched($q, $v)->where('scope', 'team');
            $variants["{$v}.soon"] = fn (Builder $q) => $this->wherePastRetention($searched($q, $v), $pol, 7);
        }
        $variants += [
            'summary.items'    => fn (Builder $q) => $q->where('vault', $vault),
            'summary.mine'     => fn (Builder $q) => $q->where('vault', $vault)->where('deleted_by', $u->id),
            'summary.soon'     => fn (Builder $q) => $this->wherePastRetention($q->where('vault', $vault), $pol, 7),
            'summary.critical' => fn (Builder $q) => $q->where('vault', $vault)->where('risk', 'critical'),
        ];
        // Round trip 2: every count, the items now past retention (client-wide,
        // what purgeExpired() would delete) and the next-deletion candidates.
        // Nearly always nothing is due, so the purge costs no extra query; when
        // something is, it is purged and the counts are read again.
        $reads = function (bool $withDue) use ($u, $variants, $vault, $pol): array {
            [$countQuery, $aliases] = $this->countFiltersQuery($this->binQuery($u), $variants);
            // The next item to be deleted: the earliest deleted_at + its branch's retention
            // days (Policy::binDays), found by the database. Was every item in the bin sent
            // to PHP and sorted there (out of memory on a large bin).
            $daysSql = '';
            foreach ($pol['bin_branch_days'] ?? [] as $b => $d) {
                if ((int) $b) $daysSql .= ' when (' . self::BIN_BRANCH_SQL . ') = ' . (int) $b . ' then ' . (int) $d;
            }
            $daysSql = $daysSql === '' ? (string) (int) $pol['bin_days'] : "case{$daysSql} else " . (int) $pol['bin_days'] . ' end';
            $queries = [
                'counts' => $countQuery,
                'next'   => $this->binQuery($u, $vault)->select(['id', 'name', 'deleted_at'])->selectRaw(self::BIN_BRANCH_SQL . ' as bin_branch')
                    ->orderByRaw("credvault_credentials.deleted_at + ({$daysSql}) * interval '1 day'")->orderBy('credvault_credentials.id')->limit(1),
            ];
            if ($withDue) {
                $queries['due'] = $this->wherePastRetention(Credential::onlyTrashed()->where('credvault_credentials.client_id', $u->client_id), $pol)
                    ->select('credvault_credentials.id');
            }
            $rows = $this->fetchTogether($queries);
            $rows['counts'] = $this->readCountVariants($rows['counts'][0] ?? [], $aliases);

            return $rows;
        };
        $rows   = $reads(true);
        $purged = 0;
        if ($rows['due'] !== []) {
            $purged = $this->purgeExpired($u->client_id, $pol, null, self::PURGE_ON_OPEN);
            $rows   = $reads(false);
        }
        $n = $rows['counts'];

        $counts = [];
        foreach (Credential::VAULTS as $v) {
            foreach (['all', 'mine', 'team', 'soon'] as $k) $counts[$v][$k] = $n["{$v}.{$k}"];
        }
        $counts['total'] = array_map(fn ($k) => $counts['normal'][$k] + $counts['critical'][$k], ['all' => 'all', 'mine' => 'mine', 'team' => 'team', 'soon' => 'soon']);

        $base = $this->binQuery($u, $vault);
        $next = collect($rows['next'])
            ->map(fn ($c) => (object) ['name' => $c['name'], '_purge' => Carbon::parse($c['deleted_at'])->addDays(Policy::binDays($pol, $c['bin_branch']))])
            ->sortBy('_purge')->first();
        $branchAdmin = (bool) $this->adminBranchOf($u);
        $binAdmin = $this->binAdmin($u);
        $summary = [
            'vault'                => $vault,
            'retention_days'       => $days,
            'retention_scope'      => $this->binRetentionScope($u, $pol),
            'retention_fixed'      => false,
            'can_change_retention' => $binAdmin,
            'retention_options'    => Policy::OPTIONS['bin_days'],
            'purge_allowed'        => (bool) $pol['bin_purge'],
            'is_bin_admin'         => $binAdmin,
            'can_empty'            => (bool) $pol['bin_purge'] && $binAdmin && ($vault === 'normal' || $branchAdmin),
            'critical_actions'     => $branchAdmin ? 'branch_admin' : 'none',
            'items'                => $n['summary.items'],
            'deleted_by_me'        => $n['summary.mine'],
            'expiring_soon'        => $n['summary.soon'],
            'critical'             => $n['summary.critical'],
            'next_deletion'        => $next ? [
                'name' => $next->name, 'at' => $next->_purge->toIso8601String(),
                'days' => max(1, (int) ceil(now()->diffInHours($next->_purge, false) / 24)),
            ] : null,
        ];

        match ($f['tab'] ?? 'all') {
            'mine'  => $base->where('deleted_by', $u->id),
            'team'  => $base->where('scope', 'team'),
            'soon'  => $this->wherePastRetention($base, $pol, 7),
            default => null,
        };
        $this->binSearch($base, $u, $term, $tz);

        // Round trip 3: the page, with owner name / branch and deleter name read
        // in the same query (was an owner eager load, a deleters query and one
        // owner lookup per Critical row in binDenial()).
        $page = $base->select(array_merge(self::LIGHT_COLUMNS, ['deleted_at', 'deleted_by', 'branch_id']))->selectRaw(self::BIN_BRANCH_SQL . ' as bin_branch')
            ->selectRaw('(select users.name from users where users.id = credvault_credentials.owner_id) as owner_name')
            ->selectRaw('(select users.branch_id from users where users.id = credvault_credentials.owner_id) as owner_branch')
            ->selectRaw('(select users.name from users where users.id = credvault_credentials.deleted_by) as deleter_name')
            ->orderBy('deleted_at')
            // Same vault + tab + search as that badge, so its count is the page total.
            ->paginate($f['per_page'] ?? self::PAGE_SIZE, ['*'], 'page', $f['page'] ?? 1, $counts[$vault][$f['tab'] ?? 'all']);
        $deleters = collect($page->items())->filter(fn ($c) => $c->deleted_by)->pluck('deleter_name', 'deleted_by');
        $from = ($page->currentPage() - 1) * $page->perPage();

        return response()->json([
            'status'  => true,
            'purged'  => $purged,
            'summary' => $summary,
            'data'    => collect($page->items())->values()->map(function ($c, $i) use ($pol, $deleters, $u, $from, $binAdmin) {
                $total = Policy::binDays($pol, $c->bin_branch);
                $purge = $c->deleted_at->copy()->addDays($total);
                $days  = max(1, (int) ceil(now()->diffInHours($purge, false) / 24));
                $deny  = $this->binDenial($u, $c);

                return [
                    'sr_no' => $from + $i + 1,
                    'id' => $c->id, 'code' => $c->code, 'vault' => $c->vault, 'name' => $c->name, 'type' => $c->type,
                    'type_label' => Credential::typeDef($c->type)['label'] ?? $c->type, 'category_group' => $c->category_group,
                    'url' => $c->url, 'scope' => $c->scope, 'scope_label' => $c->scope === 'team' ? 'Team' : 'Personal', 'risk' => $c->risk,
                    'owner' => ['id' => $c->owner_id, 'name' => $c->owner_name, 'initials' => $this->initials($c->owner_name), 'is_me' => $c->owner_id === $u->id],
                    'deleted_by' => ['id' => $c->deleted_by, 'name' => $c->deleted_by === $u->id ? 'You' : ($deleters[$c->deleted_by] ?? null),
                        'initials' => $this->initials($deleters[$c->deleted_by] ?? ($c->deleted_by === $u->id ? $u->name : null))],
                    'deleted_at' => $c->deleted_at->toIso8601String(),
                    'retention_days' => $total, 'branch_id' => $c->bin_branch ? (int) $c->bin_branch : null,
                    'purges_at' => $purge->toIso8601String(), 'days_left' => $days,
                    'left_pct' => (int) round(min($days, $total) / max(1, $total) * 100),
                    'urgency' => $days <= 3 ? 'bad' : ($days <= 7 ? 'warn' : 'ok'),
                    'can_restore' => $deny === null,
                    'can_purge' => $deny === null && (bool) $pol['bin_purge'] && $binAdmin,
                    'locked_reason' => $deny,
                ];
            })->values(),
            'tabs'    => $counts[$vault],
            'counts'  => $counts,
            'meta'    => $this->pageMeta($page),
        ], 200);
    }

    public function restore(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $c = $this->binQuery($u)->find($id) ?? $this->reject('That item is not in your Recycle Bin.', null, 404);
        if ($why = $this->binDenial($u, $c)) $this->reject($why, null, 403);

        $this->inTransaction('restore the credential', function () use ($c, $u) {
            // One update (was restore()'s, then a second for deleted_by / updated_by).
            $c->forceFill(['deleted_by' => null, 'updated_by' => $u->id])->restore();
            $this->audit($u, 'restore', $c, 'Restored from Recycle Bin');
        });
        $to = $c->vault === 'critical' ? 'Critical Vault' : ($c->scope === 'team' ? 'Team Vault' : 'My Vault');

        return response()->json(['status' => true, 'message' => "“{$c->name}” restored to {$to}.", 'data' => ['id' => $c->id, 'vault' => $c->vault, 'restored_to' => $to]], 200);
    }

    public function purge(Request $request, int $id)
    {
        $u = $this->tenantUser($request);
        $request->validate(['confirm' => ['accepted']], ['confirm.accepted' => 'Confirm that you understand this cannot be undone.']);
        $pol = Policy::for($u->client_id);
        if (!$pol['bin_purge']) $this->reject('Permanent delete is turned off in CredVault Policies.', null, 403);
        if (!$this->binAdmin($u)) $this->reject('Only a Vault Admin (the client admin or a Branch Admin) can delete permanently. You can restore it.', null, 403);

        $c = $this->binQuery($u)->find($id) ?? $this->reject('That item is not in your Recycle Bin.', null, 404);
        if ($why = $this->binDenial($u, $c)) $this->reject($why, null, 403);
        $this->inTransaction('delete the credential permanently', fn () => $this->purgeOne($c, $u->id, 'Deleted permanently'));

        return response()->json(['status' => true, 'message' => "“{$c->name}” deleted permanently.", 'data' => ['id' => $c->id, 'vault' => $c->vault]], 200);
    }

    public function emptyBin(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate(['confirm' => ['accepted'], 'vault' => ['nullable', Rule::in(array_merge(Credential::VAULTS, ['all']))]],
            ['confirm.accepted' => 'Confirm that you understand this cannot be undone.']);
        $pol = Policy::for($u->client_id);
        if (!$pol['bin_purge']) $this->reject('Permanent delete is turned off in CredVault Policies.', null, 403);
        if (!$this->binAdmin($u)) $this->reject('Only a Vault Admin (the client admin or a Branch Admin) can empty the Recycle Bin.', null, 403);
        $vault = $d['vault'] ?? 'all';

        $items = $this->binQuery($u, $vault === 'all' ? null : $vault)->get();
        if ($items->isEmpty()) $this->reject('The Recycle Bin is already empty.', null, 409);
        [$go, $kept] = $items->partition(fn ($c) => $this->binDenial($u, $c) === null);
        if ($go->isEmpty()) $this->reject('Only the Branch Admin can delete Critical Vault items in the Recycle Bin.', null, 403);

        $this->inTransaction('empty the Recycle Bin', function () use ($go, $u) {
            $this->purgeMany($go, $u->id, fn () => 'Deleted permanently (Empty Bin)');
        });
        $by = fn ($set, $v) => $set->where('vault', $v)->count();

        return response()->json([
            'status'  => true,
            'message' => $go->count() . ' ' . Str::plural('item', $go->count()) . ' deleted permanently'
                . ($kept->count() ? " · {$kept->count()} Critical Vault " . Str::plural('item', $kept->count()) . ' left for the Branch Admin' : '') . '.',
            'data'    => [
                'vault'   => $vault,
                'deleted' => ['normal' => $by($go, 'normal'), 'critical' => $by($go, 'critical'), 'total' => $go->count()],
                'skipped' => ['critical' => $kept->count(), 'reason' => $kept->count() ? 'Only the Branch Admin can delete Critical Vault items.' : null],
            ],
        ], 200);
    }

    public function binRetention(Request $request)
    {
        $u   = $this->tenantUser($request);
        $f   = $request->validate([
            'days'      => ['nullable', 'integer', Rule::in(Policy::OPTIONS['bin_days'])],
            'branch_id' => ['nullable', 'integer', 'min:1'],
        ], ['days.in' => 'Choose 7, 15, 30, 60 or 90 days.']);
        $pol    = Policy::for($u->client_id);
        $target = $this->retentionTarget($u, $f['branch_id'] ?? null, false);
        $days   = $target ? Policy::binDays($pol, $target) : (int) $pol['bin_days'];
        $can    = $this->binAdmin($u);
        $vault  = fn () => ['days' => $days, 'options' => Policy::OPTIONS['bin_days'], 'can_change' => $can, 'fixed' => false];

        return response()->json(['status' => true, 'data' => array_filter([
            'days'         => $days,
            'applies_to'   => 'both',
            'scope'        => $target ? 'branch' : 'company',
            'branch'       => $target ? ['id' => $target, 'name' => Branch::whereKey($target)->value('name'),
                'source' => isset($pol['bin_branch_days'][$target]) ? 'branch' : 'company'] : null,
            'company_days' => (int) $pol['bin_days'],
            'options'      => Policy::OPTIONS['bin_days'],
            'can_change'   => $can,
            'normal'       => $vault(),
            'critical'     => $vault(),
            'branches'     => $this->isAdmin($u) ? Branch::where('client_id', $u->client_id)->orderBy('name')->get(['id', 'name'])
                ->map(fn ($b) => ['id' => $b->id, 'name' => $b->name, 'days' => Policy::binDays($pol, $b->id),
                    'source' => isset($pol['bin_branch_days'][$b->id]) ? 'branch' : 'company'])->values() : null,
            'note'         => 'One period for My Vault and Critical Vault. Items already older than the new period are deleted right away.',
            'preview'      => isset($f['days']) ? $this->retentionImpact($u, (int) $f['days'], $target) : null,
        ], fn ($v) => $v !== null)], 200);
    }

    protected function retentionTarget(User $u, ?int $branchId, bool $change): ?int
    {
        if ($own = $this->adminBranchOf($u)) {
            if ($branchId && $branchId !== $own) $this->reject('A Branch Admin can set the retention period of their own branch only.', 'branch_id', 403);
            return $own;
        }
        if ($this->isAdmin($u)) {
            if (!$branchId) return null;
            if (!Branch::where('client_id', $u->client_id)->whereKey($branchId)->exists()) $this->reject('That branch is not part of your company.', 'branch_id', 404);
            return $branchId;
        }
        if ($change) $this->reject('Only a Vault Admin (the client admin or a Branch Admin) can change the retention period.', null, 403);

        return $this->binBranchFor($u);
    }

    protected function withRetention(array $pol, ?int $branch, int $days): array
    {
        if ($branch) $pol['bin_branch_days'][$branch] = $days;
        else $pol['bin_days'] = $days;

        return $pol;
    }

    protected function retentionImpact(User $u, int $days, ?int $branch = null): array
    {
        $pol  = Policy::for($u->client_id);
        $next = $this->withRetention($pol, $branch, $days);
        $hit  = fn (Builder $q) => $this->wherePastRetention($q, $next)->whereNotIn('credvault_credentials.id',
            $this->wherePastRetention(Credential::onlyTrashed()->where('credvault_credentials.client_id', $u->client_id), $pol)->select('credvault_credentials.id'));
        $all   = $hit(Credential::onlyTrashed()->where('credvault_credentials.client_id', $u->client_id));
        $total = (clone $all)->count();
        $mine  = $hit($this->binQuery($u))->pluck('credvault_credentials.id')->flip();
        $items = (clone $all)->with('owner:id,name')->orderBy('deleted_at')->limit(500)
            ->get(['credvault_credentials.id', 'code', 'name', 'type', 'risk', 'vault', 'owner_id', 'deleted_at']);

        return [
            'days'          => $days,
            'branch_id'     => $branch,
            'total'         => $total,
            'visible_total' => $mine->count(),
            'items'         => $items->map(fn ($c) => [
                'id' => $c->id, 'code' => $c->code, 'name' => $c->name, 'type' => $c->type, 'risk' => $c->risk, 'vault' => $c->vault,
                'deleted_at' => $c->deleted_at->toIso8601String(), 'days_in_bin' => (int) $c->deleted_at->diffInDays(now()),
                'in_my_bin' => isset($mine[$c->id]),
                'owner' => $c->owner_id === $u->id ? 'You' : $c->owner?->name,
            ])->values(),
        ];
    }

    public function updateBinRetention(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'days'          => ['required', 'integer', Rule::in(Policy::OPTIONS['bin_days'])],
            'vault'         => ['nullable', Rule::in(Credential::VAULTS)],
            'branch_id'     => ['nullable', 'integer', 'min:1'],
            'confirm_purge' => ['sometimes', 'boolean'],
        ], ['days.in' => 'Choose 7, 15, 30, 60 or 90 days.']);
        if (!$this->binAdmin($u)) $this->reject('Only a Vault Admin (the client admin or a Branch Admin) can change the retention period.', null, 403);
        $branch = $this->retentionTarget($u, $d['branch_id'] ?? null, true);
        $days   = (int) $d['days'];

        $pol     = Policy::for($u->client_id);
        $current = $branch ? Policy::binDays($pol, $branch) : (int) $pol['bin_days'];
        if ($days < $current && empty($d['confirm_purge'])) {
            $n = $this->retentionImpact($u, $days, $branch)['total'];
            if ($n > 0) {
                $this->reject("{$n} " . Str::plural('credential', $n) . " in the Recycle Bin " . ($n === 1 ? 'is' : 'are')
                    . " older than {$days} days and will be deleted permanently. Confirm to continue.", 'confirm_purge', 409);
            }
        }
        $where = $branch ? 'for ' . (Branch::whereKey($branch)->value('name') ?? "branch #{$branch}") : 'as the company default';

        if (!$branch) {
            $res    = $this->savePolicies($u, ['bin_days' => $days])->getData(true);
            $purged = $res['data']['purged'] ?? 0;
            $changed = (bool) $res['data']['changed'];
        } else {
            $changed = !isset($pol['bin_branch_days'][$branch]) || $pol['bin_branch_days'][$branch] !== $days;
            $purged  = !$changed ? 0 : $this->inTransaction('save the retention period', function () use ($u, $branch, $days, $current, $where) {
                $row = Policy::where('client_id', $u->client_id)->lockForUpdate()->first() ?? new Policy(['client_id' => $u->client_id, 'settings' => []]);
                $settings = $row->settings ?? [];
                $settings['bin_branch_days'] = array_replace($settings['bin_branch_days'] ?? [], [$branch => $days]);
                $row->fill(['settings' => $settings, 'updated_by' => $u->id])->save();
                $this->audit($u, 'policy', null, "Retention period {$where}: {$current} days → {$days} days",
                    ['key' => 'bin_days', 'branch_id' => $branch, 'from' => $current, 'to' => $days, 'from_label' => "{$current} days", 'to_label' => "{$days} days"], 'Recycle Bin');
                Policy::forget($u->client_id);

                return $days < $current ? $this->purgeExpired($u->client_id, Policy::for($u->client_id), $u->id) : 0;
            });
        }

        return response()->json(['status' => true,
            'message' => $changed ? "Retention set to {$days} days {$where}, for My Vault and Critical Vault"
                . ($purged ? " · {$purged} " . Str::plural('item', $purged) . ' past the new period deleted' : '') . '.' : 'Nothing changed.',
            'data' => ['days' => $days, 'applies_to' => 'both', 'scope' => $branch ? 'branch' : 'company', 'branch_id' => $branch, 'purged' => $purged]], 200);
    }

    public function generatePassword(Request $request)
    {
        $u   = $this->tenantUser($request);
        $pol = Policy::for($u->client_id);
        $G   = PasswordGenerator::class;
        $d   = $request->validate([
            'mode'            => ['nullable', Rule::in(['chars', 'phrase'])],
            'length'          => ['nullable', 'integer', 'between:' . implode(',', $G::LENGTH)],
            'upper'           => ['nullable', 'boolean'],
            'lower'           => ['nullable', 'boolean'],
            'numbers'         => ['nullable', 'boolean'],
            'symbols'         => ['nullable', 'boolean'],
            'avoid_ambiguous' => ['nullable', 'boolean'],
            'words'           => ['nullable', 'integer', 'between:' . implode(',', $G::WORDS)],
            'separator'       => ['nullable', Rule::in(array_merge(array_keys($G::SEPARATORS), array_keys($G::SEPARATOR_NAMES)))],
            'capitalize'      => ['nullable', 'boolean'],
            'add_number'      => ['nullable', 'boolean'],
        ], [
            'length.between' => 'Length is ' . implode(' to ', $G::LENGTH) . ' characters.',
            'words.between'  => 'A passphrase has ' . implode(' to ', $G::WORDS) . ' words.',
        ]);
        $o   = array_merge($G::DEFAULTS, array_filter($d, fn ($v) => $v !== null));
        $o['separator'] = $G::SEPARATOR_NAMES[$o['separator']] ?? $o['separator'];
        $min = (int) $pol['min_strength'];
        $minLabel = $G::label($min);

        if ($o['mode'] === 'phrase') {
            $out = $G::passphrase($o, $min >= 3);
        } else {
            if (!$G::sets($o)) $this->reject('Keep at least one character set on', 'upper');
            if ($G::charsLevel($o) < $min) $this->reject("This setting can’t reach the policy minimum ({$minLabel})", 'symbols');
            $out = $G::characters($o);
        }
        $level = Credential::strengthOf($out['password']);
        $this->audit($u, 'generate', null, 'Password generated · ' . ($o['mode'] === 'phrase' ? "passphrase, {$o['words']} words" : "{$o['length']} characters"),
            ['mode' => $o['mode']], 'Generate Password');

        return response()->json(['status' => true, 'data' => [
            'password'       => $out['password'],
            'level'          => $G::label($level),
            'strength_level' => $level,
            'bits'           => (int) round($out['bits']),
            'meets_policy'   => $level >= $min,
            'policy_minimum' => $minLabel,
            'settings'       => $o['mode'] === 'phrase'
                ? array_intersect_key($o, array_flip(['mode', 'words', 'capitalize', 'add_number', 'separator'])) + ['add_number_forced' => $min >= 3]
                : array_intersect_key($o, array_flip(['mode', 'length', 'upper', 'lower', 'numbers', 'symbols', 'avoid_ambiguous'])),
        ]], 200);
    }

    public function generatorOptions(Request $request)
    {
        $u   = $this->tenantUser($request);
        $min = (int) Policy::for($u->client_id)['min_strength'];
        $G   = PasswordGenerator::class;

        return response()->json(['status' => true, 'data' => [
            'defaults'       => $G::DEFAULTS,
            'length'         => ['min' => $G::LENGTH[0], 'max' => $G::LENGTH[1]],
            'words'          => ['min' => $G::WORDS[0], 'max' => $G::WORDS[1], 'list' => 'EFF long list', 'list_size' => count($G::wordList())],
            'separators'     => collect($G::SEPARATORS)->map(fn ($l, $v) => ['name' => array_search($v, $G::SEPARATOR_NAMES, true), 'value' => $v, 'label' => $l])->values(),
            'symbols'        => $G::SYMBOLS,
            'ambiguous'      => $G::AMBIGUOUS,
            'policy_minimum' => ['level' => $min, 'label' => $G::label($min)],
            'required_on_for_minimum' => $min >= 3 ? ['numbers', 'symbols', 'letters (upper or lower)'] : [],
            'add_number_forced'       => $min >= 3,
            'clipboard_clear_seconds' => 30,
        ]], 200);
    }

    public function dashboard(Request $request)
    {
        $u = $this->tenantUser($request);
        $d = $request->validate([
            'range' => ['nullable', 'integer', Rule::in([7, 14, 30])],
            'tz'    => ['nullable', 'timezone:all_with_bc'],
        ]);
        $range = $d['range'] ?? 14;
        $tz    = $d['tz'] ?? config('app.timezone');
        $pol   = Policy::for($u->client_id);
        $this->sweepUnlocks($u->client_id);
        $this->purgeExpired($u->client_id, $pol);

        $unlocked = array_flip(AccessRequest::where('requester_id', $u->id)->where('status', 'unlocked')->where('expires_at', '>', now())->pluck('credential_id')->all());
        $v = $this->dashboardVault($u, $pol, $unlocked);
        $rot  = $v['rot'];
        $rotN = array_sum($rot);

        $bk = Transfer::where('client_id', $u->client_id)->where('kind', 'backup');
        $bkStats = (clone $bk)->selectRaw(
            "sum(case when status = 'done' then 1 else 0 end) as ok,
             sum(case when status = 'done' and locked then 1 else 0 end) as locked,
             sum(case when status = 'failed' then 1 else 0 end) as failed,
             sum(case when status = 'failed' and created_at >= ? then 1 else 0 end) as failed30,
             count(distinct case when status = 'done' then user_id end) as people", [now()->subDays(30)]
        )->first();
        $okN    = (int) $bkStats->ok;
        $lastOk = (clone $bk)->where('status', 'done')->orderByDesc('id')->first();
        $byFormat = (clone $bk)->where('status', 'done')->selectRaw('format, count(*) as n')->groupBy('format')->pluck('n', 'format');

        $pct = fn ($n, $of) => $of ? (int) round($n / $of * 100) : 0;
        $hp  = $pct($v['own'] - $v['risky'], $v['own']);
        $tp  = $pct($v['tw_yes'], $v['tw']);
        $rp  = $pct($rot['ok'] + $rot['soon'], $rotN);
        $bkp = (int) round(($lastOk && $lastOk->created_at->gt(now()->subDays(7)) ? 50 : ($lastOk && $lastOk->created_at->gt(now()->subDays(30)) ? 30 : 0))
            + ($okN ? 50 * (int) $bkStats->locked / $okN : 0));
        $score = (int) round($hp * .4 + $tp * .25 + $rp * .2 + $bkp * .15);

        $reqQ     = AccessRequest::where('client_id', $u->client_id)
            ->when(!$this->isAdmin($u), fn ($q) => $q->where(fn ($w) => $w->where('requester_id', $u->id)->orWhere('admin_user_id', $u->id)->orWhere('manager_user_id', $u->id)));
        $pending  = (clone $reqQ)->where('status', 'pending')->get(['id', 'admin_required', 'admin_status', 'created_at']);
        $reqTotal = (clone $reqQ)->count();

        // Live shares of my credentials, counted by the database (were loaded as models).
        $myShares = $this->whereIds(CredentialShare::live(), 'credential_id', $v['mine_ids'])->toBase()
            ->selectRaw('count(*) as n, count(distinct credential_id) as creds, count(*) filter (where expires_at is not null and expires_at <= ?) as week', [now()->addDays(7)])
            ->first();
        $endWeek  = (int) $myShares->week;
        $bin      = $this->dashboardBin($u, $pol);
        $binSoon  = $bin['soon'];

        $startLocal = now($tz)->subDays($range - 1)->startOfDay();
        $from = $startLocal->copy()->utc();
        $prevFrom = $startLocal->copy()->subDays($range)->utc();
        $dayExpr = DB::getDriverName() === 'pgsql'
            ? "to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE " . DB::getPdo()->quote($tz) . ", 'YYYY-MM-DD')"
            : 'date(created_at)';
        $events = $this->auditQuery($u, ['range' => 'all'])->where('created_at', '>=', $from)
            ->selectRaw("{$dayExpr} as day, severity, count(*) as n")->groupBy('day', 'severity')->get();
        $prevTotal = $this->auditQuery($u, ['range' => 'all'])->where('created_at', '>=', $prevFrom)->where('created_at', '<', $from)->count();
        $days = [];
        for ($i = 0; $i < $range; $i++) {
            $key = $startLocal->copy()->addDays($i)->toDateString();
            $days[$key] = ['date' => $key, 'info' => 0, 'warn' => 0, 'critical' => 0, 'total' => 0];
        }
        foreach ($events as $e) {
            if (!isset($days[$e->day])) continue;
            $days[$e->day][$e->severity] = (int) $e->n;
            $days[$e->day]['total'] += (int) $e->n;
        }
        $total = array_sum(array_column($days, 'total'));
        $busiest = collect($days)->sortByDesc('total')->first();

        $recent  = $this->auditQuery($u, ['range' => 'all'])->with('user:id,name')->orderByDesc('id')->limit(10)->get();
        $imQ     = Transfer::where('client_id', $u->client_id)->where('kind', 'import');
        $imStats = (clone $imQ)->selectRaw('count(*) as runs, coalesce(sum(items),0) as items, coalesce(sum(weak),0) as weak, coalesce(sum(duplicates),0) as dup, coalesce(sum(skipped),0) as skipped, count(distinct user_id) as people')->first();

        // The department of each credential: its own, else its owner's (one lookup for all owners).
        $ownerDept = $this->departmentsOfUsers(array_keys($v['owners']));
        $deptN = $v['dept']; $deptCrit = $v['dept_crit'];
        foreach ($v['by_owner_dept'] as $ownerId => [$n, $crit]) {
            $d = $ownerDept[$ownerId] ?? null;
            if ($d === null) continue;
            $deptN[$d] = ($deptN[$d] ?? 0) + $n;
            $deptCrit[$d] = ($deptCrit[$d] ?? 0) + $crit;
        }
        $members   = $this->memberCounts($u->client_id, $this->teamBranchFor($request, $u));
        $departments = $this->clientDepartments($u)->filter(fn ($x) => ($members[$x->id] ?? 0) > 0)->map(fn ($x) => [
            'id' => $x->id, 'name' => $x->name, 'count' => $deptN[$x->id] ?? 0, 'critical' => $deptCrit[$x->id] ?? 0, 'members' => $members[$x->id] ?? 0,
        ])->sortByDesc('count')->values();

        $iss = $v['issues'];
        $attention = array_values(array_filter([
            ['level' => 'bad',  'key' => 'critical_issues', 'label' => 'Critical password issues',       'sub' => 'Weak, reused or unprotected critical logins',     'count' => $iss['critical'], 'open' => 'health'],
            ['level' => 'bad',  'key' => 'twofa_missing',   'label' => '2FA missing on high-risk logins', 'sub' => 'The password alone is enough to sign in',        'count' => $iss['twofa'], 'open' => 'health'],
            ['level' => 'bad',  'key' => 'backup_failed',   'label' => 'Failed backup attempts',          'sub' => 'In the last 30 days',                            'count' => (int) $bkStats->failed30, 'open' => 'backup'],
            ['level' => 'warn', 'key' => 'requests',        'label' => 'Access requests waiting',         'sub' => 'People waiting to open a critical credential',   'count' => $pending->count(), 'open' => 'access-requests'],
            ['level' => 'warn', 'key' => 'rotation',        'label' => 'Rotation overdue or due soon',    'sub' => 'Older than the policy allows',                   'count' => $iss['rotation'], 'open' => 'health'],
            ['level' => 'warn', 'key' => 'weak',            'label' => 'Weak passwords',                  'sub' => 'Below the policy minimum strength',              'count' => $iss['weak'], 'open' => 'health'],
            ['level' => 'warn', 'key' => 'reused',          'label' => 'Reused passwords',                'sub' => 'Same password on more than one credential',      'count' => $iss['reused'], 'open' => 'health'],
            ['level' => 'warn', 'key' => 'shared',          'label' => 'Shared too widely',               'sub' => 'More people have access than needed',            'count' => $iss['shared'], 'open' => 'health'],
            ['level' => 'warn', 'key' => 'backup_unlocked', 'label' => 'Backups without a password',      'sub' => 'Anyone with the file can read it',               'count' => $okN - (int) $bkStats->locked, 'open' => 'backup'],
            ['level' => 'info', 'key' => 'bin_expiring',    'label' => 'Deleted for good this week',      'sub' => 'Restore from the Recycle Bin if needed',         'count' => $binSoon, 'open' => 'recycle-bin'],
        ], fn ($r) => $r['count'] > 0));
        $team = $v['team'];
        $typeRow = fn ($n, $t) => ['type' => $t, 'label' => Credential::typeDef($t)['label'] ?? $t, 'count' => $n];
        $topOwners = collect($v['other_owners'])->sortDesc()->take(3);
        $ownerNames = $topOwners->isEmpty() ? [] : User::whereIn('id', $topOwners->keys()->filter(fn ($k) => $k !== '')->all())->pluck('name', 'id')->all();

        return response()->json(['status' => true, 'data' => [
            'updated_at' => now()->toIso8601String(),
            'score' => [
                'value' => $score,
                'level' => $score >= 80 ? 'Strong' : ($score >= 60 ? 'Needs care' : 'At risk'),
                'healthy' => $v['own'] - $v['risky'], 'checked' => $v['own'],
                'factors' => [
                    ['key' => 'health',   'label' => 'Password health',    'weight' => 40, 'value' => $hp],
                    ['key' => 'twofa',    'label' => 'Two-factor sign-in', 'weight' => 25, 'value' => $tp, 'enabled' => $v['tw_yes'], 'applies' => $v['tw']],
                    ['key' => 'rotation', 'label' => 'Rotation on time',   'weight' => 20, 'value' => $rp, 'overdue' => $rot['over'], 'due_soon' => $rot['soon']],
                    ['key' => 'backups',  'label' => 'Backups',            'weight' => 15, 'value' => $bkp, 'locked' => (int) $bkStats->locked, 'downloaded' => $okN, 'last_backup_at' => $lastOk?->created_at?->toIso8601String()],
                ],
            ],
            'kpis' => [
                'total'     => ['value' => $v['all'], 'mine' => $v['mine'], 'personal' => $v['own'] - $team, 'team' => $team, 'shared_with_me' => $v['shared']],
                'critical'  => ['value' => $v['critical'], 'unlocked_now' => $v['critical_open'], 'locked' => $v['critical'] - $v['critical_open'], 'open_requests' => $pending->count()],
                'approvals' => ['value' => $pending->count(), 'total' => $reqTotal, 'admin_stage' => $pending->where('admin_status', 'pending')->count(), 'manager_stage' => $pending->where('admin_status', '!=', 'pending')->count(), 'oldest_at' => $pending->min('created_at')?->toIso8601String()],
                'issues'    => ['value' => $iss['n'], 'credentials' => $v['risky'], 'of' => $v['own'], 'critical' => $iss['critical'], 'high' => $iss['high'], 'medium' => $iss['medium']],
                'shares'    => ['value' => (int) $myShares->n, 'credentials' => (int) $myShares->creds, 'of' => $v['mine'], 'ongoing' => (int) $myShares->n - $endWeek, 'ending_this_week' => $endWeek],
                'bin'       => ['value' => $bin['n'], 'by_me' => $bin['by_me'], 'by_team' => $bin['n'] - $bin['by_me'], 'expiring' => $binSoon],
            ],
            'by_group'   => collect(Credential::GROUPS)->map(fn ($g) => ['group' => $g, 'count' => $v['groups'][$g] ?? 0,
                'top_types' => collect($v['group_types'][$g] ?? [])->sortDesc()->take(4)->map($typeRow)->values()]),
            'top_types'  => collect($v['types'])->sortDesc()->take(3)->map($typeRow)->values(),
            'by_risk'    => collect(Credential::RISKS)->mapWithKeys(fn ($r) => [$r => $v['risks'][$r] ?? 0]),
            'where'      => [
                'personal' => $v['own'] - $team, 'team' => $team, 'shared_with_me' => $v['shared'],
                'owned_by_me' => $v['mine'], 'owned_by_others' => $v['all'] - $v['mine'],
                'top_owners' => $topOwners->map(fn ($n, $id) => ['name' => $ownerNames[$id] ?? null, 'count' => $n])->values(),
            ],
            'activity'   => [
                'range' => $range, 'timezone' => $tz, 'days' => array_values($days),
                'total' => $total, 'average' => $range ? round($total / $range, 1) : 0,
                'previous_total' => $prevTotal,
                'change_pct' => $prevTotal >= 10 ? (int) round(($total - $prevTotal) / $prevTotal * 100) : null,
                'busiest' => $busiest && $busiest['total'] ? ['date' => $busiest['date'], 'events' => $busiest['total']] : null,
                'critical' => array_sum(array_column($days, 'critical')), 'warnings' => array_sum(array_column($days, 'warn')),
            ],
            'hygiene'    => [
                'strength' => ['strong' => $v['strength'][4], 'good' => $v['strength'][3], 'fair' => $v['strength'][2], 'weak' => $v['strength'][1],
                               'meets_policy' => $v['pw_policy'], 'with_password' => $v['pw'],
                               'pct' => $pct($v['pw_policy'], $v['pw'])],
                'twofa'    => ['enabled' => $v['tw_yes'], 'disabled' => $v['tw_no'], 'pct' => $tp],
                'rotation' => $rot + ['pct' => $rp],
                'policy'   => ['min_strength' => $pol['min_strength'], 'min_strength_label' => Credential::STRENGTH_LABELS[$pol['min_strength']],
                               'rotation_default' => $pol['rotation_default'], 'twofa_risks' => $pol['twofa_risks']],
            ],
            'attention'   => $attention,
            'attention_summary' => ['urgent' => collect($attention)->where('level', 'bad')->count(), 'areas' => count($attention), 'items' => array_sum(array_column($attention, 'count'))],
            'recent'      => $this->eventRows($recent, $u),
            'departments' => $departments,
            'backups' => [
                'downloaded' => $okN, 'locked' => (int) $bkStats->locked, 'not_locked' => $okN - (int) $bkStats->locked, 'failed' => (int) $bkStats->failed,
                'locked_pct' => $pct((int) $bkStats->locked, $okN),
                'last' => $lastOk ? ['code' => $lastOk->code, 'items' => $lastOk->items, 'at' => $lastOk->created_at->toIso8601String()] : null,
                'by_format' => collect(['xlsx', 'csv', 'json'])->map(fn ($f) => ['format' => $f, 'label' => Transfer::FORMAT_LABELS[$f], 'count' => (int) ($byFormat[$f] ?? 0)])->values(),
                'people' => (int) $bkStats->people,
                'latest' => (clone $bk)->with('user:id,name')->orderByDesc('id')->limit(6)->get()->reverse()->map(fn ($t) => $this->transferRow($t, $u))->values(),
            ],
            'imports' => [
                'items' => (int) $imStats->items, 'runs' => (int) $imStats->runs, 'weak' => (int) $imStats->weak, 'people' => (int) $imStats->people,
                'duplicates' => (int) $imStats->dup, 'skipped' => (int) $imStats->skipped,
                'clean' => max(0, (int) $imStats->items - (int) $imStats->weak),
                'by_source' => (clone $imQ)->selectRaw('source, coalesce(sum(items),0) as n')->groupBy('source')->orderByDesc('n')->pluck('n', 'source')->map(fn ($n) => (int) $n),
                'latest' => (clone $imQ)->with('user:id,name')->orderByDesc('id')->limit(3)->get()->map(fn ($t) => $this->transferRow($t, $u))->values(),
            ],
        ]], 200);
    }

    /** Rows per accessMapRows() call in dashboardVault(): its decision for a row does not depend on the other rows. */
    protected const DASHBOARD_CHUNK = 20000;

    /**
     * Everything the dashboard counts over the viewer's visible credentials, in one pass over
     * plain rows. It used to load every visible credential as a model with its owner, run the
     * model-based health engine and scan the collection ~40 times (60 s and 416 MB of PHP for
     * 60,000 credentials). The same rows (visibleQuery()), the same access decision
     * (accessMapRows(), per DASHBOARD_CHUNK rows), the same issue rules (healthKindsOfRow():
     * healthIssuesRows()' conditions, severities and share counts) and rotation state
     * (healthRotation()), so every number is unchanged.
     *
     * "Own" = every visible credential not reached through a share (as before, including
     * oversight / branch-critical ones); issues and hygiene are counted over those. A
     * "reused" issue needs another own credential with the same password hash.
     * Counters keep the order credentials were first seen in, so ties sort as before.
     */
    protected function dashboardVault(User $u, array $pol, array $unlocked): array
    {
        $sevName = array_flip(self::SEVERITY_RANK);
        $v = ['all' => 0, 'mine' => 0, 'own' => 0, 'team' => 0, 'shared' => 0, 'critical' => 0, 'critical_open' => 0,
            'tw' => 0, 'tw_yes' => 0, 'tw_no' => 0, 'pw' => 0, 'pw_policy' => 0, 'strength' => [1 => 0, 2 => 0, 3 => 0, 4 => 0],
            'rot' => ['ok' => 0, 'soon' => 0, 'over' => 0], 'risks' => [], 'groups' => [], 'group_types' => [], 'types' => [],
            'other_owners' => [], 'owners' => [], 'dept' => [], 'dept_crit' => [], 'by_owner_dept' => [], 'mine_ids' => [],
            'issues' => ['n' => 0, 'critical' => 0, 'high' => 0, 'medium' => 0, 'weak' => 0, 'reused' => 0, 'twofa' => 0, 'rotation' => 0, 'shared' => 0],
            'risky' => 0];
        $risky = []; $reuse = []; $hashN = []; $ownCrit = [];
        $count = function (int $id, int $t, int $sev) use (&$v, &$risky, $sevName) {
            $v['issues']['n']++;
            $v['issues'][$sevName[$sev]]++;
            $v['issues'][self::HEALTH_TYPES[$t]]++;
            $risky[$id] = true;
        };
        $min = $pol['min_strength'];
        $take = function (array $chunk) use (&$v, &$reuse, &$hashN, &$ownCrit, $count, $u, $pol, $unlocked, $min) {
            $acc = $this->accessMapRows($chunk, $u);
            foreach ($chunk as $a) {
                $id = (int) $a['id'];
                $owner = $a['owner_id'];
                $via = $acc[$id][1] ?? null;
                $crit = $a['risk'] == 'critical';
                $v['all']++;
                if ($owner == $u->id) { $v['mine']++; $v['mine_ids'][] = $id; }
                else $v['other_owners'][$owner ?? ''] = ($v['other_owners'][$owner ?? ''] ?? 0) + 1;
                if ($owner !== null) $v['owners'][$owner] = true;
                if ($crit) { $v['critical']++; if (isset($unlocked[$id])) $v['critical_open']++; }
                $v['risks'][$a['risk'] ?? ''] = ($v['risks'][$a['risk'] ?? ''] ?? 0) + 1;
                $g = $a['category_group'] ?? ''; $t = $a['type'] ?? '';
                $v['groups'][$g] = ($v['groups'][$g] ?? 0) + 1;
                $v['group_types'][$g][$t] = ($v['group_types'][$g][$t] ?? 0) + 1;
                $v['types'][$t] = ($v['types'][$t] ?? 0) + 1;
                if ($a['department_id']) {
                    $d = (int) $a['department_id'];
                    $v['dept'][$d] = ($v['dept'][$d] ?? 0) + 1;
                    if ($crit) $v['dept_crit'][$d] = ($v['dept_crit'][$d] ?? 0) + 1;
                } else {
                    $o = $owner ?? '';
                    $v['by_owner_dept'][$o] ??= [0, 0];
                    $v['by_owner_dept'][$o][0]++;
                    if ($crit) $v['by_owner_dept'][$o][1]++;
                }
                if ($via === 'share') {
                    if ($owner !== $u->id) $v['shared']++;
                    continue;
                }

                // Own: hygiene, rotation and health issues.
                $v['own']++;
                if ($a['scope'] == 'team') $v['team']++;
                if (in_array($a['twofa'], ['yes', 'no'])) { $v['tw']++; $v['tw_' . $a['twofa']]++; }
                $hasPw = isset($a['has_password']) && (bool) $a['has_password'];
                if ($a['has_password'] == true) {
                    $v['pw']++;
                    if (isset($v['strength'][$a['strength']]) && in_array($a['strength'], [1, 2, 3, 4], true)) $v['strength'][$a['strength']]++;
                    if ($a['strength'] >= $min) $v['pw_policy']++;
                }
                if ($s = $this->healthRotation($a, $pol)) $v['rot'][$s]++;
                if ($hasPw && ($a['secret_hash'] ?? null)) $hashN[$a['secret_hash']] = ($hashN[$a['secret_hash']] ?? 0) + 1;
                // Every issue but "Shared too widely", which needs share counts: read below for
                // the own credentials only (healthKindsOfRow() with no shares never raises it
                // unless the limit is 0, so it is decided below for every own credential).
                foreach ($this->healthKindsOfRow($a, $pol, 0, 0, 0) as [$t, $sev]) {
                    if ($t === 1) $reuse[] = [$id, $a['secret_hash'], $sev];   // counted once every hash is known
                    elseif ($t !== 4) $count($id, $t, $sev);
                }
                $ownCrit[$id] = $crit;
            }
        };
        $cols = ['id', 'owner_id', 'scope', 'vault', 'branch_id', 'department_id', 'type', 'category_group', 'risk', 'twofa',
            'has_password', 'strength', 'rotation_days', 'password_changed_at', 'updated_at', 'secret_hash'];
        $chunk = [];
        foreach ($this->visibleQuery($u)->select($cols)->toBase()->cursor() as $row) {
            $chunk[] = (array) $row;
            if (count($chunk) === self::DASHBOARD_CHUNK) { $take($chunk); $chunk = []; }
        }
        if ($chunk) $take($chunk);
        foreach ($reuse as [$id, $hash, $sev]) if ($hashN[$hash] > 1) $count($id, 1, $sev);

        // "Shared too widely": live / Full Access shares and exposure of the own credentials.
        [$sh, $ex] = $ownCrit ? $this->healthShareCounts($this->fetchTogether($this->healthShareQueries($u, $pol, array_keys($ownCrit)))) : [[], []];
        foreach ($ownCrit as $id => $crit) {
            [$n, $f] = $sh[$id] ?? [0, 0];
            if (($sev = $this->healthSharedKind($crit, $pol, $n, $f, $ex[$id] ?? 0)) !== null) $count($id, 4, $sev);
        }
        $v['risky'] = count($risky);

        return $v;
    }

    /** The dashboard's Recycle Bin counts: how many, how many I removed, how many go for good within 7 days. */
    /**
     * The bin's counts as plain rows: n, by_me, soon (purged within 7 days). $detail (Policy
     * insights): also 'critical' and 'next', the next three purges in deleted_at order.
     */
    protected function dashboardBin(User $u, array $pol, bool $detail = false): array
    {
        $q = $this->binQuery($u)->toBase()->select($detail ? ['id', 'code', 'name', 'risk', 'deleted_at', 'deleted_by'] : ['deleted_at', 'deleted_by'])
            ->selectRaw(self::BIN_BRANCH_SQL . ' as bin_branch');
        $rows = ($detail ? $q->orderBy('deleted_at') : $q)->get();
        $by = now()->addDays(7);
        $limit = $by->getTimestamp() + (int) $by->format('u') / 1e6;
        $zone = $this->appZone();
        $fast = $zone['fixed'] && $this->fixedOffset($by);
        $out = ['n' => 0, 'by_me' => 0, 'soon' => 0] + ($detail ? ['critical' => 0, 'next' => []] : []);
        foreach ($rows as $b) {
            $out['n']++;
            if ($b->deleted_by == $u->id) $out['by_me']++;
            $days = Policy::binDays($pol, $b->bin_branch);
            // deleted_at + days <= now + 7 days, as the datetime cast and addDays() read it.
            if ($fast && is_string($b->deleted_at) && preg_match('/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/', $b->deleted_at, $m)) {
                $ts = gmmktime((int) $m[4], (int) $m[5], (int) $m[6], (int) $m[2], (int) $m[3], (int) $m[1]) - $zone['offset'];
                $soon = $ts + $days * 86400 <= $limit;
            } else {
                $soon = Credential::castDate($b->deleted_at)->addDays($days)->lte($by);
            }
            if ($soon) $out['soon']++;
            if (!$detail) continue;
            if ($b->risk == 'critical') $out['critical']++;
            if (count($out['next']) < 3) $out['next'][] = ['id' => $b->id, 'code' => $b->code, 'name' => $b->name,
                'purges_at' => Credential::castDate($b->deleted_at)->addDays($days)->toIso8601String()];
        }

        return $out;
    }

    protected function departmentsOfUsers(array $ids): array
    {
        if (!$ids) return [];
        $out = User::whereIn('id', $ids)->whereNotNull('department_id')->pluck('department_id', 'id')->map(fn ($d) => (int) $d)->all();
        Employee::whereIn('user_id', array_diff($ids, array_keys($out)))->whereNotNull('department_id')->get(['user_id', 'department_id'])
            ->each(function ($e) use (&$out) { $out[$e->user_id] ??= (int) $e->department_id; });

        return $out;
    }

    protected function credentialRules(bool $creating): array
    {
        return [
            'type'                 => [$creating ? 'required' : 'sometimes', 'string', Rule::in(array_keys(Credential::TYPES))],
            'name'                 => [$creating ? 'required' : 'sometimes', 'string', 'min:2', 'max:150'],
            'scope'                => ['sometimes', Rule::in(Credential::SCOPES)],
            'department_id'        => ['nullable', 'integer', 'min:1'],
            'risk'                 => ['sometimes', 'nullable', Rule::in(Credential::RISKS)],
            'rotation_days'        => ['sometimes', 'nullable', 'integer', Rule::in(Credential::ROTATIONS)],
            'twofa'                => ['sometimes', 'boolean'],
            'notes'                => ['sometimes', 'nullable', 'string', 'max:5000'],
            'fields'               => ['sometimes', 'array'],
            'reg_email'            => ['sometimes', 'nullable', 'email:rfc', 'max:191'],
            'reg_phone'            => ['sometimes', 'nullable', 'regex:/^\+?[\d\s()-]{10,16}$/'],
            'recovery_key'         => ['sometimes', 'nullable', 'string', 'min:4', 'max:500'],
            'files'                => ['sometimes', 'array'],
            'files.*'              => ['file', 'max:' . self::FILE_MAX_KB, 'extensions:' . self::FIELD_FILE_TYPES],
            'attachments'          => ['sometimes', 'array', 'max:' . self::MAX_EXTRA_ATTACHMENTS],
            'attachments.*'        => ['file', 'max:' . self::FILE_MAX_KB, 'extensions:' . self::ATTACH_TYPES],
            'remove_attachments'   => ['sometimes', 'array'],
            'remove_attachments.*' => ['string', 'max:40'],
            'lock_admin'           => ['sometimes', 'boolean'],
            'lock_manager'         => ['sometimes', 'boolean'],
            'lock_otp'             => ['sometimes', 'boolean'],
            'lock_admin_user_id'   => ['sometimes', 'nullable', 'integer', 'min:1'],
            'lock_manager_user_id' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'twofa_method'         => ['sometimes', 'nullable', Rule::in(Credential::TWOFA_METHODS)],
            'totp_secret'          => ['sometimes', 'nullable', 'string', 'regex:/^[A-Z2-7]{16,128}$/', 'required_with:totp_code'],
            'totp_code'            => ['sometimes', 'nullable', 'regex:/^\d{6}$/', 'required_with:totp_secret'],
            'twofa_email'          => ['sometimes', 'nullable', 'email:rfc', 'max:191'],
            'email_otp_token'      => ['sometimes', 'nullable', 'string', 'size:40'],
        ];
    }

    protected function normaliseSwitches(Request $request): void
    {
        $yn = fn ($v) => is_string($v) && in_array(strtolower($v), ['yes', 'no'], true) ? strtolower($v) === 'yes' : $v;
        if ($request->has('twofa')) $request->merge(['twofa' => $yn($request->input('twofa'))]);
        $f = $request->input('fields');
        if (is_array($f) && array_key_exists('twofa', $f)) {
            $f['twofa'] = filter_var($yn($f['twofa']), FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            $request->merge(['fields' => $f]);
        }
    }

    protected function persistCredential(Request $request, User $u, ?Credential $c, string $vault)
    {
        $creating = $c === null;
        $critical = $vault === 'critical';
        $this->normaliseSwitches($request);
        // Only the rules of keys the request sends, plus the required ones: a missing key's other
        // rules are 'sometimes' (skipped), nullable or a wildcard over no items, so they never
        // fail. Same errors and validated data; ~1 ms less per row of a 100-row import.
        $sent = $request->all();
        $rules = array_filter($this->credentialRules($creating),
            fn ($r, $k) => array_key_exists(explode('.', $k, 2)[0], $sent) || in_array('required', $r, true), ARRAY_FILTER_USE_BOTH);
        $data = $request->validate($rules, [
            'reg_phone.regex'          => 'Enter a phone number of 10 to 16 digits.',
            'files.*.extensions'       => 'Allowed files: ' . str_replace(',', ', ', self::FIELD_FILE_TYPES) . '.',
            'attachments.*.extensions' => 'Allowed files: ' . str_replace(',', ', ', self::ATTACH_TYPES) . '.',
            'totp_secret.regex'        => 'The setup key is not valid — get a new one and scan it again.',
            'totp_code.regex'          => 'Enter the 6-digit code shown in your authenticator app.',
        ]);

        $type = $creating ? $data['type'] : $c->type;
        if (!$creating && isset($data['type']) && $data['type'] !== $c->type) {
            $this->reject('The type of a credential cannot be changed — add a new one instead.', 'type');
        }
        $def = Credential::typeDef($type);
        $pol = Policy::for($u->client_id);
        $before = $creating ? [] : $this->singleIssues($c, $pol, $u);

        $inputFields = $data['fields'] ?? [];
        $toggle2fa = array_key_exists('twofa', $inputFields) ? $inputFields['twofa'] : null;
        unset($inputFields['twofa']);
        $existing = $creating ? [] : ($c->fields ?? []);
        unset($existing['twofa']);

        $fields = $this->validateTypeFields($def, $inputFields, $existing, $request, $c, $critical);
        foreach (['reg_email' => '_reg_email', 'reg_phone' => '_reg_phone', 'recovery_key' => '_recovery_key'] as $in => $key) {
            if (!array_key_exists($in, $data)) continue;
            if (filled($data[$in])) $fields[$key] = trim($data[$in]); else unset($fields[$key]);
        }

        $name = trim($data['name'] ?? $c->name);
        if ($creating && $this->importBatch && isset($this->importBatch['names'][Str::lower($name)])) {
            $this->reject("There is already a {$def['label']} named “{$name}” in this vault.", 'name');
        }

        $scope  = $data['scope'] ?? ($c->scope ?? 'personal');
        $deptId = $scope === 'team'
            ? $this->teamDepartmentFor($u, array_key_exists('department_id', $data) ? $data['department_id'] : ($c->department_id ?? null), $creating ? null : $c)
            : null;

        if ($critical) {
            $risk = $data['risk'] ?? ($c->risk ?? 'critical');
        } else {
            if (($data['risk'] ?? null) === 'critical') {
                $this->reject('Critical credentials are added in the Critical Vault, where they get approvals and 2-step verification.', 'risk');
            }
            $risk = $data['risk'] ?? ($c->risk ?? ($def['risk'] === 'critical' ? 'high' : $def['risk']));
        }
        $sec  = $def['sec'];
        $secret  = $sec ? ($fields[$sec] ?? null) : null;
        $isPw    = Credential::secretIsPassword($type);
        $changed = $creating || ($sec && array_key_exists($sec, $inputFields) && $secret !== $c->secret);
        $strength = $isPw ? Credential::strengthOf($secret) : 0;

        $rotation = $isPw ? (array_key_exists('rotation_days', $data) ? $data['rotation_days'] : ($creating ? $pol['rotation_default'] : $c->rotation_days)) : null;
        $twofa = match (true) {
            (bool) $def['twofa']              => (array_key_exists('twofa', $data) ? $data['twofa'] : (!$creating && $c->twofa === 'yes')) ? 'yes' : 'no',
            Credential::hasTwofaSwitch($type) => ($toggle2fa ?? $data['twofa'] ?? (!$creating && $c->twofa === 'yes')) ? 'yes' : 'no',
            default                           => 'na',
        };

        $pick = fn (string $k, bool $default) => array_key_exists($k, $data) ? (bool) $data[$k] : $default;
        $lockAdmin   = $critical && $pick('lock_admin', $creating ? true : $c->lock_admin);
        $lockManager = $critical && $pick('lock_manager', $creating ? true : $c->lock_manager);
        $lockOtp     = $critical && (Credential::hasTwofaSwitch($type)
            ? $twofa === 'yes'
            : $pick('lock_otp', $creating ? true : $c->lock_otp));
        if ($critical && !Credential::hasTwofaSwitch($type)) $twofa = $lockOtp ? 'yes' : 'na';
        if ($critical && !$lockAdmin && !$lockManager && !$lockOtp) {
            $this->reject('Turn on at least one protection step for a critical credential.', 'lock_admin');
        }
        $adminUserId = null;
        $managerUserId = null;

        [$method, $newSecret, $email, $emailToken] = $lockOtp ? $this->twoStepLink($data, $u, $c) : [null, null, null, null];

        $idSpec   = $def['id'] ? collect($def['fields'])->firstWhere('key', $def['id']) : null;
        $idValue  = $def['id'] ? ($fields[$def['id']] ?? null) : null;
        $username = $idValue === null ? null : (!empty($idSpec['secret']) ? '•••• ' . mb_substr((string) $idValue, -4) : $idValue);
        $url      = collect(['url', 'endpoint', 'host', 'domain'])->map(fn ($k) => $fields[$k] ?? null)->first(fn ($v) => filled($v));

        $stored = [];
        // An import row is queued (queueImportRow) and written with the batch: no transaction,
        // savepoint or insert of its own (3 round trips a row before: 100 rows ~9 s on dev).
        $queued = $creating && isset($this->importBatch['rows']);
        $work = function () use (
            $request, $u, $c, $creating, $data, $type, $def, $pol, $fields, $name, $scope, $deptId, $risk, $secret, $strength, $isPw,
            $changed, $rotation, $twofa, $lockAdmin, $lockManager, $lockOtp, $adminUserId, $managerUserId, $username, $url, $before,
            $newSecret, $method, $email, $emailToken, $vault, $queued, &$stored
        ) {
            if ($creating) {
                $c = new Credential([
                    'client_id' => $u->client_id, 'branch_id' => $u->branch_id, 'owner_id' => $u->id, 'created_by' => $u->id,
                    'code' => $this->importBatch
                        ? sprintf('%s-%04d', $this->importBatch['prefix'], $this->importBatch['next'])
                        : $this->nextCode('credvault_credentials', Credential::VAULT_PREFIX[$vault], $u->client_id, $u->branch_id),
                    'vault' => $vault, 'type' => $type,
                ]);
            }
            if ($emailToken && !EmailOtp::consumeSetup($u, $emailToken, $email)) {
                $this->reject('The email code has expired. Send a new code and verify it again.', 'email_otp_code');
            }
            $dirtyBefore = $creating ? [] : ['name' => $c->name, 'risk' => $c->risk, 'scope' => $c->scope, 'rotation_days' => $c->rotation_days, 'twofa' => $c->twofa];

            $c->fill([
                'category_group' => $def['group'], 'name' => $name, 'scope' => $scope, 'department_id' => $deptId,
                'url' => $url ? Str::limit($url, 500, '') : null, 'username' => $username ? Str::limit($username, 191, '') : null,
                'secret' => $secret, 'secret_hash' => Credential::hashSecret($secret), 'fields' => $fields,
                'risk' => $risk, 'strength' => $strength, 'has_password' => $isPw && filled($secret), 'twofa' => $twofa,
                'rotation_days' => $rotation, 'lock_admin' => $lockAdmin, 'lock_manager' => $lockManager, 'lock_otp' => $lockOtp,
                'lock_admin_user_id' => $adminUserId, 'lock_manager_user_id' => $managerUserId, 'updated_by' => $u->id,
            ]);
            if (array_key_exists('notes', $data)) $c->notes = filled($data['notes']) ? trim($data['notes']) : null;
            if ($changed && filled($secret)) $c->password_changed_at = now();

            $relinked = $newSecret || $emailToken;
            $c->twofa_method = $method;
            if ($newSecret) {
                $c->forceFill(['totp_secret' => $newSecret, 'totp_linked_at' => now(), 'twofa_linked_at' => now()]);
            } elseif ($method !== 'google') {
                $c->forceFill(['totp_secret' => null, 'totp_linked_at' => null]);
            }
            if ($emailToken) {
                $c->forceFill(['twofa_email' => $email, 'twofa_linked_at' => now()]);
            } elseif ($method !== 'email') {
                $c->twofa_email = null;
            }
            if (!$method) $c->twofa_linked_at = null;
            // A new credential sent without files has no attachments: set that before the
            // insert instead of a second write after it (with files, they need the new id).
            // An edit without files keeps its list (less any removed) in the same update;
            // it was written again after the save even when nothing changed.
            $noFiles = !$request->allFiles();
            if ($noFiles && $creating) $c->attachments = [];
            elseif ($noFiles && !empty($data['remove_attachments'])) {
                $c->attachments = $this->syncAttachments($request, $c, $def, $data['remove_attachments'], $stored);
            }
            if ($queued && $noFiles) $this->queueImportRow($c);
            else $c->save();

            if (!$noFiles) {
                $c->attachments = $this->syncAttachments($request, $c, $def, $data['remove_attachments'] ?? [], $stored);
                $c->saveQuietly();
            }

            if ($creating) {
                if (!$this->importing) $this->audit($u, 'create', $c, "{$def['label']} credential added");
            } else {
                $what = array_keys(array_diff_assoc(array_map('strval', $dirtyBefore), array_map('strval', [
                    'name' => $c->name, 'risk' => $c->risk, 'scope' => $c->scope, 'rotation_days' => $c->rotation_days, 'twofa' => $c->twofa,
                ])));
                if (array_key_exists('fields', $data)) $what[] = 'details';
                if ($changed) $what[] = 'secret';
                $this->audit($u, 'edit', $c, 'Updated' . ($what ? ': ' . implode(', ', array_unique($what)) : ''), ['changed' => array_values(array_unique($what))]);
            }
            if ($relinked) {
                $this->audit($u, 'totp_linked', $c, $method === 'email'
                    ? 'Email 2-step linked · ' . Credential::maskEmail($email)
                    : 'Authenticator app linked', ['method' => $method]);
            }

            $resolved = [];
            $open = $creating ? [] : $this->singleIssues($c, $pol, $u);
            foreach ($before as $issue) {
                if (in_array($issue['type'], array_column($open, 'type'), true)) continue;
                $resolved[] = $issue;
                $this->audit($u, 'health_fixed', $c, $issue['issue'] . ' — resolved',
                    ['type' => $issue['type'], 'severity' => $issue['severity'], 'issue' => $issue['issue'], 'detail' => $issue['detail']], 'Password Health');
            }

            return [$c, $resolved, $open];
        };
        $listKeyBefore = $creating ? null : $this->listKey($c);
        $result = $queued
            ? $work()
            : $this->inTransaction($creating ? 'save the credential' : 'update the credential', $work, $stored);

        [$c, $resolved, $open] = $result;
        if ($creating && $this->importBatch) {
            return response()->json(['status' => true, 'data' => ['id' => $c->id, 'code' => $c->code]], 201);
        }
        // ?light=1 (sent by the credential form): the caller reloads its list right after, and only
        // reads code / name / health — so skip re-reading the row and rebuilding the full detail view
        // (≈11–18 queries). Without it the response is the full detail, as before.
        if ($request->boolean('light')) {
            $body = ['id' => $c->id, 'code' => $c->code, 'critical_code' => $c->criticalCode(), 'vault' => $c->vault, 'type' => $c->type,
                'name' => $c->name, 'scope' => $c->scope, 'risk' => $c->risk, 'updated_at' => $c->updated_at?->toIso8601String()];
        } else {
            $fresh = $c->fresh(['owner:id,name', 'department:id,name']);
            $acc   = $fresh->owner_id === $u->id
                ? [self::RANK_FULL, 'owner']
                : ($this->accessMap(collect([$fresh]), $u)[$fresh->id] ?? [self::RANK_FULL, 'admin']);
            $body  = $this->detail($fresh, $u, $acc);
        }
        if (!$creating) {
            $body['health'] = [
                'resolved'   => array_map(fn ($i) => collect($i)->only(['type', 'severity', 'issue'])->all(), $resolved),
                'still_open' => array_map(fn ($i) => collect($i)->only(['type', 'severity', 'issue'])->all(), $open),
            ];
        }

        return response()->json([
            'status'  => true,
            'message' => $creating
                ? "“{$c->name}” saved to " . ($critical ? 'Critical Vault' : ($scope === 'team' ? 'Team Vault' : 'My Vault')) . " as {$c->code}."
                : ($resolved ? count($resolved) . ' health ' . Str::plural('issue', count($resolved)) . ' resolved' : 'Credential updated.'),
            'data'    => $body,
        ] + (($list = $this->listAlong($request, $u, $creating
            ? ['credential' => $c, 'add' => ['all' => 1, 'mine' => 1]]
            : ($listKeyBefore === $this->listKey($c) ? ['credential' => $c, 'add' => []] : null)
        )) ? ['list' => $list] : []), $creating ? 201 : 200);
    }

    /** What decides which list tabs (and badge counts) a credential is in. */
    private function listKey(Credential $c): string
    {
        return json_encode([$c->vault, $c->risk, $c->type, $c->category_group, $c->scope, (int) $c->department_id, (int) $c->owner_id]);
    }

    /**
     * The badge counts after a write, from the counts the page already shows (`_list_tabs`),
     * so the list sent back does not count the whole view again (~170 ms for a user with
     * 400k credentials on dev). $change: ['credential' => the written row, 'add' => per-tab
     * change]: a new credential is the writer's own, so it adds one to All and Mine only;
     * an edit that keeps the vault, risk, type, group, scope, team and owner changes no tab.
     * Null (count as before) when the page sent no counts, when the list is searched or
     * filtered by team / member, or when the change is not one of those.
     */
    private function knownTabsAfter(Request $request, array $list, ?array $change): ?array
    {
        if (!$change) return null;
        $tabs = $request->input('_list_tabs');
        if (is_string($tabs)) $tabs = json_decode($tabs, true);
        if (!is_array($tabs)) return null;
        foreach (['q', 'department_id', 'member_id', 'member_employee_id'] as $k) {
            if (filled($list[$k] ?? null)) return null;
        }
        $out = [];
        foreach (['all', 'mine', 'team', 'shared', 'others', 'sharedby'] as $k) {
            if (!isset($tabs[$k]) || !is_numeric($tabs[$k])) return null;
            $out[$k] = (int) $tabs[$k];
        }

        $c = $change['credential'] ?? null;
        $inList = $c && $c->vault === (($list['vault'] ?? 'normal') === 'critical' ? 'critical' : 'normal')
            && (!filled($list['risk'] ?? null) || $list['risk'] === $c->risk)
            && (!filled($list['type'] ?? null) || $list['type'] === $c->type)
            && (!filled($list['group'] ?? null) || $list['group'] === $c->category_group);
        if ($inList) {
            foreach ($change['add'] as $k => $n) $out[$k] += $n;
        }
        foreach ($change['add_always'] ?? [] as $k => $n) $out[$k] += $n;
        foreach ($out as $n) if ($n < 0) return null;

        return $out;
    }

    /**
     * The list page the caller shows, read after a write in the same request, so the page
     * does not reload it with a second request. `_list` holds that page's list query
     * (vault: normal|critical, plus tab, q, page, per_page, with_counts, …). Read by a new
     * controller instance (nothing this request remembered about the changed credential
     * carries over): the same answer as GET {vault}-vault/credentials. Null when not asked
     * for or when the list cannot be read (the page then reloads as before).
     */
    protected function listAlong(Request $request, User $u, ?array $change = null): ?array
    {
        $l = $request->input('_list');
        if (is_string($l)) $l = json_decode($l, true);
        if (!is_array($l)) return null;

        $known = $this->knownTabsAfter($request, $l, $change);
        $critical = ($l['vault'] ?? 'normal') === 'critical';
        unset($l['vault']);
        $query = array_filter($l, fn ($v) => is_scalar($v) && $v !== '');
        $sub = Request::create('/api/credvault/' . ($critical ? 'critical' : 'normal') . '-vault/credentials', 'GET', $query);
        $sub->setUserResolver(fn () => $u);
        // Set on the request object only (a client cannot send it): listCredentials() then reads
        // the page rows alone and answers with these counts.
        if ($known) $sub->attributes->set('cv_known_tabs', $known);
        try {
            $ctl = $this->childController($critical ? CriticalVault\CriticalVaultController::class : NormalVault\NormalVaultController::class);
            $res = $ctl->index($sub);
            return $res->getStatusCode() === 200 ? $res->getData(true) : null;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * The credential's detail after an unlock-flow action (request, forward, cancel,
     * verify), when the caller asks for it (with_detail=1): the dialog redraws from it
     * instead of reading the credential again with a second request. Read by a new
     * controller instance, so it is the same answer as GET credentials/{id} right after
     * the action. Null when not asked for or not readable (the dialog then reloads).
     */
    /** What a read sent back with a write may reuse: the expired-unlock sweep (it ran a moment
     *  ago in this request) and the viewer's org context (employee row, reporting tree, heads,
     *  manager, admins, team members, the users they oversee). A credential write or an
     *  access-request step changes none of these. Nothing about credentials or shares. */
    private const CHILD_MEMO = ['swept:', 'emp:', 'tree:', 'heads:', 'mgr:', 'members:', 'levels:', 'admins:', 'badmins:',
        'clientusers:', 'branchusers:', 'deptusers:', 'overseen:', 'teamdept:', 'module:'];

    /**
     * The context a write warms in its first round trip: $parts, or, when it sends the list
     * page back (`_list`), every part, so the list read after it (listAlong) finds the org
     * context in the memo instead of reading it in a round trip of its own.
     */
    protected function writeWarm(Request $request, array $parts): bool|array
    {
        return $request->has('_list') ? true : $parts;
    }

    /**
     * A new controller for a read sent back with a write (listAlong / detailAlong). It starts
     * with nothing this request remembered about credentials, so it reads them as a separate
     * GET would; the org context in CHILD_MEMO is handed over instead of read again (each
     * child read it again: one to three extra round trips per answer).
     */
    protected function childController(string $class): self
    {
        $ctl = app($class);
        foreach ($this->memo as $k => $v) {
            foreach (self::CHILD_MEMO as $p) {
                if (str_starts_with($k, $p)) { $ctl->memo[$k] = $v; break; }
            }
        }

        return $ctl;
    }

    protected function detailAlong(Request $request, User $u, ?int $credentialId): ?array
    {
        if (!$credentialId || !$request->boolean('with_detail')) return null;
        $sub = Request::create("/api/credvault/credentials/{$credentialId}", 'GET');
        $sub->setUserResolver(fn () => $u);
        try {
            $res = $this->childController(self::class)->show($sub, $credentialId);
            return $res->getStatusCode() === 200 ? ($res->getData(true)['data'] ?? null) : null;
        } catch (\Throwable) {
            return null;
        }
    }

    protected function twoStepLink(array $data, User $u, ?Credential $c): array
    {
        $method = $data['twofa_method'] ?? (!empty($data['totp_secret']) ? 'google' : $c?->twofa_method);
        if (!$method) $this->reject('Choose how the 2-step code is received: Google Authenticator or email.', 'twofa_method');
        $kept = $c && $c->twofa_method === $method && $c->twoStepLinked();

        if ($method === 'google') {
            if ($secret = $data['totp_secret'] ?? null) {
                if (!Totp::verify($secret, (string) $data['totp_code'])) {
                    $this->reject('That code is incorrect or expired. Check your app and try again.', 'totp_code');
                }
                return ['google', $secret, null, null];
            }
            if (!$kept) $this->reject('Scan the QR code and verify a code to link your authenticator app, or turn 2-step off.', 'totp_code');

            return ['google', null, null, null];
        }

        $email = filled($data['twofa_email'] ?? null) ? Str::lower(trim($data['twofa_email'])) : $c?->twofa_email;
        if (!$email) $this->reject('Enter the email address the 2-step codes go to.', 'twofa_email');
        if ($token = $data['email_otp_token'] ?? null) {
            if (!EmailOtp::setupVerified($u, $token, $email)) {
                $this->reject('Verify the code sent to ' . Credential::maskEmail($email) . ' first — or send a new one.', 'email_otp_code');
            }
            return ['email', null, $email, $token];
        }
        if (!$kept || $email !== $c->twofa_email) {
            $this->reject('Send a code to ' . Credential::maskEmail($email) . ' and verify it to link email 2-step, or turn 2-step off.', 'email_otp_code');
        }

        return ['email', null, $email, null];
    }

    protected function validateTypeFields(array $def, array $input, array $existing, Request $request, ?Credential $c, bool $critical = false): array
    {
        $errors = [];
        $known  = array_column($def['fields'], 'key');
        foreach (array_keys($input) as $k) {
            if (!in_array($k, $known, true)) $errors["fields.{$k}"][] = "“{$k}” is not a field of a {$def['label']} credential.";
        }

        $merged = $existing;
        foreach ($def['fields'] as $f) {
            $k = $f['key'];
            if ($f['kind'] === 'file') {
                $has = $request->hasFile("files.{$k}") || collect($c?->attachments ?? [])->contains('key', $k);
                $removing = in_array($k, (array) $request->input('remove_attachments', []), true) && !$request->hasFile("files.{$k}");
                if ($f['required'] && (!$has || $removing) && !$this->importing) $errors["files.{$k}"][] = "Upload the {$f['label']}.";
                continue;
            }

            if (array_key_exists($k, $input)) {
                $v = $input[$k];
                if (is_string($v)) $v = trim($v);
                if ($v === '' || $v === null) unset($merged[$k]); else $merged[$k] = $v;
            }
            $v = $merged[$k] ?? null;
            if ($v === null) {
                if ($f['required']) $errors["fields.{$k}"][] = ($f['kind'] === 'select' ? 'Select' : 'Enter') . " the {$f['label']}.";
                continue;
            }
            if (!is_scalar($v)) { $errors["fields.{$k}"][] = "{$f['label']} must be text."; continue; }

            [$msg, $norm] = $this->checkField($def['key'], $f, (string) $v, $critical);
            if ($msg) $errors["fields.{$k}"][] = $msg; else $merged[$k] = $norm;
        }

        if ($errors) throw ValidationException::withMessages($errors);

        return $merged;
    }

    protected function checkField(string $type, array $f, string $v, bool $critical = false): array
    {
        $label = $f['label'];
        $max   = $f['max'] ?? (in_array($f['kind'], ['secret', 'textarea'], true) || $f['secret'] ? 10000 : 500);
        if (mb_strlen($v) > $max) return ["{$label} can be at most {$max} characters.", $v];

        $err = match ($f['kind']) {
            'url'    => preg_match('~^([a-z][a-z0-9+.-]*://)?((([\w-]+\.)+[a-z]{2,})|(\d{1,3}(\.\d{1,3}){3})|localhost)(:\d+)?([/?#]\S*)?$~i', $v)
                            ? null : "Enter a valid web address for {$label}.",
            'email'  => filter_var($v, FILTER_VALIDATE_EMAIL) ? null : "Enter a valid email for {$label}.",
            'number' => ctype_digit($v) && strlen($v) <= 9 ? null : "{$label} must be a whole number.",
            'date'   => ($d = \DateTime::createFromFormat('Y-m-d', $v)) && $d->format('Y-m-d') === $v ? null : "{$label} must be a date (YYYY-MM-DD).",
            'select' => in_array($v, $f['options'] ?? [], true) ? null : "Pick a {$label} from the list.",
            'tel'    => preg_match('/^\+?[\d\s()-]{10,16}$/', $v) ? null : "Enter a phone number of 10 to 16 digits.",
            default  => null,
        };
        if ($err) return [$err, $v];

        switch ($f['key']) {
            case 'cardno':
                $digits = preg_replace('/[\s-]/', '', $v);
                if (!preg_match('/^\d{12,19}$/', $digits) || !$this->luhn($digits)) return ['Enter a valid card number.', $v];
                return [null, $digits];
            case 'exp':
                if (!preg_match('/^(0[1-9]|1[0-2])\/(\d{2})$/', $v, $m)) return ['Enter the expiry as MM/YY.', $v];
                if (Carbon::createFromDate(2000 + (int) $m[2], (int) $m[1], 1)->endOfMonth()->isPast()) return ['This card has expired.', $v];
                return [null, $v];
            case 'cvv':
                return preg_match('/^\d{3,4}$/', $v) ? [null, $v] : ['CVV is 3 or 4 digits.', $v];
            case 'pin':
                return preg_match('/^\d{4,6}$/', $v) ? [null, $v] : ['PIN is 4 to 6 digits.', $v];
            case 'ifsc':
                $up = strtoupper($v);
                return preg_match('/^[A-Z]{4}0[A-Z0-9]{6}$/', $up) ? [null, $up] : ['Enter a valid IFSC (e.g. ICIC0001234).', $v];
            case 'port':
                return ((int) $v >= 1 && (int) $v <= 65535) ? [null, $v] : ['Port must be between 1 and 65535.', $v];
            case 'seed':
                if ($type === 'totp') {
                    if (!$critical) return [null, $v];
                    $b32 = strtoupper(preg_replace('/\s+/', '', $v));
                    return preg_match('/^[A-Z2-7]{16,128}=*$/', $b32) ? [null, $b32] : ['Enter the base32 setup key from the QR setup.', $v];
                }
                $words = preg_split('/\s+/', trim($v));
                return count($words) >= 12 && count($words) <= 24 ? [null, implode(' ', $words)] : ['A seed phrase has 12 to 24 words.', $v];
            case 'number':
                return [null, in_array($type, ['passport', 'driver', 'govid'], true) ? strtoupper($v) : $v];
        }

        return [null, $v];
    }

    protected function luhn(string $digits): bool
    {
        $sum = 0;
        foreach (array_reverse(str_split($digits)) as $i => $d) {
            $n = (int) $d * ($i % 2 ? 2 : 1);
            $sum += $n > 9 ? $n - 9 : $n;
        }
        return $sum % 10 === 0;
    }

    protected function syncAttachments(Request $request, Credential $c, array $def, array $remove, array &$stored): array
    {
        $list = collect($c->attachments ?? []);
        $dir  = "credvault/{$c->client_id}/{$c->id}";

        $gone = $list->filter(fn ($a) => in_array($a['key'], $remove, true));
        foreach ($request->file('files', []) as $key => $file) {
            if (!collect($def['fields'])->contains(fn ($f) => $f['key'] === $key && $f['kind'] === 'file')) {
                throw ValidationException::withMessages(["files.{$key}" => ["“{$key}” is not a file field of this credential."]]);
            }
            $gone = $gone->merge($list->where('key', $key));
        }
        $list = $list->reject(fn ($a) => $gone->pluck('key')->contains($a['key']));

        $add = function ($file, string $key) use (&$list, $dir, &$stored) {
            $path = $file->store($dir, 'local');
            $stored[] = $path;
            $list->push(['key' => $key, 'name' => Str::limit($file->getClientOriginalName(), 150, ''), 'size' => $file->getSize(),
                'mime' => $file->getMimeType(), 'path' => $path, 'at' => now()->toIso8601String()]);
        };
        foreach ($request->file('files', []) as $key => $file) $add($file, $key);
        foreach ($request->file('attachments', []) as $file) $add($file, 'att-' . Str::lower(Str::random(8)));

        $extras = $list->filter(fn ($a) => str_starts_with($a['key'], 'att-'))->count();
        if ($extras > self::MAX_EXTRA_ATTACHMENTS) {
            throw ValidationException::withMessages(['attachments' => ['A credential can hold at most ' . self::MAX_EXTRA_ATTACHMENTS . ' attachments.']]);
        }

        $paths = $gone->pluck('path')->all();
        DB::afterCommit(fn () => Storage::disk('local')->delete($paths));

        return $list->values()->all();
    }

    protected function decide(User $u, int $id, bool $approve, ?string $note)
    {
        $r = $this->inTransaction($approve ? 'approve the request' : 'reject the request', function () use ($u, $id, $approve, $note) {
            $r = $this->findRequest($u, $id, true);
            if ($r->status !== 'pending') $this->reject('This request is no longer waiting for approval.', null, 409);

            $stage = $r->currentStage();
            if ($r->requester_id === $u->id) $this->reject('You cannot decide your own request.', null, 403);
            if ($stage === 'admin') {
                if (!$this->canApproveAdmin($u, $r)) {
                    $this->reject('This request is waiting for ' . ($r->adminUser?->name ?? 'the Branch Admin') . '.', null, 403);
                }
            } elseif ($stage === 'manager') {
                if ($r->manager_status !== 'pending') $this->reject('This request has not been forwarded to the reporting manager yet.', null, 409);
                if ($r->manager_user_id !== $u->id) $this->reject('This request is waiting for ' . ($r->managerUser?->name ?? 'the reporting manager') . '.', null, 403);
            } else {
                $this->reject('This request has no approval waiting.', null, 409);
            }

            $both = $approve && $stage === 'admin' && $r->manager_required
                && (int) $r->manager_user_id === (int) $u->id && $r->manager_status !== 'approved';

            $role = $both ? 'Vault Admin & Manager' : ($stage === 'admin' ? 'Vault Admin' : 'Manager');
            $r->fill([
                "{$stage}_status"     => $approve ? 'approved' : 'rejected',
                "{$stage}_decided_by" => $u->id,
                "{$stage}_decided_at" => now(),
                "{$stage}_note"       => $note,
            ]);
            if ($both) {
                $r->fill([
                    'manager_status'     => 'approved',
                    'manager_decided_by' => $u->id,
                    'manager_decided_at' => now(),
                    'manager_note'       => $note,
                ]);
            }

            $extra = ['request_id' => $r->id, 'credential_id' => $r->credential_id, 'url' => '/credentials-vault/critical-vault'];
            if (!$approve) {
                $r->status = 'rejected';
                $this->audit($u, 'reject', $r->credential, "{$role} {$u->name} rejected {$r->code} — {$note}", ['request_id' => $r->id], 'Access Requests');
                $this->notify([$r->requester_id], 'access_rejected', 'Access request rejected',
                    "{$role} {$u->name} rejected your request to unlock “{$r->credential?->name}”: {$note}", $extra);
            } else {
                $this->audit($u, 'approve', $r->credential, "{$role} {$u->name} approved {$r->code}", ['request_id' => $r->id], 'Access Requests');
                $next = $r->currentStage();
                if ($next === null)       $this->unlock($r, $u);
                elseif ($next === 'otp')  $r->status = 'approved';

                if ($next === 'manager') {
                    $this->notify([$r->requester_id], 'access_approved', 'Vault Admin approved',
                        "The Vault Admin approved your request to unlock “{$r->credential?->name}”. Forward it to your reporting manager to continue.", $extra);
                } else {
                    $this->notify([$r->requester_id], 'access_approved', 'Access approved',
                        $next === 'otp'
                            ? "Your request to unlock “{$r->credential?->name}” is approved. Enter your authenticator code to open it."
                            : "“{$r->credential?->name}” is unlocked for {$r->duration_minutes} min.", $extra);
                }
            }
            $r->save();

            return $r;
        });

        return response()->json([
            'status'  => true,
            'message' => $approve ? 'Approved.' : 'Rejected.',
            'data'    => $this->requestRow($this->freshRequest($r), $u),
        ], 200);
    }

    protected function unlock(AccessRequest $r, User $actor): void
    {
        $r->fill(['status' => 'unlocked', 'unlocked_at' => now(), 'expires_at' => now()->addMinutes($r->duration_minutes)])->save();
        $this->audit($actor, 'unlock', $r->credential, "Unlocked for {$r->duration_minutes} min after all checks passed",
            ['request_id' => $r->id, 'requester_id' => $r->requester_id], 'Critical Vault');
    }

    protected function sweepUnlocks(int $clientId): void
    {
        if (isset($this->memo["swept:{$clientId}"])) return;
        $this->memo["swept:{$clientId}"] = true;

        $expired = AccessRequest::where('client_id', $clientId)->where('status', 'unlocked')->where('expires_at', '<=', now())
            ->with('credential:id,client_id,code,name,risk')->get();
        foreach ($expired as $r) {
            $r->update(['status' => 'locked', 'locked_at' => $r->expires_at, 'locked_reason' => 'expired']);
            $this->writeAudit($clientId, $r->requester_id, null, 'lock', $r->credential, 'Unlock window ended — locked again', ['request_id' => $r->id], 'Critical Vault');
        }
    }

    protected function assertUnlocked(Credential $c, User $u): void
    {
        if (!$c->isProtected()) return;
        if ($this->opensDirectly($u, $c)) return;
        if ($this->unlockedFor($c, $u)) return;

        abort(response()->json([
            'status'  => false,
            'code'    => 'locked',
            'message' => 'This credential is locked. Request access and complete every unlock step first.',
        ], 423));
    }

    protected function unlockedFor(Credential $c, User $u): ?AccessRequest
    {
        return AccessRequest::where('credential_id', $c->id)->where('requester_id', $u->id)
            ->where('status', 'unlocked')->where('expires_at', '>', now())->first();
    }

    /** The four approver / decider relations of an access request, by foreign key. */
    protected const REQUEST_PEOPLE = [
        'adminUser' => 'admin_user_id', 'managerUser' => 'manager_user_id',
        'adminDecider' => 'admin_decided_by', 'managerDecider' => 'manager_decided_by',
    ];

    /** REQUEST_RELATIONS without the four people (loadRequestPeople() fills those). */
    protected function requestRelationsWithoutPeople(): array
    {
        return array_values(array_filter(self::REQUEST_RELATIONS,
            fn ($r) => !in_array(strstr($r, ':', true) ?: $r, array_keys(self::REQUEST_PEOPLE), true)));
    }

    /**
     * The approver and decider of each request in ONE read of users (were four eager
     * loads of the same columns), set on each request exactly as the eager loads did.
     */
    protected function loadRequestPeople(iterable $requests): void
    {
        $ids = [];
        foreach ($requests as $r) {
            foreach (self::REQUEST_PEOPLE as $fk) if ($r->{$fk}) $ids[(int) $r->{$fk}] = true;
        }
        $users = $ids ? User::whereIn('id', array_keys($ids))->get(['id', 'name', 'designation'])->keyBy('id') : collect();
        foreach ($requests as $r) {
            foreach (self::REQUEST_PEOPLE as $rel => $fk) $r->setRelation($rel, $r->{$fk} ? $users->get((int) $r->{$fk}) : null);
        }
    }

    /** A request reloaded with REQUEST_RELATIONS: the row, then its relations in one read. */
    protected function freshRequest(AccessRequest $r): ?AccessRequest
    {
        $f = $r->fresh();
        if ($f) $this->loadRequestsTogether([$f]);

        return $f;
    }

    /**
     * A request this request found (findRequest(): every column, REQUEST_RELATIONS loaded)
     * and then wrote with status / time columns only, as the response row — without
     * freshRequest()'s two reads. The model already holds what the database now holds
     * (dates are stored as the same 'Y-m-d H:i:s' strings), and none of the columns
     * written point at a relation. Not for a write that changes an approver or decider
     * (decide()): those relations would be stale.
     */
    protected function writtenRequest(AccessRequest $r): AccessRequest
    {
        return $r;
    }

    /** The column list of a REQUEST_RELATIONS entry ('credential:id,code,…' → [id, code, …]). */
    protected function requestRelationColumns(string $relation): array
    {
        foreach (self::REQUEST_RELATIONS as $r) {
            if (str_starts_with($r, $relation . ':')) return explode(',', substr($r, strlen($relation) + 1));
        }

        return ['*'];
    }

    /**
     * REQUEST_RELATIONS for these requests — credential (with trashed), requester and
     * the four approver / decider people — plus the requesters' user info (requestRow),
     * in ONE round trip. Each relation is set exactly as the eager loads set it (same
     * columns, null for a missing or deleted row). Was 3–4 reads one after another.
     */
    protected function loadRequestsTogether(iterable $requests): void
    {
        $requests = collect($requests);
        if ($requests->isEmpty()) return;
        $ids = fn (string $col) => $requests->pluck($col)->filter()->map(fn ($i) => (int) $i)->unique()->values()->all();
        $people = [];
        foreach (self::REQUEST_PEOPLE as $fk) $people = array_merge($people, $ids($fk));
        $people = array_values(array_unique($people));
        $requesters = $ids('requester_id');

        $q = [];
        if ($c = $ids('credential_id')) $q['creds'] = Credential::withTrashed()->whereIn('id', $c)->select($this->requestRelationColumns('credential'));
        if ($requesters) $q['requesters'] = User::whereIn('id', $requesters)->select($this->requestRelationColumns('requester'));
        if ($people) $q['people'] = User::whereIn('id', $people)->select(['id', 'name', 'designation']);
        $infoMissing = $this->userInfoMissing($requesters);
        foreach ($infoMissing ? $this->userInfoQueries($infoMissing) : [] as $k => $iq) $q["ui.{$k}"] = $iq;
        $r = $q ? $this->fetchTogether($q) : [];

        $creds = $this->hydrateRows(Credential::class, $r['creds'] ?? [])->keyBy('id');
        $reqers = $this->hydrateRows(User::class, $r['requesters'] ?? [])->keyBy('id');
        $users = $this->hydrateRows(User::class, $r['people'] ?? [])->keyBy('id');
        foreach ($requests as $a) {
            $a->setRelation('credential', $a->credential_id ? $creds->get((int) $a->credential_id) : null);
            $a->setRelation('requester', $a->requester_id ? $reqers->get((int) $a->requester_id) : null);
            foreach (self::REQUEST_PEOPLE as $rel => $fk) $a->setRelation($rel, $a->{$fk} ? $users->get((int) $a->{$fk}) : null);
        }
        if ($infoMissing) $this->fillUserInfo($infoMissing, ['users' => $r['ui.users'], 'emps' => $r['ui.emps'], 'deps' => $r['ui.deps']]);
    }

    /** $r->load(REQUEST_RELATIONS), its four people in one read. */
    protected function loadRequestRelations(AccessRequest $r): AccessRequest
    {
        $this->loadRequestsTogether([$r]);

        return $r;
    }

    protected function findRequest(User $u, int $id, bool $lock = false): AccessRequest
    {
        // The row (locked when asked), then all its relations in one read.
        $q = AccessRequest::where('client_id', $u->client_id);
        if ($lock) $q->lockForUpdate();
        $r = $q->find($id) ?? $this->reject('Access request not found.', null, 404);
        $this->loadRequestsTogether([$r]);

        $visible = $this->isAdmin($u) || in_array($u->id, [$r->requester_id, $r->admin_user_id, $r->manager_user_id], true)
            || $this->canApproveAdmin($u, $r);
        if (!$visible) $this->reject('Access request not found.', null, 404);

        return $r;
    }

    /**
     * healthScope() as plain rows instead of models, for Password Health: the same
     * query, prefetch (owner names, my shares, share breakdown, exposure rows, one
     * round trip) and access filter, without building thousands of models. Each row
     * carries _rank (as healthScope() sets it) and _owner (the owner's name).
     */
    protected function healthScopeRows(User $u): array
    {
        $rows = $this->visibleQuery($u)->where(fn ($w) => $w->where('credvault_credentials.owner_id', $u->id)->orWhere('credvault_credentials.scope', 'team'))
            ->select(self::LIGHT_COLUMNS)->toBase()->get()->map(fn ($r) => (array) $r)->all();
        if (!$rows) return [];

        // prefetchSet($u, $creds, ['owner'], true), for rows.
        $ids  = array_column($rows, 'id');
        $dept = $this->teamShareDept($u);
        $ownerIds = array_values(array_unique(array_filter(array_column($rows, 'owner_id'))));
        $q = [
            'shares'    => $this->mySharesQuery($ids, $u, $dept, false),
            'breakdown' => $this->shareBreakdownQuery($ids),
            'exposure'  => $this->whereIds(CredentialShare::query(), 'credential_id', $ids)
                ->select(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']),
        ];
        if ($ownerIds) $q['owners'] = User::whereIn('id', $ownerIds)->select(['id', 'name']);
        $r = $this->fetchTogether($q);
        $this->memo[$this->mySharesKey($ids, $dept, false)] = CredentialShare::hydrate($r['shares']);
        $this->memo['pf.breakdownRows'] = $r['breakdown'];
        $this->memo['pf.exposureRows']  = CredentialShare::hydrate($r['exposure']);
        $owners = array_column($r['owners'] ?? [], 'name', 'id');

        $acc = $this->accessMapRows($rows, $u);
        $out = [];
        foreach ($rows as $a) {
            $via = $acc[$a['id']][1] ?? null;
            if (!in_array($via, ['owner', 'admin', 'branch', 'manager', 'hod', 'team'], true)) continue;
            $a['_rank']  = $acc[$a['id']][0];
            $a['_owner'] = $a['owner_id'] ? ($owners[$a['owner_id']] ?? null) : null;
            $out[] = $a;
        }

        return $out;
    }

    protected function healthScope(User $u): Collection
    {
        // Only the viewer's own credentials and team credentials can pass the filter
        // below (every other way in — a share, oversight, branch critical — is dropped),
        // so the rest is not read at all. A Vault Admin used to load every credential in
        // the company and its access map just to keep their own.
        $all = $this->visibleQuery($u)->where(fn ($w) => $w->where('credvault_credentials.owner_id', $u->id)->orWhere('credvault_credentials.scope', 'team'))
            ->select(self::LIGHT_COLUMNS)->get();
        $this->prefetchSet($u, $all, ['owner'], true);
        $acc = $this->accessMap($all, $u);

        return $all->filter(fn ($c) => in_array($acc[$c->id][1] ?? null, ['owner', 'admin', 'branch', 'manager', 'hod', 'team'], true))
            ->each(fn ($c) => $c->setAttribute('_rank', $acc[$c->id][0]))->values();
    }

    /**
     * $lazyReuse: a "Password reused" issue lists every other credential with the same
     * password. Built for every issue that is n² work (1,000 copies of one password =
     * a million entries) for a list only the page's rows show, so the issue carries a
     * `_reuse` marker instead and withReuse() fills detail / details for the rows a
     * response returns. Counts, tabs, search and sorting never read that list.
     */
    protected function healthIssues(Collection $creds, array $pol, ?User $u = null, bool $lazyReuse = false): array
    {
        // Raw rows (with _rank when set); the owner's name is read from the model only
        // for credentials that have an issue, as before.
        $models = $creds->values()->all();
        $rows = array_map(fn ($c) => $c->getAttributes(), $models);

        return $this->healthIssuesRows($rows, $pol, $u, $lazyReuse, fn ($a, $k) => $models[$k]->owner?->name);
    }

    /**
     * healthIssues() over raw rows. $ownerOf(row, key) names the owner; by default the
     * row's '_owner' (what healthScopeRows() sets).
     */
    protected function healthIssuesRows(array $creds, array $pol, ?User $u = null, bool $lazyReuse = false, ?callable $ownerOf = null): array
    {
        if (!$creds) return [];
        $creds = array_values($creds);
        $ownerOf ??= fn ($a) => $a['_owner'] ?? null;
        $hasPw = fn ($a) => isset($a['has_password']) && (bool) $a['has_password'];

        // Credentials per password, in the same order as before.
        $groups = [];
        foreach ($creds as $a) {
            if ($hasPw($a) && ($a['secret_hash'] ?? null)) $groups[$a['secret_hash']][] = ['id' => $a['id'] ?? null, 'code' => $a['code'] ?? null, 'name' => $a['name'] ?? null];
        }
        $this->memo['pf.reuseGroups'] = $groups;
        $shares = $this->shareBreakdown(array_column($creds, 'id'));
        $exposure = $this->exposureRows($creds);

        $out = [];
        foreach ($creds as $k => $a) {
            $id     = $a['id'] ?? null;
            $hash   = $hasPw($a) && ($a['secret_hash'] ?? null) ? $a['secret_hash'] : null;
            $reused = $hash !== null && count($groups[$hash]) > 1;
            // Lazy: a one-entry stand-in so issuesOfRow() raises the issue; its text is replaced below.
            $others = !$reused ? [] : ($lazyReuse ? [['id' => 0, 'code' => '', 'name' => '']] : $this->reuseOthers($hash, $id));
            $card   = null;
            foreach ($this->issuesOfRow($a, $pol, $others, $shares[$id] ?? [], $exposure[$id] ?? 0) as $i) {
                if ($lazyReuse && $i['type'] === 'reused') {
                    $i['detail'] = null;
                    $i['details'] = null;
                    $i['_reuse'] = [$hash, $id];
                }
                $out[] = $i + [
                    'credential' => $card ??= $this->issueCredentialRow($a, $ownerOf($a, $k)),
                    'can_fix'    => ($a['_rank'] ?? self::RANK_FULL) >= self::RANK_FULL,
                ];
            }
        }

        $rank = ['critical' => 0, 'high' => 1, 'medium' => 2];
        usort($out, fn ($a, $b) => [$rank[$a['severity']], $a['credential']['code']] <=> [$rank[$b['severity']], $b['credential']['code']]);

        return $out;
    }

    /** The other credentials sharing this password (from the last healthIssues() call), in order. */
    protected function reuseOthers(string $hash, int $id): array
    {
        return array_values(array_filter($this->memo['pf.reuseGroups'][$hash] ?? [], fn ($o) => $o['id'] != $id));
    }

    /** A lazily built issue (healthIssues $lazyReuse) with its reuse list filled in, marker removed. */
    protected function withReuse(array $issue): array
    {
        if (!isset($issue['_reuse'])) return $issue;
        [$hash, $id] = $issue['_reuse'];
        unset($issue['_reuse']);
        $others = $this->reuseOthers($hash, $id);
        $issue['detail']  = $this->reuseDetail($others);
        $issue['details'] = ['same_as' => $others];

        return $issue;
    }

    protected function reuseDetail(array $others): string
    {
        return 'Same password as ' . implode(', ', array_map(fn ($o) => "{$o['code']} · {$o['name']}", $others));
    }

    protected function issueCredential(?Credential $c, ?AuditLog $fallback = null): array
    {
        if (!$c) {
            return ['id' => $fallback?->credential_id, 'code' => $fallback?->credential_code, 'name' => $fallback?->credential_name,
                'type' => null, 'type_label' => null, 'category_group' => null, 'url' => null, 'risk' => null, 'scope' => null,
                'owner' => '', 'strength' => null, 'has_password' => null];
        }

        return $this->issueCredentialRow($c->getAttributes(), $c->owner?->name);
    }

    /**
     * issueCredential() from a raw row and the owner's name. Plain columns are read
     * as stored (no casts or accessors on them); strength / has_password get their
     * integer / boolean casts.
     */
    protected function issueCredentialRow(array $a, ?string $ownerName): array
    {
        $strength = isset($a['strength']) ? (int) $a['strength'] : null;
        $type = $a['type'] ?? null;

        return [
            'id' => $a['id'] ?? null, 'code' => $a['code'] ?? null, 'name' => $a['name'] ?? null, 'type' => $type,
            'type_label' => ($type !== null ? (Credential::typeDef($type)['label'] ?? null) : null) ?? $type, 'category_group' => $a['category_group'] ?? null,
            'url' => $a['url'] ?? null, 'risk' => $a['risk'] ?? null, 'scope' => $a['scope'] ?? null, 'owner' => $ownerName ?? '',
            'strength' => $strength, 'strength_label' => (Credential::STRENGTH_LABELS[$strength] ?? '') ?: null,
            'has_password' => isset($a['has_password']) ? (bool) $a['has_password'] : null,
        ];
    }

    protected function singleIssues(Credential $c, array $pol, ?User $u = null): array
    {
        // The credential's share counts and share rows, and the credentials with the same
        // password, in ONE round trip (were two), each read once per request: an update
        // checks health before and after its save; the save does not touch shares or other
        // credentials, so the second check reuses them (the matches while the password's
        // hash is unchanged).
        $k  = "pf.single:{$c->id}";
        $mk = "pf.matches:{$c->id}:{$c->secret_hash}";
        $wantMatches = $c->has_password && $c->secret_hash && !array_key_exists($mk, $this->memo);
        $q = [];
        if (!isset($this->memo[$k])) {
            $q['breakdown'] = $this->shareBreakdownQuery([$c->id]);
            $q['exposure']  = $this->whereIds(CredentialShare::query(), 'credential_id', [$c->id])
                ->select(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']);
        }
        if ($wantMatches) {
            $q['matches'] = Credential::where('client_id', $c->client_id)
                ->where('secret_hash', $c->secret_hash)->where('id', '!=', $c->id)
                ->select(self::LIGHT_COLUMNS)->limit(100);
        }
        if ($q) {
            $r = $this->fetchTogether($q);
            if (isset($r['breakdown'])) $this->memo[$k] = [$this->breakdownFrom($r['breakdown']), CredentialShare::hydrate($r['exposure'])];
            if ($wantMatches) $this->memo[$mk] = $this->hydrateRows(Credential::class, $r['matches']);
        }

        $others = [];
        if ($c->has_password && $c->secret_hash) {
            // A reuse can only be a credential sharing this exact secret — a tiny,
            // secret_hash-indexed set. Resolve "does the viewer have authority over
            // it" against just those, and build the access map only if one of them
            // isn't the viewer's own. This replaces scanning every credential the
            // viewer can see on each save (the old healthScope() full fetch).
            $matches = $this->memo[$mk];

            if ($matches->isNotEmpty()) {
                $auth = ['owner', 'admin', 'branch', 'manager', 'hod', 'team'];
                $acc  = null;
                $others = $matches->filter(function ($o) use ($u, $matches, &$acc, $auth) {
                    if (!$u) return false;
                    if ($o->owner_id === $u->id) return true;              // own reuse always counts
                    $acc ??= $this->accessMap($matches, $u);               // built once, only if needed
                    return in_array($acc[$o->id][1] ?? null, $auth, true);
                })->take(10)->map(fn ($o) => ['id' => $o->id, 'code' => $o->code, 'name' => $o->name])->values()->all();
            }
        }

        [$breakdown, $shareRows] = $this->memo[$k];

        return $this->issuesOf($c, $pol, $others, $breakdown[$c->id] ?? [], $this->exposureRows([$c->getAttributes()], $shareRows)[$c->id] ?? 0);
    }

    protected function issuesOf(Credential $c, array $pol, array $reusedWith, array $shares, int $exposed = 0): array
    {
        return $this->issuesOfRow($c->getAttributes(), $pol, $reusedWith, $shares, $exposed);
    }

    /**
     * The health issues of one credential, from its raw row (getAttributes(), or a
     * plain query row). risk / twofa have no cast; strength, has_password and
     * rotation_days get their integer / boolean casts here.
     */
    protected function issuesOfRow(array $a, array $pol, array $reusedWith, array $shares, int $exposed = 0): array
    {
        $risk = $a['risk'] ?? null; $twofa = $a['twofa'] ?? null;
        $hasPw = isset($a['has_password']) ? (bool) $a['has_password'] : null;
        $strength = isset($a['strength']) ? (int) $a['strength'] : null;
        $rotDays = isset($a['rotation_days']) ? (int) $a['rotation_days'] : null;
        $crit = $risk === 'critical';
        $out  = [];

        if ($hasPw && $strength < $pol['min_strength']) {
            $label = Credential::STRENGTH_LABELS[$strength] ?? '';
            $out[] = ['type' => 'weak', 'severity' => ($crit || $strength <= 2) ? 'critical' : 'high',
                'issue' => $strength <= 2 ? 'Weak password' : 'Password below the policy minimum',
                'detail' => "Strength {$label} — the policy needs " . Credential::STRENGTH_LABELS[$pol['min_strength']] . ' or stronger',
                'details' => ['strength' => $strength, 'strength_label' => $label, 'policy_minimum' => Credential::STRENGTH_LABELS[$pol['min_strength']]],
                'action' => 'Replace with a generated password (20 characters)'];
        }
        if ($reusedWith) {
            $out[] = ['type' => 'reused', 'severity' => $crit ? 'critical' : 'high', 'issue' => 'Password reused',
                'detail' => $this->reuseDetail($reusedWith),
                'details' => ['same_as' => $reusedWith], 'action' => 'Change to a unique password'];
        }
        if ($twofa === 'no' && in_array($risk, $pol['twofa_risks'], true)) {
            $out[] = ['type' => 'twofa', 'severity' => ($crit || $risk === 'high') ? 'critical' : 'high', 'issue' => '2FA not enabled',
                'detail' => 'Password-only sign-in — anyone with the password can get in',
                'details' => ['risk' => $risk], 'action' => 'Enable two-factor authentication'];
        }
        $rot = $this->rotationStateRow($a, $pol);
        if ($rot['state'] === 'over') {
            $over = $rot['age'] - $rotDays;
            $out[] = ['type' => 'rotation', 'severity' => $crit ? 'critical' : 'high', 'issue' => 'Rotation overdue',
                'detail' => "{$rot['age']} days old · Policy {$rotDays} days · overdue by {$over} days",
                'details' => ['age_days' => $rot['age'], 'policy_days' => $rotDays, 'overdue_days' => $over, 'due_at' => $rot['due']],
                'action' => 'Rotate the password now'];
        } elseif ($rot['state'] === 'soon') {
            $out[] = ['type' => 'rotation', 'severity' => 'medium', 'issue' => 'Rotation due soon',
                'detail' => "{$rot['age']} days old · Policy {$rotDays} days · due " . Carbon::parse($rot['due'])->format('d M Y'),
                'details' => ['age_days' => $rot['age'], 'policy_days' => $rotDays, 'overdue_days' => 0, 'due_at' => $rot['due']],
                'action' => 'Rotate the password before the due date'];
        }
        $live = array_sum($shares);
        $exposed = max($exposed, $live);
        if ($exposed >= $pol['overshare_limit'] || ($crit && ($shares['full'] ?? 0) > 0)) {
            $labels = ['use' => 'Use Only', 'view' => 'View', 'copy' => 'Copy', 'full' => 'Full Access'];
            $parts  = collect($labels)->filter(fn ($l, $k) => ($shares[$k] ?? 0) > 0)->map(fn ($l, $k) => $shares[$k] . ' ' . $l)->values()->all();
            $reset  = $live < $pol['overshare_limit'] && !($crit && ($shares['full'] ?? 0) > 0);
            $out[] = ['type' => 'shared', 'severity' => $crit ? 'high' : 'medium', 'issue' => 'Shared too widely',
                'detail' => "{$exposed} " . Str::plural('person', $exposed) . " had the password since it was last changed · {$live} active "
                    . Str::plural('share', $live) . ($parts ? ' · ' . implode(' · ', $parts) : ''),
                'details' => ['active_shares' => $live, 'exposed_since_reset' => $exposed, 'needs_reset' => $reset,
                    'by_permission' => array_intersect_key($shares, $labels)],
                'action' => $reset ? 'Change the password — people it was shared with may still know it'
                    : 'Review and revoke access that is no longer needed'];
        }

        return $out;
    }

    protected function rotationState(Credential $c, array $pol): array
    {
        return $this->rotationStateRow($c->getAttributes(), $pol);
    }

    /**
     * rotationState() from a raw row. The password's age is counted from
     * password_changed_at, else updated_at, else now — read as the model's datetime
     * cast reads them. A plain "Y-m-d H:i:s" database value in a zone without offset
     * changes (UTC here) is turned into a timestamp directly; anything else goes
     * through Credential::castDate(), the cast itself.
     */
    protected function rotationStateRow(array $a, array $pol): array
    {
        $hasPw = isset($a['has_password']) ? (bool) $a['has_password'] : null;
        $rotDays = isset($a['rotation_days']) ? (int) $a['rotation_days'] : null;
        if (!$hasPw || !$rotDays) return ['state' => null, 'due' => null, 'age' => null];

        $raw  = $a['password_changed_at'] ?? null;
        if ($raw === null) $raw = $a['updated_at'] ?? null;
        $now  = now();
        $days = (int) $rotDays;
        $zone = $this->appZone();
        if (is_string($raw) && $zone['fixed'] && $this->fixedOffset($now)
            && preg_match('/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/', $raw, $m)) {
            $ts  = gmmktime((int) $m[4], (int) $m[5], (int) $m[6], (int) $m[2], (int) $m[3], (int) $m[1]) - $zone['offset'];
            $age = (int) ((($now->getTimestamp() - $ts) + (int) $now->format('u') / 1e6) / 86400);
            $due = gmdate('Y-m-d\TH:i:s', $ts + $zone['offset'] + $days * 86400) . $zone['p'];
            $state = $age > $rotDays ? 'over' : ($rotDays - $age <= $pol['rotation_warn'] ? 'soon' : 'ok');

            return ['state' => $state, 'due' => $due, 'age' => $age];
        }

        $since = $raw !== null ? Credential::castDate($raw) : now();
        if ($this->fixedOffset($since) && $this->fixedOffset($now)) {
            // Every day is 86,400 s in a zone without offset changes (UTC here), so
            // this is the number Carbon's calendar walk returns (~200 us a call; it
            // ran for every credential on every Password Health request).
            $age = (int) ((($now->getTimestamp() - $since->getTimestamp()) + ((int) $now->format('u') - (int) $since->format('u')) / 1e6) / 86400);
            $due = gmdate('Y-m-d\TH:i:s', $since->getTimestamp() + $since->getOffset() + $days * 86400) . $since->format('P');
        } else {
            $age = (int) $since->diffInDays($now);
            $due = $since->copy()->addDays($rotDays)->toIso8601String();
        }
        $state = $age > $rotDays ? 'over' : ($rotDays - $age <= $pol['rotation_warn'] ? 'soon' : 'ok');

        return ['state' => $state, 'due' => $due, 'age' => $age];
    }

    /**
     * The zone the datetime cast reads database values in (PHP's default, which
     * Laravel sets from app.timezone): whether its offset never changes, the offset in
     * seconds and as "+00:00". Once per request.
     */
    protected function appZone(): array
    {
        return $this->memo['appzone'] ??= (function () {
            $tz = new \DateTimeZone(date_default_timezone_get());
            $now = new \DateTime('now', $tz);

            return ['fixed' => count($tz->getTransitions(strtotime('-60 years'), strtotime('+60 years')) ?: []) <= 1,
                'offset' => $tz->getOffset($now), 'p' => $now->format('P')];
        })();
    }

    /** True when the date's zone never changes its UTC offset (no DST), checked once per zone. */
    protected function fixedOffset(\DateTimeInterface $d): bool
    {
        $name = $d->getTimezone()->getName();

        return $this->memo["fixedtz:{$name}"] ??= count($d->getTimezone()->getTransitions(strtotime('-60 years'), strtotime('+60 years')) ?: []) <= 1;
    }

    protected function liveShareCounts(array $ids): array
    {
        return collect($this->shareBreakdown($ids))->map(fn ($p) => ['n' => array_sum($p), 'full' => $p['full'] ?? 0])->all();
    }

    protected function exposureSinceReset(Collection $creds): array
    {
        return $this->exposureRows($creds->map(fn ($c) => $c->getAttributes())->all());
    }

    /** exposureSinceReset() from raw rows; $shareRows: the share rows when already read. */
    protected function exposureRows(array $creds, ?Collection $shareRows = null): array
    {
        $ids = array_values(array_column($creds, 'id'));
        if (!$ids) return [];

        $out = [];
        $set  = array_flip($ids);
        $source = $shareRows ?? ($this->memo['pf.exposureRows'] ?? null);
        $rows = $source !== null
            ? $source->filter(fn ($s) => isset($set[$s->credential_id]))
            : $this->whereIds(CredentialShare::query(), 'credential_id', $ids)
                ->get(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']);
        if ($rows->isEmpty()) return [];
        // "Since the last password change" (password_changed_at, else created_at, as the
        // datetime cast reads them) only for credentials that have share rows.
        $byId = array_column($creds, null, 'id');
        $sinceCache = [];
        $since = function ($id) use ($byId, &$sinceCache) {
            if (!array_key_exists($id, $sinceCache)) {
                $a = $byId[$id] ?? null;
                $sinceCache[$id] = $a ? (Credential::castDate($a['password_changed_at'] ?? null) ?? Credential::castDate($a['created_at'] ?? null)) : null;
            }
            return $sinceCache[$id];
        };
        $rows->each(function ($s) use (&$out, $since) {
                $from = $since($s->credential_id);
                if ($from && (($s->revoked_at && $s->revoked_at->lte($from)) || ($s->expires_at && $s->expires_at->lte($from)))) return;
                $out[$s->credential_id][$s->recipient_type . ':' . ($s->recipient_user_id ?? $s->recipient_department_id)] = true;
            });

        return array_map('count', $out);
    }

    protected function shareBreakdown(array $ids): array
    {
        if (!$ids) return [];

        if (isset($this->memo['pf.breakdown:' . implode(',', $ids)])) return $this->memo['pf.breakdown:' . implode(',', $ids)];
        if (isset($this->memo['pf.breakdownRows'])) {
            $set = array_flip($ids);
            return $this->breakdownFrom(array_filter($this->memo['pf.breakdownRows'], fn ($r) => isset($set[$r['credential_id']])));
        }

        return $this->breakdownFrom($this->shareBreakdownQuery($ids)->get());
    }

    protected function shareBreakdownQuery(array $ids): Builder
    {
        return $this->whereIds(CredentialShare::live(), 'credential_id', $ids)
            ->selectRaw('credential_id, permission, count(*) as n')->groupBy('credential_id', 'permission');
    }

    protected function breakdownFrom(iterable $rows): array
    {
        $out = [];
        foreach ($rows as $r) $out[data_get($r, 'credential_id')][data_get($r, 'permission')] = (int) data_get($r, 'n');

        return $out;
    }

    /** Live shares of these credentials to me or my team (what accessMap ranks by). */
    protected function mySharesQuery(array $ids, User $u, ?int $dept, bool $withSharer): Builder
    {
        return $this->whereIds(CredentialShare::live(), 'credential_id', $ids)
            ->where(function ($w) use ($u, $dept) {
                $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
                if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
            })->select($withSharer ? ['id', 'client_id', 'credential_id', 'permission', 'shared_by'] : ['credential_id', 'permission']);
    }

    protected function mySharesKey(array $ids, ?int $dept, bool $withSharer): string
    {
        return 'pf.myshares:' . ($withSharer ? 1 : 0) . ':' . ($dept ?? '') . ':' . implode(',', $ids);
    }

    /**
     * paginate() without its separate count query: the page rows carry the
     * total as `count(*) over ()` (window functions run before LIMIT, so it is
     * the count paginate() would have run). A page past the end returns no rows
     * and so no total; only then is the count read as before.
     */
    /**
     * A credential list page in two steps: the page's ids first (newest first), then
     * only those rows. The id step selects nothing but ids, so a tab with few matches or
     * a deep page no longer carries every column of every row it passes over (and, with
     * an index holding the list's columns, it can be answered from the index alone).
     * Same rows, same order (updated_at desc, id desc) as before.
     */
    protected function pageRowsQuery(Builder $view, int $page, int $perPage): Builder
    {
        $ids = (clone $view)->toBase()->select('credvault_credentials.id')
            ->orderByDesc('credvault_credentials.updated_at')->orderByDesc('credvault_credentials.id')
            ->forPage($page, $perPage);

        return Credential::query()->select(self::LIGHT_COLUMNS)
            ->whereIn('credvault_credentials.id', $ids)
            ->orderByDesc('updated_at')->orderByDesc('id');
    }

    /**
     * A credential list page with its total, in one round trip: the rows (pageRowsQuery)
     * and a plain count of the view. Was `count(*) over ()` on the page query, which made
     * the database read and sort every matching row (all columns) to return ten.
     */
    protected function credentialPage(Builder $view, int $page, int $perPage): \Illuminate\Pagination\LengthAwarePaginator
    {
        $r = $this->fetchTogether([
            'page'  => $this->pageRowsQuery($view, $page, $perPage),
            'total' => (clone $view)->toBase()->selectRaw('count(*) as n'),
        ]);
        $total = (int) ($r['total'][0]['n'] ?? 0);

        return new \Illuminate\Pagination\LengthAwarePaginator($total ? $this->hydrateRows(Credential::class, $r['page']) : collect(), $total, $perPage, $page, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);
    }

    protected function paginateWithTotal(Builder $q, int $perPage, int $page): \Illuminate\Pagination\LengthAwarePaginator
    {
        $rows = (clone $q)->selectRaw('count(*) over () as cv_page_total')->forPage($page, $perPage)->get();
        $total = $rows->isNotEmpty() ? (int) $rows->first()->cv_page_total : ($page > 1 ? (clone $q)->count() : 0);
        $rows->each(fn ($c) => $c->offsetUnset('cv_page_total'));

        return new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $perPage, $page, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);
    }

    /**
     * One round trip for what a list page reads about its rows: the owner and
     * department (as the eager loads did, same columns), the live shares to me
     * (accessMap) and the share counts (liveShareCounts). Each read keeps its own
     * query; accessMap / shareBreakdown pick up the rows for exactly these ids.
     */
    /**
     * One round trip for what a whole credential set needs next — the owner / department
     * relations (as with('owner:id,name', 'department:id,name') would load them), my live
     * shares (what accessMap() ranks by) and, for Password Health, the share breakdown and
     * the share rows exposureSinceReset() reads. Was 3–5 queries one after another.
     */
    protected function prefetchSet(User $u, Collection $creds, array $relations, bool $health = false): void
    {
        if ($creds->isEmpty()) return;

        $ids  = $creds->pluck('id')->all();
        $dept = $this->teamShareDept($u);
        $q = ['shares' => $this->mySharesQuery($ids, $u, $dept, false)];
        $ownerIds = in_array('owner', $relations, true) ? $creds->pluck('owner_id')->filter()->unique()->values()->all() : [];
        $deptIds  = in_array('department', $relations, true) ? $creds->pluck('department_id')->filter()->unique()->values()->all() : [];
        if ($ownerIds) $q['owners'] = User::whereIn('id', $ownerIds)->select(['id', 'name']);
        if ($deptIds)  $q['depts']  = Departments::whereIn('id', $deptIds)->select(['id', 'name']);
        if ($health) {
            $q['breakdown'] = $this->shareBreakdownQuery($ids);
            $q['exposure']  = $this->whereIds(CredentialShare::query(), 'credential_id', $ids)
                ->select(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']);
        }
        $r = $this->fetchTogether($q);

        if (in_array('owner', $relations, true)) {
            $owners = User::hydrate($r['owners'] ?? [])->keyBy('id');
            foreach ($creds as $c) $c->setRelation('owner', $c->owner_id ? $owners->get($c->owner_id) : null);
        }
        if (in_array('department', $relations, true)) {
            $depts = Departments::hydrate($r['depts'] ?? [])->keyBy('id');
            foreach ($creds as $c) $c->setRelation('department', $c->department_id ? $depts->get($c->department_id) : null);
        }
        $this->memo[$this->mySharesKey($ids, $dept, false)] = CredentialShare::hydrate($r['shares']);
        if ($health) {
            $this->memo['pf.breakdownRows'] = $r['breakdown'];
            $this->memo['pf.exposureRows']  = CredentialShare::hydrate($r['exposure']);
        }
    }

    protected function prefetchPage(User $u, Collection $items): void
    {
        if ($items->isEmpty()) return;

        $ids      = $items->pluck('id')->all();
        $ownerIds = $items->pluck('owner_id')->filter()->unique()->values()->all();
        $deptIds  = $items->pluck('department_id')->filter()->unique()->values()->all();
        $dept     = $this->teamShareDept($u);

        $q = [
            'shares'    => $this->mySharesQuery($ids, $u, $dept, true),
            'breakdown' => $this->shareBreakdownQuery($ids),
        ];
        // branch_id only primes opensDirectly(); the owner relation keeps id / name.
        if ($ownerIds) $q['owners'] = User::whereIn('id', $ownerIds)->select(['id', 'name', 'branch_id']);
        if ($deptIds)  $q['depts']  = Departments::whereIn('id', $deptIds)->select(['id', 'name']);

        // What listCredentials() reads next about the page, in the same round trip:
        // open access requests of protected rows (openRequestsFor, with their two
        // approvers), who shared each row with me (accessMap primeSharers), the team
        // owners accessMap ranks against and their user info.
        $protected = $items->filter(fn ($c) => $c->isProtected())->pluck('id')->all();
        if ($protected) {
            $reqs = fn () => $this->whereIds(AccessRequest::where('requester_id', $u->id), 'credential_id', $protected)->whereIn('status', AccessRequest::OPEN);
            $q['openreq']  = $reqs()->orderByRaw("case when status = 'unlocked' then 0 else 1 end");
            $q['requsers'] = User::whereIn('id', DB::query()->fromSub($reqs()->select(['admin_user_id', 'manager_user_id']), 'r')
                ->selectRaw('unnest(array[r.admin_user_id, r.manager_user_id])'))->select(['id', 'name']);
        }
        $q['sharers'] = User::whereIn('id', $this->mySharesQuery($ids, $u, $dept, true)->select('shared_by'))->select(['id', 'name']);
        $teamOwners = $items->where('scope', 'team')->pluck('owner_id')->unique()->all();
        $info = in_array($u->user_type, self::ADMIN_TYPES, true) ? [] : [(int) $u->id];
        if ($teamOwners && !$this->isAdmin($u)) {
            $q['teamowners'] = User::whereIn('id', $teamOwners)->select(self::TEAM_OWNER_COLUMNS);
            $info = array_merge($info, array_map('intval', array_filter($teamOwners)));
        }
        $infoMissing = $this->userInfoMissing(array_values(array_unique($info)));
        foreach ($infoMissing ? $this->userInfoQueries($infoMissing) : [] as $k => $iq) $q["ui.{$k}"] = $iq;

        $r = $this->fetchTogether($q);

        $owners = User::hydrate(array_map(fn ($o) => ['id' => $o['id'], 'name' => $o['name']], $r['owners'] ?? []))->keyBy('id');
        $depts  = Departments::hydrate($r['depts'] ?? [])->keyBy('id');
        foreach ($items as $c) {
            $c->setRelation('owner', $c->owner_id ? $owners->get($c->owner_id) : null);
            $c->setRelation('department', $c->department_id ? $depts->get($c->department_id) : null);
        }
        // opensDirectly(): the owner's branch (0 for an owner who is gone, as value() gave).
        $branchOf = array_column($r['owners'] ?? [], 'branch_id', 'id');
        foreach ($ownerIds as $oid) {
            if (!array_key_exists("ownerbranch:{$oid}", $this->memo)) $this->memo["ownerbranch:{$oid}"] = (int) ($branchOf[$oid] ?? 0);
        }
        $sharers = User::hydrate($r['sharers'])->keyBy('id');
        $this->memo[$this->mySharesKey($ids, $dept, true)] = CredentialShare::hydrate($r['shares'])
            ->each(fn ($s) => $s->setRelation('sharer', $s->shared_by ? $sharers->get((int) $s->shared_by) : null));
        $this->memo['pf.breakdown:' . implode(',', $ids)]   = $this->breakdownFrom($r['breakdown']);

        if ($protected) {
            $people = User::hydrate($r['requsers'])->keyBy('id');
            $byCred = $items->keyBy('id');
            $open = $this->hydrateRows(AccessRequest::class, $r['openreq'])->each(function ($a) use ($people, $byCred) {
                $a->setRelation('adminUser', $a->admin_user_id ? $people->get((int) $a->admin_user_id) : null);
                $a->setRelation('managerUser', $a->manager_user_id ? $people->get((int) $a->manager_user_id) : null);
                $a->setRelation('credential', $byCred->get($a->credential_id));   // what unlockState()'s lazy load returned
            });
            $this->memo["pf.openreq:{$u->id}:" . implode(',', $protected)] = $open->unique('credential_id')->keyBy('credential_id')->all();
        }
        if (isset($r['teamowners'])) $this->memo['pf.owners:' . implode(',', $teamOwners)] = $this->hydrateRows(User::class, $r['teamowners'])->keyBy('id');
        if ($infoMissing) $this->fillUserInfo($infoMissing, ['users' => $r['ui.users'], 'emps' => $r['ui.emps'], 'deps' => $r['ui.deps']]);
    }

    protected function savePolicies(User $u, array $changes)
    {
        $current = Policy::for($u->client_id);
        foreach ($changes as $k => $v) {
            if (!array_key_exists($k, Policy::DEFAULTS) || $v === null) continue;
            if (is_bool(Policy::DEFAULTS[$k])) $changes[$k] = (bool) $v;
            elseif (is_int(Policy::DEFAULTS[$k]) || $k === 'cp_admin_user_id') $changes[$k] = (int) $v;
        }
        $order = fn (array $r) => array_values(array_intersect(Policy::RISK_ORDER, $r));
        if (isset($changes['twofa_risks'])) $changes['twofa_risks'] = $order($changes['twofa_risks']);
        $current['twofa_risks'] = $order($current['twofa_risks']);

        $next = array_merge($current, array_intersect_key($changes, Policy::DEFAULTS));
        $diff = array_values(array_filter(array_keys(Policy::DEFAULTS), fn ($k) => $current[$k] !== $next[$k]));

        if (!$diff) {
            return response()->json(['status' => true, 'message' => 'Nothing changed.', 'data' => ['settings' => $current, 'changed' => [], 'warnings' => $this->policyWarnings($current)]], 200);
        }

        $names  = User::whereIn('id', array_filter([$current['cp_admin_user_id'], $next['cp_admin_user_id']]))->pluck('name', 'id');
        $purged = $this->inTransaction('save the policies', function () use ($u, $current, $next, $diff, $names) {
            $row = Policy::where('client_id', $u->client_id)->lockForUpdate()->first() ?? new Policy(['client_id' => $u->client_id]);
            $row->fill(['settings' => $next, 'updated_by' => $u->id])->save();

            foreach ($diff as $k) {
                $name = fn ($v) => $k === 'cp_admin_user_id' && $v ? ($names[$v] ?? null) : null;
                $from = Policy::format($k, $current[$k], $name($current[$k]));
                $to   = Policy::format($k, $next[$k], $name($next[$k]));
                $this->audit($u, 'policy', null, Policy::CATALOG[$k][1] . ": {$from} → {$to}",
                    ['key' => $k, 'from' => $current[$k], 'to' => $next[$k], 'from_label' => $from, 'to_label' => $to], 'CredVault Policies');
            }
            Policy::forget($u->client_id);

            return $next['bin_days'] < $current['bin_days'] ? $this->purgeExpired($u->client_id, $next, $u->id) : 0;
        });
        $settings = Policy::for($u->client_id);

        return response()->json([
            'status'  => true,
            'message' => count($diff) . ' ' . Str::plural('policy', count($diff)) . ' updated · applied across CredVault' . ($purged ? " · {$purged} bin items past the new period deleted" : '') . '.',
            'data'    => ['settings' => $settings, 'changed' => $diff, 'purged' => $purged, 'warnings' => $this->policyWarnings($settings)],
        ], 200);
    }

    protected function binQuery(User $u, ?string $vault = null): Builder
    {
        $admin  = $this->isAdmin($u);
        $branch = $this->adminBranchOf($u);

        return Credential::onlyTrashed()->where('credvault_credentials.client_id', $u->client_id)
            ->when($vault, fn ($q) => $q->where('vault', $vault))
            ->where(function ($w) use ($u, $admin, $branch) {
                $w->where('owner_id', $u->id)->orWhere('deleted_by', $u->id);
                if ($admin) $w->orWhere('scope', 'team');
                if ($branch) $w->orWhere(fn ($b) => $this->inBranch($b, $u->client_id, $branch)
                    ->where(fn ($s) => $s->where('scope', 'team')->orWhere('vault', 'critical')));
            });
    }

    protected function inBranch(Builder $q, int $clientId, int $branch): Builder
    {
        return $q->where(fn ($x) => $x->where('credvault_credentials.branch_id', $branch)
            ->orWhereIn('owner_id', User::where('client_id', $clientId)->where('branch_id', $branch)->select('id')));
    }

    protected function binDenial(User $u, Credential $c): ?string
    {
        if ($c->vault !== 'critical') return null;
        $branch = $this->adminBranchOf($u);
        // The bin list reads owner_branch with the row; other callers look it up.
        $ownerBranch = !$branch ? null : (array_key_exists('owner_branch', $c->getAttributes())
            ? $c->getAttribute('owner_branch')
            : User::whereKey($c->owner_id)->value('branch_id'));

        return $branch && ((int) $c->branch_id === $branch || (int) $ownerBranch === $branch)
            ? null : 'Only the Branch Admin can restore or delete Critical Vault items in the Recycle Bin.';
    }

    /** Bin items purged per batch (one audit insert, one share revoke and one delete each). */
    protected const PURGE_CHUNK = 500;
    /** Opening the Recycle Bin purges at most this many expired items; the next open goes on. */
    protected const PURGE_ON_OPEN = 2000;

    /**
     * Deletes what is past retention, PURGE_CHUNK items per batch (was three queries per
     * item: an audit row, a share revoke and a delete — a large expired batch ran
     * thousands of round trips inside the request). $max caps the items purged in this
     * call (null: all). Same audit rows, revokes and deletes as purgeOne() per item.
     */
    protected function purgeExpired(int $clientId, array $pol, ?int $actorId = null, ?int $max = null): int
    {
        $done = 0;
        while (true) {
            $take = $max === null ? self::PURGE_CHUNK : min(self::PURGE_CHUNK, $max - $done);
            if ($take <= 0) break;
            $old = $this->wherePastRetention(Credential::onlyTrashed()->where('credvault_credentials.client_id', $clientId), $pol)
                ->select('credvault_credentials.*')->selectRaw(self::BIN_BRANCH_SQL . ' as bin_branch')
                ->orderBy('credvault_credentials.id')->limit($take)->get();
            if ($old->isEmpty()) break;
            $this->purgeMany($old, $actorId, fn ($c) => 'Deleted automatically after ' . Policy::binDays($pol, $c->bin_branch) . ' days in the bin');
            $done += $old->count();
            if ($old->count() < $take) break;
        }

        return $done;
    }

    /**
     * purgeOne() for many bin items at once: their audit rows in one insert, their live
     * shares revoked in one update and the rows deleted in one statement, in a transaction.
     * $detail gives each item's audit text.
     */
    protected function purgeMany(Collection $items, ?int $actorId, callable $detail): void
    {
        foreach ($items->chunk(self::PURGE_CHUNK) as $chunk) {
            // writeAudit() collects the rows instead of inserting them while importBatch is set.
            $prev = $this->importBatch;
            $this->importBatch = ['audit' => []];
            try {
                foreach ($chunk as $c) $this->writeAudit($c->client_id, $actorId, null, 'purge', $c, $detail($c), [], 'Recycle Bin');
                $audit = $this->importBatch['audit'];
            } finally {
                $this->importBatch = $prev;
            }
            $ids   = $chunk->map(fn ($c) => (int) $c->id)->values()->all();
            $paths = $chunk->flatMap(fn ($c) => collect($c->attachments ?? [])->pluck('path'))->filter()->values()->all();

            DB::transaction(function () use ($audit, $ids, $actorId) {
                AuditLog::insert($audit);
                $this->whereIds(CredentialShare::query(), 'credential_id', $ids)->whereNull('revoked_at')->update(['revoked_at' => now(), 'revoked_by' => $actorId]);
                $this->whereIds(Credential::withTrashed(), 'id', $ids)->forceDelete();
            });
            if ($paths) DB::afterCommit(fn () => Storage::disk('local')->delete($paths));
        }
    }

    protected const BIN_BRANCH_SQL = 'coalesce(credvault_credentials.branch_id, (select users.branch_id from users where users.id = credvault_credentials.owner_id))';

    protected function wherePastRetention(Builder $q, array $pol, int $withinDays = 0): Builder
    {
        $own = $pol['bin_branch_days'] ?? [];
        $cut = fn (int $days) => $withinDays ? now()->subDays($days)->addDays($withinDays) : now()->subDays($days);
        $op  = $withinDays ? '<=' : '<';

        return $q->where(function ($w) use ($own, $pol, $cut, $op) {
            foreach ($own as $branch => $days) {
                $w->orWhere(fn ($x) => $x->whereRaw(self::BIN_BRANCH_SQL . ' = ?', [(int) $branch])
                    ->where('credvault_credentials.deleted_at', $op, $cut((int) $days)));
            }
            $w->orWhere(fn ($x) => $x->when($own, fn ($y) => $y->where(fn ($b) => $b->whereRaw(self::BIN_BRANCH_SQL . ' is null')
                    ->orWhereRaw(self::BIN_BRANCH_SQL . ' not in (' . implode(',', array_map('intval', array_keys($own))) . ')')))
                ->where('credvault_credentials.deleted_at', $op, $cut((int) $pol['bin_days'])));
        });
    }

    protected function binBranchOfCredential(Credential $c): ?int
    {
        $b = $c->branch_id ?: User::whereKey($c->owner_id)->value('branch_id');

        return $b ? (int) $b : null;
    }

    protected function binBranchFor(User $u): ?int
    {
        if ($b = $this->adminBranchOf($u)) return $b;

        return !$this->isAdmin($u) && $u->branch_id ? (int) $u->branch_id : null;
    }

    protected function binRetentionScope(User $u, array $pol): array
    {
        $b = $this->binBranchFor($u);

        return [
            // recycleBin() reads the name in its first round trip (also:bin_branch).
            'branch'  => $b ? ['id' => $b, 'name' => array_key_exists('also:bin_branch', $this->memo)
                ? ($this->memo['also:bin_branch'][0]['name'] ?? null)
                : Branch::whereKey($b)->value('name')] : null,
            'source'  => $b && isset($pol['bin_branch_days'][$b]) ? 'branch' : 'company',
            'applies' => 'both',
        ];
    }

    protected function purgeOne(Credential $c, ?int $actorId, string $detail): void
    {
        $paths = collect($c->attachments ?? [])->pluck('path')->all();
        $this->writeAudit($c->client_id, $actorId, null, 'purge', $c, $detail, [], 'Recycle Bin');
        CredentialShare::where('credential_id', $c->id)->whereNull('revoked_at')->update(['revoked_at' => now(), 'revoked_by' => $actorId]);
        $c->forceDelete();
        DB::afterCommit(fn () => Storage::disk('local')->delete($paths));
    }

    protected function fileScope(User $u, string $scope, bool $light = false): Collection
    {
        // The rows and their access are the same for every scope — only the filter
        // below differs — so they are read once per request (Backups asks for the
        // mine / team / all counts back to back: 3 x 3 queries before).
        [$all, $acc] = $this->memo("filescope:{$u->id}:" . ($light ? 'light' : 'full'), function () use ($u, $light) {
            // Only rows the filter below can keep: the viewer's own or team, outside the Critical Vault.
            $q   = $this->fileScopeBase($u)->orderBy('code');
            $all = $light ? $q->get(self::LIGHT_COLUMNS) : $q->get();
            $this->prefetchSet($u, $all, ['owner', 'department']);

            return [$all, $this->accessMap($all, $u)];
        });

        return $all->filter(function ($c) use ($acc, $scope, $u) {
            $via = $acc[$c->id][1] ?? null;
            if ($via === 'share' || $via === null) return false;
            if ($c->scope !== 'team' && $c->owner_id !== $u->id) return false;
            if ($c->isCriticalVault()) return false;
            return match ($scope) {
                'mine'  => $c->owner_id === $u->id,
                'team'  => $c->scope === 'team',
                default => true,
            };
        })->values()->each(fn ($c) => $c->setAttribute('_rank', $acc[$c->id][0]));
    }

    protected function fileScopeBase(User $u): Builder
    {
        return $this->visibleQuery($u)
            ->where(fn ($w) => $w->where('credvault_credentials.owner_id', $u->id)->orWhere('credvault_credentials.scope', 'team'))
            ->where(fn ($w) => $w->whereNull('credvault_credentials.vault')->orWhere('credvault_credentials.vault', '!=', 'critical'));
    }

    /**
     * fileScope($u, mine / team / all)->count() for the Backups tab. A Vault Admin
     * gets Full Access to every team credential and owns their own, so every row
     * fileScopeBase() returns is kept: the three counts are one SQL count instead
     * of loading every credential in the company. Everyone else goes through fileScope().
     */
    protected function fileScopeCounts(User $u): array
    {
        if (!$this->isAdmin($u)) return $this->fileScopeCountsViewer($u);

        return $this->fileScopeCountsFrom((array) $this->fileScopeCountsQuery($u)->first());
    }

    /**
     * fileScope()'s mine / team / all counts for a viewer who is not a Vault Admin, without
     * loading the credentials. Own credentials always pass fileScope()'s filter (accessMap
     * answers 'owner' for them), so they are counted in SQL. Someone else's credential can
     * pass only when it is a team credential the viewer reaches other than by a share: those
     * rows alone go through accessMapRows(), 5,000 at a time, on a few columns.
     */
    protected function fileScopeCountsViewer(User $u): array
    {
        $own = (array) $this->fileScopeBase($u)->where('credvault_credentials.owner_id', $u->id)->toBase()
            ->selectRaw("count(*) as n, count(*) filter (where credvault_credentials.scope = 'team') as team")->first();
        $others = 0;
        $take = function (array $chunk) use ($u, &$others) {
            $acc = $this->accessMapRows($chunk, $u);
            foreach ($chunk as $a) {
                $via = $acc[$a['id']][1] ?? null;
                if ($via !== null && $via !== 'share') $others++;
            }
        };
        $chunk = [];
        foreach ($this->fileScopeBase($u)->where('credvault_credentials.owner_id', '!=', $u->id)->where('credvault_credentials.scope', 'team')
            ->toBase()->select(['credvault_credentials.id', 'credvault_credentials.owner_id', 'credvault_credentials.scope', 'credvault_credentials.vault',
                'credvault_credentials.branch_id', 'credvault_credentials.department_id'])->cursor() as $row) {
            $chunk[] = (array) $row;
            if (count($chunk) === 5000) { $take($chunk); $chunk = []; }
        }
        if ($chunk) $take($chunk);

        return ['mine' => (int) $own['n'], 'team' => (int) $own['team'] + $others, 'all' => (int) $own['n'] + $others];
    }

    /** A Vault Admin's mine / team / all counts as one query (see fileScopeCounts()). */
    protected function fileScopeCountsQuery(User $u): \Illuminate\Database\Query\Builder
    {
        return $this->fileScopeBase($u)->toBase()->selectRaw(
            "count(*) filter (where credvault_credentials.owner_id = ?) as mine, count(*) filter (where credvault_credentials.scope = 'team') as team, count(*) as total",
            [$u->id]);
    }

    protected function fileScopeCountsFrom(array $row): array
    {
        return ['mine' => (int) ($row['mine'] ?? 0), 'team' => (int) ($row['team'] ?? 0), 'all' => (int) ($row['total'] ?? 0)];
    }

    protected function fileSecret(Credential $c): array
    {
        if ($c->isProtected()) return ['[Protected — unlock in CredVault]', true];
        if (($c->_rank ?? 0) < self::RANK_COPY) return ['[No copy permission]', true];

        $def = Credential::typeDef($c->type);
        return [($def['sec'] ? ($c->fields[$def['sec']] ?? null) : null) ?? ($c->has_password ? $c->secret : '') ?? '', false];
    }

    protected const EXPORT_COLUMNS = ['Sr. No', 'Credential ID', 'Created On', 'Credential Name', 'Website / App', 'Type', 'Category', 'Username',
        'Owner', 'Access', 'Department', 'Vault', 'Risk', 'Strength', '2FA', 'Rotation (days)', 'Last Updated'];

    protected function exportRows(Collection $creds, bool $withSecrets, bool $withNotes): array
    {
        $cols = self::EXPORT_COLUMNS;
        if ($withSecrets) $cols[] = 'Password / Secret';
        if ($withNotes)   $cols[] = 'Notes';

        $withheld = 0;
        $via = ['owner' => 'Personal', 'admin' => 'Team', 'branch' => 'Team', 'manager' => 'Team', 'hod' => 'Team', 'team' => 'Team', 'share' => 'Shared with you'];
        $rows = $creds->values()->map(function ($c, $i) use ($withSecrets, $withNotes, &$withheld, $via) {
            $r = [
                'Sr. No' => $i + 1, 'Credential ID' => $c->code, 'Created On' => $c->created_at?->format('d/m/Y'),
                'Credential Name' => $c->name, 'Website / App' => $c->url ?? '', 'Type' => Credential::typeDef($c->type)['label'] ?? $c->type,
                'Category' => $c->category_group, 'Username' => $c->username ?? '', 'Owner' => $c->owner?->name,
                'Access' => $c->scope === 'team' && ($c->_via ?? null) === 'owner' ? 'Team' : ($via[$c->_via ?? ''] ?? ($c->scope === 'team' ? 'Team' : 'Personal')),
                'Department' => $c->department?->name ?? '', 'Vault' => $c->vault === 'critical' ? 'Critical' : 'Normal',
                'Risk' => ucfirst($c->risk), 'Strength' => Credential::STRENGTH_LABELS[$c->strength] ?? '',
                '2FA' => ['yes' => 'Enabled', 'no' => 'Not enabled', 'na' => 'N/A'][$c->twofa] ?? '', 'Rotation (days)' => $c->rotation_days ?? '',
                'Last Updated' => $c->updated_at?->format('d/m/Y H:i'),
            ];
            if ($withSecrets) {
                [$r['Password / Secret'], $held] = $this->fileSecret($c);
                if ($held) $withheld++;
            }
            if ($withNotes) $r['Notes'] = $c->isProtected() ? '' : ($c->notes ?? '');

            return $r;
        })->all();

        return [$cols, $rows, $withheld];
    }

    protected const BACKUP_KEYS = [
        'name' => 'Name', 'type' => 'Type', 'category' => 'Category', 'url' => 'Website', 'username' => 'Username',
        'password' => 'Password', 'owner' => 'Owner', 'vault' => 'Vault', 'risk' => 'Risk', 'twofa' => '2FA',
        'rotation' => 'Rotation', 'notes' => 'Notes', 'updated' => 'Updated',
    ];

    protected function backupRows(Collection $creds, bool $withSecrets): array
    {
        $keys = $withSecrets ? self::BACKUP_KEYS : array_diff_key(self::BACKUP_KEYS, ['password' => 1]);
        $withheld = 0;
        $rows = $creds->map(function ($c) use ($withSecrets, $keys, &$withheld) {
            $label = Credential::typeDef($c->type)['label'] ?? $c->type;
            $r = [
                'name' => $c->name, 'type' => $label, 'category' => $label, 'url' => $c->url ?? '', 'username' => $c->username ?? '',
                'owner' => $c->owner?->name, 'vault' => $c->scope === 'team' ? 'Team' : 'Personal', 'risk' => ucfirst($c->risk),
                'twofa' => ['yes' => 'Enabled', 'no' => 'Off', 'na' => '—'][$c->twofa], 'rotation' => $c->rotation_days ? "{$c->rotation_days} days" : '',
                'notes' => $c->isProtected() ? '' : ($c->notes ?? ''), 'updated' => $c->updated_at?->format('d M Y'),
            ];
            if ($withSecrets) {
                [$r['password'], $held] = $this->fileSecret($c);
                if ($held) $withheld++;
            }

            return array_intersect_key(array_replace($keys, $r), $keys);
        })->all();

        return [$keys, $rows, $withheld];
    }

    protected function backupTypeSheets(Collection $creds, bool $withSecrets): array
    {
        $sheets = [];
        foreach ($creds->groupBy('type') as $type => $set) {
            if (!Credential::typeDef($type)) continue;
            $secretKeys = collect(Credential::typeDef($type)['fields'])->where('secret', true)->pluck('key')->all();
            $rows = $set->map(function ($c) use ($withSecrets, $secretKeys) {
                $open = $withSecrets && !$c->isProtected();
                $f = $c->fields ?? [];
                $r = ['credential_name' => $c->name, 'twofa' => $c->twofa === 'yes' ? 'Yes' : ($c->twofa === 'no' ? 'No' : ''),
                    'reg_email' => $f['_reg_email'] ?? '', 'reg_phone' => $f['_reg_phone'] ?? '', 'recovery_key' => $open ? ($f['_recovery_key'] ?? '') : '',
                    'risk' => $c->risk === 'critical' ? 'High' : ucfirst($c->risk), 'rotation_days' => (string) ($c->rotation_days ?? ''),
                    'notes' => $c->isProtected() ? '' : ($c->notes ?? '')];
                foreach ($f as $k => $v) {
                    if (str_starts_with($k, '_')) continue;
                    $r[$k] = in_array($k, $secretKeys, true) && !$open ? '' : (is_bool($v) ? ($v ? 'Yes' : 'No') : (string) $v);
                }
                return $r;
            })->all();
            $sheets[] = ImportTemplate::sheet($type, $rows);
        }

        return $sheets;
    }

    protected function transferHistory(Request $request, string $kind, array $extra = [], ?array &$extraRows = null)
    {
        $u = $this->tenantUser($request);
        $f = $request->validate(['page' => ['nullable', 'integer', 'min:1'], 'per_page' => ['nullable', 'integer', 'min:1', 'max:100'], 'mine' => ['nullable', 'boolean'],
            'q' => ['nullable', 'string', 'max:100']]);

        $list = Transfer::where('client_id', $u->client_id)->where('kind', $kind)
            ->when(!$this->isAdmin($u) || ($f['mine'] ?? false), fn ($q) => $q->where('user_id', $u->id))
            ->when(trim((string) ($f['q'] ?? '')) !== '', fn ($q) => $this->transferSearch($q, $kind, $f['q']))
            ->orderByDesc('id');
        // The page with its total (count(*) over ()), its people (as with('user:id,name'))
        // and their user info, plus any $extra reads of the caller, in ONE round trip
        // (were a count, the rows, the users and the user info one after another).
        $per   = (int) ($f['per_page'] ?? self::PAGE_SIZE);
        $pg    = (int) ($f['page'] ?? 1);
        $pageQ = fn () => (clone $list)->forPage($pg, $per);
        $searching = trim((string) ($f['q'] ?? '')) !== '';
        if (!$searching) {
            // No search: the page reads its 10 rows off the (client, kind, user, id) index and
            // the total is a count of index entries (count(*) over () read every row of the
            // history first, ~100k on a seeded account).
            $q = [
                'page'  => $pageQ()->select('credvault_transfers.*'),
                'total' => (clone $list)->reorder()->selectRaw('count(*) as n'),
                'users' => $this->whereInOnce(User::query(), 'id', $pageQ()->select('credvault_transfers.user_id'))->select(['id', 'name']),
            ];
            foreach ($this->userInfoQueries($pageQ()->select('credvault_transfers.user_id'), true) as $k => $iq) $q["ui.{$k}"] = $iq;
            foreach ($extra as $k => $eq) $q["x.{$k}"] = $eq;
            $r = $this->fetchTogether($q);
        } else {
            /* A search is a scan of the whole history (substring match, no index can serve it):
               run it ONCE for the page and its total, then the page's people by id. Inside one
               round trip it ran six times over (page, users, user info, departments). */
            $q = ['page' => $pageQ()->select('credvault_transfers.*')->selectRaw('count(*) over () as cv_page_total')];
            foreach ($extra as $k => $eq) $q["x.{$k}"] = $eq;
            $r = $this->fetchTogether($q);
            $uids = array_values(array_unique(array_filter(array_map(fn ($x) => (int) ($x['user_id'] ?? 0), $r['page']))));
            $r += ['users' => [], 'ui.users' => [], 'ui.emps' => [], 'ui.deps' => []];
            if ($uids) {
                $q2 = ['users' => User::whereIn('id', $uids)->select(['id', 'name'])];
                foreach ($this->userInfoQueries($uids) as $k => $iq) $q2["ui.{$k}"] = $iq;
                $r = array_replace($r, $this->fetchTogether($q2));
            }
        }
        foreach ($extra as $k => $_) $extraRows[$k] = $r["x.{$k}"];

        $rows  = $this->hydrateRows(Transfer::class, $r['page']);
        $total = !$searching ? (int) ($r['total'][0]['n'] ?? 0)
            : ($rows->isNotEmpty() ? (int) $rows->first()->cv_page_total : ($pg > 1 ? (clone $list)->count() : 0));
        $people = User::hydrate($r['users'])->keyBy('id');
        $rows->each(function ($t) use ($people) {
            $t->offsetUnset('cv_page_total');
            $t->setRelation('user', $t->user_id ? $people->get((int) $t->user_id) : null);
        });
        $this->fillUserInfo(array_map(fn ($x) => (int) $x['id'], $r['ui.users']), ['users' => $r['ui.users'], 'emps' => $r['ui.emps'], 'deps' => $r['ui.deps']]);
        $page = new \Illuminate\Pagination\LengthAwarePaginator($rows, $total, $per, $pg, [
            'path' => \Illuminate\Pagination\Paginator::resolveCurrentPath(), 'pageName' => 'page',
        ]);
        $from = ($page->currentPage() - 1) * $page->perPage();

        return response()->json([
            'status'  => true,
            'data'    => collect($page->items())->values()->map(fn ($t, $i) => ['sr_no' => $from + $i + 1] + $this->transferRow($t, $u))->values(),
            'records' => $page->total(),
            'meta'    => $this->pageMeta($page),
        ], 200);
    }

    protected const IMPORT_ALIASES = [
        'name'     => ['name', 'title', 'account', 'service', 'credential name', 'credential'],
        'url'      => ['url', 'login_uri', 'website', 'uri', 'site', 'web site', 'link', 'login.uris.uri', 'login.uri'],
        'username' => ['username', 'login_username', 'user', 'login', 'email', 'user name', 'login name', 'login.username'],
        'password' => ['password', 'login_password', 'pass', 'secret', 'login.password'],
        'category' => ['category', 'folder', 'grouping', 'group', 'tags', 'type'],
        'notes'    => ['notes', 'note', 'extra', 'comments', 'comment', 'description'],
    ];

    protected function importColumnMap(array $headers): array
    {
        $map = [];
        foreach (self::IMPORT_ALIASES as $field => $aliases) {
            foreach ($aliases as $a) {
                if (in_array($a, $headers, true)) { $map[$field] = $a; break; }
            }
        }
        return $map;
    }

    protected function detectSource(array $h): string
    {
        $has = fn (...$k) => !array_diff($k, $h);

        return match (true) {
            $has('login_uri') || $has('login.username') => 'Bitwarden',
            $has('grouping', 'extra')                   => 'LastPass',
            $has('httprealm')                           => 'Firefox',
            $has('group', 'title')                      => 'KeePass',
            $has('title', 'type')                       => '1Password',
            $has('category', 'notes', 'name')           => 'CredVault sample',
            $has('name', 'url', 'username', 'password') => 'Chrome / Edge',
            default                                     => '',
        };
    }

    protected function importCacheKey(User $u, string $token): string
    {
        return "credvault:import:{$u->client_id}:{$u->id}:{$token}";
    }

    protected const STAGE_LABELS = ['admin' => 'Vault Admin', 'manager' => 'Reporting Manager', 'otp' => '2-Step Code'];

    protected function otpLabel(?Credential $c): string
    {
        return $c?->twofa_method === 'email' ? 'Email code' : 'Authenticator';
    }

    protected function row(Credential $c, User $u, array $pol, ?array $acc, ?AccessRequest $req, int $shareCount): array
    {
        $def   = Credential::typeDef($c->type);
        $rot   = $this->rotationState($c, $pol);
        $steps = $c->lockSteps();

        return [
            'id'                => $c->id,
            'code'              => $c->code,
            'critical_code'     => $c->criticalCode(),
            'vault'             => $c->vault,
            'type'              => $c->type,
            'type_label'        => $def['label'] ?? $c->type,
            'category_group'    => $c->category_group,
            'name'              => $c->name,
            'url'               => $c->url,
            'username'          => $c->username,
            'scope'             => $c->scope,
            'owner'             => ['id' => $c->owner_id, 'name' => $c->owner?->name, 'initials' => $this->initials($c->owner?->name), 'is_me' => $c->owner_id === $u->id],
            'department'        => $c->department_id ? ['id' => $c->department_id, 'name' => $c->department?->name] : null,
            'risk'              => $c->risk,
            'strength'          => (Credential::STRENGTH_LABELS[$c->strength] ?? '') ?: null,
            'strength_level'    => $c->strength,
            'has_password'      => $c->has_password,
            'twofa'             => $c->twofa,
            'two_step'          => $c->isCriticalVault() && $c->lock_otp ? [
                'method' => $c->twofa_method, 'label' => $this->otpLabel($c), 'linked' => $c->twoStepLinked(),
                'sent_to' => $c->twofa_method === 'email' ? Credential::maskEmail($c->twofa_email) : null,
            ] : null,
            'rotation_days'     => $c->rotation_days,
            'next_rotation_due' => $rot['due'],
            'rotation_state'    => $rot['state'],
            'protected'         => $steps !== [],
            'lock_steps'        => $steps,
            'access'            => $acc ? ['permission' => CredentialShare::PERMISSIONS[$acc[0]], 'via' => $acc[1],
                'shared_by'     => collect($this->sharedToMeBy($u, $c))->map(fn ($name, $id) => ['id' => $id, 'name' => $name])->values()->all()] : null,
            'can'               => $acc ? $this->canFlags($c, $acc) : null,
            'unlock'            => $steps
                ? ($this->opensDirectly($u, $c) ? ['state' => 'open', 'label' => 'Open — Vault Admin'] : $this->unlockState($req, $steps))
                : null,
            'active_shares'     => $shareCount,
            'created_at'        => $c->created_at?->toIso8601String(),
            'updated_at'        => $c->updated_at?->toIso8601String(),
        ];
    }

    protected function canFlags(Credential $c, array $acc): array
    {
        return [
            'reveal' => $acc[0] >= self::RANK_VIEW,
            'copy'   => $acc[0] >= self::RANK_COPY,
            'edit'   => $acc[0] >= self::RANK_FULL,
            'share'  => $acc[0] >= self::RANK_FULL,
            'delete' => $acc[0] >= self::RANK_FULL && $acc[1] !== 'share' && ($c->risk !== 'critical' || in_array($acc[1], ['owner', 'admin', 'branch'], true)),
            'remove' => $acc[1] === 'share',
            'edit_protection' => in_array($acc[1], ['owner', 'admin'], true),
        ];
    }

    protected function detail(Credential $c, User $u, array $acc, bool $plain = false): array
    {
        $pol   = Policy::for($u->client_id);
        $def   = Credential::typeDef($c->type);
        $steps = $c->lockSteps();
        $req   = $steps ? ($this->openRequestsFor($u, [$c->id])[$c->id] ?? null) : null;
        $open  = !$steps || $this->opensDirectly($u, $c) || ($req && $req->isLive());
        $c->loadMissing(['owner:id,name', 'department:id,name']);
        $shares = $this->liveShareCounts([$c->id])[$c->id]['n'] ?? 0;

        $out = $this->row($c, $u, $pol, $acc, $req, $shares);
        $out['locked']     = !$open;
        $out['updated_by'] = $this->userBrief($c->updated_by)?->name;

        if ($steps) {
            $out['unlock_plan'] = $this->unlockPlan($c, $u, $steps);
            if (array_key_exists($k = "pf.lastreq:{$u->id}:{$c->id}", $this->memo)) {
                $last = $this->memo[$k];
            } else {
                $last = AccessRequest::where('credential_id', $c->id)->where('requester_id', $u->id)
                    ->with($this->requestRelationsWithoutPeople())->orderByDesc('id')->first();
                if ($last) $this->loadRequestPeople([$last]);
            }
            $out['last_request'] = $last ? $this->requestRow($last, $u) : null;
        }

        if ($open) {
            $stored = $c->fields ?? [];
            $files  = collect($c->attachments ?? [])->keyBy('key');
            $plain = $plain && $acc[0] >= self::RANK_VIEW;
            $out['fields'] = collect($def['fields'])->filter(fn ($f) => $f['kind'] !== 'toggle')->map(function ($f) use ($stored, $files, $plain) {
                if ($f['kind'] === 'file') {
                    $file = $files->get($f['key']);
                    return ['key' => $f['key'], 'label' => $f['label'], 'kind' => 'file', 'value' => $file['name'] ?? null,
                        'masked' => false, 'has_value' => (bool) $file, 'attachment_key' => $file ? $f['key'] : null];
                }
                return [
                    'key' => $f['key'], 'label' => $f['label'], 'kind' => $f['kind'],
                    'value' => $f['secret'] && !$plain ? null : ($stored[$f['key']] ?? null),
                    'masked' => $f['secret'] && !$plain, 'secret' => $f['secret'], 'has_value' => filled($stored[$f['key']] ?? null),
                ];
            })->values();
            $out['recovery'] = [
                'reg_email' => $stored['_reg_email'] ?? null,
                'reg_phone' => $stored['_reg_phone'] ?? null,
                'has_recovery_key' => filled($stored['_recovery_key'] ?? null),
            ] + ($plain ? ['recovery_key' => $stored['_recovery_key'] ?? null] : []);
            $out['notes'] = $acc[0] >= self::RANK_VIEW ? $c->notes : null;
            $out['has_notes'] = filled($c->notes);
            $out['attachments'] = $files->reject(fn ($a, $k) => collect($def['fields'])->contains('key', $k))
                ->map(fn ($a) => collect($a)->except('path')->all())->values();
            if ($plain) {
                $vals = [];
                foreach ($def['fields'] as $f) {
                    $vals[$f['key']] = $f['kind'] === 'file' ? ($files->get($f['key'])['name'] ?? null)
                        : ($f['kind'] === 'toggle' ? $c->twofa : ($stored[$f['key']] ?? null));
                }
                $out['all_values'] = $vals + [
                    'reg_email' => $stored['_reg_email'] ?? null, 'reg_phone' => $stored['_reg_phone'] ?? null,
                    'recovery_key' => $stored['_recovery_key'] ?? null, 'notes' => $c->notes,
                ];
            }
        }

        if ($acc[0] >= self::RANK_FULL) {
            $out['shares'] = ($this->memo["pf.shares:{$c->id}"] ?? CredentialShare::live()->where('credential_id', $c->id)
                ->with(['recipientUser:id,name,designation,branch_id', 'recipientUser.branch:id,name', 'recipientDepartment:id,name', 'credential:' . implode(',', self::SHARE_CREDENTIAL_COLUMNS)])
                ->orderByDesc('id')->get())->map(fn ($s) => $this->shareRow($s, $u->client_id));
            $out['protection'] = [
                'admin'        => $c->lock_admin,
                'admin_user'   => ($lau = $this->userBrief($c->lock_admin_user_id)) ? ['id' => $lau->id, 'name' => $lau->name] : null,
                'manager'      => $c->lock_manager,
                'manager_user' => ($lmu = $this->userBrief($c->lock_manager_user_id)) ? ['id' => $lmu->id, 'name' => $lmu->name] : null,
                'otp'          => $c->lock_otp, 'otp_linked' => $c->twoStepLinked(),
                'otp_method'   => $c->twofa_method,
                'otp_email'    => $c->twofa_method === 'email' ? $c->twofa_email : null,
                'policy'       => ['admin' => $pol['cp_admin'], 'manager' => $pol['cp_manager'], 'otp' => $pol['cp_otp']],
            ];
        }

        return $out;
    }

    protected function unlockPlan(Credential $c, User $u, array $steps): array
    {
        $pol = Policy::for($u->client_id);
        $person = fn (?int $id, string $role) => ($x = $this->userBrief($id))
            ? ['id' => $x->id, 'name' => $x->name, 'initials' => $this->initials($x->name), 'role' => $role] : null;

        $out = [];
        foreach ($steps as $i => $s) {
            $branchAdmin = $this->branchAdminIds($u->branch_id, $u->client_id)[0] ?? null;
            $approver = match ($s) {
                'admin'   => $person($this->liveAdmin($branchAdmin ?: $pol['cp_admin_user_id'], $c->client_id), 'Vault Admin')
                    ?? ['id' => null, 'name' => 'Any Vault Admin', 'initials' => 'VA', 'role' => 'Vault Admin'],
                'manager' => $person($this->managerOf($u), 'Reporting Manager'),
                default   => null,
            };
            $out[] = ['step' => $i + 1, 'key' => $s, 'label' => $s === 'otp' ? $this->otpLabel($c) : self::STAGE_LABELS[$s], 'approver' => $approver,
                'ready' => $s !== 'manager' || $approver !== null];
        }

        return ['steps' => $out, 'of' => count($steps), 'durations' => array_values(array_filter(AccessRequest::DURATIONS, fn ($m) => $m <= $pol['cp_max_minutes'])),
            'asks_reason' => in_array('admin', $steps, true), 'default_minutes' => in_array('admin', $steps, true) ? 15 : AccessRequest::DEFAULT_MINUTES,
            'otp_method' => in_array('otp', $steps, true) ? $c->twofa_method : null,
            'otp_sent_to' => in_array('otp', $steps, true) && $c->twofa_method === 'email' ? Credential::maskEmail($c->twofa_email) : null];
    }

    protected function unlockState(?AccessRequest $r, array $steps): array
    {
        if (!$r) return ['state' => 'locked', 'label' => 'Approval needed'];
        if ($r->isLive()) {
            return ['state' => 'open', 'label' => 'Unlocked', 'request_id' => $r->id, 'expires_at' => $r->expires_at->toIso8601String(),
                'seconds_left' => max(0, (int) now()->diffInSeconds($r->expires_at, false)), 'total_seconds' => $r->duration_minutes * 60];
        }
        $stage = $r->currentStage();
        if (!$stage) return ['state' => 'locked', 'label' => 'Approval needed'];
        $order = $this->requestSteps($r);
        $n     = array_search($stage, $order, true) + 1;
        $who   = $stage === 'admin' ? ($r->adminUser?->name ?? 'Any Vault Admin') : ($stage === 'manager' ? $r->managerUser?->name : null);
        $needsForward = $stage === 'manager' && $r->manager_status !== 'pending';

        return [
            'state'         => $stage === 'otp' ? 'progress' : 'pending',
            'label'         => $needsForward
                ? 'Forward to ' . ($r->managerUser?->name ?? 'your reporting manager')
                : ($stage === 'otp' ? "Step {$n} of " . count($order) . ' · ' . $this->otpLabel($r->credential) : self::STAGE_LABELS[$stage] . ' · ' . $who),
            'stage'         => $stage,
            'needs_forward' => $needsForward,
            'waiting_for'   => $who ? ['name' => $who, 'role' => self::STAGE_LABELS[$stage]] : null,
            'step'          => ['number' => $n, 'of' => count($order)],
            'request_id'    => $r->id,
            'code'          => $r->code,
        ];
    }

    protected function requestSteps(AccessRequest $r): array
    {
        return array_keys(array_filter(['admin' => $r->admin_required, 'manager' => $r->manager_required, 'otp' => $r->otp_required]));
    }

    protected function requestRow(AccessRequest $r, User $u): array
    {
        $stage = $r->currentStage();
        $order = $this->requestSteps($r);
        $approvals = array_values(array_intersect($order, ['admin', 'manager']));
        $c = $r->credential;
        $info = $this->userInfo([$r->requester_id])[$r->requester_id] ?? [];

        $canDecide = $r->status === 'pending' && $r->requester_id !== $u->id && (
            ($stage === 'admin' && $this->canApproveAdmin($u, $r))
            || ($stage === 'manager' && $r->manager_user_id === $u->id)
        );
        $display = match (true) {
            $r->status === 'pending'                                 => 'pending',
            $r->status === 'rejected'                                => 'rejected',
            $r->status === 'cancelled'                               => 'cancelled',
            $r->status === 'locked' && $r->locked_reason === 'otp_failed' => 'reset',
            default                                                  => 'approved',
        };
        $statusLabel = match ($display) {
            'pending'   => ($stage === 'admin' || $stage === 'manager')
                ? 'Step ' . (array_search($stage, $approvals, true) + 1) . ' of ' . count($approvals) . ' · ' . self::STAGE_LABELS[$stage]
                : 'Waiting for the ' . ($c?->twofa_method === 'email' ? 'email code' : 'authenticator code'),
            'approved'  => match ($r->status) {
                'approved' => 'Approved · enter the ' . ($c?->twofa_method === 'email' ? 'email code' : 'authenticator code'),
                'unlocked' => $r->isLive() ? 'Unlocked' : 'Both approvals done',
                default    => 'Both approvals done',
            },
            'rejected'  => 'Rejected by ' . ($r->admin_status === 'rejected' ? 'Vault Admin' : 'Reporting Manager'),
            'cancelled' => 'Cancelled by requester',
            'reset'     => 'Too many wrong codes — request again',
        };
        $chip = fn (?User $x) => $x ? ['id' => $x->id, 'name' => $x->name, 'initials' => $this->initials($x->name)] : null;

        return [
            'id'               => $r->id,
            'code'             => $r->code,
            'credential'       => $c ? ['id' => $c->id, 'code' => $c->code, 'critical_code' => $c->criticalCode(), 'name' => $c->name, 'type' => $c->type,
                                        'type_label' => Credential::typeDef($c->type)['label'] ?? $c->type, 'category_group' => $c->category_group,
                                        'risk' => $c->risk, 'url' => $c->url, 'in_bin' => (bool) $c->deleted_at] : null,
            'requester'        => ['id' => $r->requester_id, 'name' => $r->requester?->name, 'initials' => $this->initials($r->requester?->name),
                                   'designation' => $info['designation'] ?? null, 'department' => $info['department'] ?? null,
                                   'role_line' => $info['role_line'] ?? null, 'is_me' => $r->requester_id === $u->id],
            'reason'           => $r->reason,
            'duration_minutes' => $r->duration_minutes,
            'duration_label'   => $r->duration_minutes >= 60 ? ($r->duration_minutes / 60) . ' hour' : "{$r->duration_minutes} min",
            'admin'            => $r->admin_required ? [
                'user'       => $chip($r->adminUser),
                'any_admin'  => !$r->admin_user_id,
                'status'     => $r->admin_status,
                'decided_at' => $r->admin_decided_at?->toIso8601String(),
                'decided_by' => $chip($r->adminDecider),
                'note'       => $r->admin_note,
            ] : null,
            'manager'          => $r->manager_required ? [
                'user'       => $chip($r->managerUser),
                'status'     => $r->manager_status ?? ($r->admin_status === 'rejected' ? 'not_required' : 'after_admin'),
                'decided_at' => $r->manager_decided_at?->toIso8601String(),
                'decided_by' => $chip($r->managerDecider),
                'note'       => $r->manager_note,
            ] : null,
            'otp'              => $r->otp_required ? [
                'method'        => $c?->twofa_method,
                'label'         => $this->otpLabel($c),
                'sent_to'       => $c?->twofa_method === 'email' ? Credential::maskEmail($c->twofa_email) : null,
                'verified_at'   => $r->otp_verified_at?->toIso8601String(),
                'attempts_left' => max(0, AccessRequest::MAX_OTP_ATTEMPTS - $r->otp_attempts),
            ] : null,
            'status'           => $r->status,
            'display_status'   => $display,
            'status_label'     => $statusLabel,
            'stage'            => $stage,
            'stage_label'      => $stage ? ($stage === 'otp' ? $this->otpLabel($c) : self::STAGE_LABELS[$stage]) : null,
            'steps'            => $order,
            'step'             => $stage ? ['number' => array_search($stage, $order, true) + 1, 'of' => count($order), 'label' => $stage === 'otp' ? $this->otpLabel($c) : self::STAGE_LABELS[$stage]] : null,
            'unlocked_at'      => $r->unlocked_at?->toIso8601String(),
            'expires_at'       => $r->expires_at?->toIso8601String(),
            'seconds_left'     => $r->isLive() ? max(0, (int) now()->diffInSeconds($r->expires_at, false)) : 0,
            'total_seconds'    => $r->duration_minutes * 60,
            'locked_reason'    => $r->locked_reason,
            'can'              => [
                'approve'    => $canDecide,
                'reject'     => $canDecide,
                'cancel'     => $r->requester_id === $u->id && in_array($r->status, ['pending', 'approved'], true),
                'verify_otp' => $r->requester_id === $u->id && $r->status === 'approved' && $stage === 'otp',
                'send_otp'   => $r->requester_id === $u->id && $r->status === 'approved' && $stage === 'otp' && $c?->twofa_method === 'email',
                'lock'       => $r->isLive() && ($r->requester_id === $u->id || $this->isAdmin($u)),
            ],
            'created_at'       => $r->created_at?->toIso8601String(),
        ];
    }

    protected const SHARE_STATE_LABELS = ['active' => 'Active', 'soon' => 'Expiring soon', 'expired' => 'Expired', 'revoked' => 'Revoked'];

    protected function shareRow(CredentialShare $s, ?int $clientId = null, ?string $tz = null, ?User $viewer = null): array
    {
        $c = $s->credential;
        $tz ??= config('app.timezone');
        $members = $s->recipient_type === 'team' && $clientId ? ($this->memberCounts($clientId)[$s->recipient_department_id] ?? 0) : null;
        $state = $s->state();
        $left = match (true) {
            $state === 'revoked'      => 'Revoked',
            !$s->expires_at           => 'No expiry',
            $s->expires_at->isPast()  => 'Expired',
            now()->diffInHours($s->expires_at) < 24 => max(1, (int) ceil(now()->diffInMinutes($s->expires_at) / 60)) . 'h left',
            default                   => ($d = (int) ceil(now()->diffInHours($s->expires_at) / 24)) . ' ' . Str::plural('day', $d) . ' left',
        };
        $mine = $viewer && ($s->shared_by === $viewer->id || $c?->owner_id === $viewer->id);

        return [
            'id'         => $s->id,
            'credential' => $c ? ['id' => $c->id, 'code' => $c->code, 'vault' => $c->vault ?? null, 'name' => $c->name, 'type' => $c->type,
                                  'type_label' => Credential::typeDef($c->type)['label'] ?? $c->type, 'category_group' => $c->category_group ?? null,
                                  'risk' => $c->risk, 'url' => $c->url ?? null, 'username' => $c->username ?? null,
                                  'created_on' => $c->created_at?->copy()->setTimezone($tz)->format('d/m/Y'),
                                  'updated_at' => $c->updated_at?->toIso8601String()] : null,
            'recipient'  => $s->recipient_type === 'user'
                ? ['type' => 'user', 'id' => $s->recipient_user_id, 'name' => $s->recipientUser?->name,
                   'initials' => $this->initials($s->recipientUser?->name), 'sub' => $s->recipientUser?->designation ?: 'Individual',
                   'branch' => $s->recipientUser?->branch?->name]
                : ['type' => 'team', 'id' => $s->recipient_department_id, 'name' => $s->recipientDepartment?->name,
                   'initials' => $this->initials($s->recipientDepartment?->name),
                   'members' => $members, 'sub' => 'Team' . ($members !== null ? " · {$members} members" : ''), 'branch' => null],
            'permission' => $s->permission,
            'permission_label' => ['use' => 'Use Only', 'view' => 'View', 'copy' => 'Copy', 'full' => 'Full Access'][$s->permission] ?? $s->permission,
            'reason'     => $s->reason,
            'shared_at'  => $s->created_at?->toIso8601String(),
            'shared_on'  => $s->created_at ? ['date' => $s->created_at->copy()->setTimezone($tz)->format('d/m/Y'), 'time' => $s->created_at->copy()->setTimezone($tz)->format('H:i')] : null,
            'updated_at' => $s->updated_at?->toIso8601String(),
            'expires_at' => $s->expires_at?->toIso8601String(),
            'expires'    => ['date' => $s->expires_at?->copy()->setTimezone($tz)->format('d/m/Y'), 'left' => $left],
            'revoked_at' => $s->revoked_at?->toIso8601String(),
            'state'      => $state,
            'status_label' => self::SHARE_STATE_LABELS[$state] ?? ucfirst($state),
            'can'        => $viewer ? [
                'view'   => (bool) $c,
                'share'  => (bool) $c && $mine && $state !== 'revoked',
                'revoke' => $mine && in_array($state, ['active', 'soon'], true),
            ] : null,
        ];
    }

    /**
     * The page's people (as with('user:id,name,user_type')) and credentials in ONE round
     * trip; returns the credentials for eventRows(). Was 2 queries one after the other.
     */
    protected function prefetchEvents(Collection $events): Collection
    {
        $userIds = $events->pluck('user_id')->filter()->unique()->values()->all();
        $credIds = $events->pluck('credential_id')->filter()->unique()->values()->all();
        $q = [];
        if ($userIds) $q['users'] = User::whereIn('id', $userIds)->select(['id', 'name', 'user_type']);
        if ($credIds) $q['creds'] = Credential::withTrashed()->whereIn('id', $credIds)->select(['id', 'risk', 'type', 'vault']);
        $r = $q ? $this->fetchTogether($q) : [];

        $users = User::hydrate($r['users'] ?? [])->keyBy('id');
        foreach ($events as $e) $e->setRelation('user', $e->user_id ? $users->get($e->user_id) : null);

        return Credential::hydrate($r['creds'] ?? [])->keyBy('id');
    }

    protected function eventRows(Collection $events, User $u, ?string $tz = null, ?Collection $creds = null): Collection
    {
        $creds ??= Credential::withTrashed()->whereIn('id', $events->pluck('credential_id')->filter()->unique()->all())
            ->get(['id', 'risk', 'type', 'vault'])->keyBy('id');
        $this->userInfo($events->pluck('user_id')->filter()->unique()->all());

        return $events->map(fn ($e) => $this->eventRow($e, $u, $creds->get($e->credential_id), $tz))->values();
    }

    protected function eventRow(AuditLog $e, User $u, ?Credential $c = null, ?string $tz = null): array
    {
        $info  = $e->user_id ? ($this->userInfo([$e->user_id])[$e->user_id] ?? []) : [];
        $local = $e->created_at->copy()->setTimezone($tz ?? self::AUDIT_TZ);
        $risk  = $c?->risk ? ucfirst($c->risk) : null;

        return [
            'id'             => $e->id,
            'event_id'       => 'EVT-' . $e->id,
            'at'             => $e->created_at->toIso8601String(),
            'date'           => $local->toDateString(),
            'time'           => $local->format('H:i'),
            'seconds'        => $local->format('s') . 's',
            'local_at'       => $local->toIso8601String(),
            'chip'           => $e->credential_id ? trim(($e->credential_code ?? '') . ($risk ? " · {$risk}" : ''), ' ·') : null,
            'actor'          => $e->user_id
                ? ['id' => $e->user_id, 'name' => $e->user_id === $u->id ? 'You' : $e->user?->name, 'full_name' => $e->user?->name,
                   'initials' => $this->initials($e->user?->name), 'role' => $info['role_line'] ?? 'Team member', 'is_me' => $e->user_id === $u->id]
                : ['id' => null, 'name' => 'System', 'full_name' => 'System', 'initials' => 'SY', 'role' => 'CredVault', 'is_me' => false],
            'action'         => $e->action,
            'label'          => AuditLog::ACTIONS[$e->action][0] ?? $e->action,
            'verb'           => AuditLog::VERBS[$e->action] ?? $e->action,
            'severity'       => $e->severity,
            'severity_label' => AuditLog::SEVERITY_LABELS[$e->severity] ?? $e->severity,
            'credential'     => $e->credential_id
                ? ['id' => $e->credential_id, 'code' => $e->credential_code, 'name' => $e->credential_name, 'risk' => $c?->risk, 'risk_label' => $risk,
                   'type' => $c?->type, 'vault' => $c?->vault]
                : null,
            'sentence'       => trim(($e->user_id ? ($e->user_id === $u->id ? 'You' : $e->user?->name) : 'System') . ' ' . (AuditLog::VERBS[$e->action] ?? $e->action)
                . ' ' . ($e->credential_name ?? ($e->credential_id ? $e->credential_code : ''))),
            'target'         => $e->credential_id ? $e->credential_code : 'Vault settings',
            'module'         => $e->module,
            'detail'         => $e->detail,
            'ip'             => $e->ip,
        ];
    }

    protected function transferSearch(Builder $q, string $kind, string $term): Builder
    {
        $t = mb_strtolower(trim($term));
        $like = $this->likeTerm($term);
        $hit = fn (array $labels) => array_keys(array_filter($labels, fn ($l) => str_contains(mb_strtolower($l), $t)));
        $formats = $hit(Transfer::FORMAT_LABELS);
        $scopes = $hit(Transfer::SCOPE_LABELS);
        $types = $kind === 'import' ? $hit(collect(array_keys(Credential::TYPES))->mapWithKeys(fn ($k) => [$k => Credential::typeDef($k)['label'] ?? $k])->all()) : [];
        $done = $kind === 'import' ? 'imported' : 'downloaded';

        return $q->where(function ($w) use ($like, $formats, $scopes, $types, $t, $done, $kind) {
            foreach (['code', 'file_name', 'source'] as $col) $w->orWhereRaw("lower(coalesce(credvault_transfers.{$col}, '')) like ?", [$like]);
            $w->orWhereHas('user', fn ($x) => $x->whereRaw("lower(coalesce(name, '')) like ?", [$like]));
            if ($formats) $w->orWhereIn('format', $formats);
            if ($scopes) $w->orWhereIn('scope', $scopes);
            if ($types) $w->orWhereIn('credential_type', $types);
            if (str_contains('failed', $t)) $w->orWhere('status', 'failed');
            if (str_contains($done, $t)) $w->orWhere('status', '!=', 'failed');
            if ($kind === 'backup') {
                if (str_contains('password locked', $t)) $w->orWhere('locked', true);
                if (str_contains('not locked', $t)) $w->orWhere('locked', false);
            }
        });
    }

    protected function transferRow(Transfer $t, ?User $u = null): array
    {
        $scopeLabel = Transfer::SCOPE_LABELS[$t->scope] ?? $t->scope;
        $kb = $t->size_bytes !== null ? max(1, (int) round($t->size_bytes / 1024)) . ' KB' : null;

        return [
            'id' => $t->id, 'code' => $t->code, 'kind' => $t->kind,
            'scope' => $t->scope, 'scope_label' => $scopeLabel,
            'format' => $t->format, 'format_label' => Transfer::FORMAT_LABELS[$t->format] ?? strtoupper((string) $t->format),
            'file_name' => $t->file_name, 'source' => $t->source,
            'source_line' => $t->kind === 'import' ? trim(($t->source ?? '') . ' · into ' . $scopeLabel, ' ·') : null,
            'type' => $t->credential_type, 'type_label' => $t->credential_type ? (Credential::typeDef($t->credential_type)['label'] ?? $t->credential_type) : null,
            'items' => $t->items, 'skipped' => $t->skipped, 'weak' => $t->weak, 'duplicates' => $t->duplicates, 'failed' => (int) $t->failed,
            'size_bytes' => $t->size_bytes, 'size_label' => $t->status === 'failed' && !$t->size_bytes ? null : $kb,
            'include_passwords' => $t->include_passwords, 'locked' => $t->locked,
            'protection' => $t->kind === 'backup' ? ($t->locked ? 'Password locked' : 'Not locked') : null,
            'status' => $t->status,
            'status_label' => $t->status === 'failed' ? 'Failed' : ['backup' => 'Downloaded', 'import' => 'Imported', 'export' => 'Downloaded'][$t->kind] ?? 'Done',
            'failure_reason' => $t->failure_reason,
            'by' => $t->user?->name, 'by_id' => $t->user_id, 'by_me' => $u ? $t->user_id === $u->id : null,
            'by_display' => $u && $t->user_id === $u->id ? 'You' : $t->user?->name, 'by_initials' => $this->initials($t->user?->name),
            'by_role' => ($this->userInfo([$t->user_id])[$t->user_id]['role_line'] ?? null),
            'at' => $t->created_at?->toIso8601String(),
        ];
    }

    protected function userInfo(array $ids): array
    {
        $missing = $this->userInfoMissing($ids);
        if ($missing) $this->fillUserInfo($missing, $this->fetchTogether($this->userInfoQueries($missing)));

        return array_intersect_key($this->memo['userInfo'], array_flip($ids));
    }

    /** Ids userInfo() has not read yet in this request. */
    protected function userInfoMissing(array $ids): array
    {
        $this->memo['userInfo'] ??= [];

        return array_values(array_diff(array_filter($ids), array_keys($this->memo['userInfo'])));
    }

    /**
     * Users, their employee rows (designation name read in the same query) and the
     * departments of either: sent in ONE round trip (fetchTogether), alone or with other reads.
     */
    /** @param array|\Illuminate\Database\Eloquent\Builder $missing ids, or a query selecting them */
    /** $page: $missing is a page sub-query (ORDER BY … LIMIT): read it once (whereInOnce()). */
    protected function userInfoQueries(array|Builder $missing, bool $page = false): array
    {
        $in = fn ($q, string $col) => $page && $missing instanceof Builder ? $this->whereInOnce($q, $col, $missing) : $q->whereIn($col, $missing);

        return [
            'users' => $in(User::query(), 'id')->select(['id', 'name', 'designation', 'department_id', 'employee_code', 'client_id', 'user_type']),
            'emps'  => $in(Employee::query(), 'user_id')->select(['id', 'user_id', 'department_id', 'designation_id'])
                ->addSelect(['designation_name' => Designations::select('name')
                    ->whereColumn('master_designations.id', 'employees.designation_id')->limit(1)]),
            'deps'  => Departments::where(fn ($w) => $w
                ->whereIn('id', $in(User::query(), 'id')->whereNotNull('department_id')->select('department_id'))
                ->orWhereIn('id', $in(Employee::query(), 'user_id')->whereNotNull('department_id')->select('department_id')))
                ->select(['id', 'name']),
        ];
    }

    /**
     * whereIn($col, $sub) for a page sub-query (ORDER BY … LIMIT, a few ids), written as
     * $col = any(array($sub)) so the page runs once (an InitPlan). As IN ($sub) the planner
     * may make it a semi join that runs the page again for every row of the outer table when
     * its row estimate is off (Audit Logs: the page 39 times, 141 ms, for a page with no
     * rows). Same rows: NULLs in the page match nothing either way. Not for large sub-queries:
     * IN hashes them, = any() compares every element.
     */
    protected function whereInOnce($q, string $col, $sub, string $boolean = 'and')
    {
        $base = $sub instanceof Builder ? $sub->toBase() : $sub;

        return $q->whereRaw(DB::getQueryGrammar()->wrap($col) . ' = any(array(' . $base->toSql() . '))', $base->getBindings(), $boolean);
    }

    /** @param array{users: array, emps: array, deps: array} $r rows of userInfoQueries($missing) */
    protected function fillUserInfo(array $missing, array $r): void
    {
        $this->memo['userInfo'] ??= [];
        $emps = collect($r['emps'])->keyBy('user_id');   // a later row for the same user wins, as before
        $deps = collect($r['deps'])->pluck('name', 'id');
        foreach ($r['users'] as $x) {
            $e = $emps->get($x['id']);
            $designation = ($e['designation_name'] ?? null) ?: $x['designation'];
            $department  = $deps[$x['department_id'] ?: ($e['department_id'] ?? null)] ?? null;
            $role = $x['user_type'] === 'client_admin' ? 'Vault Administrator'
                : (trim(($designation ?: '') . ($department ? ' · ' . $department : ''), ' ·') ?: 'Team member');
            $this->memo['userInfo'][$x['id']] = ['designation' => $designation, 'department' => $department, 'role_line' => $role];
        }
        foreach (array_diff($missing, array_column($r['users'], 'id')) as $gone) $this->memo['userInfo'][$gone] = [];
    }

    /**
     * The users (user or employee record) in a department whose name matches $like, as a
     * sub-query for whereIn() (was three queries one after another before the search).
     */
    protected function usersInDepartmentsLike(int $clientId, string $like): \Illuminate\Database\Query\Builder
    {
        $deps = Departments::where(fn ($w) => $w->whereNull('client_id')->orWhere('client_id', $clientId))
            ->whereRaw('lower(name) like ?', [$like])->select('id');

        return User::where('client_id', $clientId)->whereIn('department_id', $deps)->select('id')->toBase()
            ->union(Employee::where('client_id', $clientId)->whereIn('department_id', $deps)->whereNotNull('user_id')->select('user_id')->toBase());
    }

    protected function visibleQuery(User $u, bool $branchCritical = false): Builder
    {
        $heads  = $this->headedDepts($u);
        $admin  = $this->isAdmin($u);
        $branch = $this->adminBranchOf($u);
        $down   = $this->downlineIds($u);
        $critBranch = ($branchCritical && !$admin) ? ($branch ?? ($u->branch_id ? (int) $u->branch_id : null)) : null;

        $overseen = $this->overseenUserIds($u);

        return Credential::where('credvault_credentials.client_id', $u->client_id)->where(function ($w) use ($u, $heads, $admin, $branch, $down, $critBranch, $overseen) {
            $w->where('owner_id', $u->id)->orWhereIn('credvault_credentials.id', $this->sharedWithMeIds($u));
            if ($critBranch) $w->orWhere(fn ($t) => $t->where('vault', 'critical')->where('credvault_credentials.branch_id', $critBranch));
            if ($overseen) $w->orWhereIn('owner_id', $overseen);
            if ($admin) {
                $w->orWhere('scope', 'team');
                return;
            }
            if ($heads) $w->orWhere(fn ($t) => $t->where('scope', 'team')->whereIn('department_id', $heads));
            if ($branch) {
                $below = User::where('client_id', $u->client_id)->whereNotIn('user_type', self::ADMIN_TYPES);
                $w->orWhere(fn ($t) => $t->where('scope', 'team')->where(fn ($b) => $b
                    ->whereIn('owner_id', (clone $below)->where('branch_id', $branch)->select('id'))
                    ->orWhere(fn ($x) => $x->where('credvault_credentials.branch_id', $branch)->whereIn('owner_id', (clone $below)->select('id')))));
            }
            if ($down) $w->orWhere(fn ($t) => $t->where('scope', 'team')->whereIn('owner_id', $down));
        });
    }

    protected const ADMIN_TYPES = ['super_admin', 'client_admin', 'branch_user'];

    protected const LEVEL_ORDER = ['admin' => 0, 'hod' => 1, 'tl' => 2, 'exec' => 3, 'emp' => 4, 'intern' => 5];

    protected function adminBranchOf(User $u): ?int
    {
        return $u->isBranchUser() && $u->branch_id ? (int) $u->branch_id : null;
    }

    protected function opensDirectly(User $u, Credential $c): bool
    {
        $branch = $this->adminBranchOf($u);
        if ($branch === null) return false;
        if ((int) $c->branch_id === $branch) return true;
        $ob = $this->memo("ownerbranch:{$c->owner_id}", fn () => (int) (User::whereKey($c->owner_id)->value('branch_id') ?? 0));

        return $ob === $branch;
    }

    protected function branchAdminIds(?int $branchId, int $clientId): array
    {
        if (!$branchId) return [];

        return $this->memo("badmins:{$clientId}:{$branchId}", fn () => User::where('client_id', $clientId)
            ->where('user_type', 'branch_user')->where('status', 'active')->where('branch_id', (int) $branchId)
            ->orderBy('id')->pluck('id')->map(fn ($i) => (int) $i)->all());
    }

    protected function requestBranch(AccessRequest $r): ?int
    {
        return ($r->requester?->branch_id ?: $r->credential?->branch_id) ? (int) ($r->requester?->branch_id ?: $r->credential->branch_id) : null;
    }

    protected function canApproveAdmin(User $u, AccessRequest $r): bool
    {
        if ($r->admin_user_id) return (int) $r->admin_user_id === (int) $u->id || $this->isAdmin($u);

        return in_array((int) $u->id, $this->branchAdminIds($this->requestBranch($r), $r->client_id), true) || $this->isAdmin($u);
    }

    protected function binAdmin(User $u): bool
    {
        return $this->isAdmin($u) || $this->adminBranchOf($u) !== null;
    }

    protected function downlineIds(User $u): array
    {
        return $this->memo("down:{$u->id}", function () use ($u) {
            $me = $this->employeeOf($u);
            [$children, $userOf, $underUser] = $this->reportingTree($u->client_id);

            $out = []; $seen = $me ? [$me->id => true] : []; $queue = [];
            foreach (array_merge($me ? ($children[$me->id] ?? []) : [], $underUser[$u->id] ?? []) as $kid) {
                if (isset($seen[$kid])) continue;
                $seen[$kid] = true; $queue[] = $kid;
                if (($uid = $userOf[$kid] ?? null) && $uid !== $u->id) $out[$uid] = $uid;
            }
            while ($queue) {
                $e = array_shift($queue);
                foreach (array_merge($children[$e] ?? [], isset($userOf[$e]) ? ($underUser[$userOf[$e]] ?? []) : []) as $kid) {
                    if (isset($seen[$kid])) continue;
                    $seen[$kid] = true;
                    $queue[] = $kid;
                    if (($uid = $userOf[$kid] ?? null) && $uid !== $u->id) $out[$uid] = $uid;
                }
            }
            return array_values($out);
        });
    }

    protected function reportingTree(int $clientId): array
    {
        return $this->memo("tree:{$clientId}", function () use ($clientId) {
            [$empQ, $codeQ] = $this->reportingTreeQueries($clientId);

            return $this->treeFrom($empQ->get(), $codeQ->get());
        });
    }

    /** The two reads the reporting tree is built from: every employee, and users by employee code. */
    protected function reportingTreeQueries(int $clientId): array
    {
        return [
            Employee::where('client_id', $clientId)->select(['id', 'user_id', 'emp_code', 'reporting_manager_id', 'reporting_manager_user_id']),
            User::where('client_id', $clientId)->whereNotNull('employee_code')->select(['id', 'employee_code']),
        ];
    }

    /**
     * @param iterable<object|array> $emps    rows of the employee read
     * @param iterable<object|array> $codeRows rows of the users-by-code read (a later duplicate code wins, as pluck() did)
     */
    protected function treeFrom(iterable $emps, iterable $codeRows): array
    {
            $emps   = collect($emps)->map(fn ($e) => (object) [
                'id' => (int) data_get($e, 'id'), 'user_id' => data_get($e, 'user_id'), 'emp_code' => data_get($e, 'emp_code'),
                'reporting_manager_id' => data_get($e, 'reporting_manager_id'), 'reporting_manager_user_id' => data_get($e, 'reporting_manager_user_id'),
            ]);
            $byCode = [];
            foreach ($codeRows as $r) $byCode[data_get($r, 'employee_code')] = data_get($r, 'id');
            $userOf = [];
            foreach ($emps as $e) {
                $uid = $e->user_id ?: ($e->emp_code ? ($byCode[$e->emp_code] ?? null) : null);
                if ($uid) $userOf[$e->id] = (int) $uid;
            }
            $children = $underUser = [];
            foreach ($emps as $e) {
                if ($e->reporting_manager_id && (int) $e->reporting_manager_id !== $e->id) $children[(int) $e->reporting_manager_id][] = $e->id;
                elseif ($e->reporting_manager_user_id) $underUser[(int) $e->reporting_manager_user_id][] = $e->id;
            }
            return [$children, $userOf, $underUser];
    }

    protected function levelOfUser(?User $x): string
    {
        if (!$x) return 'emp';
        if (in_array($x->user_type, self::ADMIN_TYPES, true)) return 'admin';
        return $this->levelOf($this->userInfo([$x->id])[$x->id]['designation'] ?? $x->designation);
    }

    protected function shareBranchOf(User $u): ?int
    {
        if ($this->isAdmin($u)) return null;

        return $u->branch_id ? (int) $u->branch_id : null;
    }

    protected function sharedToMeBy(User $u, Credential $c): array
    {
        return $this->memo("sharedby:{$u->id}:{$c->id}", function () use ($u, $c) {
            $dept = $this->teamShareDept($u);

            return CredentialShare::live()->where('client_id', $u->client_id)->where('credential_id', $c->id)
                ->where(function ($w) use ($u, $dept) {
                    $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
                    if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
                })
                ->whereNotNull('shared_by')->where('shared_by', '!=', $u->id)
                ->with('sharer:id,name')->get(['id', 'shared_by'])
                ->mapWithKeys(fn ($s) => [(int) $s->shared_by => $s->sharer?->name ?? 'Someone'])->all();
        });
    }

    /**
     * Batch-load sharedToMeBy() for a whole page: one query instead of one per row.
     * Seeds the same memo keys, so row() reads them without touching the DB.
     */
    protected function primeSharedToMeBy(User $u, array $ids): void
    {
        $ids = array_values(array_filter($ids, fn ($id) => !array_key_exists("sharedby:{$u->id}:{$id}", $this->memo)));
        if (!$ids) return;
        $dept = $this->teamShareDept($u);

        $by = array_fill_keys($ids, []);
        $this->whereIds(CredentialShare::live()->where('client_id', $u->client_id), 'credential_id', $ids)
            ->where(function ($w) use ($u, $dept) {
                $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
                if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
            })
            ->whereNotNull('shared_by')->where('shared_by', '!=', $u->id)
            ->with('sharer:id,name')->orderBy('id')->get(['id', 'credential_id', 'shared_by'])
            ->each(function ($s) use (&$by) { $by[$s->credential_id][(int) $s->shared_by] = $s->sharer?->name ?? 'Someone'; });

        foreach ($by as $id => $map) $this->memo["sharedby:{$u->id}:{$id}"] = $map;
    }

    protected function sharedWithMeIds(User $u)
    {
        $dept = $this->teamShareDept($u);

        return CredentialShare::live()->where('client_id', $u->client_id)->where(function ($w) use ($u, $dept) {
            $w->where(fn ($x) => $x->where('recipient_type', 'user')->where('recipient_user_id', $u->id));
            if ($dept) $w->orWhere(fn ($x) => $x->where('recipient_type', 'team')->where('recipient_department_id', $dept));
        })->select('credential_id');
    }

    protected const TEAM_OWNER_COLUMNS = ['id', 'name', 'user_type', 'branch_id', 'designation', 'department_id', 'employee_code', 'client_id'];

    protected function accessMap(Collection $creds, User $u, bool $primeSharers = false): array
    {
        if ($creds->isEmpty()) return [];

        // The columns accessMapRows() reads, straight from each row (none of them has a
        // cast or accessor), keeping the collection's keys.
        $rows = [];
        foreach ($creds as $k => $c) $rows[$k] = $c->getAttributes();

        return $this->accessMapRows($rows, $u, $primeSharers);
    }

    /**
     * accessMap() over raw rows (id, owner_id, scope, vault, branch_id, department_id):
     * credential id => [rank, via]. Password Health calls it with plain query rows.
     */
    protected function accessMapRows(array $raw, User $u, bool $primeSharers = false): array
    {
        if (!$raw) return [];

        $dept   = $this->teamShareDept($u);
        $heads  = $this->headedDepts($u);
        $admin  = $this->isAdmin($u);
        $branch = $this->adminBranchOf($u);
        $critBranch = $admin ? null : ($branch ?? ($u->branch_id ? (int) $u->branch_id : null));
        $down   = array_flip($this->downlineIds($u));
        $rows = [];
        foreach ($raw as $k => $a) {
            $rows[$k] = ['id' => $a['id'] ?? null, 'owner_id' => $a['owner_id'] ?? null, 'scope' => $a['scope'] ?? null, 'vault' => $a['vault'] ?? null,
                'branch_id' => $a['branch_id'] ?? null, 'department_id' => $a['department_id'] ?? null];
        }
        $needOverseen = false;
        foreach ($rows as $a) {
            if ($a['scope'] !== 'team' && $a['vault'] !== 'critical' && $a['owner_id'] !== $u->id) { $needOverseen = true; break; }
        }
        $overseen = $needOverseen ? array_flip($this->overseenUserIds($u)) : [];
        $myRank = min(self::LEVEL_ORDER[$this->levelOfUser($u)], $heads ? self::LEVEL_ORDER['hod'] : PHP_INT_MAX);
        // As $creds->where('scope', 'team')->pluck('owner_id')->unique()->all() (same order, same keys).
        $teamOwners = [];
        foreach ($rows as $k => $a) if ($a['scope'] == 'team') $teamOwners[$k] = $a['owner_id'];
        $teamOwners = array_unique($teamOwners, SORT_REGULAR);
        $owners = $teamOwners && !$admin
            ? ($this->memo['pf.owners:' . implode(',', $teamOwners)] ?? User::whereIn('id', $teamOwners)
                ->get(self::TEAM_OWNER_COLUMNS)->keyBy('id'))
            : collect();
        // levelOfUser() below runs once per owner; warm userInfo for all of them in
        // one batch (4 queries total) instead of 4 queries per owner.
        if ($owners->isNotEmpty()) $this->userInfo($owners->keys()->map(fn ($i) => (int) $i)->all());
        $shareRank = [];
        $credIds  = array_values(array_column($rows, 'id'));
        $myShares = $this->memo[$this->mySharesKey($credIds, $dept, $primeSharers)]
            ?? $this->mySharesQuery($credIds, $u, $dept, $primeSharers)->get();
        $myShares->each(function ($s) use (&$shareRank) {
            $shareRank[$s->credential_id] = max($shareRank[$s->credential_id] ?? -1, CredentialShare::rank($s->permission));
        });

        $out = [];
        foreach ($rows as $c) {
            if ($c['owner_id'] === $u->id) { $out[$c['id']] = [self::RANK_FULL, 'owner']; continue; }
            $best = null;
            if ($c['scope'] === 'team') {
                $owner = $owners->get($c['owner_id']);
                $below = $owner && self::LEVEL_ORDER[$this->levelOfUser($owner)] > $myRank;
                if ($admin) $best = [self::RANK_FULL, 'admin'];
                elseif ($branch && $owner && !in_array($owner->user_type, self::ADMIN_TYPES, true)
                    && ((int) $owner->branch_id === $branch || (int) $c['branch_id'] === $branch)) $best = [self::RANK_FULL, 'branch'];
                elseif (isset($down[$c['owner_id']])) $best = [self::RANK_FULL, 'manager'];
                elseif ($c['department_id'] && in_array($c['department_id'], $heads, true)) $best = $below ? [self::RANK_FULL, 'hod'] : [self::RANK_COPY, 'team'];
            }
            if (!$best && $c['scope'] !== 'team' && $c['vault'] !== 'critical' && isset($overseen[$c['owner_id']])) {
                $best = [self::RANK_VIEW, 'oversee'];
            }
            if (!$best && $critBranch && $c['vault'] === 'critical' && (int) $c['branch_id'] === $critBranch) {
                $best = [self::RANK_VIEW, 'branch_critical'];
            }
            if (isset($shareRank[$c['id']]) && (!$best || $shareRank[$c['id']] > $best[0])) $best = [$shareRank[$c['id']], 'share'];
            if ($best) $out[$c['id']] = $best;
        }

        // Fill primeSharedToMeBy()'s memo from the rows just read: it asked the same
        // question (live shares to me / my team for these ids) with client_id and
        // shared_by filters, which are applied here in PHP. One query instead of two.
        if ($primeSharers) {
            $by = [];
            foreach (array_keys($out) as $id) {
                if (!array_key_exists("sharedby:{$u->id}:{$id}", $this->memo)) $by[$id] = [];
            }
            $rows = $myShares->filter(fn ($s) => array_key_exists($s->credential_id, $by)
                && (int) $s->client_id === (int) $u->client_id
                && $s->shared_by !== null && (int) $s->shared_by !== (int) $u->id)->sortBy('id');
            if ($rows->isNotEmpty()) $rows->loadMissing('sharer:id,name');   // prefetchPage() sets it on a list page
            foreach ($rows as $s) $by[$s->credential_id][(int) $s->shared_by] = $s->sharer?->name ?? 'Someone';
            foreach ($by as $id => $map) $this->memo["sharedby:{$u->id}:{$id}"] = $map;
        }

        return $out;
    }

    protected function findCredential(User $u, int $id, int $min = self::RANK_USE, string $message = 'You do not have permission for this.'): array
    {
        // show() reads the row (owner / department set) with the permission check: pf.cred.
        // Otherwise the row, its owner and department come back in ONE query.
        $c   = ($this->memo["pf.cred:{$id}"] ?? null)
            ?? $this->loadCredentialRow($u, $id)
            ?? $this->reject('Credential not found.', null, 404);
        // The owner always has Full Access — accessMap returns exactly this for an
        // owned row too. Short-circuit it so opening your OWN credential skips the
        // full access-map build (reporting tree, downline, share lookups): several
        // remote round-trips saved on the common edit/open path.
        // A non-owner's access depends on the team context: read what is missing in one round trip.
        if ($c->owner_id !== $u->id) $this->warmContext($u, ['emp', 'tree', 'heads', 'overseen', 'teamdept']);
        $acc = $c->owner_id === $u->id
            ? [self::RANK_FULL, 'owner']
            : ($this->accessMap(collect([$c]), $u)[$c->id] ?? $this->reject('Credential not found.', null, 404));
        if ($acc[0] < $min) $this->reject($message, null, 403);

        return [$c, $acc];
    }

    protected function findInVault(User $u, int $id, string $vault, int $min = self::RANK_USE, string $message = 'You do not have permission for this.'): array
    {
        [$c, $acc] = $this->findCredential($u, $id, self::RANK_USE);
        if ($c->vault !== $vault) {
            $this->reject('This credential is in the ' . ($c->vault === 'critical' ? 'Critical Vault' : 'Normal Vault (My Vault)') . ' — open it there.', null, 404);
        }
        if ($acc[0] < $min) $this->reject($message, null, 403);

        return [$c, $acc];
    }

    protected function openRequestsFor(User $u, array $ids): array
    {
        if (!$ids) return [];
        if (array_key_exists($k = "pf.openreq:{$u->id}:" . implode(',', $ids), $this->memo)) return $this->memo[$k];

        return $this->whereIds(AccessRequest::where('requester_id', $u->id), 'credential_id', $ids)->whereIn('status', AccessRequest::OPEN)
            ->with(['adminUser:id,name', 'managerUser:id,name'])
            ->orderByRaw("case when status = 'unlocked' then 0 else 1 end")->get()
            ->unique('credential_id')->keyBy('credential_id')->all();
    }

    protected function isAdmin(User $u): bool
    {
        return $this->memo("admin:{$u->id}", fn () => $u->isClientAdmin());
    }

    protected function assertAdmin(User $u): void
    {
        if (!$this->isAdmin($u)) $this->reject('Only a Vault Admin can change CredVault Policies.', null, 403);
    }

    protected function liveAdmin(?int $id, int $clientId): ?int
    {
        if (!$id) return null;
        $id = (int) $id;

        return $this->memo("liveadmin:{$clientId}:{$id}", function () use ($id, $clientId) {
            if (in_array($id, $this->adminIds($clientId), true)) return $id;
            return User::whereKey($id)->where('client_id', $clientId)
                ->where('user_type', 'branch_user')->where('status', 'active')->exists() ? $id : null;
        });
    }

    protected function namedAdmin(AccessRequest $r): ?int
    {
        return $this->liveAdmin($r->admin_user_id, $r->client_id);
    }

    protected function adminIds(int $clientId): array
    {
        $ids = $this->memo("admins:{$clientId}", fn () => User::where('client_id', $clientId)->where('user_type', 'client_admin')
            ->where('status', 'active')->pluck('id')->map(fn ($i) => (int) $i)->all());
        return $ids;
    }

    protected function employeeOf(User $u): ?Employee
    {
        return $this->memo("emp:{$u->id}", fn () => $this->employeeOfQuery($u)->first());
    }

    protected function employeeOfQuery(User $u): Builder
    {
        return Employee::where('client_id', $u->client_id)
            ->where(fn ($w) => $w->where('user_id', $u->id)->when($u->employee_code, fn ($x) => $x->orWhere('emp_code', $u->employee_code)))
            ->orderByRaw('case when user_id = ? then 0 else 1 end', [$u->id])
            ->select(['id', 'user_id', 'emp_code', 'client_id', 'department_id', 'reporting_manager_id', 'reporting_manager_user_id'])
            ->limit(1);
    }

    protected function reportsSubtree(User $u): array
    {
        return $this->downlineIds($u);
    }

    protected function deptOf(User $u): ?int
    {
        return $this->memo("dept:{$u->id}", function () use ($u) {
            $id = $u->department_id ?: $this->employeeOf($u)?->department_id;
            return $id ? (int) $id : null;
        });
    }

    protected function managesMember(User $u, User $m): bool
    {
        if ((int) $m->id === (int) $u->id) return false;
        if ($this->isAdmin($u)) return true;
        $branch = $this->adminBranchOf($u);
        if ($branch && (int) $m->branch_id === $branch) return true;
        $mDept = $this->deptOf($m);
        if ($mDept && in_array($mDept, $this->headedDepts($u), true)) return true;

        return in_array((int) $m->id, $this->downlineIds($u), true);
    }

    protected function overseenUserIds(User $u): array
    {
        return $this->memo("overseen:{$u->id}", function () use ($u) {
            if ($this->isAdmin($u)) {
                return $this->memo("clientusers:{$u->id}", fn () => $this->clientUsersQuery($u)->pluck('id')->map(fn ($i) => (int) $i)->all());
            }
            $ids = $this->downlineIds($u);
            if ($branch = $this->adminBranchOf($u)) {
                $ids = array_merge($ids, $this->memo("branchusers:{$u->id}:{$branch}",
                    fn () => $this->branchUsersQuery($u, $branch)->pluck('id')->map(fn ($i) => (int) $i)->all()));
            }
            if ($heads = $this->headedDepts($u)) {
                /* Fetched with the context round trip when it ran: every
                   user in any department of the user's employee rows, cut
                   down here to the ones they head. */
                $ids = array_merge($ids, array_key_exists("deptusers:{$u->id}", $this->memo)
                    ? array_values(array_map(fn ($r) => (int) $r['id'], array_filter($this->memo["deptusers:{$u->id}"],
                        fn ($r) => in_array((int) $r['department_id'], $heads, true))))
                    : User::where('client_id', $u->client_id)->whereIn('department_id', $heads)
                        ->where('id', '!=', $u->id)->pluck('id')->map(fn ($i) => (int) $i)->all());
            }

            return array_values(array_unique(array_map('intval', $ids)));
        });
    }

    /** Everyone else in the client — what a Vault Admin oversees. */
    protected function clientUsersQuery(User $u): Builder
    {
        return User::where('client_id', $u->client_id)->where('id', '!=', $u->id)->select('id');
    }

    /** Non-admin users of the branch a Branch Admin runs. */
    protected function branchUsersQuery(User $u, int $branch): Builder
    {
        return User::where('client_id', $u->client_id)->whereNotIn('user_type', self::ADMIN_TYPES)
            ->where('branch_id', $branch)->where('id', '!=', $u->id)->select('id');
    }

    /** The departments this user heads — they read their department's team credentials. */
    protected function headedDepts(User $u): array
    {
        return $this->memo("heads:{$u->id}", fn () => $this->headsFrom($this->headedDeptsQuery($u)->get()));
    }

    /**
     * The user's own employee rows that can head a department, each with its
     * designation's name (read in the same query rather than a second eager load).
     */
    protected function headedDeptsQuery(User $u): Builder
    {
        /* Derived from the user's own employee record, not from a name
           typed into the department master: that column is shared across
           branches, so a matching name granted access in every one. */
        return $this->onTeam(Employee::where('employees.client_id', $u->client_id))
            ->whereNotNull('employees.department_id')
            /* The user's own branch, where they have one: emp_code is not
               unique across branches here, and without this a code shared
               with another branch's employee hands over that branch's
               department. The code match is only for employees no user row
               points at. */
            ->when($u->branch_id, fn ($q) => $q->where('employees.branch_id', (int) $u->branch_id))
            ->where(fn ($w) => $w->where('employees.user_id', $u->id)
                ->when($u->employee_code, fn ($x) => $x->orWhere(fn ($y) => $y
                    ->whereNull('employees.user_id')->where('employees.emp_code', $u->employee_code))))
            ->select(['id', 'user_id', 'emp_code', 'client_id', 'branch_id', 'department_id', 'designation_id'])
            ->addSelect(['designation_name' => Designations::select('name')
                ->whereColumn('master_designations.id', 'employees.designation_id')->limit(1)]);
    }

    /** @param iterable<object|array> $rows rows of headedDeptsQuery() */
    protected function headsFrom(iterable $rows): array
    {
        return collect($rows)
            ->filter(fn ($e) => $this->levelOf(data_get($e, 'designation_name')) === 'hod')
            ->pluck('department_id')->map(fn ($id) => (int) $id)->unique()->values()->all();
    }

    /**
     * department id => its head, read from the employees of one branch.
     *
     * The head is per branch — the same department has a different one in each
     * — so a branch must be given for the answer to mean anything. Null spans
     * the client, which is what a client admin looking across branches gets,
     * and then the lowest employee id wins, as the department master does.
     */
    protected function deptHeads(int $clientId, ?int $branchId = null): array
    {
        return $this->memo("deptHeads:{$clientId}:" . ($branchId ?? 'all'), function () use ($clientId, $branchId) {
            $rows = $this->onTeam(Employee::where('employees.client_id', $clientId))
                ->whereNotNull('employees.department_id')
                ->when($branchId !== null, fn ($q) => $q->where('employees.branch_id', $branchId))
                ->with('designation:id,name')
                ->orderBy('employees.id')
                ->get(['id', 'user_id', 'emp_code', 'client_id', 'branch_id', 'department_id', 'designation_id',
                       'first_name', 'middle_name', 'last_name', 'display_name']);

            $out = [];
            foreach ($rows as $e) {
                $dept = (int) $e->department_id;
                if (isset($out[$dept]) || $this->levelOf($e->designation?->name) !== 'hod') continue;
                $name = trim($e->display_name ?: trim("{$e->first_name} {$e->last_name}"));
                $out[$dept] = ['employee_id' => (int) $e->id, 'user_id' => $e->resolved_user_id, 'name' => $name];
            }

            return $out;
        });
    }

    /**
     * deptHeads()' read as one query: the designation name (the designation:id,name
     * eager load) and resolved_user_id (user_id, else the live user with that employee
     * code) are columns of the same row.
     */
    protected function deptHeadsQuery(int $clientId, ?int $branchId): Builder
    {
        return $this->onTeam(Employee::where('employees.client_id', $clientId))
            ->whereNotNull('employees.department_id')
            ->when($branchId !== null, fn ($q) => $q->where('employees.branch_id', $branchId))
            ->orderBy('employees.id')
            ->select(['employees.id', 'employees.user_id', 'employees.emp_code', 'employees.department_id', 'employees.first_name', 'employees.last_name', 'employees.display_name'])
            ->selectSub(Designations::query()->select('name')->whereColumn((new Designations)->getQualifiedKeyName(), 'employees.designation_id')->limit(1), '_designation')
            ->selectSub(User::query()->select('users.id')->whereColumn('users.employee_code', 'employees.emp_code')->whereColumn('users.client_id', 'employees.client_id')->limit(1), '_code_user');
    }

    /** deptHeads()' answer from deptHeadsQuery() rows. */
    protected function deptHeadsFrom(array $rows): array
    {
        $out = [];
        foreach ($rows as $e) {
            $dept = (int) $e['department_id'];
            if (isset($out[$dept]) || $this->levelOf($e['_designation']) !== 'hod') continue;
            $name = trim($e['display_name'] ?: trim("{$e['first_name']} {$e['last_name']}"));
            $uid  = $e['user_id'] ? (int) $e['user_id'] : (empty($e['emp_code']) || $e['_code_user'] === null ? null : (int) $e['_code_user']);
            $out[$dept] = ['employee_id' => (int) $e['id'], 'user_id' => $uid, 'name' => $name];
        }

        return $out;
    }

    protected function hodOf(Departments $d, int $clientId, ?int $branchId = null): ?array
    {
        $head = $this->deptHeads($clientId, $branchId)[(int) $d->id] ?? null;
        if (! $head) return null;

        return ['id' => $head['user_id'], 'name' => $head['name'], 'initials' => $this->initials($head['name']), 'role' => 'HOD'];
    }
    protected function managerOf(User $u): ?int
    {
        return $this->memo("mgr:{$u->id}", function () use ($u) {
            $e = $this->employeeOf($u);
            if (!$e) return null;
            if ($e->reporting_manager_user_id) return (int) $e->reporting_manager_user_id;
            if (!$e->reporting_manager_id) return null;
            $m = Employee::where('client_id', $u->client_id)->find($e->reporting_manager_id, ['id', 'user_id', 'emp_code', 'client_id']);

            return $m?->resolved_user_id;
        });
    }

    /**
     * tenantUser() for a credential save (create / edit): the vault policy and the client's
     * departments (the Team Vault check in teamDepartmentFor()) ride the permission
     * check's round trip instead of a query of their own.
     */
    protected function saveUser(Request $request): User
    {
        $u = $this->tenantUser($request, $this->writeWarm($request, ['policy']), ['deps' => fn (User $u) => $this->clientDepartmentsQuery($u)]);
        if (!array_key_exists("deps:{$u->client_id}", $this->memo)) {
            $this->memo["deps:{$u->client_id}"] = Departments::hydrate($this->memo['also:deps'] ?? []);
        }

        return $u;
    }

    /**
     * saveUser() for an edit of credential $id: the credential row (as show() reads it, owner
     * and department included), its share counts and share rows, and the other credentials
     * with the same password (singleIssues()' reads) ride the same round trip. Each lands in
     * the memo its own reader checks (pf.cred, pf.single, pf.matches), so findInVault() and
     * the health check before the save run no query of their own (were 2 round trips).
     */
    protected function saveUserFor(Request $request, int $id): User
    {
        $u = $this->tenantUser($request, $this->writeWarm($request, ['policy']), [
            'deps'   => fn (User $u) => $this->clientDepartmentsQuery($u),
            'cred'   => fn (User $u) => $this->credentialRowQuery($u, $id),
            'sbreak' => fn () => $this->shareBreakdownQuery([$id]),
            'sexpo'  => fn () => $this->whereIds(CredentialShare::query(), 'credential_id', [$id])
                ->select(['credential_id', 'recipient_type', 'recipient_user_id', 'recipient_department_id', 'revoked_at', 'expires_at']),
            // singleIssues(): same client, same secret_hash, another id; the hash is read from the row.
            'smatch' => fn (User $u) => Credential::where('client_id', $u->client_id)
                ->whereRaw('secret_hash = (select cv_h.secret_hash from credvault_credentials cv_h where cv_h.id = ? and cv_h.client_id = ?)', [$id, $u->client_id])
                ->where('id', '!=', $id)->select(self::LIGHT_COLUMNS)->limit(100),
        ]);
        if (!array_key_exists("deps:{$u->client_id}", $this->memo)) {
            $this->memo["deps:{$u->client_id}"] = Departments::hydrate($this->memo['also:deps'] ?? []);
        }
        $c = $this->credentialFromRow($this->memo['also:cred'][0] ?? null);
        if ($c) {
            $this->memo["pf.single:{$id}"] = [$this->breakdownFrom($this->memo['also:sbreak'] ?? []), CredentialShare::hydrate($this->memo['also:sexpo'] ?? [])];
            if ($c->has_password && $c->secret_hash) {
                $this->memo["pf.matches:{$id}:{$c->secret_hash}"] = $this->hydrateRows(Credential::class, $this->memo['also:smatch'] ?? []);
            }
        }

        return $u;
    }

    protected function clientDepartments(User $u): Collection
    {
        return $this->memo("deps:{$u->client_id}", fn () => $this->clientDepartmentsQuery($u)->get());
    }

    protected function clientDepartmentsQuery(User $u): Builder
    {
        return Departments::where(fn ($w) => $w->whereNull('client_id')->orWhere('client_id', $u->client_id))
            ->orderBy('name')->select(['id', 'client_id', 'name', 'head']);
    }

    protected function memberCounts(int $clientId, ?int $branchId = null): array
    {
        return $this->memo("members:{$clientId}:" . ($branchId ?? 'all'), fn () => Employee::where('client_id', $clientId)->where('status', 'Active')->whereNotNull('department_id')->where('onboarding_stage_completed', '>=', 6)
            ->when($branchId, fn ($q) => $q->where('branch_id', $branchId))
            ->selectRaw('department_id, count(*) as n')->groupBy('department_id')->pluck('n', 'department_id')
            ->map(fn ($n) => (int) $n)->all());
    }

    protected function teamDepartmentFor(User $u, ?int $requested, ?Credential $c = null): int
    {
        $deptId = $requested ?: $this->deptOf($u) ?: $c?->department_id;
        if (!$deptId) $this->reject('Pick the team (department) this credential belongs to.', 'department_id');
        if (!$this->clientDepartments($u)->contains('id', $deptId)) $this->reject('That department does not exist.', 'department_id', 404);

        $unchanged = $c && (int) $c->department_id === (int) $deptId;

        $mayUse = $unchanged
            || $this->isAdmin($u)
            || $this->adminBranchOf($u)
            || $deptId === $this->deptOf($u)
            || in_array($deptId, $this->headedDepts($u), true);
        if (!$mayUse) $this->reject('You can only add team credentials to your own department.', 'department_id', 403);

        return (int) $deptId;
    }

    protected function notify(array $userIds, string $kind, string $title, string $message, array $extra = []): void
    {
        $now  = now();
        $rows = collect($userIds)->filter()->unique()->map(fn ($id) => [
            'id'              => (string) Str::uuid(),
            'type'            => 'App\\Notifications\\CredVault',
            'notifiable_type' => User::class,
            'notifiable_id'   => (int) $id,
            'data'            => json_encode(['module' => 'credvault', 'kind' => $kind, 'title' => $title, 'message' => $message] + $extra),
            'read_at'         => null,
            'created_at'      => $now,
            'updated_at'      => $now,
        ])->values()->all();
        if (!$rows) return;

        try {
            DB::table('notifications')->insert($rows);
        } catch (\Throwable $e) {
            Log::warning('CredVault: notification failed', ['kind' => $kind, 'users' => $userIds, 'err' => $e->getMessage()]);
        }
    }

    protected function notifyStage(AccessRequest $r, string $who): void
    {
        $stage = $r->currentStage();
        $c     = $r->credential;
        $extra = ['request_id' => $r->id, 'credential_id' => $c?->id, 'url' => '/credentials-vault/access-requests'];

        if ($stage === 'admin') {
            $to = $this->namedAdmin($r) ? [$this->namedAdmin($r)] : array_diff($this->adminIds($r->client_id), [$r->requester_id]);
            $this->notify($to, 'access_request', 'Access request to approve',
                "{$who} asks to unlock “{$c?->name}” for {$r->duration_minutes} min ({$r->code}).", $extra);
        } elseif ($stage === 'manager') {
            $this->notify([$r->manager_user_id], 'access_request', 'Access request to approve',
                "{$who}'s request to unlock “{$c?->name}” passed the Vault Admin and needs your approval ({$r->code}).", $extra);
        }
    }

    protected function audit(User $u, string $action, ?Credential $c = null, ?string $detail = null, array $meta = [], ?string $module = null): void
    {
        $this->writeAudit($u->client_id, $u->id, $u->branch_id, $action, $c, $detail, $meta,
            $module ?? ($c ? ($c->isCriticalVault() ? 'Critical Vault' : ($c->scope === 'team' ? 'Team Vault' : 'My Vault')) : null));
    }

    protected function writeAudit(int $clientId, ?int $userId, ?int $branchId, string $action, ?Credential $c, ?string $detail, array $meta, ?string $module, ?string $severity = null): void
    {
        $severity ??= AuditLog::ACTIONS[$action][1] ?? 'info';
        if ($c && $c->isCriticalVault() && in_array($action, AuditLog::RAISE_ON_CRITICAL, true)) $severity = 'critical';

        $row = [
            'client_id'       => $clientId,
            'branch_id'       => $branchId,
            'user_id'         => $userId,
            'action'          => $action,
            'severity'        => $severity,
            'credential_id'   => $c?->id,
            'credential_code' => $c?->code,
            'credential_name' => $c ? Str::limit($c->name, 150, '') : null,
            'module'          => $module,
            'detail'          => $detail ? Str::limit($detail, 500, '') : null,
            'meta'            => $meta ?: null,
            'ip'              => request()?->ip(),
            'user_agent'      => Str::limit((string) request()?->userAgent(), 255, ''),
            'created_at'      => now(),
        ];
        if ($this->importBatch !== null) {
            $this->importBatch['audit'][] = ['meta' => $row['meta'] === null ? null : json_encode($row['meta'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)] + $row;
            return;
        }
        AuditLog::create($row);
    }

    protected function auditRules(): array
    {
        return $this->listRules(['all', 'mine', 'team', 'alerts']) + [
            'range'         => ['nullable', Rule::in(['24h', '7d', '30d', 'all', 'custom'])],
            'from'          => ['nullable', 'date_format:Y-m-d'],
            'to'            => ['nullable', 'date_format:Y-m-d'],
            'tz'            => ['nullable', 'timezone:all_with_bc'],
            'action'        => ['nullable', Rule::in(array_keys(AuditLog::ACTIONS))],
            'credential_id' => ['nullable', 'integer', 'min:1'],
        ];
    }

    protected function auditMessages(): array
    {
        return ['from.before_or_equal' => 'From cannot be in the future.', 'to.before_or_equal' => 'To cannot be in the future.'];
    }

    protected function auditQuery(User $u, array $f): Builder
    {
        $q = AuditLog::where('client_id', $u->client_id);
        if (!$this->isAdmin($u)) {
            $people = array_merge([$u->id], $this->downlineIds($u));
            $branch = $this->adminBranchOf($u);
            $q->where(function ($w) use ($u, $people, $branch) {
                $w->whereIn('user_id', $people)
                  ->orWhereIn('credential_id', Credential::withTrashed()->where('client_id', $u->client_id)->where('owner_id', $u->id)->select('id'));
                if ($branch) $w->orWhereIn('user_id', User::where('client_id', $u->client_id)->where('branch_id', $branch)->whereNotIn('user_type', self::ADMIN_TYPES)->select('id'));
            });
        }

        $tz    = $f['tz'] ?? self::AUDIT_TZ;
        $today = now($tz)->toDateString();
        foreach (['from' => 'From', 'to' => 'To'] as $k => $label) {
            if (!empty($f[$k]) && $f[$k] > $today) $this->reject("{$label} cannot be in the future.", $k);
        }

        match ($f['range'] ?? '30d') {
            '24h'    => $q->where('created_at', '>=', now()->subDay()),
            '7d'     => $q->where('created_at', '>=', now()->subDays(7)),
            '30d'    => $q->where('created_at', '>=', now()->subDays(30)),
            'custom' => $q->when($f['from'] ?? null, fn ($x, $d) => $x->where('created_at', '>=', Carbon::parse($d, $tz)->startOfDay()->utc()))
                          ->when($f['to'] ?? null, fn ($x, $d) => $x->where('created_at', '<=', Carbon::parse($d, $tz)->endOfDay()->utc())),
            default  => null,
        };
        if (($f['range'] ?? null) === 'custom' && !empty($f['from']) && !empty($f['to']) && $f['from'] > $f['to']) {
            $this->reject('From must be on or before To.', 'from');
        }
        match ($f['tab'] ?? 'all') {
            'mine'   => $q->where('user_id', $u->id),
            'team'   => $q->where(fn ($w) => $w->whereNull('user_id')->orWhere('user_id', '!=', $u->id)),
            'alerts' => $q->where('severity', 'critical'),
            default  => null,
        };
        if (!empty($f['action']))        $q->where('action', $f['action']);
        if (!empty($f['credential_id'])) $q->where('credential_id', $f['credential_id']);
        if ($term = $f['q'] ?? null) {
            $like    = $this->likeTerm($term);
            $t       = mb_strtolower(trim($term));
            $actions = collect(AuditLog::ACTIONS)->filter(fn ($a) => str_contains(mb_strtolower($a[0]), $t))->keys()->all();
            $eventId = preg_match('/^(evt-)?(\d+)$/i', $t, $m) ? (int) $m[2] : null;
            $q->where(function ($w) use ($like, $u, $actions, $eventId) {
                $w->whereRaw('lower(coalesce(detail, \'\')) like ?', [$like])
                  ->orWhereRaw('lower(coalesce(credential_name, \'\')) like ?', [$like])
                  ->orWhereRaw('lower(coalesce(credential_code, \'\')) like ?', [$like])
                  ->orWhereRaw('lower(coalesce(module, \'\')) like ?', [$like])
                  ->orWhereIn('user_id', User::where('client_id', $u->client_id)->whereRaw('lower(name) like ?', [$like])->select('id'));
                if ($actions) $w->orWhereIn('action', $actions);
                if ($eventId) $w->orWhere('credvault_audit_logs.id', $eventId);
            });
        }

        return $q;
    }

    protected const MODULE_SLUG = 'credentials-vault';

    /**
     * The signed-in CredVault user, after the module permission check.
     *
     * $warm = true also reads the user's vault context (employee record,
     * reporting tree, headed departments, overseen users, team-share standing,
     * vault policy, whether any unlock window has run out) in the SAME round trip
     * as the permission check, and hands each result to the memo its own helper
     * reads. Nothing is cached beyond this request: the same queries run on every
     * call, only together instead of one after another.
     */
    protected function tenantUser(Request $request, bool|array $warm = false, array $also = []): User
    {
        $u = $request->user();
        if (!$u?->client_id) $this->reject('CredVault needs a company account — this login has no tenant.', null, 403);

        $rows = [];
        if ($warm || $also) {
            $queries = $warm ? $this->contextQueries($u, $warm === true ? null : $warm) : [];
            // Endpoint reads that only need the user ($also: key => fn (User) => query)
            // ride the same round trip; their rows land in $this->memo["also:key"].
            foreach ($also as $k => $make) $queries["also:{$k}"] = $make($u);
            if (!array_key_exists("module:{$u->id}", $this->memo) && !$u->isClientAdmin()) {
                $queries['module'] = $this->modulePermissionQuery($u);
            }
            $rows = $queries ? $this->fetchTogether($queries) : [];
        }

        $this->memo("module:{$u->id}", function () use ($u, $rows) {
            if ($u->isClientAdmin()) return true;
            $allowed = array_key_exists('module', $rows) ? $rows['module'] !== [] : $this->modulePermissionQuery($u)->exists();
            if (!$allowed) $this->reject('You do not have access to Credentials Vault. Ask your admin to grant it in Permissions.', null, 403);
            return true;
        });

        foreach ($also as $k => $_) $this->memo["also:{$k}"] = $rows["also:{$k}"] ?? [];
        if ($rows && $warm) {
            $this->primeContext($u, $rows);
            // What the viewer's access rests on (org tree, departments headed, team, users
            // overseen, policy) as one hash, for caches keyed on it (healthIndexCached()).
            if ($warm === true) {
                $ctx = array_filter($rows, fn ($k) => str_starts_with($k, 'ctx.') && $k !== 'ctx.sweep', ARRAY_FILTER_USE_KEY);
                ksort($ctx);
                $this->memo['ctx.hash'] = md5(json_encode([$u->id, $u->client_id, $u->branch_id, $u->user_type, $u->department_id ?? null, $ctx]));
            }
        }

        return $u;
    }

    /** One round trip: the module id is resolved inside the same query. */
    protected function modulePermissionQuery(User $u): Builder
    {
        return Permission::where('user_id', $u->id)
            ->where('module_id', Module::query()->select('id')->where('slug', self::MODULE_SLUG)->limit(1))
            ->where('can_view', true)->select('id')->limit(1);
    }

    /**
     * The context reads tenantUser(warm) sends together — only those this request
     * has not made yet. $only limits them to the parts an endpoint uses:
     * sweep, emp, tree, heads, overseen, teamdept, policy (null = all).
     */
    protected function contextQueries(User $u, ?array $only = null): array
    {
        $c = (int) $u->client_id;
        $q = [];
        $want = fn (string $part) => $only === null || in_array($part, $only, true) || ($part === 'emp' && in_array('teamdept', $only, true));
        if ($want('sweep') && !isset($this->memo["swept:{$c}"])) {
            $q['ctx.sweep'] = AccessRequest::where('client_id', $c)->where('status', 'unlocked')->where('expires_at', '<=', now())->select('id')->limit(1);
        }
        if ($want('emp') && !array_key_exists("emp:{$u->id}", $this->memo))     $q['ctx.emp'] = $this->employeeOfQuery($u);
        if ($want('tree') && !array_key_exists("tree:{$c}", $this->memo))        [$q['ctx.treeEmps'], $q['ctx.treeCodes']] = $this->reportingTreeQueries($c);
        if ($want('heads') && !array_key_exists("heads:{$u->id}", $this->memo))  $q['ctx.heads'] = $this->headedDeptsQuery($u);
        if ($want('overseen')) {
            if ($this->isAdmin($u)) {
                if (!array_key_exists("clientusers:{$u->id}", $this->memo)) $q['ctx.clientUsers'] = $this->clientUsersQuery($u);
            } else {
                if (($b = $this->adminBranchOf($u)) && !array_key_exists("branchusers:{$u->id}:{$b}", $this->memo)) {
                    $q['ctx.branchUsers'] = $this->branchUsersQuery($u, $b);
                }
                if (!array_key_exists("deptusers:{$u->id}", $this->memo) && !array_key_exists("overseen:{$u->id}", $this->memo)) {
                    $q['ctx.deptUsers'] = User::where('client_id', $c)->where('id', '!=', $u->id)
                        ->whereIn('department_id', $this->headedDeptsQuery($u)->select('employees.department_id'))
                        ->select(['id', 'department_id']);
                }
            }
        }
        if ($want('teamdept') && !array_key_exists("teamdept:{$u->id}", $this->memo)) $q['ctx.onboarded'] = $this->onboardedQuery($u);
        if ($want('policy') && !Policy::loaded($c)) $q['ctx.policy'] = Policy::where('client_id', $c)->select('settings')->limit(1);

        return $q;
    }

    /**
     * Read the context parts this request still lacks in ONE round trip (for code
     * paths that learn what they need after tenantUser(), e.g. a non-owner opening
     * a credential). Parts already read are skipped; nothing is cached.
     */
    protected function warmContext(User $u, array $parts): void
    {
        $q = $this->contextQueries($u, $parts);
        if ($q) $this->primeContext($u, $this->fetchTogether($q));
    }

    /** Hand each context read to the memo its helper would otherwise fill by querying. */
    protected function primeContext(User $u, array $rows): void
    {
        $c = (int) $u->client_id;
        // No window has run out: sweepUnlocks() has nothing to lock. Otherwise it runs as before.
        if (array_key_exists('ctx.sweep', $rows) && $rows['ctx.sweep'] === []) $this->memo["swept:{$c}"] = true;
        if (array_key_exists('ctx.emp', $rows)) {
            $this->memo["emp:{$u->id}"] = $rows['ctx.emp'] ? Employee::hydrate([$rows['ctx.emp'][0]])->first() : null;
        }
        if (array_key_exists('ctx.treeEmps', $rows)) $this->memo["tree:{$c}"] = $this->treeFrom($rows['ctx.treeEmps'], $rows['ctx.treeCodes']);
        if (array_key_exists('ctx.heads', $rows))    $this->memo["heads:{$u->id}"] = $this->headsFrom($rows['ctx.heads']);
        if (array_key_exists('ctx.clientUsers', $rows)) {
            $this->memo["clientusers:{$u->id}"] = array_map(fn ($r) => (int) $r['id'], $rows['ctx.clientUsers']);
        }
        if (array_key_exists('ctx.branchUsers', $rows)) {
            $this->memo["branchusers:{$u->id}:{$this->adminBranchOf($u)}"] = array_map(fn ($r) => (int) $r['id'], $rows['ctx.branchUsers']);
        }
        if (array_key_exists('ctx.deptUsers', $rows)) $this->memo["deptusers:{$u->id}"] = $rows['ctx.deptUsers'];
        if (array_key_exists('ctx.onboarded', $rows)) {
            $dept = $this->deptOf($u);   // reads the employee record primed above
            $this->memo["teamdept:{$u->id}"] = $dept && $rows['ctx.onboarded'] !== [] ? $dept : null;
        }
        if (array_key_exists('ctx.policy', $rows)) {
            $s = $rows['ctx.policy'][0]['settings'] ?? null;
            Policy::prime($c, is_string($s) ? json_decode($s, true) : $s);
        }
    }

    /**
     * Run several independent SELECTs in ONE database round trip.
     *
     * Each query keeps its own SQL and bindings; it becomes a sub-select whose
     * rows come back as a JSON array in the query's own order. Returns
     * key => list of rows (associative arrays).
     */
    /** Up to this many ids go inline as `in (?, ?, …)`; a longer list goes as one array parameter. */
    private const ID_LIST_INLINE = 500;

    /**
     * whereIn() for an id list. Laravel / PDO slow down sharply with thousands of
     * bindings in one statement (20,000 ids ≈ 3 s of PHP, one array ≈ 20 ms), and a
     * large vault (7,000 credentials) reaches that easily — so a long list is sent as a
     * single PostgreSQL array: `col = any(?::bigint[])`, the same rows as `col in (…)`.
     */
    protected function whereIds($q, string $col, array $ids, string $boolean = 'and')
    {
        if (count($ids) <= self::ID_LIST_INLINE) return $q->whereIn($col, $ids, $boolean);
        $ids = array_values(array_unique(array_map('intval', $ids)));

        return $q->whereRaw(DB::getQueryGrammar()->wrap($col) . ' = any(?::bigint[])', ['{' . implode(',', $ids) . '}'], $boolean);
    }

    protected function fetchTogether(array $queries): array
    {
        $parts = []; $bindings = []; $keys = []; $i = 0;
        foreach ($queries as $key => $q) {
            $base  = $q instanceof Builder ? $q->toBase() : $q;
            $alias = 'q' . $i++;
            $keys[$alias] = $key;
            $parts[] = "(select coalesce(json_agg(t.r order by t.n), '[]'::json) from "
                . "(select row_to_json(x) as r, row_number() over () as n from ({$base->toSql()}) x) t) as {$alias}";
            array_push($bindings, ...$base->getBindings());
        }
        if (!$parts) return [];

        $row = DB::selectOne('select ' . implode(', ', $parts), $bindings);
        $out = [];
        foreach ($keys as $alias => $key) $out[$key] = json_decode($row->{$alias} ?? '[]', true) ?? [];

        return $out;
    }

    protected function listRules(array $tabs): array
    {
        return [
            'tab'      => ['nullable', Rule::in($tabs)],
            'q'        => ['nullable', 'string', 'max:100'],
            'page'     => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
            'tz'       => ['nullable', 'timezone:all_with_bc'],
        ];
    }

    protected function pageMeta($page): array
    {
        return ['current_page' => $page->currentPage(), 'per_page' => $page->perPage(), 'total' => $page->total(), 'last_page' => $page->lastPage()];
    }

    protected function likeTerm(string $term): string
    {
        return '%' . addcslashes(mb_strtolower(trim($term)), '%_\\') . '%';
    }

    protected function applySearch(Builder $q, ?string $term, array $cols): Builder
    {
        if ($term === null || trim($term) === '') return $q;
        $like = $this->likeTerm($term);
        $table = $q->getModel()->getTable();

        return $q->where(function ($w) use ($cols, $like, $table) {
            foreach ($cols as $col) $w->orWhereRaw("lower(coalesce({$table}.{$col}, '')) like ?", [$like]);
        });
    }

    protected function nextCode(string $table, string $prefix, int $clientId, ?int $branchId = null): string
    {
        DB::table('clients')->where('id', $clientId)->lockForUpdate()->value('id');

        return sprintf('%s-%04d', $prefix, $this->lastNumber($table, $prefix, $clientId, $branchId) + 1);
    }

    protected function peekCode(string $table, string $prefix, int $clientId, ?int $branchId = null): string
    {
        return sprintf('%s-%04d', $prefix, $this->lastNumber($table, $prefix, $clientId, $branchId) + 1);
    }

    /**
     * Highest code number already used for this prefix. Credential (CRD) and
     * access-request (REQ) codes run as a per-branch series, so each branch
     * gets its own 0001 onward; other tables (transfers) stay client-wide.
     * Purged credentials are still counted (by branch) so numbers never recycle.
     */
    protected function lastNumber(string $table, string $prefix, int $clientId, ?int $branchId = null): int
    {
        // Credentials and access requests each run a per-branch series.
        $byBranch = in_array($table, ['credvault_credentials', 'credvault_access_requests'], true);
        $num = fn (?string $code) => $code ? (int) substr($code, strlen($prefix) + 1) : 0;

        $q = DB::table($table)->where('client_id', $clientId)->where('code', 'like', "{$prefix}-%");
        if ($byBranch) {
            $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        }
        $q->orderByDesc('id')->limit(1)->select('code');

        if ($table !== 'credvault_credentials') {
            return $num($q->value('code'));
        }

        return $this->codeNumberFrom($this->credentialCodeQuery($prefix, $clientId, $branchId)->first(), $prefix);
    }

    /**
     * Highest credential code in use for this prefix and branch: live codes and
     * purged codes, read in ONE round trip (two scalar sub-selects).
     */
    protected function credentialCodeQuery(string $prefix, int $clientId, ?int $branchId): \Illuminate\Database\Query\Builder
    {
        // split_part(code, '-', 1) = prefix is implied by the LIKE; it lets the newest code of
        // this prefix come straight from cv_cred_code_seq. Without it, a branch whose newest
        // 400,000 credentials have the other prefix was walked row by row (12 s on dev).
        $q = DB::table('credvault_credentials')->where('client_id', $clientId)->where('code', 'like', "{$prefix}-%")
            ->whereRaw("split_part(code, '-', 1) = ?", [$prefix]);
        $branchId === null ? $q->whereNull('branch_id') : $q->where('branch_id', $branchId);
        $q->orderByDesc('id')->limit(1)->select('code');

        $aq = AuditLog::where('client_id', $clientId)->where('action', 'purge')->where('credential_code', 'like', "{$prefix}-%");
        $branchId === null ? $aq->whereNull('branch_id') : $aq->where('branch_id', $branchId);
        $aq->orderByDesc('credential_code')->limit(1)->select('credential_code');

        return DB::query()->selectSub($q, 'live_code')->selectSub($aq, 'purged_code');
    }

    /** @param object|array|null $row a row of credentialCodeQuery() */
    protected function codeNumberFrom(object|array|null $row, string $prefix): int
    {
        $num = fn (?string $code) => $code ? (int) substr($code, strlen($prefix) + 1) : 0;

        return max($num(data_get($row, 'live_code')), $num(data_get($row, 'purged_code')));
    }

    /**
     * The next-code preview for a vault's Add form: the permission check and the
     * code read go to the database together. Same code as peekCode() returns.
     */
    protected function nextCodeResponse(Request $request, string $vault)
    {
        $prefix = Credential::VAULT_PREFIX[$vault];
        $this->tenantUser($request, false, [
            'code' => fn (User $x) => $this->credentialCodeQuery($prefix, (int) $x->client_id, $x->branch_id === null ? null : (int) $x->branch_id),
        ]);

        return response()->json(['status' => true, 'data' => [
            'vault'     => $vault,
            'next_code' => sprintf('%s-%04d', $prefix, $this->codeNumberFrom($this->memo['also:code'][0] ?? null, $prefix) + 1),
            'preview'   => true,
        ]], 200);
    }

    protected function host(?string $url): ?string
    {
        if (!$url) return null;
        $host = parse_url(str_contains($url, '://') ? $url : "https://{$url}", PHP_URL_HOST);

        return $host ? preg_replace('/^www\./', '', Str::lower($host)) : null;
    }

    protected function mime(string $format): string
    {
        return ['csv' => 'text/csv', 'json' => 'application/json', 'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'][$format] ?? 'application/octet-stream';
    }

    protected function download(string $body, string $name, string $mime, array $headers = [])
    {
        return response($body, 200, $headers + [
            'Content-Type'                  => $mime . ($mime === 'text/csv' ? '; charset=UTF-8' : ''),
            'Content-Disposition'           => 'attachment; filename="' . $name . '"',
            'Content-Length'                => strlen($body),
            'Cache-Control'                 => 'no-store',
            'Access-Control-Expose-Headers' => 'Content-Disposition, X-CredVault-Code, X-CredVault-Withheld',
        ]);
    }

    protected function memo(string $key, callable $fn): mixed
    {
        if (!array_key_exists($key, $this->memo)) $this->memo[$key] = $fn();

        return $this->memo[$key];
    }

    /** A single user's display card, memoised so repeat ids in one request cost one query. */
    protected function userBrief(?int $id): ?User
    {
        if (!$id) return null;

        return $this->memo("ubrief:$id", fn () => User::whereKey($id)->first(['id', 'name', 'designation']));
    }

    protected function reject(string $message, ?string $field = null, int $status = 422): never
    {
        throw new HttpResponseException(response()->json(array_filter([
            'status'  => false,
            'message' => $message,
            'errors'  => $field ? [$field => [$message]] : null,
        ], fn ($v) => $v !== null), $status));
    }

    protected function inTransaction(string $action, callable $work, array &$cleanup = []): mixed
    {
        try {
            return DB::transaction($work);
        } catch (ValidationException|HttpResponseException|ModelNotFoundException|HttpExceptionInterface $e) {
            if ($cleanup) Storage::disk('local')->delete($cleanup);
            throw $e;
        } catch (\Throwable $e) {
            if ($cleanup) Storage::disk('local')->delete($cleanup);
            Log::error("CredVault: could not {$action}", ['user_id' => auth()->id(), 'error' => $e->getMessage(), 'at' => $e->getFile() . ':' . $e->getLine()]);
            $this->reject("Could not {$action}. Nothing was saved — please try again.", null, 500);
        }
    }
}
