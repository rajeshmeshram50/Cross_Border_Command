<?php

namespace App\Support;

use App\Models\Customer;
use App\Models\Consignee;
use App\Models\Employee;
use App\Models\Lead;
use App\Models\SalesActivityLog;
use App\Models\User;
use Illuminate\Support\Facades\Log;

/**
 * The one writer for the Sales Matrix "Activity Logs" feed (sales_activity_logs).
 *
 * Logging never breaks the user's save: any failure is written to the Laravel
 * log as a warning and swallowed. Lead events keep going to LeadActivity
 * (lead_assignment_histories) as before; this feed is separate.
 */
class SalesActivity
{
    /* Modules (keys used by the Activity Logs page). */
    public const MOD_OPP    = 'opp';
    public const MOD_CUST   = 'cust';
    public const MOD_CONS   = 'cons';
    public const MOD_QPI    = 'qpi';
    public const MOD_MEET   = 'meet';
    public const MOD_SRC    = 'src';
    public const MOD_CLOSED = 'closed';

    /** Module keys and names as the Activity Logs page shows them (Kryptone V4). */
    public const MODULES = [
        self::MOD_OPP    => 'My Sales Opportunities',
        self::MOD_CUST   => 'Customers',
        self::MOD_CONS   => 'Consignees',
        self::MOD_QPI    => 'Quotation to PI',
        self::MOD_MEET   => 'Sales Meeting Planner',
        self::MOD_SRC    => 'Sourcing Summary Tracker',
        self::MOD_CLOSED => 'Closed Leads',
    ];

    /** action => [module, label, severity], as the Activity Logs page defines them (Kryptone V4). */
    public const ACTIONS = [
        'lead'     => [self::MOD_OPP, 'Lead created', 'info'],
        'assign'   => [self::MOD_OPP, 'Owner assigned', 'info'],
        'owner'    => [self::MOD_OPP, 'Owner changed', 'warn'],
        'qual'     => [self::MOD_OPP, 'Qualified', 'info'],
        'disq'     => [self::MOD_OPP, 'Disqualified', 'critical'],
        'clar'     => [self::MOD_OPP, 'Clarity pending', 'warn'],
        'key'      => [self::MOD_OPP, 'Key opportunity', 'info'],
        'product'  => [self::MOD_OPP, 'Product added', 'info'],
        'price'    => [self::MOD_OPP, 'Price shared', 'info'],
        'reprice'  => [self::MOD_OPP, 'Price revised', 'warn'],
        'remind'   => [self::MOD_OPP, 'Reminder set', 'info'],
        'remark'   => [self::MOD_OPP, 'Remark added', 'info'],

        'custadd'  => [self::MOD_CUST, 'Customer added', 'info'],
        'custupd'  => [self::MOD_CUST, 'Customer updated', 'info'],
        'kyc'      => [self::MOD_CUST, 'Document uploaded', 'info'],
        'noncomp'  => [self::MOD_CUST, 'Non compliant', 'warn'],

        'cnadd'    => [self::MOD_CONS, 'Consignee added', 'info'],
        'cnmap'    => [self::MOD_CONS, 'Consignee mapped', 'info'],
        'cnupd'    => [self::MOD_CONS, 'Consignee updated', 'info'],

        'qtn'      => [self::MOD_QPI, 'Quotation created', 'info'],
        'qtnsent'  => [self::MOD_QPI, 'Quotation sent', 'info'],
        'pi'       => [self::MOD_QPI, 'Converted to PI', 'info'],
        'pisent'   => [self::MOD_QPI, 'Sent for signature', 'info'],
        'pisign'   => [self::MOD_QPI, 'PI signed', 'info'],
        'pidecl'   => [self::MOD_QPI, 'PI declined', 'critical'],

        'meet'     => [self::MOD_MEET, 'Meeting scheduled', 'info'],
        'meetdone' => [self::MOD_MEET, 'Meeting completed', 'info'],
        'meetpp'   => [self::MOD_MEET, 'Meeting postponed', 'warn'],
        'meetcx'   => [self::MOD_MEET, 'Meeting cancelled', 'critical'],

        'src'      => [self::MOD_SRC, 'Sourcing requested', 'info'],
        'srcq'     => [self::MOD_SRC, 'Supplier quote received', 'info'],

        'won'      => [self::MOD_CLOSED, 'Deal won', 'info'],
        'lost'     => [self::MOD_CLOSED, 'Lead closed', 'critical'],
    ];

