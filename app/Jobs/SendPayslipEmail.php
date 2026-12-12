<?php

namespace App\Jobs;

use App\Mail\PayslipMail;
use App\Models\Employee;
use App\Models\Payslip;
use App\Services\PayslipPdfService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;

class SendPayslipEmail implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $timeout = 120;
    public int $tries = 3;

    public function __construct(public int $payslipId) {}

    public function backoff(): array
    {
        return [30, 120];
    }

    public function handle(PayslipPdfService $pdf): void
    {
        $slip = Payslip::with(['run:id,status', 'period:id,label'])->find($this->payslipId);
        if (!$slip) return;

        // Re-guard inside the worker — the run could have been reopened between
        // enqueue and send.
        $final = in_array(optional($slip->run)->status, ['approved', 'paid'], true)
            || $slip->status === 'Paid';
        if (!$final) return;

        $employee = Employee::find($slip->employee_id);
        $to = $employee?->official_email ?: ($employee?->email ?: null);
        if (!$to || !filter_var($to, FILTER_VALIDATE_EMAIL)) return;

        $head  = $pdf->letterhead($slip);
        $bytes = $pdf->render($slip);

        Mail::to($to)->send(new PayslipMail(
            employeeName: $slip->employee_name ?: 'Employee',
            periodLabel:  optional($slip->period)->label ?: now()->format('M Y'),
            companyName:  $head['name'] ?? 'Company',
            hrEmail:      $head['hr_email'] ?? null,
            pdfBytes:     $bytes,
            pdfFilename:  $pdf->filename($slip),
        ));
    }

    public function failed(\Throwable $e): void
    {
        Log::warning("[payslip-email] send failed for payslip {$this->payslipId}: " . $e->getMessage());
    }
}
