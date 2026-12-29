# FamilyLoop — Standard Operating Procedures

Day-2 operational runbook. If you're taking over this app, this is the file
to follow when shipping a change, when something breaks, or when you need to
touch infrastructure. Background/rationale lives in
[ARCHITECTURE.md](ARCHITECTURE.md); code-level detail lives in
[LLD.md](LLD.md).

**Environment**: GCP project `solid-coder-212120`, region `us-central1`,
Cloud Run service `familyloop`. Two live domains point at the same service —
`familyloop.net` and `famelo.net` — **both** must be checked after any
production change.

## Local development

```bash
npm install
npm run check   # node --check on server/index.js, server/default-state.js, app.js, test/auth.integration.test.js
npm test        # full suite, node --test, ~50s, 244 tests
```

Full local stack (app + real Postgres) via Docker Compose:

```bash
docker compose up -d --build
```

App: [http://localhost:4173/index.html](http://localhost:4173/index.html) ·
Health: `GET http://localhost:4173/healthz` · Postgres: `localhost:15432`
(`household_hub`/`household_hub`/`household_hub_dev`).

Lighter-weight preview without Docker/Postgres (uses the in-memory DB):

```bash
npm run preview   # PORT=4173 MEMORY_DB=true node server/index.js
```

## Standard change → ship workflow

This is the non-negotiable definition of "done" for any change, even a
one-line fix — several real production bugs in this app's history looked
obviously correct on code inspection alone and were only caught by actually
driving the flow.

1. Edit, then `node --check <file>` on anything touched.
2. `npm run check && npm test` — full suite must stay green (244 tests as of
   this writing).
3. **Browser-verify the actual change**, not just a generic smoke test.
   Start the preview (`npm run preview`, port 4173), log in via the **Try
   demo** button (no reusable credentials, never gets admin access), and
   reproduce the *specific* scenario the change addresses — same data shape,
   same action sequence a real report would involve. Use `fetch('/api/state',
   {credentials:'include'})` / a `PUT` to seed scenarios that are awkward to
   set up by hand.
4. Bump the `?v=YYYYMMDD-N` cache-busting query string on the
   `styles.css`/`lib/shared-logic.js`/`app.js` `<script>`/`<link>` tags in
   `index.html` (increment `N`; a new day resets to `-1`).
5. Write the commit message to a scratchpad file first, then
   `git commit -F <file>` — an inline heredoc
   (`git commit -m "$(cat <<'EOF' ... EOF)"`) reliably fails with a bash
   syntax error in this environment (cause never fully root-caused; the
   scratchpad-file route has been 100% reliable).
6. `git push origin main` — always, without waiting to be asked, once a
   change is committed to this repo.
7. Deploy (see below), then health-check both domains.
8. Prefer finishing/verifying every outstanding request in a session before
   deploying once, rather than deploying after each small fix.

## Deploying

```bash
cd /Users/home/Documents/Codex/2026-05-29/here-s-a-prompt-you-can
set -a
source .env.deploy
set +a
export NOTIFICATION_SECRET="$(gcloud secrets versions access latest --secret=familyloop-notification-secret --project=solid-coder-212120)"
bash scripts/deploy-cloud-run.sh
```

Run this in the background — it takes a few minutes (Cloud Build + Cloud Run
rollout). `.env.deploy` is gitignored and carries the real `DATABASE_URL`,
`DATABASE_SSL`, and other deploy-time secrets/config; never commit it or
echo its contents.

**Why this is safe to run even if something's wrong**: Cloud Run never
routes traffic to a new revision that fails its health check — the previous
good revision keeps serving. A bad deploy attempt fails loudly and rolls
back automatically; it does not cause an outage by itself.

### Health-check both domains

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://familyloop.net/readyz
curl -s -o /dev/null -w "%{http_code}\n" https://famelo.net/readyz
```

Both must return `200`. `/readyz` is DB-aware (unlike `/healthz`), so this
also confirms the app can actually reach Postgres.

## Rotating a secret

Secrets live in GCP Secret Manager, one enabled version kept per secret
(`scripts/deploy-cloud-run.sh`'s `put_secret()` diffs against `latest` and
skips redundant writes, then disables/destroys the prior version — this is
what keeps the enabled-version count, and therefore the Secret Manager bill,
low).

To rotate: set the new value as the corresponding `.env.deploy` variable (or
pass it as an env var to the deploy invocation) and re-run the deploy above —
`put_secret()` creates the new version and disables the old one
automatically. There is no separate manual rotation script.

## Database — Cloud SQL (was Neon until 2026-08-30)

**Production is currently on Cloud SQL** (`familyloop-postgres`, Postgres 16,
`us-central1-a`, database `household_hub`), reached via
`deploy-cloud-run.sh`'s default Cloud SQL path (Unix socket over
`--add-cloudsql-instances`, not a TCP `DATABASE_URL`). This is a switch made
during the 2026-08-30 incident below, not the original design - the app
still fully supports an external `DATABASE_URL` (Neon, Supabase, etc.) if
`.env.deploy` sets one, see `USE_CLOUD_SQL` in `scripts/deploy-cloud-run.sh`.
`.env.deploy` has Neon's old connection string commented out rather than
deleted, in case of a deliberate move back once Neon's plan/quota is sorted.

**Automated nightly backup**: Cloud Scheduler job `familyloop-backup-db`
(`us-central1`) hits `POST /api/internal/backup-db` every night at 11:50 PM
America/New_York, authenticated with the same `NOTIFICATION_SECRET` bearer
token as the notification worker. The endpoint runs `pg_dump` (via
`postgresql-client-16`, installed in the Dockerfile from the PGDG apt repo -
Debian bookworm's own repo only has v15, and pg_dump must be the same or
newer major version than whatever Postgres it's dumping from) and uploads
the dump to
`gs://familyloop-documents-solid-coder-212120/backups/familyloop-YYYY-MM-DD.dump`,
pruning anything older than 14 days. `runPgDump()` (server/index.js) builds
its `pg_dump` invocation the same way as the app's own connection pool -
Cloud SQL over the `/cloudsql/<connection-name>` Unix socket with
`-h`/`-U`/`-d`/`PGPASSWORD`, or a plain `DATABASE_URL` for an external
database - so this switched over automatically with the rest of the app
when production moved to Cloud SQL; it doesn't assume one provider.

**Manual backup/export** (same format, run it yourself anytime):

```bash
pg_dump "$DATABASE_URL" -Fc -f backup-$(date +%Y%m%d).dump
```

**Restore into a fresh Neon database** (e.g. disaster recovery, or spinning
up a staging copy):

```bash
pg_restore --no-owner --no-acl -d "$NEW_DATABASE_URL" backup-YYYYMMDD.dump
```

After any restore, verify row counts match the source across all tables
before treating it as authoritative:

```bash
psql "$DATABASE_URL" -c "SELECT schemaname, relname, n_live_tup FROM pg_stat_user_tables ORDER BY relname;"
```

Neon autosuspends the compute endpoint when idle and resumes on the next
connection (a few hundred ms of added latency on a cold request) — this is
expected behavior, not a bug, and is part of why Neon is cheaper than an
always-on Cloud SQL instance for this app's traffic level.

## Adding a new environment variable / secret

1. Add it to `.env.deploy` locally (gitignored, real value).
2. Add it to `scripts/deploy-cloud-run.sh`: if it's a secret, add a
   `put_secret()` call + grant the Compute Engine default service account
   accessor role, then reference it in the `DEPLOY_ARGS` array passed to
   `gcloud run deploy`; if it's non-secret config, add it directly to
   `DEPLOY_ARGS` as a plain `--set-env-vars` entry.
3. Update the README's environment-variable list (see
   [README.md](../README.md)) so the next person deploying from scratch
   knows it's required.
4. Redeploy.

## Linked accounts (SimpleFIN Bridge / SnapTrade)

Code: `server/linked-accounts.js`; table `linked_accounts`; UI on the Wealth page. Stored credentials (a SimpleFIN access URL, a SnapTrade
user secret) are AES-256-GCM encrypted with `LINK_ENCRYPTION_KEY` and never returned to a client.

- `LINK_ENCRYPTION_KEY`: the deploy script reads it from `.env.deploy`, else from Secret Manager (`familyloop-link-encryption-key`), else
  generates one and stores it on the first deploy. **Losing it makes every stored link unreadable** — users would have to link again.
  Without it the feature reports "not configured".
- SimpleFIN needs nothing else (each user buys their own Bridge subscription). SimpleFIN URLs are pinned to `*.simplefin.org` to prevent
  server-side request forgery.
- SnapTrade (optional): `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` (secret `familyloop-snaptrade-consumer-key`), `SNAPTRADE_MODE`
  (`personal` = free single-user key, only `SNAPTRADE_PERSONAL_OWNER_EMAIL` may link; `commercial` = per-user registration, billed per
  connected user). Connections are always requested read-only.
- **Nightly sync:** Cloud Scheduler job `familyloop-linked-sync` (created/updated by `scripts/deploy-cloud-run.sh`, 03:30
  America/New_York) calls `POST /api/internal/linked-accounts/sync-all` with the `NOTIFICATION_SECRET` bearer token. It fetches every active
  link and **stages** the result in `linked_accounts.staged` (accumulating SimpleFIN transactions by id for up to 120 days), then **applies
  it to each household's state on the server** (`autoApplyHousehold` in `server/linked-accounts.js`, pipeline in `lib/linked-apply.js`:
  drafts, balance reconcile, salary detection, AI categorization via the same Gemini batch call as the app, safe rows into the ledger). Staged
  data is cleared only after the save lands. A household can switch it off (`linkedAutoApply: false` in its state, a checkbox on the Linked
  accounts card); then, or if an apply fails (the link shows the error), data stays staged and a client applies it when the app is next
  opened (`POST /:id/ack` clears it), as before. Manual syncs from the app still stage and apply client-side; both paths skip ids the household
  already has, so they never double up. The job pushes "N new bank transactions added to your ledger (M need a look)" (or "waiting to review"
  when it did not apply) and a one-time "needs signing in again". Links needing reconnection are skipped until relinked.
