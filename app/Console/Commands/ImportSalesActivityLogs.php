<?php

namespace App\Console\Commands;

use App\Models\SalesActivityLog;
use App\Support\SalesActivity;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Fills sales_activity_logs from data that already exists, so the Activity
 * Logs page shows history from before the feed was added.
 *
 * Every row carries a source_key (e.g. "lah:12", "sig:5:signed"), and rows are
 * inserted with ON CONFLICT DO NOTHING, so running it again adds no duplicates.
 * Names and roles are the current ones (old values were never stored).
 * Key removed and reminder reschedules have no action on the page and are not imported.
 */
class ImportSalesActivityLogs extends Command
{
    protected $signature = 'sales:activity-import
        {--dry-run : Count what would be imported, write nothing}
        {--client= : Only this client id}';

    protected $description = 'Import old sales events into the Activity Logs feed (safe to run more than once)';

    private ?int $clientId = null;
    private bool $dry = false;

    private array $users = [];       // id => [name, role]
    private array $usersByName = []; // client|lower(name) => id (only when unique)
    private array $leads = [];       // id => object
    private array $leadByCode = [];  // client|opp_code => id
    private array $customers = [];
    private array $consignees = [];

    private array $report = [];

    public function handle(): int
    {
        $this->dry = (bool) $this->option('dry-run');
        $this->clientId = $this->option('client') !== null ? (int) $this->option('client') : null;

        $this->info(($this->dry ? '[DRY RUN] ' : '') . 'Importing sales activity' . ($this->clientId ? " for client {$this->clientId}" : '') . '...');

        $this->loadLookups();

        $this->importHistories();
        $this->importLeadsCreated();
        $this->importCustomers();
        $this->importConsignees();
        $this->importQuotations();
        $this->importProformas();
        $this->importLeadProducts();
        $this->importSharedPrices();
        $this->importMeetings();
        $this->importReminders();
        $this->importPiSignatures();
        $this->importWon();

        $rows = [];
        foreach ($this->report as $source => $r) {
            $rows[] = [$source, $r['found'], $r['new'], $r['skipped'], $r['note'] ?? ''];
        }
        $this->table(['Source', 'Events found', $this->dry ? 'Would add' : 'Added', 'Skipped', 'Note'], $rows);

        return self::SUCCESS;
    }

    /* ------------------------------------------------------------ lookups */

    private function scoped(string $table, string $col = 'client_id')
    {
        $q = DB::table($table);
        if ($this->clientId) $q->where($col, $this->clientId);
        return $q;
    }

    /** scoped() without soft-deleted rows, when the table has deleted_at. */
    private function live(string $table)
    {
        $q = $this->scoped($table);
        if (\Illuminate\Support\Facades\Schema::hasColumn($table, 'deleted_at')) $q->whereNull('deleted_at');
        return $q;
    }

    private function loadLookups(): void
    {
        $designations = DB::table('employees as e')
            ->join('master_designations as d', 'd.id', '=', 'e.designation_id')
            ->whereNotNull('e.user_id')
            ->pluck('d.name', 'e.user_id');

        $nameCount = [];
        foreach (DB::table('users')->get(['id', 'name', 'user_type', 'designation', 'client_id']) as $u) {
            $role = $designations[$u->id] ?? null ?: ($u->designation ?: SalesActivity::userTypeLabel($u->user_type));
            $this->users[$u->id] = [$u->name, $role];
            $k = ($u->client_id ?? 0) . '|' . mb_strtolower(trim((string) $u->name));
            $nameCount[$k] = ($nameCount[$k] ?? 0) + 1;
            $this->usersByName[$k] = (int) $u->id;
        }
        foreach ($nameCount as $k => $n) if ($n > 1) unset($this->usersByName[$k]);

        foreach ($this->scoped('leads')->get(['id', 'client_id', 'branch_id', 'opp_code', 'sender_company', 'sender_name',
            'sender_country_name', 'salesperson_id', 'created_by', 'created_at', 'won_at', 'won_by']) as $l) {
            $this->leads[$l->id] = $l;
            if ($l->opp_code) $this->leadByCode[$l->client_id . '|' . $l->opp_code] = (int) $l->id;
        }

        $countries = fn (string $table, string $fk) => DB::table($table)
            ->orderBy($fk)->orderByDesc('is_primary')->orderBy('id')
            ->get([$fk, 'country'])->unique($fk)->pluck('country', $fk);

        $cc = $countries('customer_addresses', 'customer_id');
        foreach ($this->scoped('customers')->get(['id', 'client_id', 'branch_id', 'customer_code', 'company_name', 'created_by', 'created_at']) as $c) {
            $c->country = $cc[$c->id] ?? null;
            $this->customers[$c->id] = $c;
        }
        $nc = $countries('consignee_addresses', 'consignee_id');
        foreach ($this->scoped('consignees')->get(['id', 'client_id', 'branch_id', 'consignee_code', 'company_name', 'customer_id', 'created_by', 'created_at']) as $c) {
            $c->country = $nc[$c->id] ?? null;
            $this->consignees[$c->id] = $c;
        }
    }

