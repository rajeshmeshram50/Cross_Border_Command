<?php

namespace App\Jobs;

use App\Http\Controllers\Api\EmployeeController;
use App\Models\User;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Http\Request;

/**
 * Fills the shared lookup cache (managers, legal entities, shifts, leave plans,
 * holiday groups, masters) for one scope, before anyone opens the onboarding form.
 *
 * It runs the same bootstrap the form calls, as a user of that scope, so the
 * cached values are exactly what a request would have computed. A user the
 * scope does not allow is skipped; that user's request then computes as before.
 */
class WarmOnboardingLookups implements ShouldQueue
{
    use Queueable;

    public function __construct(public int $userId, public ?int $branchId = null)
    {
    }

    public function handle(): void
    {
        $user = User::find($this->userId);
        if (!$user) {
            return;
        }

        $request = Request::create(
            '/api/employees/onboarding-form-bootstrap',
            'GET',
            $this->branchId ? ['branch_id' => $this->branchId] : [],
        );
        $request->setUserResolver(fn () => $user);

        try {
            app(EmployeeController::class)->onboardingFormBootstrap($request);
        } catch (\Throwable $e) {
            // Not allowed for this scope, or a lookup failed: the request computes it.
        }
    }
}