    /**
     * lead_assignment_histories action => feed action. Actions not listed (key removed,
     * customer / consignee mapped on a lead, stage completed, WhatsApp) have no action on
     * the page and are not written to the feed.
     */
    public const LEAD_HISTORY_MAP = [
        'generated'              => 'lead',
        'assigned'               => 'assign',
        'reassigned'             => 'owner',
        'key_opportunity_marked' => 'key',
        'converted_qualified'    => 'qual',
        'ack_qualified'          => 'qual',
        'ack_disqualified'       => 'disq',
        'ack_clarity_pending'    => 'clar',
        'remark_added'           => 'remark',
    ];

    /** Classifications that make a customer / consignee Non Compliant (PartyListKit); High risk does too. */
    private const NON_COMPLIANT_FLAGS = ['watchlist', 'credit hold', 'blacklisted', 'new / probation'];

    /** Keys whose values are never stored in old_values / new_values. */
    private const SECRET_KEY_PATTERN = '/pass(word)?|token|secret|otp|pin_code|api_key|bank_account|account_number|account_no|acc_no|iban|ifsc|swift|routing/i';

    public static function severityOf(string $action): string
    {
        return self::ACTIONS[$action][2] ?? 'info';
    }

    public static function moduleLabel(string $module): string
    {
        return self::MODULES[$module] ?? $module;
    }

    public static function actionLabel(string $action): string
    {
        return self::ACTIONS[$action][1] ?? $action;
    }

    /**
     * Save one event.
     *
     * $opts: lead (Lead|int), record (Customer|Consignee|Lead), record_type,
     * record_id, record_code, record_name, country, detail, old, new,
     * client_id, branch_id, source_key, at.
     * With a source_key the event is saved only once.
     */
    public static function log(?User $actor, string $action, array $opts = []): void
    {
        try {
            $row = self::buildRow($actor, $action, $opts);
            if ($row === null) return;

            // Own (nested) transaction = a savepoint inside the caller's one: a failed insert
            // rolls back only itself, so Postgres does not abort the user's save.
            \Illuminate\Support\Facades\DB::transaction(function () use ($row) {
                if (!empty($row['source_key'])) {
                    SalesActivityLog::query()->insertOrIgnore([self::encodeJson($row)]);
                } else {
                    SalesActivityLog::query()->insert([self::encodeJson($row)]);
                }
            });
        } catch (\Throwable $e) {
            Log::warning("SalesActivity log failed ({$action}): " . $e->getMessage());
        }
    }

    /**
     * The same event for many leads in one insert (bulk convert / assign).
     * $detail(Lead): string; $key(Lead): ?string gives each row its source_key.
     */
    public static function logMany(?User $actor, iterable $leads, string $action, callable $detail, ?callable $key = null): void
    {
        try {
            $rows = [];
            foreach ($leads as $lead) {
                $row = self::buildRow($actor, $action, ['lead' => $lead, 'detail' => $detail($lead), 'source_key' => $key ? $key($lead) : null]);
                if ($row) $rows[] = self::encodeJson($row);
            }
            \Illuminate\Support\Facades\DB::transaction(function () use ($rows) {
                foreach (array_chunk($rows, 500) as $chunk) SalesActivityLog::query()->insertOrIgnore($chunk);
            });
        } catch (\Throwable $e) {
            Log::warning("SalesActivity bulk log failed ({$action}): " . $e->getMessage());
        }
    }