    private function leadRecord(?int $leadId): array
    {
        $l = $leadId ? ($this->leads[$leadId] ?? null) : null;
        if (!$l) return [null, null, null, null, null];
        return ['lead', (int) $l->id, $l->opp_code, $l->sender_company ?: $l->sender_name, $l->sender_country_name];
    }

    private function leadIdForCode(int $clientId, ?string $code): ?int
    {
        $code = trim((string) $code);
        return $code === '' ? null : ($this->leadByCode[$clientId . '|' . $code] ?? null);
    }

    private function userIdForName(int $clientId, ?string $name): ?int
    {
        $name = mb_strtolower(trim((string) $name));
        return $name === '' ? null : ($this->usersByName[$clientId . '|' . $name] ?? null);
    }

    /* ------------------------------------------------------------ row + write */

    private function row(string $key, string $action, int $clientId, $branchId, ?int $leadId, ?int $userId,
                         array $record, ?string $detail, $at, ?string $actorName = null, ?string $actorRole = null): array
    {
        [$type, $id, $code, $name, $country] = $record;
        $u = $userId ? ($this->users[$userId] ?? null) : null;

        return [
            'client_id'   => $clientId,
            'branch_id'   => $branchId ?: null,
            'lead_id'     => $leadId,
            'user_id'     => $u ? $userId : null,
            'actor_name'  => $actorName ?? ($u[0] ?? null),
            'actor_role'  => $actorRole ?? ($u[1] ?? null),
            'module'      => SalesActivity::ACTIONS[$action][0],
            'action'      => $action,
            'severity'    => SalesActivity::severityOf($action),
            'record_type' => $type,
            'record_id'   => $id,
            'record_code' => $code ? mb_substr($code, 0, 64) : null,
            'record_name' => $name ? mb_substr(trim($name), 0, 255) : null,
            'country'     => $country ? mb_substr($country, 0, 128) : null,
            'detail'      => $detail !== null && trim($detail) !== '' ? mb_substr(trim($detail), 0, 2000) : null,
            'old_values'  => null,
            'new_values'  => null,
            'source_key'  => $key,
            'created_at'  => $at,
        ];
    }

    /** source_key => the key an earlier version of this command used for the same event. */
    private array $legacyKeys = [];

    private function write(string $source, array $rows, int $skipped = 0, ?string $note = null): void
    {
        $new = 0;
        foreach (array_chunk($rows, 500) as $chunk) {
            $keys = array_column($chunk, 'source_key');
            $legacy = array_values(array_filter(array_map(fn ($k) => $this->legacyKeys[$k] ?? null, $keys)));
            $existing = SalesActivityLog::query()->whereIn('source_key', array_merge($keys, $legacy))->pluck('source_key')->flip();
            // Already saved (live, or by an earlier run under the old key): not added again.
            $fresh = array_values(array_filter($chunk, fn ($r) => !isset($existing[$r['source_key']])
                && !isset($existing[$this->legacyKeys[$r['source_key']] ?? ''])));
            $new += count($fresh);
            if (!$this->dry && $fresh) {
                DB::table('sales_activity_logs')->insertOrIgnore($fresh);
            }
        }
        $this->report[$source] = ['found' => count($rows), 'new' => $new, 'skipped' => $skipped, 'note' => $note];
    }

    /* ------------------------------------------------------------ sources */

