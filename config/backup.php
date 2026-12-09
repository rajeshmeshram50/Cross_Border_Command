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

    /*
     | Tables kept in the backup as structure only (their rows are left out): logs,
     | cache, sessions and queue data nobody restores, and which grow fast — Telescope
     | alone pushed the gzip past the mail provider's size limit. Business data is
     | untouched. Comma-separated in BACKUP_EXCLUDE_TABLE_DATA to change the list.
     */
    'exclude_table_data' => array_values(array_filter(array_map('trim', explode(',', (string) env(
        'BACKUP_EXCLUDE_TABLE_DATA',
        'telescope_entries,telescope_entries_tags,telescope_monitoring,cache,cache_locks,sessions,jobs,job_batches,failed_jobs'
    ))))),
];
