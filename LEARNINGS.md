# LEARNINGS.md
## Stocker — Shared Mistake Log

> Uploaded to all three Claude.ai Projects (Planning, Engineering, QA).  
> Updated after every sprint via `PENDING-LEARNINGS.md` review.  
> Re-upload to all projects every Friday, or whenever a new entry is added.
>
> **Format:** Each entry has a date, category, what happened, and what to check next time.  
> Categories: `SCHEMA` `CRON` `PROMPT` `API` `REACT` `PATTERN` `COST`

---

## How to Add an Entry

1. QA nominates a candidate in their summary block
2. Engineering and Planning agree it's a real systemic issue (not a one-off)
3. Engineering adds it here under the correct category
4. All three projects get the updated file re-uploaded

**Do not add entries for:**
- Typos or syntax errors (not systemic)
- One-off mistakes that can't recur by design
- Issues already covered by an existing entry

---

## SCHEMA

*Mistakes in Mongoose models, indexes, or MongoDB query patterns.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

**[2026-04-04] Mongoose 8 pre-save hook — next() is not callable**
- What happened: Declaring `pre('save', function(next) { ...; next(); })` with a `next` parameter in a synchronous hook causes TS2349 ("This expression is not callable") in Mongoose 8.
- Root cause: Mongoose 8 changed the pre-hook overload — synchronous hooks must not declare `next` at all.
- Check next time: Any sprint adding or modifying Mongoose schema middleware — remove `next` from synchronous pre-hooks and return `void` directly.

**[2026-04-04] Compound unique index with Date field does not enforce calendar-day uniqueness**
- What happened: A compound unique index on `{ agentId, symbol, status, entryDate }` failed to prevent duplicate orders created seconds apart — both had distinct `entryDate` millisecond timestamps and both passed the index check.
- Root cause: MongoDB unique indexes compare values exactly; a full `Date` timestamp is millisecond-precision, never equal across two separate `new Date()` calls.
- Check next time: Any sprint adding a compound unique index intended to enforce per-calendar-day uniqueness — key on a derived `YYYY-MM-DD` string field (e.g. `todayKey`) populated in a pre-save hook, not on the raw timestamp field.

---

## CRON

*Mistakes in cron job timing, concurrency, state handoff, or IST timezone handling.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

*(No entries yet)*

---

## PROMPT

*Mistakes in Claude prompt design, JSON parsing, token management, or output format.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

*(No entries yet)*

---

## API

*Mistakes related to NSE, Groww, or Google News API calls — rate limits, session handling, circuit breakers.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

**[2026-04-05] NSE website API requires session cookie and returns HTML when missing**
- What happened: Direct calls to `www.nseindia.com/api/*` endpoints return an HTML bot-detection page instead of JSON when no valid session cookie is present, or when the cookie has expired (lifetime is unpredictable, often under 30 minutes).
- Root cause: NSE has no public API — these are internal endpoints that require a browser-like session obtained by first hitting the homepage.
- Check next time: Any sprint adding new NSE API endpoints — always go through `nseClient.ts` which handles cookie refresh and detects HTML responses. Never call NSE endpoints directly. Build a Groww/UNAVAILABLE fallback for every NSE data point.

---

## REACT

*Mistakes in React components, API wiring, state management, or dashboard rendering.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

*(No entries yet)*

---

## PATTERN

*Architectural mistakes — wrong abstraction, wrong layer, wrong responsibility.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

**[2026-04-05] Exporting a function-local constant causes TS2451 redeclare error**
- What happened: Moving a constant from function scope to module scope for export (e.g. `ABBREV_MAP` in `finnhub.ts`) while leaving the original inline declaration caused TS2451 "cannot redeclare block-scoped variable".
- Root cause: The constant existed in two places — the new module-level `export const` and the original function-local `const` — both in the same file.
- Check next time: Any sprint that adds `export` to an existing function-local constant — remove the original declaration at function scope, keep only the module-level one.

**[2026-04-04] server/tsconfig.json glob picks up React frontend files**
- What happened: Adding `../src/lib/**/*.ts` to `server/tsconfig.json` pulled in React frontend files that use `import.meta.env` and lack NodeNext-required `.js` import extensions, causing dozens of compile errors.
- Root cause: `src/lib/` contains both backend utilities and frontend React hooks/services — a single glob covers both.
- Check next time: Any sprint adding new backend files under `src/lib/` — list explicit file paths in `tsconfig.json` include rather than a glob.

**[2026-04-04] In-memory sequential counters reset on server restart**
- What happened: The `generateOrderId` counter resets to 0 on every server restart. If the server restarts mid-day, new IDs collide with IDs generated earlier that day, causing 11000 duplicate-key errors on `orderId` with a misleading "Duplicate open order" 409 response.
- Root cause: Counter state is in-memory (`const counters = {}`), not persisted to the DB.
- Check next time: Any sprint adding a sequential ID generator or counter — use a DB-backed atomic counter (`findOneAndUpdate` with `$inc`) or seed the in-memory counter from the DB max value on startup.

---

## COST

*Unexpected Claude API cost spikes, missing batch API usage, loops without concurrency control.*

<!-- ENTRY TEMPLATE:
**[DATE] Short title**
- What happened: 
- Root cause: 
- Check next time: 
-->

*(No entries yet)*

---

## Archive

*Entries older than 6 months move here. Still searchable but no longer in active review.*

*(Empty)*