    private function importHistories(): void
    {
        $rows = [];
        $skipped = [];
        foreach ($this->scoped('lead_assignment_histories')->orderBy('id')->cursor() as $h) {
            $action = SalesActivity::LEAD_HISTORY_MAP[$h->action] ?? null;
            if (!$action || !$h->client_id) { $skipped[$h->action] = ($skipped[$h->action] ?? 0) + 1; continue; }

            $detail = $h->description;
            if (in_array($h->action, ['assigned', 'reassigned'], true) && !$detail) {
                $detail = trim(($h->previous_name ? "From {$h->previous_name} " : '') . ($h->assignee_name ? "to {$h->assignee_name}" : ''));
            }
            $rows[] = $this->row("lah:{$h->id}", $action, (int) $h->client_id, $h->branch_id, (int) $h->lead_id,
                $h->assigned_by_user_id ? (int) $h->assigned_by_user_id : null,
                $this->leadRecord((int) $h->lead_id), $detail, $h->created_at,
                $h->assigned_by_user_id ? null : ($h->assigned_by_name ?: 'System'));
            // A disqualified lead is closed as lost (same key as the live event).
            if ($h->action === SalesActivity::HISTORY_DISQUALIFIED) {
                $rows[] = $this->row("lost:lah:{$h->id}", 'lost', (int) $h->client_id, $h->branch_id, (int) $h->lead_id,
                    $h->assigned_by_user_id ? (int) $h->assigned_by_user_id : null,
                    $this->leadRecord((int) $h->lead_id), SalesActivity::lostDetail($h->description), $h->created_at,
                    $h->assigned_by_user_id ? null : ($h->assigned_by_name ?: 'System'));
            }
        }
        $note = $skipped ? 'No Activity Logs action for: ' . implode(', ', array_map(fn ($a, $n) => "{$a} ({$n})", array_keys($skipped), $skipped)) : null;
        $this->write('Lead history', $rows, array_sum($skipped), $note);
    }

    private function importLeadsCreated(): void
    {
        $hasGenerated = $this->scoped('lead_assignment_histories')->where('action', 'generated')->distinct()->pluck('lead_id')->flip();
        $rows = [];
        $skipped = 0;
        foreach ($this->leads as $l) {
            if (isset($hasGenerated[$l->id])) { $skipped++; continue; }
            $rows[] = $this->row("lead:{$l->id}:created", 'lead', (int) $l->client_id, $l->branch_id, (int) $l->id,
                $l->created_by ? (int) $l->created_by : null, $this->leadRecord((int) $l->id),
                'Lead created', $l->created_at, $l->created_by ? null : 'System');
        }
        $this->write('Leads created', $rows, $skipped, $skipped ? 'Skipped leads already in lead history' : null);
    }

    private function importCustomers(): void
    {
        $rows = [];
        foreach ($this->customers as $c) {
            $rows[] = $this->row("cust:{$c->id}:created", 'custadd', (int) $c->client_id, $c->branch_id, null,
                $c->created_by ? (int) $c->created_by : null,
                ['customer', (int) $c->id, $c->customer_code, $c->company_name, $c->country],
                "Customer {$c->company_name} added", $c->created_at);
        }
        $this->write('Customers created', $rows);
    }

    private function importConsignees(): void
    {
        $rows = [];
        foreach ($this->consignees as $c) {
            $rows[] = $this->row("cons:{$c->id}:created", 'cnadd', (int) $c->client_id, $c->branch_id, null,
                $c->created_by ? (int) $c->created_by : null,
                ['consignee', (int) $c->id, $c->consignee_code, $c->company_name, $c->country],
                "Consignee {$c->company_name} added", $c->created_at);
        }
        $this->write('Consignees created', $rows);
    }

    private function salesDocRows(string $table, string $prefix, string $action, string $label): array
    {
        $rows = [];
        foreach ($this->live($table)->orderBy('id')->cursor() as $d) {
            $leadId = $d->opp_id && isset($this->leads[$d->opp_id]) ? (int) $d->opp_id : null;
            $record = $leadId ? $this->leadRecord($leadId) : [$table === 'quotations' ? 'quotation' : 'proforma_invoice', (int) $d->id, $d->code, $d->customer_name, null];
            $rows[] = $this->row("{$prefix}:{$d->id}:created", $action, (int) $d->client_id, $d->branch_id, $leadId,
                $d->created_by ? (int) $d->created_by : null, $record,
                trim("{$label} {$d->code}" . ($d->version > 1 ? " (v{$d->version})" : '') . ($d->customer_name ? " for {$d->customer_name}" : '')),
                $d->created_at);
        }
        return $rows;
    }

    private function importQuotations(): void
    {
        $this->write('Quotations created', $this->salesDocRows('quotations', 'qtn', 'qtn', 'Quotation'));
    }

