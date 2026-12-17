# CredVault — Frontend Audit Report

Scope: `resources/js/pages/credvault/` (React + TypeScript). This is a code review only. **No browser measurement was made** (no build was run and no browser automation was available), so screen render times are **NOT TESTED**.

## What the SPA already does well (earlier work)

| Item | Where | Effect |
|---|---|---|
| Meta cached per session, keyed by token + branch | `cvApi.ts` | `/meta` once per session instead of once per screen |
| next-code reused for 20 s | `cvApi.ts` | Add form opens without a call when reopened |
| Recent credential details kept for 30 s | `cvApi.ts` | reopening a card is instant |
| Lists patched locally after a write (list sync) | `cvApi.ts` | no full list reload after save / share / bin |
| Branch id sent on every request by the Axios interceptor | `resources/js/utils/*` | the API scopes by branch without an extra call |
| Caches dropped on logout / branch switch (the SPA does not reload) | `cvApi.ts` (key check) | no data from another user / branch shown |

## Calls per screen open (from a code read)

These counts come from reading the code. They were **not checked in a browser's network panel**, so confirm them on staging before relying on them.

| Screen | Calls on open | Note |
|---|---|---|
| Dashboard | 2 (`/meta`, `/dashboard`) | `/meta` cached after the first screen |
| My Vault | 1–2 (list with counts; meta) | |
| Team Vault | 2–3 (departments / organisation, list) | |
| Critical Vault | 2 (list, approvers) | |
| Access Requests | 1 | |
| Password Health | 1–2 (list, summary) | |
| Import & Recovery | 3 (imports, backups, exports) + preview on the Export modal | |
| Audit Logs | 1 | |
| Recycle Bin | 2 (list, retention) | |

Every screen stays within the "≤2 API calls on open" guideline except Team Vault and Import & Recovery. Both load independent tabs; merging those calls would be an API contract change and was not done.

## Not used by the SPA

`/policies` and `/health/attention` have no caller in the SPA. Their slow paths (B2, B4) mattered only to API clients. They were still optimized, because the endpoints are public API.

## Frontend changes in this pass

None. No `.ts` / `.tsx` file was touched, so no `tsc` / build run was needed.

## Not tested

- Screen "usable" time, render time, long tasks, bundle size per route: **NOT TESTED**. Needs a staging build and a browser run (Lighthouse or Playwright tracing).
