# CredVault — Security and Tenant Test Report

## Tenant isolation test — PASS (local)

**Script:** `scripts/perf/credvault/tenant_isolation_check.php` (refuses to run in production).

**Method:** everything runs inside one database transaction that is **rolled back**.
1. 300 of user 267's live credentials move to another client (client 2), together with their shares, access requests and audit rows. Their names become `TENANTLEAK-<id>` (requests / audit rows carry the marker too), and `updated_at` is moved so the health cache cannot serve old data.
2. Client-1 users call the changed endpoints with the new code.
3. A response fails if it contains the marker or throws.
4. The owner's dashboard "mine" count must equal the credentials left in their own client.

| Users | Endpoints (variants) | Calls | Leaks | Errors |
|---|---|---:|---:|---:|
| 267 (owner, 60k vault), 2 and 269 (client admins), 4 (other branch) | dashboard; My Vault list (all / search / shared); Password Health (all / search / reused); Health attention (all / search / shared); Health summary; Policies; Export preview (mine / team); Audit logs (all / search / range all); Access Requests (all / search / to_me); Recycle Bin | 84 | **0** | **0** |

Count check: user 267 had 44,851 credentials left in client 1, and the dashboard "mine" showed 44,851 (OK).

Run on 2026-12-16 with result `tenant isolation: 84 calls, 0 failures`.

**Limits:** only client 1 has real CredVault data locally, so the second tenant was made inside the transaction. The test checks the read endpoints changed in this pass, not every CredVault route. It ran locally, not on staging.

## Authorization paths

| Check | Result |
|---|---|
| Auth middleware (Sanctum) / throttle on the CredVault group | unchanged (`routes/api.php` not modified) |
| `tenantUser()` permission check and context | still the first call in every changed endpoint |
| Access rules (owner / admin / branch / manager / HOD / team / share / oversight) | unchanged; new paths reuse the same rule functions, verified by old-vs-new equivalence for all 35 active client-1 users |
| Admin-only actions (`updatePolicies`, `resetPolicies`) | untouched |

## Security tests NOT run in this pass

| Test | Status |
|---|---|
| Cross-tenant tests on staging with two real tenants | NOT TESTED |
| Penetration / authz fuzzing of write endpoints | NOT TESTED |
| `Cache-Control` headers on secret-bearing responses (CREDENTIAL_SECURITY_REPORT S3) | Checked once locally: `no-cache, private` — **FAIL** against "no-store for secrets"; fix needs approval |
| OTP / two-step brute-force limits | NOT TESTED (code unchanged) |
