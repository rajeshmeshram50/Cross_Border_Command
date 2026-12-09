<?php

namespace App\Mail;

use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Attachment;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;

/**
 * A small backup is attached; a large one (see config/backup.php attach_max_mb) is
 * sent as a signed download link that expires, because mail providers refuse big
 * attachments.
 */
class DatabaseBackupMail extends Mailable
{
    public function __construct(
        public string $databaseName,
        public string $generatedAt,
        public string $senderName,
        public string $gzPath,
        public string $gzFilename,
        public int $gzSize,
        public ?string $downloadUrl = null,
        public ?string $linkExpires = null,
    ) {}

    public function envelope(): Envelope
    {
        return new Envelope(
            subject: "Database Backup — {$this->databaseName} — {$this->generatedAt}",
        );
    }

    public function content(): Content
    {
        $size = number_format($this->gzSize / 1048576, 1) . ' MB';
        $file = e($this->gzFilename);

        $how = $this->downloadUrl
            ? '<p>The backup is too large to attach, so it is ready to download from this link:</p>'
              . '<p><a href="' . e($this->downloadUrl) . '" style="display:inline-block;background:#0e7c86;color:#ffffff;'
              . 'padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Download backup (' . $size . ')</a></p>'
              . '<p style="font-size:12px;color:#5c6470">The link works until <strong>' . e((string) $this->linkExpires) . '</strong>; '
              . 'after that it stops working and the file is deleted from the server. Do not forward it — anyone with the link can download the file until then.</p>'
            : "<p>The backup is attached (<code>{$file}</code>, {$size}).</p>";

        return new Content(
            htmlString: <<<HTML
                <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1c2531;line-height:1.6">
                    <p>Hello,</p>
                    <p>Here is a full backup of the <strong>{$this->databaseName}</strong> database,
                    generated on <strong>{$this->generatedAt}</strong>.</p>
                    {$how}
                    <p>It is a gzip-compressed PostgreSQL dump (<code>{$file}</code>). Restore it with:</p>
                    <pre style="background:#f4f5f7;padding:10px 12px;border-radius:6px;font-size:12px;overflow:auto">gunzip -c {$file} | psql -d your_database</pre>
                    <p style="color:#878a99;font-size:12px">Requested by {$this->senderName}. Please store this file securely — it contains all application data.</p>
                </div>
            HTML,
        );
    }

    public function attachments(): array
    {
        if ($this->downloadUrl) {
            return [];
        }

        return [
            Attachment::fromPath($this->gzPath)
                ->as($this->gzFilename)
                ->withMime('application/gzip'),
        ];
    }
}
