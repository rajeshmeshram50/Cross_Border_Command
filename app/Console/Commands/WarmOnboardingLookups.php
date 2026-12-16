<?php

namespace App\Console\Commands;

use App\Jobs\WarmOnboardingLookups as WarmJob;
use App\Models\User;
use Illuminate\Console\Command;

/**
 * Queues one warm-up per scope (client, user type, branch) so the onboarding
 * form's shared lookups are already cached when people open it.
 */
class WarmOnboardingLookups extends Command
{
    protected $signature = 'onboarding:warm-lookups';

    protected $description = 'Queue warm-up of the shared onboarding lookups, one per scope';

    public function handle(): int
    {
        $scopes = User::query()
            ->whereNotNull('client_id')
            ->orderBy('id')
            ->get()
            ->unique(fn (User $u) => implode(':', [$u->client_id, $u->user_type, $u->branch_id]));

        foreach ($scopes as $user) {
            WarmJob::dispatch($user->id);
        }

        $this->info('Queued '.$scopes->count().' scope(s).');

        return self::SUCCESS;
    }
}
