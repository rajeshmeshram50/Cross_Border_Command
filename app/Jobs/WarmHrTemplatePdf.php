<?php

namespace App\Jobs;

use App\Http\Controllers\Api\HrDocumentTemplateController;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Pre-render a document template's PDF into the disk cache so the user's
 * download is a cache hit, not a 20s+ live DOMPDF render. Keyed by content
 * fingerprint, so re-warming an unchanged template is a cheap no-op.
 */
class WarmHrTemplatePdf implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $timeout = 180;

    public function __construct(public int $templateId, public ?int $userId = null)
    {
    }

    public function handle(): void
    {
        @ini_set('memory_limit', '512M');
        try {
            app(HrDocumentTemplateController::class)->warmPdfCache($this->templateId, $this->userId);
        } catch (\Throwable $e) {
            Log::warning('WarmHrTemplatePdf failed', [
                'template_id' => $this->templateId,
                'error'       => $e->getMessage(),
            ]);
        }
    }
}
