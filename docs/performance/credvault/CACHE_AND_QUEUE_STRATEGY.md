# CredVault — Cache and Queue Strategy

## Rule

**No decrypted secret is ever cached** — not in the file cache, Redis, the session or the browser. Caches hold counts, ids, codes, names and other non-secret metadata only. This pass added no new cache store and no new cached value type.

## Caches in use

| Cache | Store | Key | TTL | Holds | Invalidation |
|---|---|---|---|---|---|
| Password Health index (`healthIndexCached()`) | Laravel `file` store | `credvault:health:{client}:{user}:` + md5(credential stamp, share stamp, context, policy) | 120 s | per-issue integers, credential ids / codes, lowercase search text (code, name, type, group, owner), `secret_hash` of **reused** passwords, summary counts, and since this pass the code-order rank (`crank`) | any credential or share write moves the stamp (Eloquent `updated_at`) → new key; policy or context change → new key |
| Health "Resolved" badge | file | health key + `:fixed` | 120 s | one integer | same key |
| Per-request memo (`$this->memo`) | PHP memory | — | one request | context rows, prefetches | end of request |
| Policy (`Policy::for()`) | static, per process | client id | one request (FPM) | policy settings | — |
| SPA caches (`cvApi.ts`) | browser memory | token + branch | session / 20 s / 30 s | meta, next code, recent details (masked; secrets are only fetched by reveal / copy) | logout, branch switch, writes |

### New users of the health index in this pass

- **Policies GET** and **Health attention** now read the same cached index as the Password Health page (the context round trip carries the change stamp). One rebuild serves all three for 120 s.
- The index gained one array, `crank`. Cache entries written by the older code do not have it; the validity check requires it, so they are rebuilt once after deploy. No manual flush is needed.

## Why not cache more

| Candidate | Decision | Reason |
|---|---|---|
| Dashboard response | **Not done** (plan item 14, approval) | Would show counts up to 120 s old. Unlock state and pending requests must stay live, so only part of it can be cached. |
| Credential lists | No | change on every write; list sync in the SPA already avoids reloads |
| Anything with `secret` / reveal / copy / TOTP | **Never** | security rule |

## Queues

No queue was introduced. Candidates for later (approval):
- **Import of large files:** batch inserts in a queued job with progress (B15).
- **Backup creation:** already a file operation; move to a queue if backups grow.

Both are write paths and were out of scope for this read-path pass.

## Multi-server note

The `file` store is per server. With more than one app server, each server builds its own health index, which is correct but less efficient. A shared Redis store would be an infrastructure change, and the index holds `secret_hash` values (CREDENTIAL_SECURITY_REPORT.md S4). Both points need a decision.
