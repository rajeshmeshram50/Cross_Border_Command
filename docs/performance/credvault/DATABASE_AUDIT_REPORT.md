# CredVault — Database Audit Report

Local PostgreSQL 18. Plans were read with `EXPLAIN (ANALYZE, BUFFERS)` **on the local database only**; nothing was run against production. Extensions installed: `plpgsql` only (no `pg_trgm`).

## Existing indexes (relevant)

| Table | Index | Serves |
|---|---|---|
| credvault_credentials | `cv_cred_list_cover2` (client_id, vault, updated_at, id) INCLUDE (18 list / health columns) WHERE deleted_at IS NULL | lists, Password Health (index-only reads) |
| credvault_credentials | `cv_cred_bin_cover` (client_id, deleted_at, id) INCLUDE (…) WHERE deleted_at IS NOT NULL | Recycle Bin, dashboard bin counts |
| credvault_credentials | `cv_cred_code_seq` (client_id, branch_id, split_part(code,'-',1), id) | next credential code |
| credvault_credentials | (client_id, updated_at) | health change stamp |
| credvault_credentials | owner_id, secret_hash, (client_id, risk), (client_id, scope, department_id) | access, reuse, filters |
| credvault_shares | `uq_credvault_share_live` (partial, revoked_at IS NULL), credential_id, recipient_user_id, recipient_department_id, (client_id, updated_at) | share counts, "shared with me", change stamp |
| credvault_audit_logs | `cv_audit_client_time_cover` (client_id, created_at, id) INCLUDE (user_id, credential_id, action, severity), (client_id, action, created_at), (client_id, severity, created_at) | audit list, summary, policy history |
| credvault_access_requests | (client_id, status), requester_id, admin_user_id, manager_user_id, credential_id | request lists |

**Note:** `cv_cred_code_seq` and `cv_cred_list_cover2` come from the migration `database/migrations/credvault/2026_12_12_000003_add_credvault_code_and_health_indexes.php`. That migration is **applied on the local database but is not committed** (untracked file). See PENDING_ISSUES_AND_BLOCKERS.md P1.

## Findings

| # | Query | Plan problem | Fix |
|---|---|---|---|
| D1 | Audit / transfers / requests: related rows `where id in (<page sub-query>)` | `users` estimated at 1 row (actual 39): nested-loop semi-join that re-ran the `LIMIT` page for every row (141 ms for an empty page) | `col = any(array(<page>))`: the page becomes an InitPlan and runs once (`whereInOnce()`). Code only, no schema change. |
| D2 | Access Requests and Audit search | The page with `lower(...) like '%term%'` filters was repeated in 7–8 sub-queries, each a sequential scan of the 60k credentials (~73 ms) plus people / department look-ups | Search page read first, related rows by id afterwards (code only) |
| D3 | Credential text search (My Vault, Team Vault, Requests, Audit) | `lower(name) like '%x%'` cannot use a b-tree index → sequential / index-only full scan of the client's rows: 230–290 ms DB at 60k | Trigram GIN index: **approval required** (DATABASE_INDEX_RECOMMENDATIONS.md R1) |
| D4 | `visibleQuery()` for a small user | OR across owner / scope / department / shares → scans all of the client's credentials (36–40 ms) even for 24 own rows | Rewrite as UNION of index-friendly branches, or a partial index. Needs a design review and approval (R3) |
| D5 | Dashboard (60k) | 3 chunks × (access look-ups, my shares, owners) = repeated statements with different ids | Not duplicates; reduced only by moving the counting to SQL (plan phase 3) |
| D6 | Audit list p50 236 → 310 ms for user 267 | Not caused by this pass (the non-search path only gained `whereInOnce`). Run-to-run variance on the same local DB was 198–310 ms in this session | Watch; the audit summary aggregate over the 30-day range is the main cost (~280 ms DB) |

## Query counts after this pass (warm, user 267)

All list endpoints: 2–4 queries. Detail: 3. Dashboard: 32 (see D5). Policies GET: 13 (context, policy, admins, history stats, insights). Backups: 6.

## What was not done

- No index, column, table or constraint was added, changed or dropped in this pass.
- No `ANALYZE` / `VACUUM` / settings change on any shared database.
