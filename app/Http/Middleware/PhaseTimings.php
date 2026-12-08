<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

/**
 * Where a request's time actually went.
 *
 * Telescope shows total duration and query duration; the gap between them -
 * usually the larger half - is framework boot, routing, hydration and
 * serialization, and nothing reported it. This splits the total into:
 *
 *   boot  LARAVEL_START until this middleware runs: autoload, config,
 *         50 service providers, 1026 routes, route matching
 *   db    the queries themselves
 *   php   everything else inside the request: middleware, controller,
 *         model hydration, JSON encoding
 *
 * Read them as X-Phase-* response headers, and as tags on Telescope's request
 * entry. The statics are read by TelescopeServiceProvider at terminate time.
 */
class PhaseTimings
{
    public static float $bootMs = 0.0;
    public static float $appMs = 0.0;
    public static float $dbMs = 0.0;
    public static int $queries = 0;

    public function handle(Request $request, Closure $next): Response
    {
        self::$bootMs = defined('LARAVEL_START') ? (microtime(true) - LARAVEL_START) * 1000 : 0.0;
        self::$dbMs = 0.0;
        self::$queries = 0;

        if ($this->shouldMeasureQueries()) {
            DB::listen(function ($query) {
                self::$dbMs += (float) $query->time;
                self::$queries++;
            });
        }

        $start    = microtime(true);
        $response = $next($request);
        self::$appMs = (microtime(true) - $start) * 1000;

        $response->headers->add([
            'X-Phase-Boot-Ms'  => round(self::$bootMs, 1),
            'X-Phase-App-Ms'   => round(self::$appMs, 1),
            'X-Phase-Db-Ms'    => round(self::$dbMs, 1),
            'X-Phase-Php-Ms'   => round(self::phpMs(), 1),
            'X-Phase-Total-Ms' => round(self::$bootMs + self::$appMs, 1),
            'X-Phase-Queries'  => self::$queries,
        ]);

        return $response;
    }

    public static function phpMs(): float
    {
        return max(0.0, self::$appMs - self::$dbMs);
    }

    private function shouldMeasureQueries(): bool
    {
        return app()->environment(['local', 'staging']) || (bool) config('app.profile_timing');
    }
}
