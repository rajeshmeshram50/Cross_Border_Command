<?php

namespace App\Support;

use App\Models\Lead;
use App\Models\LeadAssignmentHistory;
use App\Models\User;
use Illuminate\Support\Facades\Log;

class LeadActivity
{
    public const ACTION_GENERATED  = LeadAssignmentHistory::ACTION_GENERATED;
    public const ACTION_ASSIGNED   = LeadAssignmentHistory::ACTION_ASSIGNED;
    public const ACTION_REASSIGNED = LeadAssignmentHistory::ACTION_REASSIGNED;

    public const ACTION_KEY_MARKED          = 'key_opportunity_marked';
    public const ACTION_KEY_REMOVED         = 'key_opportunity_removed';
    public const ACTION_CONVERTED_QUALIFIED = 'converted_qualified';
    public const ACTION_ACK_QUALIFIED       = 'ack_qualified';
    public const ACTION_ACK_DISQUALIFIED    = 'ack_disqualified';
    public const ACTION_ACK_CLARITY_PENDING = 'ack_clarity_pending';
    public const ACTION_CUSTOMER_MAPPED     = 'customer_mapped';
    public const ACTION_CUSTOMER_CHANGED    = 'customer_changed';
    public const ACTION_CUSTOMER_REMOVED    = 'customer_removed';
    public const ACTION_CONSIGNEE_MAPPED    = 'consignee_mapped';
    public const ACTION_CONSIGNEE_CHANGED   = 'consignee_changed';
    public const ACTION_CONSIGNEE_REMOVED   = 'consignee_removed';
    public const ACTION_STAGE_COMPLETED     = 'stage_completed';
    public const ACTION_REMARK_ADDED        = 'remark_added';
    public const ACTION_WHATSAPP_CHANGED    = 'whatsapp_status_changed';
    /* Deal milestones added to the activity response (not stored in the feed table). */
    public const ACTION_PI_SENT_FOR_SIGNATURE = 'pi_sent_for_signature';
    public const ACTION_PI_SIGNED             = 'pi_signed';
    public const ACTION_DEAL_WON              = 'deal_won';

    /** The same row for many leads in one insert (bulk actions such as convert to qualified). */
    public static function logMany(User $actor, iterable $leads, string $action, callable $describe): void
    {
        $rows = [];
        $now  = now();
        foreach ($leads as $lead) {
            $rows[] = [
                'client_id'           => $lead->client_id,
                'branch_id'           => $lead->branch_id,
                'lead_id'             => (int) $lead->id,
                'opp_code'            => $lead->opp_code,
                'action'              => $action,
                'assigned_by_user_id' => $actor->id,
                'assigned_by_name'    => $actor->name,
                'platform'            => $lead->platform,
                'source'              => $lead->query_type,
                'description'         => $describe($lead),
                'created_at'          => $now,
            ];
        }
        if (!$rows) return;
        try {
            foreach (array_chunk($rows, 500) as $chunk) LeadAssignmentHistory::insert($chunk);
        } catch (\Throwable $e) {
            Log::warning('LeadActivity bulk log failed: ' . $e->getMessage());
        }

        if ($feed = SalesActivity::LEAD_HISTORY_MAP[$action] ?? null) {
            // The history ids give each feed row the import's source_key (lah:{id}).
            $ids = [];
            try {
                $ids = LeadAssignmentHistory::query()
                    ->whereIn('lead_id', array_column($rows, 'lead_id'))
                    ->where('action', $action)
                    ->where('assigned_by_user_id', $actor->id)
                    ->where('created_at', $now)
                    ->pluck('id', 'lead_id')->all();
            } catch (\Throwable $e) {
                Log::warning('LeadActivity bulk ids lookup failed: ' . $e->getMessage());
            }
            SalesActivity::logMany($actor, $leads, $feed, $describe,
                fn ($lead) => isset($ids[$lead->id]) ? "lah:{$ids[$lead->id]}" : null);
        }
    }

    public static function log(
        User $actor,
        Lead|int $lead,
        string $action,
        string $description,
        ?array $old = null,
        ?array $new = null,
    ): void {
        $isModel  = $lead instanceof Lead;
        $leadId   = $isModel ? (int) $lead->id : (int) $lead;
        $clientId = $isModel ? $lead->client_id : $actor->client_id;
        $branchId = $isModel ? $lead->branch_id : $actor->branch_id;

        $history = null;
        try {
            $history = LeadAssignmentHistory::create([
                'client_id'           => $clientId,
                'branch_id'           => $branchId,
                'lead_id'             => $leadId,
                'opp_code'            => $new['opp_code'] ?? ($isModel ? $lead->opp_code : null),
                'action'              => $action,
                'assignee_user_id'    => isset($new['salesperson_id']) ? (int) $new['salesperson_id'] : null,
                'assignee_name'       => $new['salesperson_name'] ?? null,
                'previous_user_id'    => isset($old['salesperson_id']) ? (int) $old['salesperson_id'] : null,
                'previous_name'       => $old['salesperson_name'] ?? null,
                'assigned_by_user_id' => $actor->id,
                'assigned_by_name'    => $actor->name,
                'platform'            => $isModel ? $lead->platform : null,
                'source'              => $isModel ? $lead->query_type : null,
                'description'         => $description,
                'created_at'          => now(),
            ]);
        } catch (\Throwable $e) {
            Log::warning('LeadActivity log failed for lead ' . $leadId . ': ' . $e->getMessage());
        }

        // Same event in the Sales Matrix Activity Logs feed (when the page has an action for it).
        SalesActivity::fromLeadHistory($actor, $lead, $action, $description, $history?->id ? (int) $history->id : null);
    }

    public static function feed(int $leadId, int $limit = 200): array
    {
        return LeadAssignmentHistory::query()
            ->where('lead_id', $leadId)
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->map(fn (LeadAssignmentHistory $r) => [
                'id'          => $r->id,
                'action'      => $r->action,
                'description' => $r->description,
                'actor'       => $r->assigned_by_name,
                'actor_id'    => $r->assigned_by_user_id,
                'platform'    => $r->platform,
                'source'      => $r->source,
                'old'         => $r->previous_user_id || $r->previous_name
                    ? ['salesperson_id' => $r->previous_user_id, 'salesperson_name' => $r->previous_name]
                    : null,
                'new'         => [
                    'salesperson_id'   => $r->assignee_user_id,
                    'salesperson_name' => $r->assignee_name,
                    'opp_code'         => $r->opp_code,
                ],
                'at'          => optional($r->created_at)->toIso8601String(),
            ])
            ->all();
    }
}
