# CredVault — Network and Infrastructure Report

No infrastructure was changed in this pass. Everything below is either a measurement from earlier work or a recommendation that **needs approval**.

## Known facts

| Item | Value | Source |
|---|---|---|
| Dev server → database latency | ~29 ms per query (database in another Azure region) | earlier CredVault work, `docs/CREDVAULT_LOAD_OPTIMIZATION.md` |
| Kryptone dev latency per DB query (other modules) | ~100 ms | earlier Mission 500 measurements |
| Local benchmark | app and DB on the same machine (0.1–3 ms per simple query) | this pass |
| Throttle | `throttle:credvault` 240/min per user; OTP has its own limiter | `routes/api.php` |
| Response compression | gzip, via the existing middleware (bench sends `Accept-Encoding: gzip`) | bench output: KB vs gzKB |

Why round trips matter: with ~29–100 ms per round trip, a screen that needs 5 sequential queries spends 150–500 ms on the network alone. This is why the code reads with `fetchTogether()` (one round trip). The two new "page first, then related rows" search paths (B6, B7) **add one round trip** when searching. On the dev server that is +29–100 ms, against the 0.5–2.6 s they remove.

## Recommendations (approval required)

| # | Recommendation | Expected effect | Risk |
|---|---|---|---|
| N1 | Put the app server and PostgreSQL in the same region / VNet | every query −25–95 ms; the largest remaining gain for every CredVault screen | infra change, downtime window |
| N2 | OPcache on (production values: `validate_timestamps=0`, `memory_consumption=256`, `max_accelerated_files=20000`) + `php artisan optimize` on deploy | PHP boot from hundreds of ms to tens | needs a reload on each deploy |
| N3 | HTTP keep-alive and HTTP/2 on the web server | fewer TLS handshakes for the 2–3 calls per screen | config only |
| N4 | `memory_limit` ≥ 256M for PHP-FPM | the dashboard for a 60k vault peaks at ~114 MB after this pass (was 484 MB); health index rebuild ~100 MB | none |
| N5 | Shared cache store (Redis) instead of the file cache, if more than one app server is used | the health index is reused across servers | new service: approval. The index holds no plaintext secrets, but it does hold the HMAC `secret_hash` of reused passwords (CREDENTIAL_SECURITY_REPORT.md S4) |

## Not measured

Real network timing (TTFB, TLS, transfer) from a browser to the dev / staging server: **NOT TESTED** in this pass.