- **Proving the night's sync loaded:** every link records its run in `linked_accounts.last_run` (`{at, ok, stage: fetched|applied|waiting|fetch|apply,
  imported, added, left, error}`, returned by `GET /api/linked-accounts`); each bank-fed account carries `syncedFrom` / `syncedThrough` /
  `lastSyncedAt` in the household state. The apps show them (status line, "Synced through" tag, a Home card when something is off), the Home AI
  summary is given them, and a failed run sends a phone notification. A second Cloud Scheduler job `familyloop-linked-sync-retry` (06:30 ET,
  body `{"retry":true}`, created by `scripts/deploy-cloud-run.sh`) re-runs only links whose last run did not finish cleanly or is over 8 hours
  old.
- **State versioning (why the server can write household state safely):** `households.state_version` is bumped by every write to
  `app_state`; the overnight job reads it and writes only if it is unchanged (retrying up to 3 times, reusing AI answers already fetched), and
  re-lays the owner's shared modules at write time so a note edited from another household meanwhile is not lost. `households.applied_version`
  is bumped **only** when the server itself applies linked-account data. `GET /api/state` returns it in `X-State-Version` (`GET
  /api/state/version` is the cheap poll); the apps send it back on `PUT /api/state` as `X-Base-Version`, and a save based on an older value
  gets **409** ("updated elsewhere") instead of overwriting the overnight apply - the web app then reloads and tells the person. Ordinary saves
  from several tabs or devices never move it (they are last-writer-wins, as before: an earlier version of this check compared every write and
  threw away imports whenever a second tab saved). Clients that send no version (older mobile builds) save unconditionally, so until a mobile
  build that sends it ships, a stale phone save can erase an overnight apply (the next night's overlap window re-delivers the last ten days;
  use Import history for older rows).
- **Shared-note changes (public link and "shared with me"):** every guest write runs inside `withLockedHousehold` (`server/index.js`): a transaction
  that takes `SELECT ... FOR UPDATE` on the household row and the owner's `user_shared_modules` row, so simultaneous changes queue instead of
  overwriting each other. Each change stamps a revision on the note (`guestRev`) and on what it touched (`server/guest-notes.js`). `PUT
  /api/state` takes the same lock and, when the save has not seen the latest revision, lays the guest changes over it (answering `merged: true`)
  and keeps the rest of the save; it is **not** refused. `GET /api/state/version` also returns `guest` (the sum of revisions), which the web app
  compares with its own sum to reload. The public page polls `GET /api/shared-notes/:token` every 5 seconds while visible. Never write a shared
  note with a plain load-then-save: use `changeSharedNote`.
- **Ledger entries are never removed automatically:** `PUT /api/state` also refuses (409) a save that would drop any stored ledger entry carrying a
  bank id (`externalId`) unless the request has `X-Allow-Shrink: 1`, which the apps send only for a person's own removal (delete, move to Transfers,
  split entirely with friends, Clean up; a 10-second window so the follow-up autosave carries it). Salary detection no longer removes ledger rows
  (it only skips deposits still waiting in Bank stream, and starts the paycheck at the next payday). The nightly catch-up (`retryWaitingDrafts`)
  re-decides every bank row still waiting in Bank stream, asking the AI at most once per row (`aiAskedAt`). The Bridge's own messages about a bank (e.g. "Auth required") are kept as `lastRun.notices` on the link (nightly and manual syncs) and shown on Home and to the AI summary; the fix is to re-authorise that bank in SimpleFIN Bridge. Per-account sync: `POST /:id/sync` accepts `accountIds` (remote ids, ignored unless mapped; all of them = a full sync), passes `account=` to SimpleFIN, marks the payload `subset`, and `mergeStagedPayload` then unions accounts and keeps `fullAt` (last full fetch) - `/ack` moves the link's `last_sync_at` to `staged.fullAt` only (never for a subset or when `discard:true`). Adding accounts to a link that already has some no longer nulls `last_sync_at`; the mappings response returns `addedRemoteIds` and the clients backfill just those from the first of last month. Sync anchoring: a link's `last_sync_at` (where the next SimpleFIN fetch starts, minus `SIMPLEFIN_OVERLAP_DAYS` = 10 days) moves only when its data is loaded - the nightly run sets it after `autoApplyHousehold` applied the link's rows, a manual sync sets it on `/ack` - never at fetch time; each run records `lastRun.sinceDate`. The nightly fetch also reaches back to the oldest `syncedThrough` of the link's mapped accounts that are 2+ days behind (a bank connection that stopped refreshing; `behindAccountsSince`, capped at `SIMPLEFIN_CATCH_UP_MAX_DAYS` = 50 so it stays one request) so rows a recovered connection delivers late are made up. Per-account `syncedFrom/syncedThrough/lastSyncedAt` are stamped at the end of `applyLinkedPayload`, and not at all when a window failed. A third scheduler job (`familyloop-linked-sync-catchup`, 14:30 ET, `{"retry":true,"maxAgeHours":20}`) syncs links whose last clean run is over 20 hours old; Home warns when a link has had no run for 30 hours. Ask FamilyLoop: `POST /api/assistant/plan` (session required, 500-char request, 20 KB id summary from `assistantContext`, optional 12 KB `facts` text from `assistantFacts` - the household's own numbers, which the model must answer questions from, returned as `answer`) asks Gemini for actions from the fixed `ASSISTANT_ACTIONS` set; `parseAssistantPlan` drops anything unknown or naming an id not in the summary, the client re-checks with `assistantActionProblem`, writes the confirmation with `describeAssistantAction`, and applies with `applyAssistantActions` (returns a patch plus an undo patch; nothing is deleted, no transactions are touched). Mobile: `src/assistantLogic.ts`. Category learning: a hand-picked Subcategory sets `transactionCategorizationRules` (exact key + loose `payeeLearnKey`, with display labels in `transactionCategorizationRuleLabels`; `setCategorizationRule`, `lookupCategorizationRule`, `planCategoryRelearn` in `lib/shared-logic.js`), rules beat history, and the server apply (`lib/linked-apply.js`) uses the same lookup. Web Bank stream also offers confirm-first bulk actions over every month (`planBulkTransfers`, `planBulkDuplicateSkips` in `lib/shared-logic.js`): pairs of waiting rows between own accounts become one transfer each, and certain duplicates are dropped; `planBulkLedgerTransfers` (web + mobile) also offers, after a confirm that lists them, pairs of one waiting row and one unsplit ledger entry that are each other's only candidate: it records the transfer, clears the row and removes that ledger entry (sent with the one-off shrink allowance). Repeat guards (web + mobile), counted by bank rows: one outgoing + one incoming row = one transfer, two of each = two. Transfers made from rows store `sourceIds` (`transferSourceIds`); `planDuplicateTransferRemoval` flags identical transfers (`transferKey`) only when they lack distinct `sourceIds`, and backs a confirm-first "Remove N extras" button. `findDuplicateTransfer` asks before a typed transfer, and before moving a row with no other half, that matches an existing transfer. `rowsCoveredByTransfers` lets a recorded transfer cover one statement row per side (a transfer's rows are cleared, so a re-import would bring them back); a known bank id is also left out. Web also asks before a manual Ledger entry identical to one already there. Learning (web + mobile): `learnedExamples`/`learnedAccountExamples` (shared-logic.js, `bankStreamLogic.ts`) send the household's rules and recent categorized ledger rows as `examples` on `/api/transactions/suggest-batch|suggest-subcategory|suggest-account` and in the overnight apply (`linked-apply.js` passes them as the fifth `suggest` argument); the server (`cleanLearnedExamples`) keeps only offered line/account ids, strips line breaks and `|` from payees and adds a "Decisions this household has already made" section the model must follow. Bulk ledger category changes learn every payee (`learnPayeeLine` / `learnFromBulkLineChange`); deleting a Ledger row or skipping a Bank stream row stores `removedRowSignatures` (date|cents|direction|payee, capped at 3000) and statement imports leave matching rows out one per removal (`rowsAlreadyRemoved`); deleting/reassigning a Subcategory retargets or drops its rules. Paycheck learning (web + mobile): deleting a Ledger deposit or skipping a Bank stream deposit calls `planPaycheckLearning` (payer key from `depositPayerKey`, the paycheck's deposit account, pay wording, closest amount) and `applyPaycheckLearning`, which stores the payer in `paycheck.depositPayeeKeys` and, only after a confirm when the amount differs, sets the paycheck amount plus the nearest and later occurrences still at the old amount (past ones untouched). `matchesRecordedPaycheck(draft, occurrences, paychecks)` then holds a learned payer's deposit near a payday whatever its amount, on the client and in the server's overnight apply. A client AI pass over `AI_IMPORT_PASS_TIMEOUT_MS` (4 min) is marked stale and the button re-enabled.
- **Shrink guard (why a stale tab cannot wipe the ledger):** `PUT /api/state` refuses (409, "updated elsewhere ... would have removed most of your
  ledger") a save whose `transactions` has fewer than half the rows currently stored when the stored ledger has 40 or more, unless the request
  carries `X-Allow-Shrink: 1` (sent only by the Clean up tool, web and mobile). The case it exists for: a second tab or device that loaded the
  household before an import keeps autosaving its older copy (the live-price refresh saves every 5 minutes) and each save replaced the imported
  ledger - visible in the logs as `PUT /api/state` request sizes dropping back to the pre-import size at :x3:35 every five minutes. Old mobile
  builds do not send the Clean up header, so Clean up from an old build is refused until updated.
- **AI categorization limits:** `geminiBatchSuggest` goes to the next model (`GEMINI_FALLBACK_MODELS`, default `gemini-3.8-flash,gemini-3.5-flash-lite`; the 2.5 models it used to hold were retired and answer 404, which on 2026-11-12 left nothing to fall back to when the main model was overloaded. `GEMINI_RETRY_PAUSE_MS`, default 3000, is the pause between passes)
  on a 429/5xx/404, then once more round the list after a pause, and logs each failed attempt (`Gemini batch suggest <model> attempt N failed:
  HTTP ...`). "This model is currently experiencing high demand" 503s from the main model are common and last minutes. Rows the AI could not
  categorize still go into the ledger as "Needs a category"; after each night's apply, `fillUncategorizedLedgerRows` asks the AI again for those
  (up to 75 a night, high-confidence answers only) and marks them "Categorized by AI".
- **Reading what a night did:** each household's apply logs `Overnight linked apply: household <id> {applied, imported, added, left, uncategorized,
  reasons, aiNote}` (counts only) and `Overnight AI fill-in: ... categorized N`; the sync-all request itself is logged with its latency.

### Investment accounts that hold their own holdings (`account.holdingsGroupId`)

An Investment account can point at a holdings group inside it. `accountBalance` = `accountCashBalance` (opening + ledger + transfers, the old formula) + `holdingsGroupTotal`. The account's net worth line (`netWorthAssetId`) carries only the **cash** (`accountNetWorthValue`), because the holdings are net worth lines of their own - using the full balance there double-counts. Any code that builds an `accountBalance` context must pass `assets` (`state.goals.netWorth.assets`), or a backed account silently reads as cash only. A SimpleFIN sync of such an account does not rewrite the opening balance: it sets the group's "balance adjustment" holding to `bank balance - cash - listed holdings` (never negative). Web only has the UI (Track holdings / Stop tracking); mobile has the logic but no control yet. In the web UI every account with `type === "investment"` or a `holdingsGroupId` (`isInvestmentAccount`) is listed in the Net worth **Investments** group using `netWorthStockGroupCard` (the same card as a loose holding) via `investmentAccountCard`; its account fields live behind an Edit account toggle (`wealthEditingAccounts`), and other account types keep `accountItemRow`.

## Incident playbooks

### GCS uploads silently failing (documents never persist)

**Symptom**: Documents upload UI reports failure for every file (a past
incident: "886 of 886 files failed").

**Root cause (last time)**: `GCS_BUCKET` was unset in `.env.deploy` — the
deploy script defaults it to an empty string rather than hard-failing, so
the app ran with no bucket configured since the bucket was created.

**Check first**:
```bash
grep GCS_BUCKET .env.deploy
gcloud storage buckets list --project=solid-coder-212120
```
Confirm the bucket name in `.env.deploy` matches an actual bucket, redeploy,
then verify with a real upload → `gcloud storage ls gs://<bucket>/` →
delete → verify it's gone.

### Neon compute-time quota exceeded (whole site down, both domains 500)

**Symptom**: `/readyz` and every page 500 on both `familyloop.net` and
`famelo.net`. Cloud Run logs show the container repeatedly exiting on
startup - `gcloud logging read` shows `Container called exit(1)` preceded
by a Postgres error `code: '53000'` and the literal text `Your account or
project has exceeded the compute time quota. Upgrade your plan to increase
limits.` This happened once already (2026-08-23) on Neon's free tier.

**Root cause**: Neon suspends the compute endpoint entirely once the
account's compute-hour quota is exceeded - it refuses *every* connection
(not just new/heavy ones), including a bare `psql` connection with nothing
else attached. The startup migration step in `server/index.js` can't
connect, throws, and `process.exit(1)`s, which fails Cloud Run's TCP
startup probe and takes down the whole service, not just slow requests.

