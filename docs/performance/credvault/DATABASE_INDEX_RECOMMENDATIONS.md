# CredVault — Database Index Recommendations

**None of these were applied.** Schema and index changes need Technical Lead approval and a staging run first. Build them on staging with production-sized data, time the builds, and compare plans before and after.

## R1 — Trigram search on credentials (approval required)

Searches in My Vault, Team Vault, Access Requests (credential match) and the Export filter use `lower(name|code|category_group) like '%term%'`. At 60k credentials that costs 230–290 ms DB per search (BASELINE / BEFORE_AFTER reports).

```sql
create extension if not exists pg_trgm;              -- needs a role allowed to create extensions
create index concurrently cv_cred_name_trgm on credvault_credentials using gin (lower(name) gin_trgm_ops);
create index concurrently cv_cred_code_trgm on credvault_credentials using gin (lower(code) gin_trgm_ops);
create index concurrently cv_cred_group_trgm on credvault_credentials using gin (lower(category_group) gin_trgm_ops);
```

- The expressions must match the queries exactly (`lower(col)`). The queries already use that form.
- Terms shorter than 3 characters do not benefit.
- Cost: extra index size (estimate on staging) and slower writes to these columns.

## R2 — Trigram search on audit logs (approval required)

Audit search matches `lower(coalesce(detail|credential_name|credential_code|module, ''))`, 310–460 ms DB for user 267 over the 30-day range.

```sql
create index concurrently cv_audit_detail_trgm on credvault_audit_logs using gin (lower(coalesce(detail, '')) gin_trgm_ops);
create index concurrently cv_audit_credname_trgm on credvault_audit_logs using gin (lower(coalesce(credential_name, '')) gin_trgm_ops);
```

Audit logs are written on every credential action, so measure the effect on write latency first.

## R3 — Small-user visibility (design review + approval)

`visibleQuery()` ORs owner, team scope, department and live shares. For a user with 24 credentials it still reads the client's rows (36–40 ms). There are two options; measure both on staging:

1. Rewrite as a UNION of index-friendly branches: `owner_id = me`, the team/department branch, and `id in (live shares to me)`.
2. Add partial indexes for the team / department branch.

Option 1 is a code change on the most security-critical query in the module, so it needs a review of the access rules, not only a benchmark.

## Already applied locally, not committed

`database/migrations/credvault/2026_12_12_000003_add_credvault_code_and_health_indexes.php`:
- creates `cv_cred_code_seq` and `cv_cred_list_cover2`;
- drops `cv_cred_search_cover`.

The local `migrations` table records it as run. It must either be committed and deployed together with the code that expects it, or rolled back locally. See PENDING_ISSUES_AND_BLOCKERS.md P1.

## Not recommended

- More b-tree indexes on `credvault_credentials` for text search: they cannot serve `like '%x%'`.
- Indexes for `/health/attention`: its cost is PHP work, not the database.
