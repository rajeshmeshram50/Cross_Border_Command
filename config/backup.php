<?php

/*
 | Database backup (DatabaseBackupService, the backup email command and API).
 | Read through config() so they still work after `php artisan config:cache`
 | (env() returns null outside config files once the config is cached).
 */
return [
    // Comma-separated; empty = the mail "from" address.
    'email_recipients' => env('BACKUP_EMAIL_RECIPIENTS'),

    'pg_dump_path' => env('PG_DUMP_PATH', 'pg_dump'),
];
