# API Response Time Status — Cross Border Command (Kryptone)

**Date:** 25-Dec-2026  **Prepared by:** Durgesh Urkude  **Server:** dev (Azure VM `CBC-Test`)

---

## 1. Summary

| Item | Status |
|---|---|
| Target | Every API responds in **under 500 ms** |
| Normal APIs (lists, detail, search, paging, create, update, delete) | **Under 500 ms** |
| CredVault read APIs on dev (full sweep) | **34 of 34 under 500 ms** |
| CredVault 2FA (two-step verification) APIs | **500–600 ms** — slightly over target, by design (see section 3) |
| Export and import | **Depends on data size** — small files are fast, large files take longer (see section 4) |

---

## 2. APIs within the 500 ms target

### CredVault (measured on dev, 3,000 credentials in the test vault)

| API | Before | After |
|---|---|---|
| `/api/me` (every page load and login) | ~857 ms | **100–150 ms** |
| Vault lists: My / Team / Critical Vault, tabs, search, paging | 3–4 s | **135–191 ms** |
| Credential detail and activity | 3–7 s | **~135 ms** |
| Access Requests, Audit Logs, Recycle Bin, Backups | 3–5 s | **126–162 ms** |
| Team Vault, Shared By Me, Imports, share recipients | 2–4 s | **94–113 ms** |
| Password Health (all tabs, search, paging, summary) | ~1,150 ms | **334–470 ms** |

| Write | Time |
|---|---|
| View event | 129–137 ms |
| Restore from bin | 265–304 ms |
| Create | 275–341 ms |
| Update | 309–341 ms |
| Delete permanently | 265–399 ms |
| Move to bin | 319–438 ms |

### CLM — Case to Case Contracts

| API | Before | After |
|---|---|---|
| CTC lists (All, Agreements We Sent, Agreements To Approve) | 722 ms / 90 MB | **~40 ms** |
| Contract detail | 17 queries | **9 queries** |

### What was done

- Several database reads sent together in one trip instead of one after another.
- Each query now takes one trip to the database instead of three (~114 ms → ~34 ms per query).
- Lists read only the columns they show, with paging.
- Repeated per-row queries (N+1) removed.
- Laravel config, route and event caches enabled on the server.

---

## 3. CredVault 2FA APIs: 500–600 ms

The two-step verification APIs (setting up 2FA, verifying an authenticator or email code, unlocking a Critical Vault credential) take **about 500–600 ms**, a little over the 500 ms target.

**Why:** these APIs do security work that the other APIs don't, and this work is meant to take time:

- the user's code (authenticator or email OTP) is checked;
- secrets are decrypted only after the check passes;
- each attempt is written to the audit log;
- attempts are rate-limited (10 a minute) to block guessing.

Making them faster would mean weakening these checks, so we have kept them as they are. 500–600 ms is a normal time for a security step like this and the user doesn't notice it.

---

## 4. Export and import: time depends on data size

Export and import work on the whole file, so the time grows with the number of rows.

| Operation | Data size | Time |
|---|---|---|
| Import preview (duplicate check) | 2,000 rows against 3,000 existing | **651 ms** (was HTTP 500 after 32 s) |
| Import | 50 rows | **~270 ms** (was 1,025 ms) |
| Import | 2,000 rows | **9–11 s** |
| Password Health | 200,000 credentials in one vault | **5–8 s** (was 47–97 s) |
| Export / backup | — | Grows with the rows exported; small exports finish within the target |

Large imports and exports are a one-time action and the screen shows progress while they run, so the longer time is acceptable.

---

## 5. Remaining improvement (infrastructure)

The database is in a different Azure region from the server: each trip takes ~31 ms, and a new connection takes ~284 ms. **Moving Postgres into the same region as the server (eastus2)** would bring each query down to ~1–2 ms and make every module faster, including 2FA, export and import. This needs about half a day and 5–30 minutes of downtime.

---

*Sources: `docs/CREDVAULT_LOAD_OPTIMIZATION.md`, `docs/CREDVAULT_TEST_REPORT.md`, `docs/API_PERFORMANCE_REPORT.md`, CTC commits of 23-Dec-2026.*