    /**
     * Mirror of a LeadActivity event into the feed, when the page has an action for it.
     * $historyId is the lead_assignment_histories row: its source_key (lah:{id}) is the
     * one the import uses, so importing later adds no duplicate.
     */
    public static function fromLeadHistory(?User $actor, $lead, string $historyAction, ?string $description, ?int $historyId = null): void
    {
        $action = self::LEAD_HISTORY_MAP[$historyAction] ?? null;
        if (!$action) return;
        self::log($actor, $action, ['lead' => $lead, 'detail' => $description, 'source_key' => $historyId ? "lah:{$historyId}" : null]);

        // A disqualified lead is closed as lost (Activity Logs "Lead closed").
        if ($historyAction === self::HISTORY_DISQUALIFIED) {
            self::log($actor, 'lost', ['lead' => $lead, 'detail' => self::lostDetail($description),
                'source_key' => $historyId ? "lost:lah:{$historyId}" : null]);
        }
    }

    public const HISTORY_DISQUALIFIED = 'ack_disqualified';

    /** "Closed as lost: <reason>" from a disqualify description such as "Acknowledged as Disqualified: Price too high". */
    public static function lostDetail(?string $description): string
    {
        $reason = trim((string) preg_replace('/^.*?Disqualified:?\s*/i', '', (string) $description));
        return 'Closed as lost' . ($reason !== '' ? ": {$reason}" : '');
    }

    /** A quotation / PI event: on its opportunity (opp_id), else on the document itself. */
    public static function salesDoc(?User $actor, string $action, $doc, string $detail, ?string $sourceKey = null): void
    {
        $lead = $doc->opp_id ? Lead::query()->where('client_id', $doc->client_id)->find($doc->opp_id) : null;
        self::log($actor, $action, ($lead
            ? ['lead' => $lead, 'detail' => $detail]
            : ['client_id' => $doc->client_id, 'branch_id' => $doc->branch_id,
               'record_type' => $doc instanceof \App\Models\Quotation ? 'quotation' : 'proforma_invoice',
               'record_id' => $doc->id, 'record_code' => $doc->code, 'record_name' => $doc->customer_name, 'detail' => $detail])
            + ['source_key' => $sourceKey]);
    }

    /** Unix seconds of a stored time, for source keys of events that can repeat (meeting done / cancelled, won). */
    public static function ts($at): int
    {
        return $at ? \Illuminate\Support\Carbon::parse($at)->timestamp : now()->timestamp;
    }

    /** PartyListKit compliantOf(): a non-compliant classification, or a High risk level. */
    public static function isNonCompliant($party): bool
    {
        $flag = mb_strtolower(trim((string) ($party->classification ?? '')));
        $risk = mb_strtolower(trim(preg_replace('/\s*risk\s*$/i', '', (string) ($party->risk_level ?? ''))));
        return in_array($flag, self::NON_COMPLIANT_FLAGS, true) || $risk === 'high';
    }

    /** Lead for an opportunity code (sales_meetings / sales_reminders keep opp_id as the code). */
    public static function leadForCode(?int $clientId, $code): ?Lead
    {
        $code = trim((string) $code);
        if ($code === '' || !$clientId) return null;
        return Lead::query()->where('client_id', $clientId)->where('opp_code', $code)->first();
    }