    private function importProformas(): void
    {
        $this->write('PIs created', $this->salesDocRows('proforma_invoices', 'pi', 'pi', 'PI'));
    }

    private function importLeadProducts(): void
    {
        $names = DB::table('products')->pluck('name', 'id');
        $rows = [];
        foreach ($this->scoped('lead_products')->orderBy('id')->cursor() as $p) {
            if (!isset($this->leads[$p->lead_id])) continue;
            $l = $this->leads[$p->lead_id];
            $rows[] = $this->row("lp:{$p->id}:created", 'product', (int) $p->client_id, $p->branch_id ?? $l->branch_id, (int) $p->lead_id,
                $p->created_by ? (int) $p->created_by : null, $this->leadRecord((int) $p->lead_id),
                'Product added: ' . ($names[$p->product_id] ?? "#{$p->product_id}") . ($p->quantity ? " (qty {$p->quantity})" : ''),
                $p->created_at);
        }
        $this->write('Lead products', $rows);
    }

    private function importSharedPrices(): void
    {
        $rows = [];
        $seen = [];
        foreach ($this->scoped('lead_product_shared_prices')->orderBy('lead_product_id')->orderBy('id')->cursor() as $s) {
            if (!isset($this->leads[$s->lead_id])) continue;
            $l = $this->leads[$s->lead_id];
            $again = isset($seen[$s->lead_product_id]);
            $seen[$s->lead_product_id] = true;
            $rows[] = $this->row("lpsp:{$s->id}", $again ? 'reprice' : 'price', (int) $s->client_id, $s->branch_id ?? $l->branch_id, (int) $s->lead_id,
                $s->created_by ? (int) $s->created_by : null, $this->leadRecord((int) $s->lead_id),
                ($again ? 'Price re-shared: ' : 'Price shared: ') . $s->quoted_price,
                $s->shared_at ?? $s->created_at);
        }
        $this->write('Shared prices', $rows);
    }

    private function meetingRecord(object $m, ?int $leadId): array
    {
        return $leadId ? $this->leadRecord($leadId) : ['meeting', (int) $m->id, $m->code, $m->customer, null];
    }

    private function importMeetings(): void
    {
        $created = $postponed = $cancelled = $done = [];
        foreach ($this->live('sales_meetings')->orderBy('id')->cursor() as $m) {
            $cid = (int) $m->client_id;
            $leadId = $this->leadIdForCode($cid, $m->opp_id);
            $record = $this->meetingRecord($m, $leadId);
            $with = $m->person_name ?: $m->customer;

            $created[] = $this->row("meet:{$m->id}:created", 'meet', $cid, $m->branch_id, $leadId,
                $m->created_by_user_id ? (int) $m->created_by_user_id : null, $record,
                trim(ucfirst((string) $m->type) . ' meeting' . ($with ? " with {$with}" : '') . ($m->agenda ? ": {$m->agenda}" : '')),
                $m->created_at);

            foreach (json_decode((string) $m->history, true) ?: [] as $i => $h) {
                if (!is_array($h) || empty($h['at'])) continue;
                $by = $h['by'] ?? null;
                $postponed[] = $this->row("meet:{$m->id}:pp:{$i}", 'meetpp', $cid, $m->branch_id, $leadId,
                    $this->userIdForName($cid, $by), $record,
                    trim("Postponed from {$h['from_date']} {$h['from_start']} to {$h['to_date']} {$h['to_start']}" . (!empty($h['reason']) ? ". Reason: {$h['reason']}" : '') . (!empty($h['note']) ? " ({$h['note']})" : '')),
                    \Illuminate\Support\Carbon::parse($h['at'])->utc(), $this->userIdForName($cid, $by) ? null : $by);
            }

            // Who marked it done is not stored: the meeting's owner is used.
            if ($m->done_at && $m->status === \App\Models\SalesMeeting::STATUS_DONE) {
                $key = "meet:{$m->id}:done:" . SalesActivity::ts($m->done_at);
                $this->legacyKeys[$key] = "meet:{$m->id}:done";
                $done[] = $this->row($key, 'meetdone', $cid, $m->branch_id, $leadId,
                    $m->created_by_user_id ? (int) $m->created_by_user_id : null, $record,
                    trim('Meeting completed' . ($m->outcome ? ": {$m->outcome}" : '')), $m->done_at);
            }

            if ($m->cancelled_at) {
                $uid = $m->cancelled_by_user_id ? (int) $m->cancelled_by_user_id : $this->userIdForName($cid, $m->cancelled_by);
                $key = "meet:{$m->id}:cancelled:" . SalesActivity::ts($m->cancelled_at);
                $this->legacyKeys[$key] = "meet:{$m->id}:cancelled";
                $cancelled[] = $this->row($key, 'meetcx', $cid, $m->branch_id, $leadId, $uid, $record,
                    trim('Meeting cancelled' . ($m->cancel_reason ? ". Reason: {$m->cancel_reason}" : '') . ($m->cancel_note ? " ({$m->cancel_note})" : '')),
                    $m->cancelled_at, $uid ? null : $m->cancelled_by);
            }
        }
        $this->write('Meetings created', $created);
        $this->write('Meetings completed', $done);
        $this->write('Meetings postponed', $postponed);
        $this->write('Meetings cancelled', $cancelled);
    }

