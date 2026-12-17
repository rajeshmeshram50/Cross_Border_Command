# CredVault — Module Inventory

Branch `kryptone-dev`, 2026-12-16. Inventory taken from the code, not from documentation.

## Backend

| Part | File | Size |
|---|---|---|
| Main controller (vault lists, detail, dashboard, Password Health, team vault, sharing, import / export / backup, bin, audit, policies) | `app/Http/Controllers/Api/CredVault/CredVaultController.php` | ~7,800 lines |
| Critical vault: access requests (raise, approve, reject, OTP, unlock, lock) | `app/Http/Controllers/Api/CredVault/CriticalVault/AccessRequestController.php` | extends CredVaultController |
| Critical vault lists, approvers | `.../CriticalVault/CriticalVaultController.php` | |
| Two-step (Google Authenticator / email OTP) | `.../CriticalVault/TwoStepController.php` | |
| Normal vault lists, next code | `.../NormalVault/NormalVaultController.php` | |
| Models | `app/Models/CredVault/` — Credential, CredentialShare, AccessRequest, AuditLog, Policy, Transfer | |
| Services | `app/Services/CredVault/` — EmailOtp, ExcelLock, ImportTemplate, PasswordGenerator, Totp, VaultFile | |

Backend total (controllers + models): ~9,500 lines.

## Routes

71 routes under `/api/credvault` (`routes/api.php` from line 673), all behind Sanctum auth and `throttle:credvault` (240 requests/min per user). OTP verification has its own `throttle:credvault-otp`.

| Controller | Routes |
|---|---|
| CredVaultController | 44 |
| AccessRequestController | 10 |
| CriticalVaultController | 7 |
| NormalVaultController | 6 |
| TwoStepController | 4 |

## Tables

| Table | Local rows (client 1) | Notes |
|---|---|---|
| `credvault_credentials` | 60,187 (user 267 owns 60,159; 15,000 in the bin) | secret encrypted (Laravel `encrypted` cast); `secret_hash` = HMAC-SHA256 keyed with APP_KEY |
| `credvault_shares` | ~15,000 | |
| `credvault_access_requests` | ~15,000 | |
| `credvault_audit_logs` | ~15,000+ | |
| `credvault_transfers` | ~15,000 | imports / exports / backups |
| `credvault_policies` | 1 per client | |

Only client 1 has CredVault data locally.

## Frontend

React + TypeScript SPA, `resources/js/pages/credvault/` (33 `.tsx` files, ~11,900 lines with `.ts`).

| Screen | Folder | Main API calls |
|---|---|---|
| Vault Dashboard | `dashboard/` | `/meta`, `/dashboard` |
| My Vault / Team Vault | `my-vault/`, `team-vault/` | `/normal-vault/credentials`, `/team/*`, `/credentials/{id}` |
| Critical Vault | `critical/` | `/critical-vault/credentials`, `/critical-vault/approvers` |
| Access Requests | `requests/` | `/critical-vault/access-requests` |
| Password Health | `health/` | `/health`, `/health/summary` |
| Import & Recovery | `import-recovery/` | `/imports`, `/backups`, `/exports`, `/exports/preview` |
| Audit Logs | `audit/` | `/audit-logs` |
| Recycle Bin | `bin/` | `/recycle-bin`, `/recycle-bin/retention` |

`cvApi.ts` already caches meta per session (token + branch key), reuses next-code (20 s) and recent details (30 s), and keeps lists in sync after writes.

`/policies` and `/health/attention` are **not called by the SPA**. They are API-only.

## Measured scope

37–38 GET endpoints, benchmarked by `scripts/perf/credvault/bench_credvault.php` (see BASELINE_PERFORMANCE_REPORT.md). Write endpoints (save, share, approve, import) were not benchmarked.
