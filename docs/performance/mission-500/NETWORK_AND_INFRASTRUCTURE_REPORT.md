# Mission 500 — Network and Infrastructure Report

## Where the time goes on a real request (local Apache, real data)

Measured with the `X-Phase-*` response headers (added by the `PhaseTimings` middleware):

| Endpoint | Boot | App (controller + DB + JSON) | of which DB | Total |
|---|---|---|---|---|
| `/api/vendors?per_page=10` | 796–2,276 ms | 166–262 ms | 34–60 ms | 962–2,538 ms |
| `/api/customers?per_page=10` | 897–1,161 ms | 140–179 ms | 21–30 ms | 1,037–1,339 ms |
| `/api/products?per_page=10` | 873–977 ms | 106–149 ms | 13–19 ms | 990–1,126 ms |

Boot is 85–90% of the total. The code and the database are not the bottleneck locally.

## Boot cost

| Configuration | `/up` p50 | `/api/vendors` p50 |
|---|---|---|
| XAMPP Apache as installed (OPcache off) | 486 ms | 575 ms |
| + OPcache on | 101 ms | 158 ms |
| + OPcache + `config:cache`, `route:cache`, `event:cache` | 62 ms | 132 ms |

The later phase-header run shows even higher boot (0.8–2.3 s) because the machine was busier. The ratio is the same.

**Action (APPROVAL REQUIRED, infra):** on every server
1. Enable OPcache (`opcache.enable=1`, `opcache.validate_timestamps=0` in production, `opcache.memory_consumption≥256`).
2. Run `php artisan optimize` (config, route, event and view caches) as part of each deploy.
3. Check with: `curl -s -D - -o /dev/null -H "Authorization: Bearer …" <url> | grep -i x-phase` → `X-Phase-Boot-Ms` should drop below ~60 ms.

## Database round trip

The dev environment has about 100 ms per database round trip (app and DB are in different places). At that latency:

| Endpoint | Queries | Network cost alone |
|---|---|---|
| Customer / Consignee list | 2–3 | 200–300 ms |
| Supplier list | 5 | ~500 ms |
| Supplier detail | 7 | ~700 ms |

This is why every change in this pass also cut round trips (e.g. party search 4 → 2 queries in one statement, vendor-options 8 → 2).

**Action (APPROVAL REQUIRED, infra):** put the app server and PostgreSQL in the same region/VNet. Target ≤2 ms per round trip. Without this, endpoints with 5+ queries cannot meet 250 ms on dev regardless of code.

## Other infrastructure observations

| Item | Current | Recommendation |
|---|---|---|
| Cache store | `database` (PostgreSQL) | Redis. Each cache read is a DB round trip (master-bundle = 2). |
| Session driver | `database` | Redis (API uses Sanctum tokens, so impact is low). |
| Queue driver | `database` | Redis or keep; no queued work on these read paths. |
| Response compression | `CompressJsonResponse` middleware | Keep. Lists are 1–3 KB gzip. |
| HTTP/2, keep-alive | Not measured | Verify on the web server. |
| PHP `realpath_cache_size` | default | 4096K with OPcache. |
| Telescope | local only | Keep disabled outside local. |

## Not tested

| Item | Reason |
|---|---|
| Browser → server network time | No deployed build to test against. NOT TESTED. |
| Dev / staging latency re-measurement | Needs a session there; API login logs the user out (single-session), so it was not done from here. NOT TESTED. |