    private function importReminders(): void
    {
        $rows = [];
        foreach ($this->live('sales_reminders')->orderBy('id')->cursor() as $r) {
            $cid = (int) $r->client_id;
            $leadId = $this->leadIdForCode($cid, $r->opp_id);
            $record = $leadId ? $this->leadRecord($leadId) : ['reminder', (int) $r->id, $r->code, null, null];
            $rows[] = $this->row("rem:{$r->id}:created", 'remind', $cid, $r->branch_id, $leadId,
                $r->created_by_user_id ? (int) $r->created_by_user_id : null, $record,
                'Reminder set: ' . $r->subject . ($r->set_date ? " for {$r->set_date}" . ($r->due_time ? ' ' . substr((string) $r->due_time, 0, 5) : '') : ''),
                $r->created_at);
        }
        $this->write('Reminders created', $rows);
    }

    private function importPiSignatures(): void
    {
        $sent = $signed = $declined = [];
        foreach ($this->live('clm_signature_requests')->where('document_type', 'proforma_invoice')->orderBy('id')->cursor() as $s) {
            $cid = (int) $s->client_id;
            $leadId = $s->lead_id && isset($this->leads[$s->lead_id]) ? (int) $s->lead_id : null;
            $record = $leadId ? $this->leadRecord($leadId) : ['signature_request', (int) $s->id, null, $s->request_name, null];
            $doc = $s->request_name ?: 'Proforma Invoice';

            $signer = null;
            foreach (json_decode((string) $s->signers, true) ?: [] as $sg) {
                if (is_array($sg) && !empty($sg['name'])) { $signer = $sg['name']; break; }
            }

            $sent[] = $this->row("sig:{$s->id}:sent", 'pisent', $cid, $s->branch_id, $leadId,
                $s->created_by ? (int) $s->created_by : null, $record, "PI sent for signature ({$doc})", $s->created_at);

            if ($s->status === 'completed' && $s->completed_at) {
                $signed[] = $this->row("sig:{$s->id}:signed", 'pisign', $cid, $s->branch_id, $leadId, null, $record,
                    "PI signed ({$doc})", $s->completed_at, $signer ?: 'Customer', 'Customer');
            }
            if ($s->status === 'declined' && $s->declined_at) {
                $declined[] = $this->row("sig:{$s->id}:declined", 'pidecl', $cid, $s->branch_id, $leadId, null, $record,
                    "PI declined ({$doc})" . ($s->decline_reason ? ". Reason: {$s->decline_reason}" : ''), $s->declined_at, $signer ?: 'Customer', 'Customer');
            }
        }
        $this->write('PI sent for signature', $sent);
        $this->write('PI signed', $signed);
        $this->write('PI declined', $declined);
    }

    private function importWon(): void
    {
        $rows = [];
        foreach ($this->leads as $l) {
            if (!$l->won_at) continue;
            $key = "lead:{$l->id}:won:" . SalesActivity::ts($l->won_at);
            $this->legacyKeys[$key] = "lead:{$l->id}:won";
            $rows[] = $this->row($key, 'won', (int) $l->client_id, $l->branch_id, (int) $l->id,
                ($l->won_by ?: $l->salesperson_id) ? (int) ($l->won_by ?: $l->salesperson_id) : null, $this->leadRecord((int) $l->id),
                'Deal won (Victory)', $l->won_at);
        }
        $this->write('Deals won', $rows);
    }
}
