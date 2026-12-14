<?php

namespace App\Jobs;

use App\Services\PayrollService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class RecomputeEmployeePayslips implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $timeout = 120;
    public int $tries = 2;

    public function __construct(public int $employeeId, public ?string $effectiveFrom = null) {}

    public function handle(PayrollService $payroll): void
    {
        try {
            $payroll->recomputeEmployeePayslips($this->employeeId, $this->effectiveFrom);
        } catch (\Throwable $e) {
            Log::warning("[regularization] queued payslip recompute failed for employee {$this->employeeId}: " . $e->getMessage());
        }
    }
}
