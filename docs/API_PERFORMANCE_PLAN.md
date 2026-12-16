# API Performance: Problems & Solutions

| # | Problem | Solution |
|---|---|---|
| 1 | Emails are sent while the user waits. Each email takes 0.5–2 sec; an announcement to 100 employees can take over a minute. | Send all emails in the background using the existing job queue. The screen replies at once. |
| 2 | Every API call repeats the same checks (login token, account status, permissions), adding 50–150 ms to each call. | Store account status and permissions for about 60 seconds, run each permission check once per call, and update the token's "last used" time at most once a minute. |
| 3 | Cache and sessions are stored in the main database, so every cached read is a trip to the Azure database. | Move cache and sessions to Redis (fast in-memory storage). |
| 4 | Many database columns used for filtering have no index, so list and search screens slow down as data grows. | Find all unindexed columns on large tables and add the missing indexes. |
| 5 | Production speed settings are not confirmed (debug off, config/route cache, OPcache). Each missing one adds 100–300 ms per call. | Confirm and enable these settings on the live server and add them to the deployment checklist. |
| 6 | Heavy screens (attendance, payroll, reports, PDFs) load too much data in one call, taking 1–5 sec. | Profile the five slowest screens and apply paging, lighter responses, fewer queries and background PDF generation. |