**Fix**:
1. Upgrade the Neon plan (or wait for the monthly quota reset) from the
   [Neon dashboard](https://console.neon.tech) - this is the only way to
   unblock the compute endpoint; nothing on the app or Cloud Run side can
   work around it.
2. Confirm it's actually reachable again: `psql "$DATABASE_URL" -c "select now();"`.
3. Redeploy (`bash scripts/deploy-cloud-run.sh`) even though no code
   changed - Cloud Run backs off retrying a crash-looping revision, so a
   fresh deploy is the fastest way to force an immediate clean startup
   attempt rather than waiting out the backoff window.
4. Health-check both domains per the standard post-deploy step.

**If downgrading back to free tier on purpose** (e.g. to test the limits):
take a fresh manual backup first (`pg_dump "$DATABASE_URL" -Fc -f ...`,
or just trigger `POST /api/internal/backup-db` and check
`gs://familyloop-documents-solid-coder-212120/backups/`) *before* the
downgrade, while Neon is still reachable - once it blocks, you cannot
pull anything out until it's unblocked again.

### Neon connection fails at startup (`no schema has been selected to create in`, code `3F000`)

**Root cause**: `DATABASE_URL` is pointing at the **pooled** (`-pooler`)
Neon endpoint. PgBouncer does not apply `ALTER ROLE/DATABASE ... SET
search_path`, and rejects `options=-c search_path=...` in the connection
string outright with an explicit "unsupported startup parameter" error.

**Fix**: use the direct/unpooled hostname (no `-pooler` suffix) in
`DATABASE_URL`. Diagnose via `gcloud logging read` on the failed revision if
this recurs.

### Reset/verify/invite emails going to the wrong domain

**Check first**: `.env.deploy`'s `APP_BASE_URL` — it drives every emailed
link (password reset, email verification, household invite). A stale value
here is the first thing to check for any "the link in my email is broken/
wrong domain" report.

### Notification worker not firing / duplicate reminders

Check `GET /api/test/notification-jobs` (test-mode only) or query
`notification_jobs` directly for rows stuck with `claimed_at` set but
`sent_at` null (a crashed worker run) — `attempts`/`last_error` show why a
job failed. The unique constraint on
`(household_id, source_type, source_id, recipient_email, due_at)` is what
prevents duplicate reminders across repeated state saves; if duplicates are
seen, check whether that constraint was bypassed by a schema change.

### Receipts on transactions

The 🧾 button on a ledger row (`receiptDialogHtml` and friends in `app.js`, routes in `server/receipts.js`, reading logic in `lib/receipt-read.js`).
The photos are uploaded as ordinary Documents (`uploadDocumentFile`); the transaction keeps only `transaction.receiptIds`, and the items live in the
`receipts` table (`household_id`, `documents` JSONB, `merchant`, `receipt_date`, `subtotal/tax/total/savings`, `items` JSONB of
`{name, qty, unit, unitPrice, amount, discount}`, `status` attached|read). Items are NOT in the household state on purpose: a year of grocery
receipts would pass its ~1 MB limit. Routes: `POST /api/receipts` (attach files already uploaded), `GET /api/receipts` (summaries) and `/:id`,
`POST /api/receipts/:id/read` (the AI reads the photos the page sends, or reads them back from storage; 3 rounds over the models; an overloaded AI is
a plain 503 and the receipt stays attached), `PATCH /:id` (the person's corrections), `DELETE /:id` (the page then deletes the files). Every query is
scoped to the household. The check note compares the sum of the items with the printed subtotal (or total less tax); a missed warehouse-club-style
instant-savings line shows up as the items being too high. The prompt tells the model to attach such a line to the item whose number follows the
slash. Reading is not perfectly repeatable, so `readReceiptWithAi` reads up to three times (the first at temperature 0, the rest at 0.4) when the items do not add up to the receipt's printed subtotal, and keeps the closest; a receipt that prints no subtotal is read once. On the four test receipts (rotated, crumpled photos) this brought three of four to an exact match on the first reading every time and the fourth (a small discount line) to an exact match or about 15 cents off. About 40 reads an hour per person. The demo has no storage to read files back from, so there "Read again" answers 409. The inbox: a receipt can be added with no transaction (`openReceiptStandalone`); it is "waiting" when no transaction's `receiptIds` contains it
(so deleting a transaction returns its receipt to the inbox). `lib/receipt-match.js` (a classic script, names `receiptMatch*`) matches a waiting
receipt to a ledger row: same total to the cent, money out, no receipt yet, within 4 days; the shop name (distinctive words, filler and digits
dropped, "home-mart" = "homemart") decides how sure. A link is made without asking only when it is certain (one candidate, name matches, within 3 days, no
rival receipt wants the row, and the row's `receiptsDeclined` does not list the receipt); otherwise it is a suggestion. `receiptsDeclined` is written by
Detach so an undone match is offered but never relinked. `receiptRefreshInbox` runs when Transactions opens, every 2 minutes, and after a receipt is
read or saved; a failed load is stamped too so it cannot loop. The linker (`receiptsLinkWaiting`) also runs inside `render()` for the Transactions page, before the page is drawn, so a row that arrives by ANY route (typed in, CSV import, accepted from Bank stream, in-app sync, nightly batch once the state is loaded) links its receipt on the next redraw; the overnight server job does not link receipts itself. Several photos added on their own are one receipt each by default (`receiptFileMode`, `receiptAttachSeparately`: upload, record and read each in turn, a failure skips that photo only), or one receipt for parts of one long receipt; the read route answers 422 "That looks like N different receipts" when the AI returns a list for photos sent as one, and accepts a list of one. Pending charges (`account.pendingRows`) only produce a hint. Not matched: a charge that
differs from the receipt total (restaurant tips). Receipts are not matched to Bank stream drafts, only to ledger rows. Later: price history per
normalised item (what things cost, what is dear) can read the `items` of every receipt; `unitPrice` and `unit` exist for that. The ledger grid has five
40px icon columns (split, friend, transfer, receipt, delete); at a ~1280px window the ledger column is narrow and its rows already scroll sideways.

### Item price analysis (Prices page)

`lib/price-analysis.js` (a classic script, names `price*`) and `renderPrices` in `app.js`; data from `GET /api/receipts?items=1` (every receipt of the
household with its items and `createdAt`, up to 500; the plain list stays small). Nothing is stored for the analysis: it is recomputed from the receipts
whenever the page opens or a receipt changes (`priceReceiptsLoadedAt = 0` in `receiptRefreshInbox`). Fair comparison rules: the group key is the AI's
generic `product` name (older receipts fall back to the item name minus brand and filler words, singularised, sorted) plus the unit family (weight /
volume / count / dozen) plus, for packaged items, the pack sizes in the name; the price is `amount / (qty * factor)` (the amount is already after the
line's discount) in one base unit (lb, gal, each, dozen); a verdict is the latest price against the mean of the EARLIER purchases of the same key
(dearer or cheaper at 10% and at least 5 cents). Shops are grouped by their distinctive words (`priceShopKey`). `priceHintFor` gives the note under an
item in the receipt pop-up (against the OTHER receipts only). The `product` field is asked for in `RECEIPT_READ_SYSTEM` and cleaned in
`cleanReceiptFields`; on the four test receipts it came back consistent across shops ("roma tomato" at two shops, "banana" at two), with the odd generic
miss ("soup" for a broccoli cheddar soup). Limitation: a product bought in different units (per lb at one shop, by the bunch at another) is never compared.

Receipt photo storage and cost: the files are Documents in the documents bucket (`documents/<household>/<document>/<file>`, Standard class in
us-central1, the same region as Cloud Run, no lifecycle rules, 7-day soft delete) and the database holds only the path; the items are a few KB of JSONB per
receipt. What is uploaded is the same shrunk copy the AI reads (longest side 2600 px, JPEG 0.85) whenever that is smaller than the original, so a 3-8 MB
phone photo is stored as a few hundred KB; PDFs and files the browser cannot redraw are stored as they are. At Standard prices (about $0.02 per GB-month) a
thousand receipts is a few cents a month, so a lifecycle rule to Nearline was judged not worth its retrieval fees; revisit only if the bucket grows into
tens of GB.

### Receipts by email (forwarded order emails)

Households forward order emails to `<mailbox local part>+<token>@<mailbox domain>`: ONE shared mailbox (default Gmail) with a 24-hex token per household after the
plus (`receipt_mailboxes` table; `GET /api/receipt-mail/address`, `POST .../reset`, `POST .../clear-confirmation`; the routes are NOT under `/api/receipts/` because
`/api/receipts/:id` would swallow them). `lib/receipt-email.js` is the pure part (token and address, HTML to text, Gmail forwarding confirmation, the "looks like an
order" pre-check, the AI prompt `RECEIPT_EMAIL_SYSTEM`); `server/receipt-mail.js` is `ingestReceiptEmail` and the routes; `server/receipt-mailbox.js` reads the mailbox
over IMAP (`imapflow` + `mailparser`, required lazily so everything else runs without them). Outcomes: created, duplicate, forwarding-confirmation, not-a-receipt,
unknown-recipient, limit. Duplicates: the same Message-ID, or the same total to the cent at a shop with a name word in common within 7 days (an order, shipping and
delivery email are one receipt; so is a photo of the same order). At most 60 email receipts per household per 24 hours. A "no items" answer from the AI is dropped, a busy AI
leaves the email unread so the next poll retries it. Email receipts have `source = 'email'`, no documents (nothing is stored of the email but sender, subject, date and Message-ID)
and cannot be "read again". The email text is untrusted: the prompt says so, and the real AI was checked ignoring an instruction planted in an email.

Gmail forwarding must be confirmed from the shared mailbox: its confirmation email (from forwarding-noreply@google.com) is recognised and the code and link (only on
mail-settings.google.com) are stored in `pending_forwarding` and shown in the household's "Get receipts by email" box until dismissed.

Set-up (once): (1) create a mailbox, turn on 2-step verification, make an app password; (2) in `.env.deploy` set `RECEIPT_MAILBOX_USER` (the address) and
`RECEIPT_MAILBOX_PASS` (the app password; the deploy script stores it as secret `familyloop-receipt-mailbox-pass`, only plaintext in `.env.deploy`), optional
`RECEIPT_MAILBOX_HOST` (default imap.gmail.com); (3) deploy; (4) make a Cloud Scheduler job that POSTs every 10 minutes to `/api/internal/receipt-mail/poll` with
`Authorization: Bearer <NOTIFICATION_SECRET>` (the same secret as the other internal jobs). Until the mailbox variables are set the box is not shown to anyone.
A provider that receives mail itself can instead POST each email as JSON `{ to, from, subject, text, html, messageId, date }` to `/api/internal/receipt-mail`
(same bearer secret). Not verified against a real mailbox yet: the poller is tested with a fake mailbox, and the AI reading with real order text.

### Returns on a receipt

An item can carry `returned: true` (kept by `cleanReceiptFields` only when true). `priceUnitPrice` returns null for a returned item, so the Prices page and the per-item
notes leave it out. `lib/receipt-returns.js` suggests: refunds = money-in rows at a shop whose name matches (`receiptMatchSimilar`), on or after the purchase, within 120
days, on the same account when both say which; item sets = one, two or three (three only on receipts of 40 items or fewer) unreturned items whose prices, with or
without the tax share (total / subtotal), add up to the refund within two cents, at most three suggestions. Nothing is ticked without a tap; the existing exact-amount
refund pairing on Transactions is unchanged. Returned items do not change the receipt's own "items add up" check.

### Receipt pop-up: item identity and savings

Each item row has a "Counts as" box (`item.product`, lowercased, at most 60 characters, saved through the normal PATCH via `cleanReceiptFields`, which already
keeps `product` and `discount`). `priceKey` in `lib/price-analysis.js` groups by `product` when present, else by the tidied item name, so typing the same
product on two lines merges them and a different product separates identical names. Suggestions (`receiptKnownProducts`) are the products on every receipt
in `priceReceipts` plus the draft's. The "Saved" box is `item.discount` (never negative); changing it moves the price of one (`(amount + discount) / qty`)
unless that price was typed by hand. The price note under an item sits in `[data-receipt-hint]` and is redrawn on each edit. On a phone the item table is a card
per item (CSS only; cells carry `data-label`), and `.receipt-body` is a flex column with `flex: none` children so the pop-up scrolls instead of squeezing the list.

### Investments page

A page of its own (`renderInvestments` in `app.js`, numbers from `lib/investments-logic.js`, loaded as a third classic script, so its top-level
names start `investments` / `INVESTMENT`). It reads the holding-class net-worth assets (stock and retirement, one group per account) and
changes none of them except `price`, `value` and `priceUpdatedAt` when Refresh prices runs (one `/api/stock-quote` per distinct ticker). Its own
choices are saved in `state.goals.investmentsView` (`{ targets: {us,intl,bond,cash}, groups: {groupId: {owner, tax}}, classes: {TICKER: type} }`,
cleaned by `investmentsSanitizeMeta`), inside the existing `goals` object so no new top-level state key is needed. A ticker's fund type is the
household's choice, else a built-in guess (`INVESTMENT_KNOWN`, target-date and money-market names, a 5-letter ticker ending in X as a broad
index, no ticker as "Other / not sure", otherwise a single stock). Alerts: one non-broad position over 10%, employer stock over 10%, sector funds
over 8% together. The page is a grid item with auto margins, so `.inv` needs `width: 100%` and `min-width: 0` or a wide table widens the whole
page. The phone app does not have this page yet.

### Calculators page

A page of its own (`renderCalculators` in `app.js`, maths in `lib/calculators.js`, a classic script, so its top-level names start `calc` / `CALC`; `CALC_MAX_REACH_AGE`
lives only there). Know your number: `calcRetirement` takes age, retire age, monthly spend (today's dollars), balance, yearly saving (end-of-year
contributions that grow with `savingsGrowth`, default = inflation). Number = spend x (1+inflation)^years / withdrawal rate. Blank advanced fields use the
automatic values: return `calcDefaultReturn(age)` (10% to 20, -0.1pt a year, floor 5.5%), inflation 3, life expectancy 95, withdrawal rate
`calcDefaultSwr(retirementYears)` interpolated from 20y 5%, 25y 4.5%, 30y 4%, 35y 3.6%, 40y 3.3%, 45y 3.1%, 50y 3%. Verdict: on track at 100% funded, close
from 90%, else behind; reach age searched to 80; extra monthly solved from the annuity factor. Compound interest: monthly compounding, `calcCompound`.
Car affordability (`calcCar`): the 20/3/8 rule (down 20%, 3 years, 8% of gross monthly income for ALL car payments, existing payments subtracted),
loan = payment / `calcPaymentFactor(rate, months)`, price = loan / (1 - down%); a saved down payment above the rule's need buys `loan + saved`, below it
buys `saved / down%`. Checked against Money Guy's worked example ($5,000 a month, 5%, $400 payment -> $13,346 loan, $16,683 price). House affordability
(`calcHouse`): the 3/5/25 guide (3% minimum down on a first home, 20% to avoid mortgage insurance, whole housing cost within 25% of gross monthly income,
HOA taken off first). Cost is linear in the price, so the price is solved directly: without mortgage insurance P = (budget + down*k)/(k + carry); over the
20%-down price (5 x down) it is P = (budget + down*(k + pmi))/(k + pmi + carry), and if that falls under the 20% line the answer is the 20% price itself
(the dearest home with no insurance). Defaults: tax 1%, insurance 0.5% of price a year, mortgage insurance 0.5% of the loan a year
(`CALC_HOUSE_DEFAULTS`); they are US averages, so tell users to change them. Wealth multiplier (`calcMultiplier`): multiplier = (1 + r/12)^(12 x years) with r = `calcDefaultReturn(age)` held flat to the age looked ahead to (65), the same
return Know your number uses; this reproduces Money Guy's published table (age 20 -> 88.35, 30 -> 23.06, 40 -> 7.34, 60 -> 1.35), which the tests pin. Monthly saving to
a goal = (goal - invested x multiplier) / ((multiplier - 1) / (r/12)), never below 0. No inflation or tax unless an inflation rate is given. Prodigious accumulator (`calcPaw`): expected = age x income / (10 + max(0, 40 - age)); PAW = 2 x expected; ratio = net worth / expected; tiers
under (<= 0.5x, the book's UAW), below (< 1x), average (< 1.5x), close (< 2x), paw (>= 2x). The adjusted denominator and the 2x are what Money Guy publishes; "years
until 40" is NOT defined on their page, so reading it as 40 minus age (floored at 0, which makes it the book's formula from 40 on) is our assumption, and the 0.5x
and 1.5x cut-offs are ours (the book gives 2x and half; Money Guy's four messages have no stated bands). Net worth may be negative (blank is an error, 0 is an
answer). The "Use my net worth" button reads `netWorth().total`. The result's shortcut buttons (`data-calc-tool`) are handled by ONE click listener on `.calcs`:
the results are redrawn on every keystroke, so per-button listeners bound at render time miss them. Inputs are saved in `state.goals.calculators` (cleaned by `calcSanitize`, blanks stay null) inside the existing `goals` object, so no new top-level state
key. The advanced `<details>` carries `data-keep-open`: the global outside-click closer in `app.js` skips any `<details>` with that attribute (also used by
Investments' account cards and Prices' products). The phone app does not have this page yet.

### What a new household starts with

`householdState()` (`server/index.js`) builds every NEW (non-demo) household and then calls `applyTemplate` (`server/new-user-template.js`), so nobody lands on an
empty app. Existing households are never touched: it runs only at creation (sign-up, Google sign-up, "Add household", the seeded admin household).

- **Budget:** the owner's saved template, else a built-in starter budget (7 categories, 17 subcategories, amounts 0). The saved template is one month of
  the owner's own budget: **Admin → Starting budget and defaults → Save as the new-user budget** reads the owner's *saved* household
  (`PUT /api/admin/new-user-template { month }`), keeps the shared category structure (names, colours, due days, rollover flag) with that month's planned
  amounts (`templateFromState`: the month's `budgetHistory` snapshot, or the live budget for the month being viewed) and stores it in `app_templates`
  (`key = 'new-user-budget'`, loaded into memory at boot). It never holds income, people, accounts or recipes. Amounts are applied only when the new
  household's currency equals the template's (else 0). `DELETE` goes back to the built-in budget. `budget.setupStarted` is true, income 0.
- **Recipes:** always the six built-in ones (`BUILT_IN_RECIPES`), never anyone's own.
- **Everything else (`applyStarterDefaults`):** note labels and two notes (a pinned "Getting started" checklist and an empty grocery list), three weekly chores
  starting on the coming Saturday/Thursday/Sunday, three savings goals one year out (targets scaled for a few currencies), the usual calorie/protein targets.
  Accounts, debts, net-worth entries, events/birthdays, paychecks, transactions and planned meals stay empty on purpose.
- The Getting started overlay (`shouldShowOnboarding`) now keys on "no accounts, income, paychecks or transactions" because the starter categories exist.
- Change the defaults by editing `server/new-user-template.js` (a new deploy; existing households are unaffected).

### Recipe import from a video or photos

`POST /api/recipes/import` (`lib/recipe-import.js`, route in `server/index.js`) sends a public YouTube link (rebuilt from its 11-character
id, so no other address reaches the AI) and/or up to four photos to Gemini as one request (`geminiGenerate`, the same fallback models as the
text helper, 150 s per attempt) and returns a cleaned DRAFT: name, ingredients, steps, tips (all `important: true`), calories, protein, source
link. It saves nothing; the Recipes page shows a review form and only "Add recipe" writes the recipe (`state.meals.recipes[]` now also holds
`steps`, `tips[{text, important}]` and `sourceUrl`; older recipes without them still render). Each person may start 10 imports an hour
(in-memory, per instance; Cloud Run runs one). Errors: 400 bad link/photo, 422 no recipe found, 429 hourly limit, 502 the AI failed (its message
is passed on, for example a private video), 503 no `GEMINI_API_KEY`, 504 timeout. A long video is expensive: one 19-minute video was about 75,000
prompt tokens and 50 seconds. The import goes round the whole model list three times before giving up (a demand spike is common and a video read is worth waiting for), and an overloaded AI is reported as a 503 "very busy, try again in a minute or two" instead of Google's wording. Ingredient items never contain commas (the recipe form stores ingredients as a comma-separated list).

**Links from other social sites (Instagram, Facebook, TikTok, Pinterest, X, Reddit, Threads).** `recipeSourceLink` (`lib/recipe-import.js`) accepts a link only on
those hosts (and YouTube), https only, no login or port, tracking parameters stripped; that cleaned address is saved as the recipe's `sourceUrl`. Only YouTube
can be handed to Gemini as a video (`fileData`); for every other site the AI reads the post's caption. `server/recipe-caption.js` fetches the public page
(honest user agent, 8 s, 2 MB cap, redirects followed by hand with the host list re-checked at every hop, so a redirect to anywhere else, or to an internal
address, is refused) and `lib/recipe-caption.js` reads the caption from it: YouTube's full `shortDescription`, TikTok's oEmbed title or `desc`, Instagram's
`og:description` with the likes line removed, Facebook and the rest from the standard description tags or JSON-LD. Login-wall text is discarded. The
caption is quoted to the AI as untrusted text; it is authoritative for ingredients and quantities. Instagram, Facebook and TikTok often show no caption to
other apps (tested: YouTube and Instagram pages did, TikTok's page did not); then the route answers 422 `needsCaption` and the form's "Caption or
description" box takes the pasted text, so the import always has a way through. A caption alone (no link) also works. The response carries `used`
(`video`, `caption`, `photos`) so the review form says what the draft came from. Caption page reads have their own limit (60 an hour per person) and the
AI limit (10) is only used when the AI is actually called. Tests never reach the real sites: in test mode the page reader is off unless
`RECIPE_CAPTION_TEST_BASE` points it at a local stand-in.

**A video file instead of a link.** Instagram, Facebook and TikTok will not give their video files to a server, so the person saves or screen-records the
video and picks it in the form (`#recipeImportVideoFile`, 30 MB max, MP4/MOV/WEBM). `POST /api/recipes/import-video` takes the raw file
(`express.raw`, `video/*`), hands it to Gemini's file service (`server/gemini-files.js`: resumable upload, then polls until the file is ACTIVE) and
answers `{ videoUploadId }`; the id is held in memory for one hour against that user (`recipeVideoUploads`), is single-use, and is what the import call
sends as `videoUploadId` (an unknown, expired or someone else's id gives 410, a file Gemini cannot process 422). The import then passes the file to the
model as `fileData { mimeType, fileUri }` next to any caption or photos, and deletes it from Gemini afterwards (after a failed reading it is kept so a retry
does not re-upload; Gemini expires files after about 48 h anyway). Uploads are limited to 10 an hour per person; the 30 MB cap keeps the request under
Cloud Run's 32 MB limit. Nothing is written to disk or the database.

### A card or bank shows "synced" but its newest charges are missing

Credit cards (Citi, Apple Card) list new purchases as *pending* for a day or more, and a pending row can still change or vanish, so no
sync imports it. Every sync (overnight, or in the app) now keeps each account's pending rows on the account (`account.pendingRows`, newest
first, at most 25, replaced on every sync that the bank answered for; `markAccountsPending` in `lib/shared-logic.js`). The Transactions page shows them
in a read-only "Pending at your banks" card above Bank stream, and the Linked accounts line says how many are waiting. They are never in
the ledger, budget or balances, and each leaves the list when the bank posts it. The nightly log line now carries `"pending": N` next to
`"imported"`: `imported 0` with `pending > 0` means the bank sent the rows but they have not posted yet; `imported 0` with `pending 0` means
the bank sent nothing (check the SimpleFIN Bridge messages for an "Auth required" connection).

### Overnight sync stops with "past the size that can be saved" (household too big)
Seen 2026-11-22..24: one household with a year of bank history (1,166 ledger rows, 1.02 MB of JSON) failed every night (`linked_accounts.last_run`: `ok:false, stage:"apply", error:"Importing N transactions would push the household data past the size that can be saved"`), so
its fetched rows sat staged (153 of them, nothing lost) while the Costco Citi account in the app fell days behind the bank's own site. Two limits caused it: the apply guard (`STATE_SIZE_LIMIT`, 900,000 characters, measured on the whole state) and
the 1 MB body cap on `PUT /api/state`, which the household was already at. The biggest single item was `household.activity`, never trimmed (1,981 entries, 200 KB). Now: `HOUSEHOLD_STATE_BODY_LIMIT_BYTES` (4 MB, `/api/state` only) and
`HOUSEHOLD_STATE_LIMIT` (3.5 MB, the import guard) in `lib/shared-logic.js`; `capActivityLog` keeps the newest 300 activity entries on every `PUT /api/state` and before every import. Diagnose: read the link's `last_run` from the newest dump
(`pg_restore -a -t linked_accounts`), then size the household's top-level keys in node. After a deploy the 06:30 retry job (or opening the app) applies what is staged. The mobile app still has its own 1 MB / 900,000 checks
(`exceedsStateLimit`, `historyImportFits` in famelo-mobile) which only make it more cautious; raise them to match when convenient. Growth is about 130 ledger rows a month for this household, about 40 KB: 3.5 MB lasts years.
Also added the same day: `explainSyncFailure` turns a failed run's error into plain words (Home's red card, the Try again now button, and the overnight phone notification); `householdSizeInfo` drives a
"Household data: 1.1 of 3.5 MB" meter on the Linked accounts card and a Home card at 75% and 90%; `capHouseholdState` also keeps the newest 3,000 `transactionInboxDone` ids (a guard against unbounded growth, not a saving today);
`receiptSyncNote` makes a waiting receipt say the bank sync is behind (a failed or unloaded run, or `syncedThrough` before the receipt's date) instead of "Waiting for its charge." Next day: `foundRepayments` (Home "Repayments I found": `paybackAutoMatch` over deposits already in the ledger, grouped by charge, fitting what is unpaid, 270 days), `stuckPendingAccounts` (pending rows 3+ days old appear as a
Bank sync problem), `bankSyncOkText` (the calm Home line, only when every link's last run was `applied` and `ok`), `householdSizeBreakdown` ("What uses the space"). `WHATS_NEW` announces them (id 2026-11-26). Mobile: all of these are ported to
`src/paybackLogic.ts` (a `@ts-nocheck` port of the web functions; keep in step) and drawn on its Home; mobile still lacks auto-link at import time and long-list paging. Mobile: limits raised to match, plain failure text and
`householdSizeInfo` ported to `linkedAccountsLogic.ts`; mobile still lacks repayment linking and long-list paging.

### SimpleFIN daily request limit (partial syncs)
`fetchSimplefinAccounts` raises `rateLimited` (HTTP 429, a 403 whose body talks about a limit, or an empty 200 whose only messages do; `RATE_LIMIT_WORDS` is a guess because I could not find SimpleFIN's
exact wording - check a real refusal in the logs and tighten it). `syncSimplefin` then stops asking (no retries, no window splitting), keeps the windows already fetched (they run oldest first) and returns
`limit.throughUnix`; with nothing fetched it throws, and a 403 that is not about a limit is still "remove it and link again". The payload carries `limitHit`/`fetchedThrough`, the staged data's `fullAt` is `fetchedThrough` (so the
manual ack moves `lastSyncAt` only that far), the nightly run records `lastRun.limited = { through }`, sets `lastSyncAt` to `through` (never backwards), and the 06:30 retry and 14:30 catch-up runs treat a limited run as not fresh. A history
import (allowPartial) reports the rest as a failed window, i.e. the usual "history is missing" gap. Home shows a plain Bank sync problem for a limited run.
Every refusal (429, 401/403, an empty answer with messages) is logged as `SimpleFIN refused a request: HTTP <status> <first 200 chars, links stripped>` (`logRefusal`): when a real daily-limit refusal appears, read its wording there and tighten `RATE_LIMIT_WORDS`.
The per-account result list under the card (`linkedResultHtml`, from `applySimplefinSync`'s `perAccount`) and the one-line `linkedFeedback` (`shortSummary`) replaced the long summary sentence; the long one still goes to the activity log.
The "from" date beside Sync now replaced the separate Import history button: empty = ordinary sync, a date = `sinceDate` history import after a confirm (`linkedHistoryFrom`, cleared when it starts).

### Database data transfer (Neon, or any host that bills egress)

The worker's 30-minute refresh (`refreshAllHouseholdNotificationJobs`) runs for every household, so it reads only what the reminders use
(`NOTIFICATION_STATE_SQL`: time zone, the calendar, and notes that carry a reminder), about 12% of a household's stored state. Before this it
downloaded every whole state, 48 times a day. If `notificationCandidates` ever reads another part of the state, add it to that query
(`test/notification-refresh-query.test.js` fails when they drift apart). Cloud SQL's own `network/sent_bytes_count` metric is dominated by
the instance's housekeeping traffic (a flat ~141 MB an hour) and is not the figure Neon would bill.

## Household switch and saves (closed 2026-12)

A save from the previous household must never land in the new one. Three layers: (1) `flushBeforeHouseholdChange()` (picker, Sync, Add household) saves and keeps
saving until no autosave is pending, so an edit made while the first save was in flight is not dropped; (2) `householdSwitchInProgress` stops a stray edit on the
old screen scheduling a save once the switch starts, and `autosaveState()` re-checks the household id at fire time; (3) the server rejects a `PUT /api/state`
whose `X-Household-Id` differs from the session's household (409, `test/auth.integration.test.js`). Pinned in `test/screens-polish.test.js`.

## Shared-modules pattern (for any future family-wide feature)

Any feature that should be shared across a user's households (like
Documents and Decisions) must sync via `user_shared_modules` (keyed by
`owner_user_id`), not just live inside the per-household `app_state` blob —
otherwise it will silently appear to "reset" or differ every time the user
switches households. See [ARCHITECTURE.md §6](ARCHITECTURE.md#6-data-isolation-model).

### Debt and liability pairing (self-healing)

Each debt in `state.goals.debts` shares its id with a liability in `state.goals.netWorth.liabilities`. `ensureDebtNetWorthSync` (app.js) runs on every Wealth render and calls `pairDebtsWithLiabilities` (lib/shared-logic.js): a debt without a liability gets one at the debt's balance, or adopts an unclaimed liability with the same name (accounts pointing at it follow the new id). It never deletes anything, and liabilities with no debt are left alone. An activity entry "Paired a debt with its liability in Wealth" marks a repair.

### Re-categorised debt payments

`ensureDebtPaymentsAppliedFromLedger` first calls `unapplyOrphanedDebtPayments` (lib/shared-logic.js) for each debt linked to a category. A remembered `appliedPaymentSignatures` entry (`date|amount`) with no transaction left in that category means the transaction was moved or deleted: the matching payment (same `date|amount`) is removed from the debt's history, its principal is added back to the balance and liability, and the signature is forgotten so the transaction applies to its new debt. Signatures with no payment (bank-matched or removed by hand) are only forgotten. Runs when Wealth renders and saves on change. Mobile does not apply ledger payments to debts, so it needs no counterpart.

### Scroll position of inner lists

`render()` rebuilds the whole page on every edit. Lists with their own scrollbar (`INNER_SCROLL_SELECTORS` in app.js: the ledger list and the tag transaction list) have their `scrollTop` captured before the rebuild and restored after it, as long as the page and month are unchanged. Add any new scrollable list to that array.

### Paid back by others (shared charges)
A charge the household fronted for a group is later repaid by deposits. `lib/shared-logic.js` (`paybackCandidates`, `applyPayback`, `removePayback`,
`syncPaybackLines`, `paybackSummary`) links them: the deposit gets `paidBackFor` (the charge's id, assigned on demand), the charge's budget line (the biggest
split's line when the charge is split) with `lineSource: "payback"`, and `paidBackPrev` holding what it had before, which `removePayback` restores. Because a
negative amount on a budget line already nets that line (`spentByLineInMonth`, `monthSpendingSummary`), no totals code changed and no account balance moves.
Candidates are unlinked money-in rows from 3 days before to 60 days after the charge, no bigger than it; ones already on the charge's own line come first, then
Zelle/Venmo/Cash App/PayPal/Apple Cash-style payees. Entry points: "Pays back a charge?" under an unlinked Zelle-style deposit (`paybackChargesFor` lists the
charges it could repay; picking one opens the charge's editor with the deposit and look-alikes from `paybackSiblings` pre-ticked), "Paid back by others…" in the
select bar when exactly one charge is ticked, and "Add more"/"Review" on a charge that already has links. There is deliberately no hint on charges themselves:
against a real year of data every heuristic tried (a nearby Zelle, a group of equal-sized Zelles) lit up 60-380 ordinary purchases. Re-categorizing the charge re-files its
`payback` deposits (`refreshPaybackLines`); a deposit the person re-filed by hand (another `lineSource`) is left alone. This is separate from Shared
Expenses' IOU split, which shrinks the ledger row to the household's share; use one or the other per charge.

Ranking of the "Pays back a charge?" picker (`paybackChargesFor(deposit, transactions, { accounts, limit, includePeer })`): candidates are unrepaid charges at least as big as the deposit, 3 days after to 60 before; charges that are
themselves Zelle/Venmo-style payments out are excluded (`includePeer` brings them back) and so are charges with less left unpaid than the deposit. Score: +200 the deposit's note names the charge's merchant (`paybackNameToken`), +40 a credit-card account, +10 a different
account from the deposit (-15 the same), +50 the charge is 2-8 equal shares of the deposit (within 2%, min $0.75), +10 charge/deposit <= 10 (-40 above 25), +30 charged 0-14 days before (+12 up to 30), +25 same budget line. The reasons are shown on each choice. `paybackMemoHits`
asks for every candidate (`limit: Infinity`), so a named charge is found even when many others look better. Found on 2026-11-30: an $18.25 deposit was offered $1,500 and $2,000 Zelles it could not be repaying, because "at least as big, newest first" fitted nearly everything.

### History-gap notices clear themselves
`historyGapCovered` / `openHistoryGapNotices` (`lib/shared-logic.js`) hide a notice once the account has at least one ledger or Bank stream row in every
month from `fromMonth` to `toMonth`. It is derived at render time (`openGapNotices` in `app.js`), never saved, so deleting those rows brings it back; the
notice object stays in `state.historyGapNotices` until the person selects "I've imported it".

### Ledger paging and phone layout
The Ledger draws `LEDGER_PAGE_SIZE` (200) rows at a time (`ledgerRowLimit`, reset when the month/account/all-months/sort key changes; "Show more" / "Show all"). A year of one
account was 830 rows and 3.5 MB of markup (51,000 elements, two menus per row), about 1.2 s per render on a laptop and far worse on a phone. On phones (max-width 760px): the
top bar's icon buttons sit in one row, the month input cannot exceed the screen (iOS gives it its own minimum width), the bottom tab bar clears the home-indicator strip
(`viewport-fit=cover` in `index.html` makes `env(safe-area-inset-*)` real; the bar's bottom padding has a 20px floor because a tap in that strip is taken by the system), and a
file's ⋮ menu is height-capped to the room above the bar. `historyGapMissingMonths` and `historyGapSummary` (one row per account: months still missing, months covered, notice ids) feed Home's missing-history card, which is worked out from the records on every draw.

### Long lists and lazy menus
Bank stream enriches (`enrichBankRow`: possible duplicate, refund and transfer matches, confidence, held reason, each a scan of the ledger) only the rows it draws
(100 at a time, `BANK_STREAM_PAGE_SIZE`); counts and sorting use the plain rows. Notes draws 30 unpinned notes at a time. A Ledger row's Subcategory and Account menus are
rendered holding only the current choice (`data-lazy-options`) and filled with the full list on the first pointerdown/focus/touchstart (`fillLazySelect`, one delegated
listener on `#view`), which keeps a 200-row page near 600 KB instead of 860 KB. `paybackMemoHint` (`lib/shared-logic.js`) matches a repayment's note to a charge by the
charge's first meaningful word (`paybackNameToken`). Recipes' "Paste copied link" reads the clipboard (`navigator.clipboard.readText`, user gesture required) and reuses
`sharedLinkFromShare`. A phone-width audit (every page at 375px, looking for boxes past the right edge outside deliberately scrolling containers) found Wealth's account
cards 717px wide and Reports' budget-vs-actual rows 430px; fixed in the last `@media (max-width: 760px)` blocks of `styles.css`.

### What's new card, Bank stream link, readability
Home shows a "What's new" card (`renderWhatsNewCard`, `WHATS_NEW` in `app.js`) once per device (`localStorage` key `familyloop-whats-new-seen`) to people whose account was created
before `WHATS_NEW.releasedAt` (`whatsNewVisible`, `lib/shared-logic.js`); to announce a release change `id`, `releasedAt` and `items`. Bank stream deposits get `paybackCharge`
(`paybackMemoHint`) and "Accept and link" (`acceptImportAndLinkPayback`: `acceptImportTransaction`, then `applyPayback` on the row it posted). A phone audit (every page at 375px:
interactive boxes under 30px, type under 11px, text contrast under 4.5:1) led to 36px touch boxes and 12px captions in the last phone media block of `styles.css`, and to the
darker `--green` (#0c7a5a: white text 5.3:1, and 4.7:1 as text on the green tint), `--coral` (#b53232), `--blue` (#2c5ec9) and `--muted` tokens, with lighter coral/blue overrides for dark mode. The audit's contrast check
cannot read `oklch()` backgrounds (the computed value is not rgb), so dark-mode numbers from it are not reliable; judge dark mode by eye.

### Automatic repayment links, statement gaps, template reminder
`paybackAutoMatch` (`lib/shared-logic.js`) is stricter than `paybackMemoHint`: the note must name exactly one charge in reach (`paybackMemoHits`), the charge needs a budget line,
and the deposit must fit in what is still unpaid. `autoLinkPostedPayback` (`app.js`) runs on the row `postDraftToLedger` just posted, inside the import pass's `postSafeRows`
(file import, bank sync and the catch-up pass all go through it); manual Accept does not auto-link. The row gets `paidBackAuto: { at, seen }`; Home's "Linked for you" card
(`autoLinkedPaybacks`, 14 days) offers Undo (`removePayback` plus `paybackAutoDeclined`, so it is never auto-linked again) and "Looks right" (`seen`). `statementGaps` derives
"Statements to import" from the records: statement-type accounts (checking, savings, credit card) with at least 5 rows, months between the account's own first and last record (max 12 back)
with no ledger or Bank stream row (leading gaps are not guessed: the card may not have existed, and a bank that withheld early history raises its own notice); months named by an open `historyGapNotices` entry are left to that notice, and "Nothing happened then" stores
`accountId|YYYY-MM` in `state.statementGapIgnored`. Real data (2026-11-23, 1,166 rows, 29 accounts): an unrestricted rule flagged "Nov-Dec 2025" on every account and linked 3 wrong deposits of 5 (a PayPal refund, a one-cent transfer, a Zelle matched to a Zelle), hence `paybackAutoMatch`'s exclusions (transfers, under $1, the deposit echoing the charge's own text, peer-payment charges) and the interior-only rule; with them it flags 0 extra months and 2 true IXL repayments. Re-check against a copy of the real household before changing these. `newUserTemplateReminder` drives the owner-only Home
card (`homeTemplateInfo`, dismissal in `localStorage` key `familyloop-template-reminder-off`) and the Admin card's red "Not saved yet" banner; its Save button calls the same
`PUT /api/admin/new-user-template` after `saveStateNow()`.

### Transactions page layout
`renderTransactions` uses `work-grid transactions-grid`: a single column (ledger first, `side-stack` cards in an auto-fit grid below). `metricsForView()` returns ledger figures for this view and `#metrics.metrics-compact` renders them
as one slim line. The ledger table is a CSS grid (`.transactions-grid .ledger-entry-row`: checkbox, payee, tags, amount, date, subcategory, [account], five 30px actions) with the tag cell pinned to column 3 so a row is one line;
header and rows must keep the same column count (a test checks it), the header is `position: sticky`, and the list no longer has its own `max-height` scroll box (the page scrolls; paging still caps rows at 200). At 1080px and
below (`@media`) a row becomes a flex wrap of payee/amount and date/subcategory, and account, actions and tags show only when `row-expanded` is set by the row's `⋯` (`ledgerExpandedRows`, keyed by date|payee|amount|account so a
re-render keeps it open). Measured on 60 rows: 2 rows on a 1440x900 screen before, 13 after; 10 at 1100px; 7 on a phone (0 before).

### The top of every page
`#metrics` always carries `metrics-compact` (set in both places `metricsForView()` is rendered): the figures are one slim line, each with its small note kept on one line (ellipsis, full text in the tile's `title`). The header controls are 40px (`.topbar-actions`). At 760px and below the
`.topbar` becomes a grid (`.topbar-actions { display: contents }`): row 1 the page title and Sign out, row 2 the month field and the refresh / theme / search / notification buttons; the user chip and the export button are hidden there (the name is in Profile, Reports has exports);
the figures are a 2 x 2 grid. Measured on the demo household: the first card starts at 116-154px on a 1440x900 screen (178-241px before) and 209-250px on a phone (541-699px before, on an 812px screen).

### Budget on a phone, paycheck chips, Use in Meals
Budget lines (`.budget-line`) and income rows (`.budget-money-row`) wrap each value in a captioned cell (`budget-cell budget-cell-planned|spent|remaining|due|owner|repeats|deposit`): on a wide screen the label is `display: contents` and the caption hidden, so the
7-column grid and its header row are unchanged; at 760px and below the header rows are hidden and each row stacks (name + actions; Planned / Spent / Remaining; Due date / Owner), so the 779px table no longer scrolls sideways in a 322px window.
The Budget page has no separate "Left to budget" strip any more: the Available figure at the top (and the Flow card's Unallocated) say it. `.mini-tag-remove` (the x on a paycheck's subcategory chips) is 24px, 32px on a touch screen (it was 8px).
Recipes' "Use in Meals" sets `mealsPlacingRecipeId` and opens no slot; Meals shows a "Planning <recipe>" bar, any open slot opens its picker with that recipe chosen (`openMealSlotPicker`), planning it (or Cancel) clears it. It used to open a fixed Monday Dinner.

### Screen polish found on a copy of the real household (2026-12-01)
Checking every screen on a copy of the real household (offline, a throwaway local server, deleted afterwards) found what the sparse demo household hid: (1) on a phone the ledger card grew to ~1,000px because its flex items took their content's width (a long account
name in the filter, long payees) and pushed amount, date and subcategory off the right edge - fixed with `min-width: 0; max-width: 100%` on `.transactions-grid .ledger-card > *` and the list wrappers; (2) the one-line tag cell squeezed each tag chip's x to 7px - `.tag-chip-remove` is
24px and `flex: 0 0 auto`; (3) text under 12px (a list of classes at the end of `styles.css`, found by measuring every screen); (4) small tap targets (Notes checklist buttons, pill buttons, `summary`); (5) dark mode: green text on green tints was ~2.9:1, fixed by scoping a lighter
`--green` to the elements that show green text on a tint (`html[data-theme="dark"] :is(...)`), leaving buttons' white-on-dark-green alone. Home's Quick add is one row and Bills & goals folds after five; padded payees are shown with single spaces (`payeeDisplay`, display only). `docs/phone-check.md` is the
five-minute check to run on a real iPhone after a deploy. Re-run this kind of measurement (overflow, text under 12px, targets under 24px, contrast under 3:1 in both themes) on a copy of the real household before shipping layout changes: the demo household is too small.

### Check against the bank
`checkRowsAgainstRecords` (`lib/shared-logic.js`) takes rows from a statement (`parseBankCsvTransactions` / the PDF parser) or from the bank asked again, and classifies each: by bank id into ledger / Bank stream; a bank id in `linkedImportedIds` but nowhere now = removed; otherwise by cents + direction within 4 days (same day, or `payeesFuzzyMatch`); then `rowsAlreadyRemoved` (the counted `removedRowSignatures`) and `rowsCoveredByTransfers`; the rest is missing. Rows FamilyLoop holds for the account inside the source's dates that nothing claimed are `extras`. "Ask the bank again" is `POST /:id/sync` with `dryRun: true` (the rows come straight back; no staging, no last-sync or last-run change; a failed check is not recorded against the link unless the bank refused the connection). "Add" goes through `addBankStreamRows`. `applySimplefinSync` keeps `account.balanceAdjustments` (newest first, 20): the opening balance is nudged to the bank's figure on every sync, which can hide a missing transaction, so the nudges are the evidence. Not on mobile yet.

### Installable app and Share target
`manifest.webmanifest` (name, 192/512 icons incl. maskable from `assets/`, `share_target` GET to `/index.html` with `title`, `text`, `url`) and `sw.js`
(registers in `app.js`; a fetch handler that caches nothing so deploys are never hidden) make Chrome on Android offer Install and list FamilyLoop in the Share
menu. `captureSharedLink()` (run first in `initializeApp`) pulls the first http(s) link out of the share fields (`sharedLinkFromShare`), removes those
parameters from the address bar and keeps the link in `sessionStorage` so it survives the sign-in screen; `loadApp` then opens Recipes with the import form
open and the link filled in. The AI is not called until the person presses Read the video. iOS Safari does not support Web Share Target.

### Admin: preview of a new household
`GET /api/admin/new-user-preview?currency=` (admin only) builds a household with the same `householdState()` a signup uses, without saving it, and returns its
budget, recipes, notes, chores, goals and which areas start empty; the Admin card shows it with "Preview what a new household gets".

### Same bank transaction through two connections

Re-authorising a bank in SimpleFIN Bridge can return its accounts with new ids, and a joint account can be visible through two logins; the same transaction then arrives with a different transaction id and the id check misses it. `selectNewLinkedTransactions` (lib/shared-logic.js) takes the existing ledger and Bank stream rows and skips an incoming row that matches one from a *different* remote account on the same app account, same date, same amount and same payee text (digits and masking ignored); skipped ids are remembered in `linkedImportedIds`. Equal purchases from the same remote account are kept. `findCrossConnectionDuplicates` finds copies already in the ledger (the copy with a category, split or tags is kept); Transactions shows a note with a one-click "Remove the extra copies" button. Mobile's in-app sync does not have the guard yet (the overnight server sync does).

`crossConnectionTwinsOf` makes a row split entirely with a friend take its twin (same bank transaction under another remote account) out of the ledger with it. `findRowsAlreadyShared` finds a bank-fed ledger row that matches Shared Expenses records for the same account, date and payee text and adds up to its amount (a leftover twin from before that change); Transactions offers to remove it.

### Paycheck choice when a deposit is removed

`rankPaychecksForDeposit` (lib/shared-logic.js) orders the "Which paycheck" list: paychecks matching both the payer's name (a learned payer key beats a shared word) and a payday within 7 days of the deposit date come first, then name match, payday nearness, the account paid into, and amount closeness. `paydayNear` finds the payday from the paycheck's own schedule; the dropdown shows it as "· payday Nov 6". `planPaycheckLearning` also prefers a payday within a week before falling back to the closest amount.

### Partners page (shared rental properties)

`state.partners` = `{ properties: [{id,name}], partners: [{id,name}], shares: {propertyId: {partnerId: pct}}, defaultShares: {partnerId: pct}, rules: [{id, match, kind, propertyId, partnerId}], accountIds: [] }`. Nothing is derived into state; `buildPartnersStatement` (lib/partners-logic.js, a classic script loaded after shared-logic.js and before app.js, every top-level name prefixed `partners`/`PARTNER`) reads the ledger on each render. A rule matches when all its words appear as whole words in the payee (`partnersRuleMatches`); the first match wins; kinds are in `PARTNER_KINDS` (`personal` rows are excluded). Money in is a negative transaction amount, so rent, interest and contributions are `-amount`. Per partner: `share` = sum over properties of (their normalised % of that property) x (its result); `balance` = contributed + share; `toSquare` = effective % x total contributions - contributed (sums to zero); `suggested` = effective % x average shortfall over the last three months with costs. `partnersSanitizeConfig` cleans an imported setup (caps list sizes, drops unknown kinds and dangling property/partner ids). Mobile has no Partners page yet.

**Partners-only account.** A bank link account mapped to `accountId: "partners-pool"` (`PARTNERS_POOL_ID`, the "Partners page only (not in Wealth)" choice) is not a Wealth account: `applySimplefinPayload` (lib/linked-apply.js) and `applySimplefinSync` (app.js) take its posted rows out before Bank stream/ledger handling and merge them into `state.partnerTransactions` (`partnersMergeBankRows`: skips known ids; a bank row matching an unmatched CSV row by date and amount adopts that row instead of duplicating), remember the ids in `linkedImportedIds`, and keep its bank balance in `state.partnerPoolBalance`. Rows from a CSV go through `partnersParseCsv` (money in positive by default; M/D/YY accepted) and `partnersMergeCsvRows` (adds only as many rows per date and amount as the file has beyond what is already kept). The Partners page reads `partnerTransactions` plus the ledger rows of any ticked account. Nothing from this account reaches the budget, reports or net worth. SimpleFIN names and payees have U+FFFD replacement characters stripped (`cleanBankText`).

### Partners groups (sharing the Partners page by email)

Tables `partner_groups` (name, `owner_user_id`, `setup` JSONB = the Partners config, `tx_rows` JSONB = the shared account's rows, `pool_balance`, `version`) and `partner_group_members` (`group_id`, lowercase `email`, `role` owner|edit|view) in server/schema.sql; routes and storage (in memory for tests/demo, Postgres otherwise) in server/partner-groups.js. A group belongs to no household. A person can open it when they own it (by user id) or their **verified** login email is in `partner_group_members` (`PARTNER_GROUPS_ALLOW_UNVERIFIED_EMAIL=true` relaxes that for tests only); someone who is not a member gets 404, a view member gets 403 on writes, only the owner manages members, clears rows, renames or deletes. Routes: `GET/POST /api/partner-groups`, `GET/PATCH/DELETE /api/partner-groups/:id`, `PUT .../setup` (sanitised with `partnersSanitizeConfig`, optimistic `version`, 409 on a stale save), `POST/DELETE .../rows` (`mode: "csv"` or `"bank"`, merged without duplicates, capped at 20,000 rows), `POST/PATCH/DELETE .../members[/:memberId]` (adding sends an email). Group data is not part of any household state, so it is not in `PUT /api/state` and not limited by its 1 MB cap.

Feeding a group: a household's bank link maps the shared account to `accountId: "partners-pool"`; `applySimplefinPayload` keeps those rows in that household's `state.partnerTransactions` (the inbox). `state.partnerGroupId` names the group this household feeds. The overnight job (`autoApplyHousehold` in server/linked-accounts.js) calls `forwardHouseholdPartnerRows`, which checks the household's owner owns the group, merges the rows (bank mode) and balance into the group, and only then empties the inbox; the app does the same when the owner opens the Partners page. A household can never write into a group it does not own. In the app, `partnersGroup` holds the open group; setup edits go through `partnersSave()` (one PUT after another, each with the version it was based on).

The overnight forward (`forwardHouseholdPartnerRows`) also runs `assignNewRowsWithAi` when the AI is configured: new rows no rule matches (and which carry no choice of their own) are sent in one batch with the decisions already made as examples; only `confidence: "high"` answers are stored, as per-row `overrides` in the group setup (version-checked, retried on conflict). An AI failure never stops the rows from landing.

### Partners: categories, withdrawals, amounts, report link

`PARTNER_KINDS` (lib/partners-logic.js) carries a `group` (income, cost, partner, leave); `setup.customKinds` ([{id, label, group: "income"|"cost"}], max 30) adds the group's own, merged by `partnersKindList`. Costs other than loan/HOA/repair share the "other" column; `byKind` gives the by-category totals. A `withdrawal` row (with a partner) counts in that partner's `withdrawn`: balance = sent in - withdrawn + share of the result; `toSquare` uses sent in minus withdrawn; pool `cash` = sent in - withdrawn + result. A row's amount can be corrected with `overrides[rowId].amount` (money IN; negative flips it to money out): it is stored apart from the kind/property/partner choice (`partnersSetChoice` / `partnersSetAmount` in app.js keep them independent) and the bank's own figure stays on the row (`originalMoney`). Rows added by hand (`POST /api/partner-groups/:id/rows/manual`, source `manual`, id `m-...`) are the only rows `DELETE .../rows/:rowId` removes.

Report link: table `partner_group_shares` (`group_id` primary key, unique `token` = 24 random bytes base64url, `show_transactions`). Owner-only `GET/POST/DELETE /api/partner-groups/:id/share` (POST again only changes the option; DELETE then POST makes a new token). `GET /partners/share/:token` (no session) renders `renderPartnerReportHtml` (server/partner-report.js): a script-free page with `noindex`, `no-store` and `no-referrer`, the figures only (never emails, rules or the household), `?period=all|12|3|month`. An invalid or revoked token is a 404.

Ask FamilyLoop (`askAssistant` in app.js) appends `partnersAssistantFacts()` - a plain-text digest of the open Partners group (all time and last 3 months, properties, partners, categories, recent months; at most 3000 characters, the household facts cut to 8800 so the total stays under the server's 12000) - to the facts it sends; the group goes first when the question is asked from the Partners page. Groups are loaded on first use if the person has not opened Partners yet.

### Partners: tenant deposits

Kinds `deposit_in`, `deposit_out`, `deposit_kept` (group `deposit`). Per property: `depositIn`, `depositOut`, `depositKept`, `depositHeld` = in - out - kept; `deposit_in/out` are neither income nor cost (cash only), `deposit_kept` moves the amount from held to income with no cash movement, so `pool.cash` = sent in - withdrawn + result + `pool.depositsHeld`. Properties carry optional `tenant` and `leaseEnd` (setup, sanitised); the page raises a notice when held > 0 and the lease ends within 60 days or has ended. The shared report shows held amounts and lease status, never `tenant`. The Setup section is rendered even before any rows exist (`partners-statement-wrap` is hidden instead).

### Partners: agreed monthly contribution

`setup.monthlyContribution = { amount, startMonth: "YYYY-MM" }` (both required; `partnersSanitizeConfig` drops it when the amount is not positive or the month is invalid, so the Setup fields in app.js save only when both make sense, or delete it when the amount is cleared). `partnersContributionPlan(config, transactions, nowMonth)` (lib/partners-logic.js) reads ALL of the group's rows, not the period the page shows: per partner and month from `startMonth` to `nowMonth` it sums the rows classified as `contribution` for that partner (an edited row amount counts; contributions naming no known partner are summed in `unassigned`). A cell is `paid` (that month's own money >= amount), `covered` (an earlier month's surplus paid it; only a surplus carries into later cells, a month missed earlier stays `missing` in the grid), `partial` (with `short`), `missing` (nothing, month already ended) or `pending` (the current month). Per partner: `sent`, `expected` = amount x months, `behind` = max(0, amount x completed months - sent) so extra sent earlier carries forward, `dueNow`, `ahead`, `monthsBehind`, `status` behind|due|paid. The Partners page renders it as the Monthly contribution card (notice when anyone is behind, summary table, grid of the latest 36 months), the shared report renders the same, and `partnersAssistantFacts` adds an AGREED MONTHLY CONTRIBUTION line. Nothing is stored beyond the two setup fields.

### Import parity (overnight vs in-app)

The overnight pipeline (lib/linked-apply.js) and the in-app import (app.js `addBankStreamRows` + `runAiImportPassOnce`) apply the same rules in the same order: skip ids already imported or twins of a row from another remote account, skip rows covered by a recorded transfer (`rowsCoveredByTransfers`) or like ones deleted before (`rowsAlreadyRemoved`), skip rows a removal rule says to skip, then per row refund match, the household's category rule, history, salary detection, AI for the gaps (high confidence only), then `autoAcceptDecision` (duplicate, transfer, refund, removal-rule hold, closed account, paycheck match). `buildDrafts` previously lacked the transfer-covered and deleted-before checks; it has them now. Partners groups follow the same idea: rows the rules read count at once, and `assignNewRowsWithAi` (high confidence only, chunks of 60, up to 120 rows) runs for rows from the overnight forward and from a CSV import alike. Keep the two Bank stream pipelines in step when changing either.

### Screens polish (layout notes)

- Calendar's add/edit form is `<details id="calendarAddPanel" data-keep-open>`; the global click handler (app.js, "details[open]") closes any details without `data-keep-open`, so new persistent collapsibles must set it.
- Wealth accounts render a summary row (`.account-summary-head`) with an Edit toggle (`data-toggle-account-edit`, `wealthEditingAccounts`); the edit grid exists only while editing.
- Transactions: Bank stream spans the full width (`#bankStreamCard`), Connected accounts is `connectedAccountsCardHtml()`, and the ledger shows half a page (`ledgerPageSize()`) at 760px and below.
- Table-to-stack breakpoint is 1080px. Notes checklist boxes auto-grow in one batch (`autoGrowNoteCheckTexts`) to avoid layout thrash.
- Transactions side area: subcategory tools (`#manageSubcategories`) and Clean up old transactions (`#cleanupPanel`) are full-width fold-away bars below the cards, both `data-keep-open` with their open state remembered. An empty Bank stream renders with `bank-stream-idle`. There is one "+ New transaction" (the ledger's); the Bank stream keeps only the import tools.
- Wealth debts share the accounts' Edit toggle (`data-toggle-account-edit="debt:<id>"`, `wealthEditingAccounts`).
- Integration tests must take their port from `pickPort()` in test/helpers.js (the OS hands out a free one); a random guess let two test servers collide, which showed up as "other side closed" failures and a hung run.
- Plan: the to-do card (`.plan-todo-card`) holds the quick-add form (`#planTaskForm`, extra fields in `.plan-more-options`) and every task for the day; `#planLogPanel` (data-keep-open) folds the actual-log form (`#actualLogForm`). Notes: `.notes-board` is a CSS-columns masonry; filters are pills. Paycheck entries fold date/repeat/deposit into `.paycheck-more`; Wealth debts fold payoff/payments into `.debt-more`. Anything that must stay open across a click needs `data-keep-open` plus its own open-state variable (the global click handler closes other `<details>`).
- Address bar: popstate falls back to `location.hash` so a typed `#page` switches the view.
- Undo: `offerUndo(message, restore, save)` (app.js) shows a toast with a real Undo button (`showToast` takes `actionLabel`/`onAction`/`duration`); use it for any one-click delete (checklist item, paycheck, debt, goal, Plan task). Take the snapshot BEFORE removing, and restore in place. Plan rollover is pure logic in lib/shared-logic.js (`unfinishedEarlierTasks`, `rollTasksToDate`, `undoRollTasks`, `planDaySuggestions`), tested in test/plan-rollover.test.js.
- Goals fold like Wealth accounts (`goal:<index>` keys in `wealthEditingAccounts`; deleting a goal clears them because they are positional). `state.notes.search` is reset on sign-in so an old search never hides notes.
- Notes order: `compareNotes` (lib/shared-logic.js) sorts pinned first, then notes with a numeric `sortOrder` ascending, with never-placed notes (no `sortOrder`, e.g. new or copied) above them newest first. `reorderNotes`/`moveNoteBy` write `sortOrder` onto the notes shown; the server keeps note JSON as-is, so the field syncs with the household's notes module. Drag uses its own mime type so it never mixes with the checklist-row drag.
- Layout check: `npm run check:layout` (scripts/check-layout.js) opens every page in a throwaway in-memory server at 375/768/1024/1440px, light and dark, and reports sideways overflow and script errors (failures, exit 1), plus tall empty cards, low contrast and small tap targets (warnings; `--strict` makes contrast a failure), and times Notes with 100 notes (limit 1.5s). Filters: `--views=notes,plan --widths=768 --themes=dark`. Run it before a deploy that touches CSS or page markup; it needs the Playwright Chromium that `npm run test:ui` uses. It found, on 2026-12-08: every page scrolled sideways at tablet width (the header row did not wrap), and the CSS-multi-column Notes board took 2-15 seconds to draw (see below).
- Notes board: columns are real elements (`notesBoardColumnsHtml`, filled row by row, redrawn when a resize changes `notesColumnCount()`), never CSS `column-width`/`column-count`: reading a textarea's scrollHeight inside a multi-column box re-flows the whole box every time (2s for 20 notes, 15s for 200).
- Shared Expenses: add-friend, record-a-debt and split-a-bill are fold-away (`data-ious-fold`, `iousOpenPanels`, all `data-keep-open`).
- Deploy gate: scripts/deploy-cloud-run.sh runs `check-layout.js` first (exit 1 stops the deploy; exit 2, a checker that cannot run, only warns). `SKIP_LAYOUT_CHECK=true` skips it, `LAYOUT_CHECK_ONLY=true` runs just the gate. `npm run check:layout -- --all` lists every warning (as of 2026-12-11 there are none). Tests run four files at a time (`--test-concurrency=4`, about 85s instead of 172s); that is safe because test servers take a free port from the OS (test/helpers.js `pickPort`).
- Net worth rows (other assets, loans) fold like accounts: summary line (name, kind, amount, documents, Edit, remove) with `.nw-edit-fields` behind Edit; key `nw:<type>:<id>` in `wealthEditingAccounts`.
- Contrast tokens: dark mode uses `--green-ink: #86ecc8` and a lighter `--coral: #f47f7f`; green text on dark panels is scoped with the `--green: #6ee5be` rule list in styles.css (add a selector there when the layout check flags a new one).
- Real-data timing (2026-12-11, an offline copy of the household, 1,220 transactions, 8 notes, 29 accounts, deleted afterwards): every page draws in 25-190ms on a laptop and 25-370ms at phone width in headless Chrome (Notes is the slowest at 189/369ms).
- Plan <- Calendar: `planCalendarItems(fromDate, days)` (app.js) reads `scheduleItems()` for each month the range touches via `scheduleMonthOverride` (restored in a `finally`; `scheduleMonth()` replaces `state.budget.month` inside scheduleItems/choreOccurrencesForMonth/annualEventScheduleItems), filters to items pending for the viewer, and `planTaskFromCalendarItem` (lib/shared-logic.js) copies one into a Plan task carrying `source: { kind: "calendar", sourceKind, sourceId, date, label }`. The copy is independent (no two-way sync); `planCalendarItemsNotAdded` hides items already copied. Not built yet: Canvas (school assignments) - the user chose to skip it for now; the planned route is a per-child Canvas calendar feed (ICS) link fetched by the server and stored privately.
- Plan sources: `planCalendarItems` returns Calendar items plus `planBillItems` (monthly budget lines with a due day; paid state is only known for the Budget month) and `planMealItems` (Meals keeps plans by month + week-of-month + weekday; the date comes from `mealWeeksForMonth(...)[week-1].start` + the weekday). Goals are deliberately not a source: they have no due date. Sync-done is per copy (`source.syncDone`, chosen when added) and only for chores and one-time reminders (`calendarItemCanSyncDone`, `applyPlanDoneToCalendar` in lib/shared-logic.js).
- CI: .github/workflows/ci.yml runs `npm run check`, `npm test` and `npm run check:layout` on Node 20 (production's version) for every push to main and every pull request; test/deploy-gate.test.js exercises the deploy script's layout gate against stubs (it can never reach gcloud).
- Deploy tooling (scripts/deploy-lib.sh, sourced by deploy-cloud-run.sh and rollback.sh): `gcloud_retry` retries the API-enable, build and deploy steps up to twice (10s apart) but ONLY for network failures (timeouts, resets, 503); a real error is returned at once. `verify_live` is the last deploy step: each of `LIVE_CHECK_DOMAINS` (default familyloop.net and famelo.net) must answer /readyz 200 and serve the just-deployed `app.js?v=` (6 tries, 10s apart); a failure exits 1 but never rolls back by itself. `SKIP_LIVE_CHECK=true` skips it. `scripts/rollback.sh` lists revisions; `scripts/rollback.sh REVISION` (type the name to confirm, or `--yes`) moves 100% of traffic to that revision and checks the domains; it never deletes anything and does not touch the database. All of it is exercised against stub gcloud/curl in test/deploy-gate.test.js and test/deploy-tools.test.js.
- Recipes from several videos: the import panel keeps ONE draft (`recipeImportDraft`); "+ Add another video" (`recipeImportAddAnother`) reads the next source through the same /api/recipes/import call and merges it with `mergeRecipeDrafts` (lib/shared-logic.js, pure, no AI: ingredients matched by `recipeIngredientKey`, amounts compared by `recipeQuantityForCompare`, steps by word overlap, tips joined). A recipe stores `sources: [{url,label}]` and `differences: [{source, notes[]}]` only when it has more than one video. From a saved recipe, `recipeDraftFromRecipe` + `recipeImportTargetId` update it in place. The merge is deliberately deterministic and cheap (no extra AI call); if its matching ever proves too coarse, an AI merge call could replace `mergeRecipeDrafts` behind the same shape.
- Home: `homeNextUp()` (first not-done timed task from now on, else the first untimed one, from today's Plan), `homeOverdueSummary()` (Calendar overdue + `unfinishedEarlierTasks` + unpaid bills past their due day) and `moveUnfinishedPlanTasksToToday()` (one handler for the Plan banner and Home's card; has Undo). Home shows none of this when there is nothing to show.
- Canvas (school) feeds for Plan (server/canvas-feeds.js, routes /api/canvas/feeds and /api/canvas/items): a child's assignments come from their Canvas Calendar Feed (.ics), announcements from per-course RSS/Atom feeds. A link is accepted only when it is https on `*.instructure.com` (plus hosts in the optional `CANVAS_EXTRA_HOSTS`, comma-separated, for a school's own Canvas domain), has no credentials or port, and a path under /feeds/; redirects are refused, bodies are capped at 3MB, each feed is read at most once per 20 minutes (in memory), and a user may make 60 Canvas requests an hour. Links are sealed with `LINK_ENCRYPTION_KEY` (AES-256-GCM, the key the bank links use) and kept inside the user's private Plan JSON as `plans.canvasFeeds[{id,kind,child,label,enc,host,addedAt}]`: `GET /api/private-data` strips `enc` (`plansForBrowser`), and `PUT /api/private-data/plans` keeps the stored list whatever the browser sends (`plansWithStoredFeeds`), so no schema change was needed and a backup only ever holds ciphertext. Errors never contain the link. Tests (test/canvas-feeds.test.js) run against a stub Canvas on 127.0.0.1 only (`CANVAS_ALLOW_LOCAL_HOSTS=true` is honoured only when NODE_ENV=test). Never ask the user to paste a Canvas link into a chat: they paste it into the app.
- Plan page layout (app.js `renderDailyPlan`): tabs `planTab` "list" | "timeline" (the timeline, log panel and daypart card live on the timeline tab), `renderPlanTaskGroups` (timed, then "Any time today", then a folded Done group `planDoneOpen`), subtasks hidden until "+ Steps" (`planSubtasksOpen`), School panel closed until opened.
- Plan <- Notes: `planNoteItems(notes, tasks)`, `planTaskFromNoteItem`, `applyPlanDoneToNote` (lib/shared-logic.js); `renderPlanFromNotes` (app.js). A copy keeps `source: {kind:"note", noteId, itemId, label, syncDone}`; ticking it in Plan ticks the checklist item when `syncDone`.
- Plan reminders: a task's `remindMinutes` (0/10/60/1440, needs `startTime`). Pure `planReminderCandidates` (lib/shared-logic.js) makes `plan-task` rows in `notification_jobs`; server `syncPlanReminderJobs` replaces the user's unsent ones on each PUT plans, `refreshAllPlanReminderJobs` adds the next occurrences on every notifications tick, and the household `syncNotificationJobs` leaves `plan-task` rows alone. No schema change.
- School email: `plans.canvasDigest` (client switch) and `plans.canvasServer.digestAt` (server-only, kept on PUT, stripped for the browser); `POST /api/internal/school/digest` (Bearer notification secret) is called by the Cloud Scheduler job `familyloop-school-digest` (weekdays 06:30, created by scripts/deploy-cloud-run.sh); `buildSchoolDigest` in server/canvas-feeds.js; at most one email per person per 20 hours, none when nothing is due.
- Accessibility: `npm run check:a11y` (axe-core through scripts/check-layout.js `--a11y`) runs in CI.
- Canvas automation and status (client-side, in the person's private Plan JSON so it follows them between devices): `plans.canvasAuto{feedId:true}` (the per-child switch), `plans.canvasAutoDone[]` (keys of assignments already auto-added, capped at 500, so a deleted one never returns), `plans.canvasSeenAt` (announcements newer than this are "new"; set silently the first time so nothing is "new" on day one). `runCanvasAutoAdd()` runs after every Canvas read (Plan or Home open, at most every 15 minutes) and adds assignments due in the next 14 days from switched-on feeds, tagged `source.auto`; it only runs while the app is open (a server-side nightly add would race the browser's whole-object Plan save, so it was not built). `/api/canvas/items` also returns `status[]` per link (ok/count/readAt or message) which feeds the Home card, the panel lines and the bell. Server-side tidy-ups: a link in an announcement keeps its address ("text (https://...)"), a duplicate UID in the calendar is read once, and entities in titles are decoded; the client also treats the same title+course+day+time as one assignment.

## UX pass (Dec 2026)

- Home: one **To do** card (`.home-todo`) holds calendar items past due or due today, open bills and goals (first five, the rest under "N more bills and goals") and note reminders, one line each; the side column keeps only Recent activity. On a phone the page header is tighter (36px icons), section tabs wrap instead of scrolling, and the Print button is hidden. It sits right under Next up; the **What's new** card is the last card of the main column.
- Notes: composer with colour swatches and the 📌 pin; `.notes-more-views` holds Archive, Trash and Edit labels; `.note-progress` on checklist cards; ⋮ → `data-note-all-to-plan` copies a note's open items to today's Plan through `planNoteItems` / `planTaskFromNoteItem` (skips items already in Plan, with Undo).
- Transactions: `ledgerSearch` / `ledgerSearchMatches` (every word must appear in payee, note, subcategory, account, date or amount). A search lifts the month limit for the ledger list only; Bank stream is untouched. The input re-draws after a 250 ms pause and restores focus and caret.
- Budget: `budgetSoFarHtml` ("This month so far") uses `plannedTotal`, `spentTotal` and `spentByLine`, so it matches the lists below it.
- Calendar: `calendarLayout` ("month" | "agenda"; unset means agenda at max-width 640px). Both layouts use `calendarItemChip`, so chips behave the same.
- Notes density: `NOTE_ITEMS_SHOWN` (6) open checklist items per card; the rest are rendered with `.note-item-overflow` (hidden by CSS) so the search box can reveal them via `.notes-is-searching` without a redraw; `noteItemsExpanded` holds notes whose "Show N more" was pressed. Toolbar icons are greyscale until the card is hovered or focused.
- Budget carry-forward: `loadApp` opens today's month with `switchBudgetMonth` (saving the month being left). `switchBudgetMonth` starts a fresh month from `plannedCarryByLine(history, month)` (newest earlier snapshot that lists each line; a line set to 0 stays 0). `maybeOpenCurrentMonth` runs once per month (`state.budget.carryChecked[month]`, also set by `switchBudgetMonth` for a fresh month) and fills every line at $0 that `linesMissingPlan` finds, with an Undo. Home's `renderMissingPlanCard` lists lines at $0 that an earlier month (within 6) planned. The phone app has its own copy of the month switch and was not changed.
- Budget extras: `fixedBillLines` (same amount within 5% for each of the last 3 months, at least $25) feeds `planFillRows` next to `linesMissingPlan`; `fixedBillHistoryGaps` finds earlier snapshots at $0 where the paid amount repeats in 2+ other months (Budget card `budgetHistoryFixHtml`, dismiss list `budget.historyFixDismissed`); `budgetWatchRows` drives Home's `renderBudgetWatchCard` (over plan, or 80% spent with <= 2/3 of the month gone; bills only when over). Calendar: `calendarBillItems` (from `billsRows`) is added in `calendarCells`, not in `scheduleItems`, so Home, the upcoming list and reminder emails are unchanged; `calendarShowBills` toggles it. No overspend email was added.
- Phone app: `plannedCarryByLine`, `linesMissingPlan` and `fillMissingPlanOnce` were ported to `src/planningLogic.ts` (needs an EAS build to reach phones). The fixed-bill, history-fix, watch and calendar-bill pieces are web only.
- Navigation groups: `VIEW_GROUPS` (keyed by each group's first page: budget = Plan/Bills/Income, transactions (Activity) = Transactions/Reports/Shared expenses/Prices, wealth = Net worth/Investments/Partners/Goals, notes = Notes/Documents, meals = Week plan/Recipes, plan = Plan/Journal, profile = Profile/Sharing; Help is the ? button in the top bar via HEADER_BUTTON_VIEWS). `renderNav` shows one link per group (badge = sum of its pages' counts, active for any page in it); `viewTabsHtml()` is prepended to `#view` in `render()`; `[data-view-tab]` clicks are handled at the top of the `view` click listener; the name chip (`#userChip`) opens Profile. Every page keeps its own view key, so routing, hashes, `data-goto-view` and the 4 phone bottom-bar tabs (lit through `viewGroupOf`) are unchanged. A page that belongs to a group must not be added to `NAV_SECTIONS`.
- Decisions was removed from the `views` list, the sidebar, global search and the Home activity feed. The page (`renderDecisions`), `state.decisions`, the shared-module sync and the server routes are untouched, so the data is kept and `#decisions` still opens it. To bring it back, restore its `views` entry and its `NAV_SECTIONS` key.
- Notes: `note.buyingList` (boolean, normalised in `ensureNotesData`) is toggled from the ⋮ menu (`data-toggle-buying-list`). A buying list renders its completed items as an always-open `details.note-got-it` (with `data-keep-open`, so the outside-click popover closer leaves it alone) plus a 🛒 pill. The phone app ignores the field, so its notes behave as before.
- Transactions side panel = Bank stream card + `.bank-connection-card` (wraps `connectedAccountsCardHtml()`, `pendingAtBanksCard()`, `bankCheckCardHtml()`, flattened by CSS). `manageSubcategoriesCardHtml()` renders on Budget and `cleanupCardHtml()` on Profile; their handlers live in `bindViewEvents` and are view-agnostic (`?.`), so a card can move between pages without code changes. Tag grouping is `.ledger-tag-filter` above the ledger.

## Monthly summary email

Opt-in per person (Profile → Monthly summary; stored as `plans.monthlyDigest` in their private data). Cloud Scheduler job `familyloop-monthly-digest` (created by `scripts/deploy-cloud-run.sh`, `0 7 1-3 * *` in the household time zone) POSTs `/api/internal/monthly-digest` with the notification secret. The route sends one email per opted-in person for the month that just ended, builds it from the household state (`server/monthly-digest.js`; journal = counts only) and records `plans.monthlyServer.monthKey` so the 2nd and 3rd of the month (catch-up days) and any repeat call send nothing twice. If there is nothing to say (no spending, no net-worth items, no journal entries) nothing is sent and the month is still recorded. To resend a month by hand, clear `monthlyServer` for that user.

## Monthly backup email

Opt-in per person (Profile > Your data; `plans.monthlyBackup`). It rides the monthly-summary scheduler job: after the summaries, `POST /api/internal/monthly-digest` calls `runMonthlyBackups()`, which mails each opted-in person `familyloop-backup-YYYY-MM-DD.zip` (the file set of `backupFilesFromState()` in `server/backup-files.js`, the same layout as the page's Download everything, so the Profile restore reads it; the journal is not included) to their own account address only, once per calendar month in the household time zone. `plans.backupServer` records the month (server-owned: stripped in `plansForBrowser`, kept by `plansWithStoredFeeds`). "Email me a backup now" is `POST /api/backup-email/send` (signed in, 3 per hour, own address only). The job's response now carries `backups` (how many were sent). If nobody got a backup: check the scheduler job ran (days 1-3 at 07:00) and that SMTP is configured (without SMTP the message is only logged as an `[email preview]`).

## Overspend alert email

Opt-in per person (Profile; `plans.overspendAlert`). Cloud Scheduler job `familyloop-overspend-alerts` (created by `scripts/deploy-cloud-run.sh`, `0 18 * * *` in the household time zone) POSTs `/api/internal/overspend-alerts` with the notification secret. For each opted-in person it reads the household state, finds budget lines at 80% or 100% of their planned amount for the CURRENT calendar month (`server/overspend-alerts.js`), drops those already told (recorded as `plans.alertServer = { monthKey, sent: ["<lineId>:80" | "<lineId>:100"] }`, reset each month) and sends one email if anything is new. A line told at 80% is told again when it passes 100%. To resend, clear `alertServer` for that user. Planned amounts are the budget lines as saved (they carry from month to month); a line with nothing planned is never alerted.

## Bill reminders and the weekly summary

Both are opt-in per person (Profile; `plans.billReminders`, `plans.weeklyDigest`). Cloud Scheduler jobs `familyloop-bill-reminders` (`0 8 * * *`) and `familyloop-weekly-digest` (`0 8 * * 0`, Sunday), created by `scripts/deploy-cloud-run.sh` in `LINKED_SYNC_TIME_ZONE`, POST `/api/internal/bill-reminders` and `/api/internal/weekly-digest` with the notification secret. Bills (`server/bill-reminders.js`): monthly bills only (a line with `recurringBill.frequency` other than monthly is skipped), unpaid by the web app's rule (spent on the line this month >= planned, or `bill:<id>` dismissed), reminded at due-2 and due+1; what was sent is recorded as `plans.billServer.sent` (`<lineId>:soon|late:<dueDate>`, last 80 kept) so a retry never repeats it. Each reminder is an email plus an Expo push to the person's registered phones (`pushToUser`). The weekly summary (`server/weekly-digest.js`) sends nothing when there is no spending, bill or event to report, and never twice within 5 days (`plans.weeklyServer.sentAt`). Both markers are server-owned: stripped from browser saves (`plansForBrowser`) and kept across them (`plansWithStoredFeeds`). Overspend alerts also call `pushToUser` now. To test by hand: `curl -X POST -H "Authorization: Bearer $NOTIFICATION_SECRET" https://<host>/api/internal/bill-reminders`.

## Grocery quantities, backup zip, Venmo handles

`lib/grocery-quantities.js` (classic script, names prefixed `grocery`) sums ingredient amounts per name within a unit family (volume in tsp, weight in oz, counts, cans, cloves...); different families are listed side by side, never converted; free text it cannot read counts once per recipe. `backupZipFiles()` in app.js builds Profile → Download everything entirely in the browser (reuses `zipStore`, `journalZipFiles`). Venmo usernames typed for "Venmo request" live in `localStorage` key `familyloop.venmoHandles` (per device, never sent to the server).

## Linked accounts: "my new account is not in Choose accounts"

`GET /api/linked-accounts/:id/remote-accounts` returns `{ accounts, notices }`: for SimpleFIN, `notices` are the Bridge's own `errors` messages (`bridgeNotices`, up to 5), shown in the chooser. The list is exactly what the Bridge returned (`balances-only`), with no filtering, so a missing account is either not yet in the Bridge's data (it refreshes about daily), blocked by a bank message shown in `notices`, or the link was made from an older Setup Token than the connection the person changed (unlink and link again, token pasted in-app only). Do not query a household's live link to diagnose; ask the person what the chooser and Home show.

## Nightly holding price refresh

Scheduler job `familyloop-price-refresh` (02:30 America/New_York, before the 03:30 linked sync) calls `POST /api/internal/refresh-prices` with the notification secret. It quotes each ticker once through Finnhub (spaced `PRICE_REFRESH_DELAY_MS`, default 1100 ms, to stay under the per-minute limit) and writes price, value and `priceLastUpdated` to each household with a version-checked save. The response reports `households`, `holdings`, `symbols`, `noQuote` and `failed`. A ticker the quote service does not know (some mutual funds and 529 portfolios) keeps its last price and counts in `noQuote`. Without `FINNHUB_API_KEY` it does nothing.

## Expiry reminders

Sent by the daily `familyloop-bill-reminders` Cloud Scheduler job (`/api/internal/bill-reminders`), only to people who turned them on in Profile. No job of its own. What was sent is kept in `plans.expiryServer`.

## Payslip contributions (401(k), ESPP)

- A paycheck may carry `contributions: [{ id, accountId, amount, since }]` (Paychecks page, inside "Change dates, repeat or deposit account"). `paycheckContributionsInto()` in `lib/shared-logic.js` adds each pay date on or after `since` to that account inside `accountCashBalance`, so account balances, net worth and its trend all agree; one-time and bonus paychecks count once, recurring ones count one per materialized occurrence (a deleted pay date adds nothing). The paycheck's own `amount` is still the take-home deposited to `depositAccountId`. The phone app has the same function in `src/wealthLogic.ts`; the phone has no editor for it yet, it only reads what web saved.
- `since` defaults to the day the row is added, so a long-running paycheck does not retroactively pile onto an opening balance that was already typed in. Tests: `test/payslip-contributions.test.js`.

## Home: Do next and the AI review

- **Do next** (`homeDoNextHtml()`, rules in `lib/do-next.js`, no AI call) is the first card on Home: the three most urgent things, each with one button. Order: low-balance warning, a card payment due within 7 days ("I paid it" dismisses it), bills past due, documents expiring, overdue Calendar items, bank transactions that need a category, unfinished Plan tasks, a goal due within 60 days. It replaces the separate "Heads up" card.
- **Check what was sorted for you** (`homeAiReviewHtml()`) lists bank rows the AI could not place and rows it placed itself, last 30 days, five at a time. A category the AI chose on its own is stamped on the ledger row as `aiPick: { lineId, at }` (client `postDraftToLedger`, server `postDraftToLedger` and `fillUncategorizedLedgerRows` in `lib/linked-apply.js`). "Looks right" sets `aiPick.confirmed` and records a category rule for the payee (`learnPayeeLine`); changing the category by hand removes the pick and goes through `learnFromCategoryChange`. Tests: `test/do-next.test.js`.

## Usability pass: search, Get set up, suggestions, Undo

- **Search** (`SEARCH_COMMANDS`, `searchJumpResults()` in `app.js`): the 🔍 box lists pages by name, actions ("Add a transaction", "Card payment dates", "Switch dark or light mode", "Export this page"...) and accounts, and shows six suggested jumps before anything is typed. Enter opens the first result. A command either names a `view` or, for theme and export, runs the matching header button. Add a row to `SEARCH_COMMANDS` to add an action; `test/ux-usability.test.js` checks every `view` it names exists.
- **Get set up** (`homeSetupChecklistHtml()`): four ticks worked out from the household (an account, a paycheck, transactions or a linked bank, a planned budget line). Hidden when all are done or when the person presses ×, which saves `state.setupChecklist = { dismissed: true }`.
- **Quick add chips** on Wealth (`wealthSuggestionsHtml()`: Checking, Savings, 401(k), ESPP when none like it exists) and the Paychecks suggestion (`payslipSuggestionHtml()`: a 401(k) or ESPP account that no paycheck feeds yet, with a button that adds the contribution row to the first repeating paycheck).
- **Undo**: `offerUndo()` toasts now also cover deleting a ledger transaction (this also forgets the "do not bring this bank row in again" signature), skipping one pay date and removing a payslip contribution.

- **Page titles** say what the page is, with a short month ("Calendar · Dec 2026", "Bills · Dec 2026", "Income · Dec 2026", "Transactions · Dec 2026"; `shortMonthLabel()`), so a title no longer wraps and pushes Sign out onto a second row. An empty Transactions month shows a "Go to <latest month>" button (`data-jump-month`). A goal's Saved / Target / percent figures wrap by the room they have (`.goal-ring-stats`, `auto-fit`) and stack label over value, so on a phone they no longer break one letter per line.
- **Paychecks page** lists the paychecks first; "Assign a bill to a paycheck" (`.paycheck-assign`, the `#paycheckSelect` form) sits below them, and a household with no paychecks sees a short hint instead of an empty form.
- **Charges worth a look** (`homeOddChargesHtml()`, rules in `oddCharges()` in `lib/recurring-charges.js`, no AI call) is a Home card under the AI review. Two kinds from the last 14 days: a payee seen at least four times whose newest charge is 2.5 times its usual (median) amount, $50 or more above it and a quarter above anything it ever charged; and a monthly charge whose third payment just landed (a new subscription). "That's fine" stores `state.goals.reviewedCharges` (id = payee key + date) and offers Undo. Moving-money payees (transfers, card payments) are never listed. There is no overnight email for these yet.
- **Forecast and payslip contributions**: `payslipSavingPerMonth()` (`lib/forecast.js`) adds each repeating, unfinished paycheck's contributions (weekly 52, every two weeks 26, monthly 12 a year, divided by 12). "Also saved from your paycheck" uses a typed figure if there is one, otherwise this number, and says so under the boxes.
- **Year in review** (`yearReviewCardHtml()`, maths in `lib/year-review.js`) is the first card of Reports when the scope is a whole year; the "Year in review" button picks this year from December and the year just ended otherwise. Income, spending, saved and rate, net worth change, changes against the year before, the biggest rise and drop, costliest and lightest month, repeating charges, and the top five categories.
- **Not a bill** (`data-bills-not-a-bill`) on each Bills row clears the line's due day and switches its recurring-bill setting off (otherwise the due day returns), so the budget line stays but is no longer listed as a bill. Undo restores both.
- **Chore allowance** (`allowanceCardHtml()`, `lib/allowance.js`): a chore has an optional `reward`, set in the Calendar form ("Allowance each time it is done"). Each assignee earns it for every day they mark the chore done; the Allowance card in Calendar lists what each person has earned since `state.calendar.allowancePaid[key]` and "Paid" moves that date to today (with Undo and an activity entry). It is only shown once some chore has an amount.
- **Odd-charge alerts** (opt-in, Profile: "Tell me about an unusual charge"): the daily bill-reminder job also calls `sendOddChargeAlerts()` (`server/index.js`; rules `newOddCharges()` / `buildOddChargeEmail()` in `server/odd-charge-alerts.js`, which reuse `oddCharges()` so the email and the Home card agree). It looks at the last two days only, skips charges the person marked "That's fine" (`goals.reviewedCharges`) and each charge already told (`plans.oddServer.sent`, last 120), then sends one email and one phone notification. The Home card keeps showing a charge for 14 days either way. A third kind, **rise**, is "Streamly went from $9.99 to $12.99": a price that held for two charges, then a higher one, on a monthly or yearly rhythm (a jump past three times the old price stays "big"). It uses the same id shape, so That's fine and the told-once list work unchanged.
- **Set up: repeating charges that are not bills yet** (Bills, `billSuggestionsCardHtml()`, rule `billSuggestions()` in `lib/recurring-charges.js`): monthly repeating charges whose budget line has no due day and no recurring-bill setting. Add as a bill sets the line's `dueDay` (the day it usually charges, capped at 28) and a planned amount when the line had none, so the cash outlook and Safe to spend count it ahead of time; Undo restores both. Not a bill on a suggestion is remembered in `goals.dismissedBillSuggestions`; the Not a bill button on a bill row now also sets `line.notABill`, so the line is not suggested again.
- **Header Print** (`#printPageButton`, beside Export `#downloadCsvButton`): shown on Budget (`printBudgetPage()`) and Reports (`printReportsPage()`), hidden elsewhere and on a phone-width screen like Export; the in-page Print buttons were removed so a page has one Print and one Export. Other prints (notes, recipes, journal entries, plan day, tax summary) stay with the item they print.
- **One export per page**: the top-bar Export (`#downloadCsvButton`) is the only visible export on a page. Report pages open the dialog (`buildWorkbookSpec`; a whole-year Reports export also has a `Tax sheet` tab, a `Tax pack (.zip)` format via `taxPackFiles()`, and `printReportsPage()` appends `taxPrintSection()`). `PAGE_EXPORTS` (investments, prices, ious, partners, journal) pages press their own in-page button (`.page-export-source`, a hidden target; the top bar's Export and Print are visible at every width: under 761px they sit in grid row 4 of the topbar), so there is one export code path. Profile's Download everything card is its one export (header hidden). Do not add a second visible export to a page. Pinned in `test/collapsible-cards.test.js`.
- **Auto-tag on receipt link**: `receiptsAutoTax()` (after `receiptsAutoLink()` in `receiptsLinkWaiting()`) adds the `taxKeywordTags()` tag (lib/tax-sheet.js) to the charge a receipt was just linked to, with Undo, skipping a payee dismissed in the Tax sheet suggestions (`goals.dismissedTaxTags`).
- **Auto-tag on arrival** (`taxAutoTags()` in lib/tax-sheet.js, called from both `postDraftToLedger`s, the app's and lib/linked-apply.js's so the overnight server sync does it too): keyword tags plus a tag the payee already carries on at least two other charges; spending only; respects `goals.dismissedTaxTags`. No per-row Undo (a batch of rows); remove the tag on the transaction.
- **Tax pack with photos**: the Export dialog posts the pack's text files and the tagged receipts' ids to `POST /api/receipts/pack` (server/receipts.js; `sendReceiptPack` in server/index.js streams the receipt files from storage like the folder zip). Only the household's own receipts are read. The demo answers 501 and the page falls back to a local zip without photos. Needs a check on the live site: the storage read cannot run in the demo.
- **Layout check guards** (`scripts/check-layout.js`): more than one visible Export button on a page is a failure; a page taller than 4000px (phone) / 3000px (laptop) with no Hide/Show cards is a warning (Help and Admin excluded).
- **Notes fold** (`NOTES_FOLD_KEY`, `data-note-fold`, `.note-folded`): the card's other children are hidden by one CSS rule, so a new part of a note card is hidden when folded without extra code; the header grid is [handle] title pin fold (handle/spacer hidden on `(hover: none)`).
- **Tax readiness** (`taxReadiness()` in lib/tax-sheet.js, `taxReadinessHtml()`): receipts are `transaction.receiptIds`; thresholds $75 (receipt) and $250 (charity acknowledgement); a payee button sets `ledgerSearch`.
- **Layout check on touch**: `scripts/check-layout.js` runs `phone-touch` (375) and `tablet-touch` (768) with `hasTouch/isMobile` (so `@media (hover: none)` rules apply) in the light theme, and fails any visible title/heading/name field with text but under ~90px (60px for headings). It caught the note-title bug (24px) that the mouse runs missed.
- **Saved layout** (`pushUiPrefs` / `pullUiPrefs`): folded cards, folded budget categories, Export choices and Simple/Full view live in localStorage and are mirrored as raw strings in `privateData.plans.uiPrefs` (saved through the normal plans autosave, per user, never per household); sign-in copies the saved ones over this browser's, or seeds them from this browser when none exist. Simple view = `SIMPLE_MAIN_CARDS` open, others folded, unless a card has its own saved choice.
- **Global search** (`globalSearchResults`): every typed word must match, any order; per-source caps (transactions 12, notes 8, ...); a transaction result sets `ledgerSearch` + `ledgerAllMonths`, a tag result sets `selectedTransactionTag`.
- **Budget category folding**: each category's subcategory rows sit in `.category-lines`, hidden via `data-category-fold` / `data-budget-collapse-all` (one delegated click handler, no redraw); folded names in localStorage `familyloop.budgetFolded`, applied at render by `budgetFoldedCategories()`.
- **Tagged for you review** (`homeTaxAutoReviewHtml()`, `taxAutoReviewRows()` / `taxAutoUndo()` in lib/tax-sheet.js): every automatic tax tag stamps the charge with `autoTax = { tags, at, confirmed? }` (bank rows in both `postDraftToLedger`s, receipts in `receiptsAutoTax`). Home lists unconfirmed ones for 30 days; Undo removes the tags and adds `payeekey|tag` to `goals.dismissedTaxTags` so `taxAutoTags` skips that payee.
- **Tax tag merge / compare** (`taxMergeTags()`, `taxTagComparison()`): merge rewrites the tag on every charge (and its `autoTax.tags`), returning the changed rows for Undo; the Tax sheet card shows last year's total and percent change per tag.
- **Export preferences**: `familyloop.exportPrefs` in localStorage, keyed by page (`currentView`): section, scopeType, calendarFormat, reportFormat; saved on submit, applied in `openExportReportDialog` (Reports still follows the range on screen).
- **Phone smoke test** (famelo-mobile `test/screens-smoke.test.mjs`, `test/support/`): a Node loader (`rn-hooks.mjs`) compiles TSX with the project's TypeScript and swaps react-native / Expo for stand-ins, then react-test-renderer draws 22 screens with the web repo's default household as sample data; a screen that throws or logs a React error fails the suite. Skipped when the web repo is not next to it. New phone screens should be added to `CASES` and exported at the end of App.tsx.
- **Collapsible cards** (`COLLAPSIBLE_CARDS`, `enhanceCollapsibleCards()` in `app.js`, called right after the page HTML is set in `render()`): a card is matched by page (`currentView`) and heading text; the title row (and the `.card-label` above it) get `.collapse-keep`, everything else is hidden while `.is-collapsed`. Choices are stored in `localStorage` `familyloop.cardCollapse` (key to collapsed true/false); an entry's `collapsed` is only the starting state. To make another card collapsible add one entry; no card markup changes. A report filtered to one card (`reportsCardFilter`) is always shown open.
- **Tax suggestions** (`taxTagSuggestions()` in `lib/tax-sheet.js`): untagged spending this year whose payee matches a keyword rule (medical, charity) or carries a tax tag elsewhere in the ledger (`TAX_TAG_WORDS`), grouped by payee key and tag; `indexes` are list positions because ledger rows have no ids. Dismissals are `goals.dismissedTaxTags` (`key|tag`). **Print summary** uses `taxSummaryHtml()` through `printHtmlDocument()` (the phone passes the same HTML to expo-print).
- **Plan check** (`billDrift()` in `lib/recurring-charges.js`, `billDriftCardHtml()`): a line with a due day or recurring bill, planned > 0 and not marked not-a-bill, whose spending (split shares counted) in each of the last three full months was at least 5% and $2 over plan; suggests the median of the three. Dismissals are `goals.dismissedBillDrift` (`lineId:amount`, so a new suggestion can appear later). **Yearly ahead** (`yearlyAhead()`, `yearlyAheadCardHtml()`): yearly cadence charges with a next date in the next 90 days.
- **Phone app lock** (`famelo-mobile`, `src/appLockLogic.ts`, expo-local-authentication, needs a new build): opt-in in Profile, stored in AsyncStorage `famelo-app-lock` on that phone only (nothing on the server). `AppContent` locks on cold start when on, and on return from the background after 60 s or more (`shouldLockOnReturn`; shorter trips to the photo picker or share sheet do not lock). `LockScreen` is a full-screen Modal calling `authenticateAsync` (device passcode fallback allowed) with an always-present "Sign out instead". Turning it on checks for hardware and enrolment and requires one successful prompt first. While locked or away the app also shows a blank cover (`shouldCoverScreen`) so the app switcher hides balances (iOS reports `inactive` before the snapshot; Android may still show a preview). Not covered by automated UI tests: needs a device.
- **Tax sheet** (Reports > Year, `taxSheetCardHtml()`, `lib/tax-sheet.js`): the year's transactions that carry a tag (tags matched ignoring case and a leading #), grouped by tag with count and total, and a CSV per tag or for all tags (header Tag, Date, Payee, Budget line, Amount, Note; a subtotal line per tag). A transaction with two tags appears under both, so the tags' totals are not added together. No new data is stored; it is the existing transaction tags. The phone has the same (`famelo-mobile/src/taxSheetLogic.ts`, shared as a CSV).
- **Can we afford this?** (`affordCardHtml()` on Bills, below the cash outlook; maths in `lib/can-we-afford.js`, no AI call): a price, an optional name and an optional budget line are checked four ways: the line's unspent plan, the unspent plan across the month, the lowest balance of the cash outlook against the cash floor (with the first day it would be safe), and savings goals due within 90 days that are still short (goals past their date are ignored). The answer is yes, tight or not right now, plus the most that could be spent today. It is an estimate from the household's own numbers, not advice.
- **Subscription dates and reminders**: `repeatingCharges()` now returns `nextDate` (`repeatingNextDate()`: a month or a year after the last charge, day clamped to the month's length, rolled past today). "Remind me" on a repeating charge (`data-repeat-remind`) adds a calendar reminder at 09:00 three days before that date (tomorrow if that is already past), tagged `subscriptionKey` so it is not added twice, with Undo.
- **Phone parity** (`famelo-mobile/test/parity.test.mjs`): the phone's copies of the repeating/odd-charge, payslip saving, year review, allowance, afford and Do next rules are run on the same generated data as this repo's `lib/*.js` (read from the folder next to it; skipped when absent). Change a rule here and the phone's test fails until the phone is changed to match. The phone is a separate repo and needs its own build.
- **Safe to spend today** (`homeSafeToSpendHtml()`, `safeToSpend()` in `lib/can-we-afford.js`): a Home card under Do next. The amount is the lowest balance in the cash outlook minus the cash floor (never below zero), with the day of that low point and the biggest outgoing event on or just before it. Under the floor already it shows $0 and says by how much. It reads the same outlook as the Bills card, so it needs a checking account.
- **Month-end check-in** (`homeMonthEndHtml()`, `lib/month-end.js`): on the last day of the month and the three before it, for the month being viewed, a Home card says spent against planned, unspent plan, lines over plan, bills with a due day not fully paid, bank rows still without a category and the amount that will roll over from lines with rollover on. The next month opens by itself from the plan (`switchBudgetMonth` on the first open), so there is no "start next month" button. "Got it" stores the month in `goals.monthEndSeen`.
- **Notifications** (Profile, `notificationsCardHtml()`, `NOTIFICATION_ALERTS`): every alert in one list. The four that can reach a phone (budget lines, bills, expiring documents, unusual charges) have Email and Phone boxes saved as `plans.alertChannels`; at least one stays ticked (unticking the alert is how to turn it off). The server sends all four through `deliverAlert()` (`server/index.js`; rules in `server/alert-channels.js`), which sends the email if wanted (a failure means it is tried again next run) and the push if wanted; a missing entry means both, as before. The Sunday and monthly summaries are email only. The PUT of the plans keeps only known alerts and booleans (`cleanAlertChannels`).
- **Bank sync problems** on Home now end with an "Open Wealth" button when they have no Sync button of their own (a connection that needs signing in again, a bridge notice, a stale account).
- **Speed** (measured with the local test server, Chromium throttled to a phone: 4x slower CPU, 1.6 Mbit/s, 150 ms): the first page loads about 530 KB of script and style over the wire (2.3 MB unzipped; Brotli is already on) and only about 18% of `app.js` has run by the time Home is drawn. The PDF library (72 KB, used only for document thumbnails) was a blocking script before `app.js`; `loadPdfJs()` now fetches it the first time a thumbnail needs it. Splitting `app.js` itself was not done: it shares one global scope with the `lib/*.js` files, so it is a large, risky change for a gain that is mostly parse time. Files are served with `Cache-Control: no-cache` and ETags, so a repeat visit costs a round of 304 answers but a deploy is never hidden; long-lived caching would need the `?v=` strings to be bumped automatically first.


- **Restore from a backup** (Profile > Your data, `lib/backup-restore.js`): `backupRestorePlan()` reads `budget.csv`, `transactions.csv` and `shared-expenses.csv` from a "Download everything" zip (`zipReadStored`) and lists only what the household is missing (a transaction is the same when date, payee and amount match; duplicates count once per copy); `applyBackupRestore()` adds it. Add-only by design: a backup is plain spreadsheets with no ids, tags or accounts, so it never replaces or deletes. The page shows the counts in a confirm and offers Undo. Notes (`notes/*.txt`), recipes (`recipes/*.txt`), assets and debts (`assets-and-debts.csv`) are parsed back (`parseBackupNote`, `parseBackupRecipe`); the journal (`journal/journal.txt` + `journal/photos/`) goes through `parseJournalExport` into the person's private journal. Same match rules: notes by title+start of body, recipes by name, assets by kind+name, journal by date+title+start of body.
- **Touch tap targets**: `@media (hover: none)` at the end of styles.css gives every `#view` button/summary `min-height: 40px !important` (a few icon-only controls also get `min-width: 40px`); `scripts/check-layout.js` holds the touch runs (`phone-touch`, `tablet-touch`) to `TOUCH_TARGET = 40` instead of 24 and runs axe there too (a scrollable table needs `tabindex="0" role="region"` with a label, as the Investments tables have).
- **Budget "Only lines with activity"**: `familyloop.budgetActiveOnly` (`BUDGET_ACTIVE_ONLY_KEY`, in `UI_PREF_KEYS` so it is saved with the account); the filter drops lines with `planned <= 0` and nothing spent, and the folded-category bar (`.category-fold-bar`) is drawn from the visible lines.
- **Since you last looked** (Home): `familyloop.homeSeenThrough` (this browser only) holds the day of the last Got it; `homeSinceLastItems()` counts bank rows (`externalId`), unsettled shared expenses and automatic tax tags dated after it.
- **Phone**: `taxReadiness()` in `src/taxSheetLogic.ts` is a port of the web function (`test/tax-readiness-notes-fold.test.mjs` compares the two on the same charges); notes fold uses `famelo-notes-folded` (same id list as `familyloop.notesFolded`, in `uiPrefs.notesFolded`).
- **Fill empty lines from last month**: `planFromLastMonth(state)` (lib/shared-logic.js) returns `[{ lineId, name, category, before, planned }]` for lines planned at $0 (not recurring bills) that had spending last month (`planned` is the spend rounded up to a dollar); the Budget button (`data-budget-fill-from-last`) applies it and offers Undo from `before`.
- **Folded notes and textarea heights**: `autoGrowNoteCheckText(s)` skips a hidden (0px) box instead of pinning its height to 0, `applyNoteFold` re-fits the checklist boxes on unfold, and `.note-check-text` has `min-height: 1.9rem`. Without these an unfolded note showed a 10px strip of each item.
- **Tax pack**: `sendReceiptPack` (server/index.js) adds `receipts/NOT-INCLUDED.txt` (`receiptsNotIncludedText`, server/receipts.js) naming receipt files that were missing or not `ready`.
- **Phone offline saves** (`src/saveRetryLogic.ts`, App.tsx): a save that gets no reply from the server (anything but an `ApiError`) is kept in `pendingStateRef` and retried (5s, 10s, 20s, then every 30s, and on returning to the app); the "No connection" banner shows while it waits; the app does not reload server state over a waiting change. A server reply (including 409) behaves as before. The waiting change lives in memory only: closing the app while offline loses it.
- **Recipe nutrition**: the new-recipe form and the AI-import draft require calories and protein (blank by default; the old 400/20 defaults are gone). `mealsMissingNutrition()` (app.js) / `recipesMissingNutrition()` (phone src/mealsLogic.ts) list planned recipes with neither number; the Meals Nutrition card links them (`data-meal-fix-recipe` opens the Recipes edit form). The phone's `validateRecipe` rejects blank/negative/non-numeric calories or protein.
- **Hidden checklist rows** (Notes): rows past "Show N more", completed items (closed `<details class="note-completed">`) and folded notes are `display:none` when drawn, so they measure 0. They are re-fitted when shown: unfold (`applyNoteFold`), a document-level capture `toggle` listener for `details.note-completed`, and the search handler for `.note-item-overflow`. "Show N more" redraws, so it measures correctly on its own.
- **Fold by clicking the panel**: one delegated click listener (before `enhanceCollapsibleCards` in app.js) presses the real `.collapse-toggle` when the click lands in a card's `.collapse-keep` row (or on a collapsed card itself), or `[data-category-fold]` for a click in a `.category-row`; the note listener (before `applyNoteFold`) opens a folded note from anywhere and folds an open one only from empty `.note-card-head` space. `foldClickIgnored()` skips buttons, links, fields, labels, summaries, `role`/`tabindex` elements and `[data-keep-fold-click]` (put that on any new non-button clickable inside a header), second clicks of a double-click, and a non-empty text selection. Pressing the real button keeps saving/syncing in one place. Phone: the Budget category name and a folded note's title/summary are `Pressable`s; page cards already used their whole header.
