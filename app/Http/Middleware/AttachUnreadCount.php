<?php

namespace App\Http\Middleware;

use App\Support\UnreadNotifications;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The bell's counts ride back on every authenticated JSON response, so the
 * badge follows what the user does without a poll of its own.
 */
class AttachUnreadCount
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        $user = $request->user();
        if ($user && $response instanceof JsonResponse) {
            $counts = UnreadNotifications::counts($user);

            $response->headers->set('X-Unread-Count', (string) $counts['count']);
            $response->headers->set('X-Notif-Total', (string) $counts['total']);
            // Without this a cross-origin browser drops both, silently.
            $response->headers->set('Access-Control-Expose-Headers', 'X-Unread-Count, X-Notif-Total');
        }

        return $response;
    }
}
