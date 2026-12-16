<?php

use Illuminate\Support\Str;

return [
    'default' => env('CACHE_STORE', 'database'),

    /*
     | Store used by the rate limiter (throttle middleware, RateLimiter facade).
     | Null = the default store above. On the database store every throttled
     | request costs ~8 DB round trips (read, add, add, BEGIN / SELECT FOR
     | UPDATE / UPDATE / COMMIT, read); with a remote DB that is ~0.8 s per call.
     | Set CACHE_LIMITER_STORE=file on a single-server install (or redis when
     | there is one) to take that off every request.
     */
    'limiter' => env('CACHE_LIMITER_STORE'),

    /*
     | Store for the bell's unread counts, read on every authenticated JSON
     | response (AttachUnreadCount). On the database store even a hit is one DB
     | round trip and a miss is three; the local file store makes a hit free.
     | The counts live 30 s and "mark as read" clears them, so a second server
     | would at most show a count up to 30 s old. Set to redis when there is one.
     */
    'notifications' => env('CACHE_NOTIFICATIONS_STORE', 'file'),

    /*
     | Store for the platform settings snapshot (AppSupportSettings), read by
     | login and many requests. Same 60 s lifetime and bust-on-save as before;
     | on the local file store a hit costs no DB round trip. Set to redis when
     | there is more than one web server.
     */
    'settings' => env('CACHE_SETTINGS_STORE', 'file'),

    /*
     | Store for the master / form bundles (App\Support\MasterBundleCache).
     | Null = the default store above. On the database store a warm bundle costs
     | 2 DB round trips and a cold one 3; set CACHE_MASTER_BUNDLE_STORE=file on a
     | single-server install (or redis when there is one) to take those off.
     */
    'master_bundle' => env('CACHE_MASTER_BUNDLE_STORE'),

    'stores' => [
        'array' => [
            'driver' => 'array',
            'serialize' => false,
        ],

        'database' => [
            'driver' => 'database',
            'connection' => env('DB_CACHE_CONNECTION'),
            'table' => env('DB_CACHE_TABLE', 'cache'),
            'lock_connection' => env('DB_CACHE_LOCK_CONNECTION'),
            'lock_table' => env('DB_CACHE_LOCK_TABLE'),
        ],

        'file' => [
            'driver' => 'file',
            'path' => storage_path('framework/cache/data'),
            'lock_path' => storage_path('framework/cache/data'),
        ],

        'memcached' => [
            'driver' => 'memcached',
            'persistent_id' => env('MEMCACHED_PERSISTENT_ID'),
            'sasl' => [
                env('MEMCACHED_USERNAME'),
                env('MEMCACHED_PASSWORD'),
            ],
            'options' => [
            ],
            'servers' => [
                [
                    'host' => env('MEMCACHED_HOST', '127.0.0.1'),
                    'port' => env('MEMCACHED_PORT', 11211),
                    'weight' => 100,
                ],
            ],
        ],

        'redis' => [
            'driver' => 'redis',
            'connection' => env('REDIS_CACHE_CONNECTION', 'cache'),
            'lock_connection' => env('REDIS_CACHE_LOCK_CONNECTION', 'default'),
        ],

        'dynamodb' => [
            'driver' => 'dynamodb',
            'key' => env('AWS_ACCESS_KEY_ID'),
            'secret' => env('AWS_SECRET_ACCESS_KEY'),
            'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
            'table' => env('DYNAMODB_CACHE_TABLE', 'cache'),
            'endpoint' => env('DYNAMODB_ENDPOINT'),
        ],

        'octane' => [
            'driver' => 'octane',
        ],

        'failover' => [
            'driver' => 'failover',
            'stores' => [
                'database',
                'array',
            ],
        ],
    ],

    'prefix' => env('CACHE_PREFIX', Str::slug((string) env('APP_NAME', 'laravel')).'-cache-'),
];