    /** The row log() would save, or null when it lacks a client. Used by the import command too. */
    public static function buildRow(?User $actor, string $action, array $opts = []): ?array
    {
        if (!isset(self::ACTIONS[$action])) {
            throw new \InvalidArgumentException("Unknown sales activity action: {$action}");
        }

        $lead = $opts['lead'] ?? null;
        if (is_int($lead) || (is_string($lead) && ctype_digit($lead))) {
            $lead = Lead::query()->find((int) $lead);
        }
        $lead = $lead instanceof Lead ? $lead : null;

        $record = $opts['record'] ?? $lead;
        [$type, $id, $code, $name, $country] = self::describeRecord($record);

        $clientId = $opts['client_id'] ?? $record?->client_id ?? $lead?->client_id ?? $actor?->client_id;
        if (!$clientId) return null;

        return [
            'client_id'   => (int) $clientId,
            'branch_id'   => $opts['branch_id'] ?? $record?->branch_id ?? $lead?->branch_id ?? $actor?->branch_id,
            'lead_id'     => $lead?->id,
            'user_id'     => $actor?->id,
            'actor_name'  => $opts['actor_name'] ?? $actor?->name,
            'actor_role'  => $opts['actor_role'] ?? ($actor ? self::roleOf($actor) : null),
            'module'      => self::ACTIONS[$action][0],
            'action'      => $action,
            'severity'    => self::severityOf($action),
            'record_type' => $opts['record_type'] ?? $type,
            'record_id'   => $opts['record_id'] ?? $id,
            'record_code' => self::cut($opts['record_code'] ?? $code, 64),
            'record_name' => self::cut($opts['record_name'] ?? $name, 255),
            'country'     => self::cut($opts['country'] ?? $country, 128),
            'detail'      => isset($opts['detail']) ? self::cut((string) $opts['detail'], 2000) : null,
            'old_values'  => isset($opts['old']) ? self::scrub($opts['old']) : null,
            'new_values'  => isset($opts['new']) ? self::scrub($opts['new']) : null,
            'source_key'  => $opts['source_key'] ?? null,
            'created_at'  => $opts['at'] ?? now(),
        ];
    }

    public static function encodeJson(array $row): array
    {
        foreach (['old_values', 'new_values'] as $k) {
            if (is_array($row[$k] ?? null)) $row[$k] = json_encode($row[$k], JSON_UNESCAPED_UNICODE);
        }
        return $row;
    }

    /** [type, id, code, name, country] for the record an event is about. */
    public static function describeRecord($record): array
    {
        if ($record instanceof Lead) {
            return [
                'lead', (int) $record->id, $record->opp_code,
                $record->sender_company ?: $record->sender_name,
                $record->sender_country_name,
            ];
        }
        if ($record instanceof Customer) {
            return ['customer', (int) $record->id, $record->customer_code, $record->company_name, self::addressCountry('customer_addresses', 'customer_id', (int) $record->id)];
        }
        if ($record instanceof Consignee) {
            return ['consignee', (int) $record->id, $record->consignee_code, $record->company_name, self::addressCountry('consignee_addresses', 'consignee_id', (int) $record->id)];
        }
        return [null, null, null, null, null];
    }

    private static function addressCountry(string $table, string $fk, int $id): ?string
    {
        return \Illuminate\Support\Facades\DB::table($table)
            ->where($fk, $id)
            ->orderByDesc('is_primary')->orderBy('id')
            ->value('country');
    }

    /** The user's role as shown on the page: designation, else the account type. */
    public static function roleOf(User $user): string
    {
        return RequestMemo::once("sales-activity:role:{$user->id}", function () use ($user) {
            $designation = Employee::query()
                ->where('user_id', $user->id)
                ->with('designation:id,name')
                ->first(['id', 'user_id', 'designation_id'])
                ?->designation?->name;

            return $designation ?: ($user->designation ?: self::userTypeLabel($user->user_type));
        });
    }

    public static function userTypeLabel(?string $type): string
    {
        return match ($type) {
            'super_admin'  => 'Super Admin',
            'client_admin' => 'Client Admin',
            'branch_user'  => 'Branch User',
            'employee'     => 'Employee',
            default        => $type ? ucwords(str_replace('_', ' ', $type)) : 'User',
        };
    }

    /** Drops passwords, tokens and bank details from a values array (any depth). */
    public static function scrub(array $values): array
    {
        $out = [];
        foreach ($values as $k => $v) {
            if (is_string($k) && preg_match(self::SECRET_KEY_PATTERN, $k)) continue;
            $out[$k] = is_array($v) ? self::scrub($v) : $v;
        }
        return $out;
    }

    private static function cut(?string $v, int $max): ?string
    {
        if ($v === null) return null;
        $v = trim($v);
        return $v === '' ? null : mb_substr($v, 0, $max);
    }
}
