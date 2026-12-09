<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Mail\DatabaseBackupMail;
use App\Services\DatabaseBackupService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use RuntimeException;

class BackupController extends Controller
{
    private const INTERVAL_DAYS = 15;

    private function markerPath(): string
    {
        return storage_path('app/backups/.last_email_backup');
    }

    private function lastSentAt(): ?Carbon
    {
        $marker = $this->markerPath();
        if (! File::exists($marker)) {
            return null;
        }
        try {
            return Carbon::parse(trim((string) File::get($marker)));
        } catch (\Throwable) {
            return null;
        }
    }

    private function recipients(string $override = ''): array
    {
        $raw = $override !== ''
            ? $override
            : (string) (config('backup.email_recipients') ?: config('mail.from.address', ''));

        return collect(explode(',', $raw))
            ->map(fn ($e) => strtolower(trim($e)))
            ->filter(fn ($e) => filter_var($e, FILTER_VALIDATE_EMAIL))
            ->unique()
            ->values()
            ->all();
    }

    public function status(Request $request): JsonResponse
    {
        $this->authorizeAdmin($request);

        $last = $this->lastSentAt();
        $due  = $last?->copy()->addDays(self::INTERVAL_DAYS);

        return response()->json([
            'interval_days'  => self::INTERVAL_DAYS,
            'recipients'     => $this->recipients(),
            'last_sent_at'   => $last?->toIso8601String(),
            'last_sent_human'=> $last?->diffForHumans(),
            'next_due_at'    => $due?->toDateString(),
            'is_due_now'     => $last === null || $last->diffInDays(now()) >= self::INTERVAL_DAYS,
            'ever_sent'      => $last !== null,
        ]);
    }

    public function send(Request $request, DatabaseBackupService $service): JsonResponse
    {
        $this->authorizeAdmin($request);

        $data = $request->validate([
            'to' => ['nullable', 'string'],
        ]);

        $recipients = $this->recipients((string) ($data['to'] ?? ''));
        if (empty($recipients)) {
            return response()->json([
                'message' => 'No recipients configured. Set BACKUP_EMAIL_RECIPIENTS in .env or pass "to".',
            ], 422);
        }

        try {
            $dump = $service->generate();
        } catch (RuntimeException $e) {
            Log::error('[DB Backup] API send — generation failed', ['error' => $e->getMessage()]);
            return response()->json(['message' => 'Backup generation failed: ' . $e->getMessage()], 500);
        }

        try {
            $gz = $service->compress($dump['path'], $dump['filename']);
        } catch (RuntimeException $e) {
            File::delete($dump['path']);
            Log::error('[DB Backup] API send — compression failed', ['error' => $e->getMessage()]);
            return response()->json(['message' => $e->getMessage()], 500);
        }

        $connection = config('database.default');
        $dbName     = (string) config("database.connections.$connection.database");

        try {
            $out = $service->deliver($gz);
        } catch (RuntimeException $e) {
            File::delete($gz['path']);
            Log::error('[DB Backup] API send — could not keep the file for download', ['error' => $e->getMessage()]);
            return response()->json(['message' => $e->getMessage()], 500);
        }

        try {
            Mail::to($recipients)->send(new DatabaseBackupMail(
                databaseName: $dbName,
                generatedAt: now('Asia/Kolkata')->format('d M Y, H:i'),
                senderName: (string) ($request->user()?->name ?? 'Admin'),
                gzPath: $out['path'],
                gzFilename: $gz['filename'],
                gzSize: $gz['size'],
                downloadUrl: $out['url'],
                linkExpires: $out['expires']?->copy()->setTimezone('Asia/Kolkata')->format('d M Y, H:i') . ($out['expires'] ? ' IST' : ''),
            ));
        } catch (\Throwable $e) {
            File::delete($out['path']);
            Log::error('[DB Backup] API send failed', ['error' => $e->getMessage()]);
            return response()->json(['message' => 'Backup email failed: ' . $e->getMessage()], 500);
        }

        // An attached file is done with; a linked one stays until its link expires.
        if ($out['mode'] === 'attach') File::delete($out['path']);

        File::put($this->markerPath(), now()->toIso8601String());

        $sizeKb = (int) round($gz['size'] / 1024);
        Log::info('[DB Backup] API send OK', ['recipients' => $recipients, 'size_kb' => $sizeKb, 'mode' => $out['mode']]);

        return response()->json([
            'message'    => $out['mode'] === 'link'
                ? 'Backup emailed as a download link (too large to attach).'
                : 'Backup emailed successfully.',
            'recipients' => $recipients,
            'size_kb'    => $sizeKb,
            'delivery'   => $out['mode'],
            'link_expires_at' => $out['expires']?->toIso8601String(),
            'sent_at'    => now()->toIso8601String(),
        ]);
    }

    /**
     * GET /backup/download/{token} — the link in a large backup's email. No login (it is
     * opened from the mailbox); the 'signed:relative' middleware rejects a link that was
     * changed or has expired, and the file is gone once the link lifetime is over.
     */
    public function download(string $token, DatabaseBackupService $service)
    {
        $path = $service->linkPath($token);
        if (! $path || ! is_file($path)) {
            abort(410, 'This backup link has expired or the file was removed.');
        }
        Log::info('[DB Backup] download', ['file' => basename($path), 'ip' => request()->ip()]);

        return response()->download($path, substr(basename($path), 42), ['Content-Type' => 'application/gzip']);
    }

    private function authorizeAdmin(Request $request): void
    {
        $user = $request->user();
        abort_unless($user && $user->user_type === 'super_admin', 403,
            'Only administrators can send database backups.');
    }
}
