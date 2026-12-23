<?php

namespace App\Events;

use App\Models\CtcContract;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class CtcApprovalUpdated implements ShouldBroadcast
{
    use Dispatchable, SerializesModels;

    public int $clientId;
    public int $contractId;
    public string $status;
    /** Counters for the list (chat icon count, version): ids and numbers only, the channel is per client. */
    public array $counts;
    public string $action;

    public function __construct(CtcContract $contract, string $action = 'updated')
    {
        $this->clientId   = (int) $contract->client_id;
        $this->contractId = (int) $contract->id;
        $this->status     = (string) ($contract->approval_status ?? '');
        $this->action     = $action;
        $this->counts     = [
            'stage'          => (int) $contract->stage,
            'currentVersion' => (int) ($contract->current_version ?? 0),
            'currentRound'   => (int) ($contract->current_round ?? 1),
            'clarCount'      => (int) ($contract->clar_total ?? 0),
            'clarOpen'       => (int) ($contract->clar_open ?? 0),
            'noteCount'      => (int) ($contract->note_count ?? 0),
            'declined'       => (bool) ($contract->cp_declined ?? false),
            'lastMessageAt'  => $contract->last_message_at?->toIso8601String(),
        ];
    }

    public function broadcastOn(): array
    {
        return [new PrivateChannel("clm.approvals.{$this->clientId}")];
    }

    public function broadcastAs(): string
    {
        return 'approval.updated';
    }

    public function broadcastWith(): array
    {
        return ['contract_id' => $this->contractId, 'status' => $this->status, 'action' => $this->action] + $this->counts;
    }
}
