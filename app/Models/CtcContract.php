<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class CtcContract extends Model
{
    use SoftDeletes;

    /** Version contents taken out of the versions JSON on save, written to ctc_contract_versions once saved. */
    private array $pendingVersionContent = [];

    protected static function booted(): void
    {
        static::saving(fn (self $m) => $m->normalise());
        static::saved(function (self $m) {
            $m->flushVersionContent();
            \App\Support\ClmClauseUsage::bump((int) $m->client_id);
        });
        static::deleted(fn (self $m) => \App\Support\ClmClauseUsage::bump((int) $m->client_id));
    }

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'title', 'agreement_type', 'agreement_type_id',
        'org_name', 'org_short_code', 'org_state', 'org_country',
        'counterparties', 'eff_date', 'end_date',
        'auto_renewal', 'renewal_type', 'content', 'header_config', 'footer_config', 'page_config',
        'approvers', 'approver_emails', 'clarifications', 'notes',
        'versions', 'signing_recipients', 'signing_reminders', 'days_to_sign',
        'zoho_request_id', 'signature_request_id', 'signature_declined_at',
        'stage', 'approval_status', 'status', 'rejection_reason',
        'days_to_approve', 'reminder_days', 'cp_signed_date',
        'primary_approver_name', 'primary_approver_email',
        'created_by', 'created_by_name', 'submitted_at',
    ];

    protected $casts = [
        'counterparties' => 'array',
        'header_config'  => 'array',
        'footer_config'  => 'array',
        'page_config'    => 'array',
        'approvers'      => 'array',
        'approver_emails' => 'array',
        'clarifications' => 'array',
        'notes'          => 'array',
        'versions'           => 'array',
        'signing_recipients' => 'array',
        'signing_reminders'  => 'array',
        'auto_renewal'   => 'boolean',
        'eff_date'       => 'date',
        'end_date'       => 'date',
        'cp_signed_date' => 'date',
        'submitted_at'   => 'datetime',
        'stage'          => 'integer',
        'days_to_approve'    => 'integer',
        'reminder_days'      => 'integer',
        'days_to_sign'       => 'integer',
        'signature_request_id' => 'integer',
        'signature_declined_at' => 'datetime',
        'agreement_type_id' => 'integer',
        'current_version'   => 'integer',
        'current_round'     => 'integer',
        'clar_total'        => 'integer',
        'clar_open'         => 'integer',
        'note_count'        => 'integer',
        'cp_declined'       => 'boolean',
        'last_message_at'   => 'datetime',
    ];

    /** Columns the three list APIs read: no document content, versions or page layout. */
    public const LIST_COLUMNS = [
        'id', 'client_id', 'branch_id', 'code', 'title', 'agreement_type', 'agreement_type_id',
        'org_name', 'counterparties', 'eff_date', 'end_date', 'approvers', 'clarifications', 'notes',
        'signing_recipients', 'signature_declined_at', 'stage', 'approval_status', 'status', 'rejection_reason',
        'cp_signed_date', 'primary_approver_name', 'primary_approver_email', 'created_by', 'created_by_name',
        'submitted_at', 'created_at', 'updated_at', 'current_version', 'current_round', 'clar_total', 'clar_open',
        'note_count', 'last_message_at', 'cp_declined',
    ];

    public function client(): BelongsTo { return $this->belongsTo(Client::class); }

    public function agreementType(): BelongsTo { return $this->belongsTo(ClmAgreementType::class, 'agreement_type_id'); }

    /**
     * Kept in step on every save, whichever controller saves (CTC, signing, sync):
     * - every clarification and note has a stable id;
     * - the document content of a version entry is moved to ctc_contract_versions (the
     *   versions JSON copied the whole document into every entry: 52 entries = 3.5 MB);
     * - the list counters (version, round, open / total clarifications, notes, last
     *   message, declined) and the agreement type id.
     */
    public function normalise(): void
    {
        $clar = array_values($this->clarifications ?? []);
        $next = collect($clar)->max(fn ($c) => (int) ($c['id'] ?? 0)) ?? 0;
        $changed = false;
        foreach ($clar as $i => $c) {
            if (!is_array($c)) continue;
            if (empty($c['id'])) { $clar[$i]['id'] = ++$next; $changed = true; }
            if (!array_key_exists('resolved', $c)) { $clar[$i]['resolved'] = false; $changed = true; }
        }
        if ($changed) $this->clarifications = $clar;

        $notes = array_values($this->notes ?? []);
        $nextNote = collect($notes)->max(fn ($n) => (int) ($n['id'] ?? 0)) ?? 0;
        $changed = false;
        foreach ($notes as $i => $n) {
            if (is_array($n) && empty($n['id'])) { $notes[$i]['id'] = ++$nextNote; $changed = true; }
        }
        if ($changed) $this->notes = $notes;

        if ($this->isDirty('versions')) $this->moveVersionContentOut();

        $versions = array_values($this->versions ?? []);
        $this->current_version = (int) (collect($versions)->max(fn ($v) => (int) ($v['v'] ?? 0)) ?? 0);
        $this->current_round   = max(1, collect($versions)->filter(fn ($v) => ($v['status'] ?? '') === 'Under Review')->count());
        $this->clar_total      = count($clar);
        $this->clar_open       = collect($clar)->filter(fn ($c) => trim((string) ($c['response'] ?? '')) === '')->count();
        $this->note_count      = count($notes);
        $this->cp_declined     = !empty($this->signature_declined_at)
            || collect($this->signing_recipients ?? [])->contains(fn ($r) => is_array($r) && !empty($r['declined']));

        $stamps = [];
        foreach ($clar as $c) {
            foreach (['date', 'response_date'] as $k) if (!empty($c[$k])) $stamps[] = $c[$k];
        }
        foreach ($notes as $n) if (!empty($n['date'])) $stamps[] = $n['date'];
        $last = null;
        foreach ($stamps as $s) {
            try { $t = Carbon::parse($s, 'UTC'); } catch (\Throwable) { continue; }
            if (!$last || $t->gt($last)) $last = $t;
        }
        $this->last_message_at = $last;

        if ($this->isDirty('agreement_type') || ($this->agreement_type && !$this->agreement_type_id)) {
            $this->agreement_type_id = self::agreementTypeIdFor((int) $this->client_id, $this->branch_id, $this->agreement_type);
        }
    }

    /** Takes the document content out of every versions entry; flushVersionContent() stores it once saved. */
    public function moveVersionContentOut(): void
    {
        $versions = array_values($this->versions ?? []);
        $stripped = false;
        foreach ($versions as $i => $v) {
            if (is_array($v) && array_key_exists('content', $v)) {
                if ($v['content'] !== null && $v['content'] !== '') {
                    $this->pendingVersionContent[(int) ($v['v'] ?? ($i + 1))] = (string) $v['content'];
                }
                unset($versions[$i]['content']);
                $stripped = true;
            }
        }
        if ($stripped) $this->versions = $versions;
    }

    /**
     * Approver entries with the person behind each email: user_id, designation and department
     * (snapshot, for the member card and the approver columns), and remark kept as it is.
     * Two queries for the whole list, whatever its length.
     */
    public static function enrichApprovers(int $clientId, array $approvers): array
    {
        $emails = collect($approvers)->map(fn ($a) => strtolower(trim((string) ($a['email'] ?? ''))))->filter()->unique()->values()->all();
        if (!$emails || !$clientId) return array_values($approvers);

        $users = User::where('client_id', $clientId)->whereIn(DB::raw('lower(email)'), $emails)
            ->get(['id', 'email', 'name'])->keyBy(fn ($u) => strtolower((string) $u->email));
        $emps = $users->isEmpty() ? collect() : Employee::whereIn('user_id', $users->pluck('id'))
            ->with(['designation:id,name', 'department:id,name'])->get(['id', 'user_id', 'designation_id', 'department_id'])->keyBy('user_id');

        return array_values(array_map(function ($a) use ($users, $emps) {
            $a = (array) $a;
            $u = $users->get(strtolower(trim((string) ($a['email'] ?? ''))));
            $e = $u ? $emps->get($u->id) : null;
            $a['user_id']     = $u?->id ?? ($a['user_id'] ?? null);
            $a['designation'] = $e?->designation?->name ?? ($a['designation'] ?? null);
            $a['department']  = $e?->department?->name ?? ($a['department'] ?? null);
            if (!array_key_exists('remark', $a)) $a['remark'] = null;
            return $a;
        }, $approvers));
    }

    /** The agreement type row with this name: the contract's branch first, then client-level. */
    public static function agreementTypeIdFor(int $clientId, $branchId, ?string $name): ?int
    {
        $name = trim((string) $name);
        if ($name === '' || !$clientId) return null;

        return ClmAgreementType::where('client_id', $clientId)
            ->whereRaw('lower(trim(name)) = ?', [mb_strtolower($name)])
            ->orderByRaw('case when branch_id = ? then 0 when branch_id is null then 1 else 2 end', [(int) $branchId])
            ->orderBy('id')
            ->value('id');
    }

    /** Writes the contents taken out of the versions JSON; a content equal to the version before it is not stored again. */
    public function flushVersionContent(): void
    {
        if (!$this->pendingVersionContent || !$this->id) return;
        $pending = $this->pendingVersionContent;
        $this->pendingVersionContent = [];
        ksort($pending);

        $prev = DB::table('ctc_contract_versions')->where('ctc_contract_id', $this->id)
            ->where('v', '<', array_key_first($pending))->orderByDesc('v')->value('content_hash');
        $rows = [];
        foreach ($pending as $v => $content) {
            $hash = sha1($content);
            if ($hash === $prev) continue;
            $rows[] = ['ctc_contract_id' => $this->id, 'client_id' => $this->client_id, 'v' => $v,
                'content' => $content, 'content_hash' => $hash, 'created_at' => now()];
            $prev = $hash;
        }
        if ($rows) {
            DB::table('ctc_contract_versions')->upsert($rows, ['ctc_contract_id', 'v'], ['content', 'content_hash']);
        }
    }

    /** The document as it was at version $v: the latest stored content at or before it, else the current content. */
    public function contentAtVersion(int $v): ?string
    {
        $content = DB::table('ctc_contract_versions')->where('ctc_contract_id', $this->id)
            ->where('v', '<=', $v)->orderByDesc('v')->value('content');

        return $content ?? $this->content;
    }
}
