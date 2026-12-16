# Krypton Performance: Answers to CEO Questions

**Note:** Figures marked *Measured* come from earlier profiling. Figures marked *Estimate* come from a code review and still need live measurement. The full measured report (per-screen timings, query plans, load test) can be delivered within 3 working days.

---

## 1. Where does the loading time go when a user opens a screen?

A typical screen open, with the database on a separate Azure server (*Estimate*):

| Stage | Time (ms) | What happens |
|---|---|---|
| Network (browser to server and back) | 50–150 | Depends on user's internet and server region |
| Frontend: download screen code | 0–300 | First open only; later opens are cached. Supplier page reduced from 428 KB to 70 KB (*Measured*) |
| Backend: framework start + login/permission checks | 50–150 | 5–7 database checks run before any real work, on every call |
| Database queries for the screen | 20–500+ | Depends on the screen; list screens 10–30 queries, heavy screens 50+ |
| Third-party APIs (email, ZeptoMail) | 500–2,000 per email | Only on actions that send email; currently the user waits for it |
| Frontend: drawing the screen | 20–100 | Usually not the bottleneck |

**Main finding:** time is lost mostly in backend checks repeated on every call, database round trips, and emails sent while the user waits. Frontend rendering is a small part.

---

## 2. How many API calls and queries does one click trigger? What is redundant?

| Item | Finding |
|---|---|
| API calls per screen | Most forms: 1 call (dropdown lists already combined from 4 calls to 1, *Measured*). Some screens still make 2–5 calls. |
| Queries per call | Fixed 5–7 checks on every call + 10–50 for the screen itself |
| Redundant work found | Permission checked in 42 places, sometimes more than once per call. Login token "last used" time written to the database on every call. Account/company/branch status re-read on every call. |
| Already fixed examples | Employee profile loaded the same data twice: 52 queries reduced to 26 (*Measured*). Employee list: 297 queries / 533 KB reduced to one page per request (*Measured*). |
| Sequential calls | Screens that make several calls run them one after another on local setup; on the live server they should run in parallel. |

---

## 3. Why is data calculated at click time instead of being ready in advance?

- **Reason 1 — Permissions and company data must be current.** Each user sees only their company's and branch's data, so every call checks access. This is correct for security, but the result can be safely stored for about 60 seconds instead of checked every time.
- **Reason 2 — No background summary tables yet.** Dashboards, attendance and payroll totals are calculated live from raw records. They can be pre-calculated by background jobs and updated when data changes.
- **Reason 3 — Cache is stored in the main database.** Even stored data needs a database trip. Moving the cache to Redis (in-memory) makes stored data nearly instant.

**Constraint:** pre-calculated data must be refreshed whenever the source changes, or users see old numbers. This is solved with refresh-on-change (already used for dropdown lists, which refresh instantly when a master record changes).

---

## 4. How will response time stay the same from 1,000 to 10 million records?

| Area | Current state | Plan |
|---|---|---|
| Pagination | Employee, supplier and other major lists already load one page at a time from the server | Extend to every list; use "load next page" style for very large tables |
| Indexes | PostgreSQL does not index linked columns automatically; 295 table links exist and many filter columns lack an index | Run a full index audit and add missing indexes on company, branch and date columns |
| Query plans | Not yet captured | Capture query plans for the top 20 slowest queries and confirm each uses an index |
| Load testing | A load-testing tool exists in Dev Tools; no 10-million-record test has been run yet | Generate test data at 100k, 1M and 10M records and record response times for the top screens |

**Honest status:** with proper indexes and pagination, a well-indexed query on 10 million rows typically returns in milliseconds. This has not yet been proven on Krypton data; the load test above will prove it.

---

## 5. What changes make every standard screen load within 500 ms, and what proves it?

| Change | Expected saving |
|---|---|
| Send all emails in the background (21 of 23 email types currently make the user wait) | 0.5–60 sec on email actions |
| Store permissions and account status for 60 sec; check once per call | 50–150 ms per call |
| Move cache and sessions to Redis | 10–30 ms per cached read |
| Add missing database indexes | Keeps list screens fast as data grows |
| Confirm live server settings (debug off, config/route cache, OPcache) | 100–300 ms per call for each missing setting |
| Fix the 5 slowest screens (paging, lighter responses, fewer queries) | Heavy screens to under 1–2 sec |
| Keep database and app server in the same Azure region | Each query round trip under 2 ms |

**Target:** standard list and form screens under 500 ms. Reports and PDF downloads will be generated in the background so the user is not kept waiting.

**Proof:**
- The built-in profiler records total time, database time and query count for every API call. Each change will be measured before and after on the same screens.
- Load tests at 100k, 1M and 10M records.

**Safety:**
- **Data accuracy:** stored data is refreshed whenever the source changes.
- **Security:** permission checks are kept, only their results are stored briefly (60 sec), and they are cleared when permissions change.
- **Stability:** each change is released separately and can be rolled back on its own.
