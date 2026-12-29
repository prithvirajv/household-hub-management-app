const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const express = require("express");
const cookieParser = require("cookie-parser");
const nodemailer = require("nodemailer");
let bcrypt;
try {
  bcrypt = require("bcrypt");
} catch (_error) {
  bcrypt = require("bcryptjs");
}
const { Pool } = require("pg");
const { OAuth2Client } = require("google-auth-library");
const { countries } = require("countries-list");
const { defaultState } = require("./default-state");
const { markItem, markRemoved, markField, mergeGuestNotes, guestRevTotal } = require("./guest-notes");
const { registerLinkedAccountRoutes } = require("./linked-accounts");
const { registerPartnerGroupRoutes, forwardHouseholdPartnerRows } = require("./partner-groups");
const { partnersParseAiSuggestions, partnersSanitizeConfig, PARTNER_KINDS } = require("../lib/partners-logic");
const { registerReceiptRoutes, createReceiptStore, receiptsNotIncludedText } = require("./receipts");
const { registerReceiptMailRoutes, createMailboxStore, ingestReceiptEmail } = require("./receipt-mail");
const { pollReceiptMailbox } = require("./receipt-mailbox");
const { RECEIPT_READ_SYSTEM, RECEIPT_IMAGE_TYPES, buildReceiptReadParts, parseReceiptDraft, receiptCheck } = require("../lib/receipt-read");
const { RECEIPT_EMAIL_SYSTEM, buildReceiptEmailParts } = require("../lib/receipt-email");
const { applyTemplate, templateFromState, describeTemplate, sanitizeTemplate } = require("./new-user-template");
const { fetchRecipeCaption } = require("./recipe-caption");
const { uploadGeminiVideo, deleteGeminiFile } = require("./gemini-files");
const { plansForBrowser, plansWithStoredFeeds, registerCanvasRoutes, buildSchoolDigest } = require("./canvas-feeds");
const { buildMonthlyDigest, lastMonthKey, currentMonthKey } = require("./monthly-digest");
const { overspendLines, newOverspend, buildOverspendEmail } = require("./overspend-alerts");
const { newOddCharges, buildOddChargeEmail } = require("./odd-charge-alerts");
const { alertChannels, cleanAlertChannels } = require("./alert-channels");
const { billReminders, buildBillEmail, todayKeyIn } = require("./bill-reminders");
const { expiringDocuments, expiryStage, expiryWhen } = require("../lib/expiry");
const { publicFiles } = require("./public-files");
const { holdingSymbols, applyQuotes } = require("./price-refresh");
const { buildWeeklyDigest } = require("./weekly-digest");
const { RECIPE_IMPORT_SYSTEM, RECIPE_VIDEO_TYPES, RECIPE_VIDEO_MAX_BYTES, buildRecipeImportParts, validateRecipeImportRequest, parseRecipeDraft, RECIPE_COMPARE_SYSTEM, validateRecipeCompareRequest, buildRecipeCompareParts, parseRecipeCompare, createImportLimiter } = require("../lib/recipe-import");
const { HOUSEHOLD_STATE_BODY_LIMIT_BYTES, capHouseholdState, validateJournalPayload, buildDocumentObjectPath, sanitizeFilename, wouldCreateFolderCycle, collectDescendantFolderIds, SMS_CARRIERS, smsGatewayAddress, rollAnnualNotifyAtForward, choreNotifyAt, parseBankStatementPdfText, extractAccountActivityLabel, isValidEmail, parseImageReminderDraft, parseBatchSuggestions, parseHomeBriefing, parseAssistantPlan, pgDumpArgs, planReminderCandidates } = require("../lib/shared-logic");
const pdfParse = require("pdf-parse");
const ExcelJS = require("exceljs");
// archiver@8 is an ESM-only rewrite: require("archiver") returns the module
// namespace object ({Archiver, ZipArchive, TarArchive, JsonArchive}), not a
// callable factory the way archiver@<=7 did - `archiver("zip", opts)` throws
// "archiver is not a function" every time, so this constructs the class
// directly instead.
const { ZipArchive } = require("archiver");
const { backupFilesFromState, currentMonthKey: backupMonthKey } = require("./backup-files");

const ANNUAL_EVENT_TYPES = ["birthday", "anniversary"];
const { createSignedUploadUrl, createSignedDownloadUrl, deleteObject, copyObject, getObjectStream, uploadBuffer, listObjects } = require("./gcs");

const PORT = Number(process.env.PORT || 8080);
const SESSION_COOKIE = "hh_session";
const HOUSEHOLD_COOKIE = "hh_household";
const SESSION_SECRET = process.env.SESSION_SECRET || "local-dev-session-secret-change-me";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://household_hub:household_hub_dev@localhost:15432/household_hub";
const DATABASE_SSL = String(process.env.DATABASE_SSL || "false").toLowerCase() === "true";
const CLOUD_SQL_CONNECTION_NAME = String(process.env.CLOUD_SQL_CONNECTION_NAME || "").trim();
const DB_USER = String(process.env.DB_USER || "").trim();
const DB_PASSWORD = String(process.env.DB_PASSWORD || "");
const DB_NAME = String(process.env.DB_NAME || "").trim();
const MEMORY_DB = String(process.env.MEMORY_DB || "false").toLowerCase() === "true";
const DEMO_EMAIL = "demo@familyloop.net";
const LEGACY_DEMO_EMAIL = "demo@householdhub.app";
// Provisions the first admin account on deploy (see seedAdminUser) and
// keeps that one email reserved from public signup - it's a bootstrap
// identity, not the sole source of admin access. Admin status itself lives
// on the is_admin DB column and is promotable/demotable by any existing
// admin via PATCH /api/admin/users/:id (requireAdmin), self-demotion
// excepted.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "");
const ADMIN_NAME = String(process.env.ADMIN_NAME || "FamilyLoop Administrator").trim();
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || "").trim();
// Browser key, not a true secret - protected by HTTP referrer restriction
// (familyloop.net/famelo.net only) on the Google Cloud side rather than by
// being hidden, since it has to ship in client-side JS to call the Maps
// JavaScript API for address autocomplete.
const GOOGLE_MAPS_API_KEY = String(process.env.GOOGLE_MAPS_API_KEY || "").trim();
// No client secret needed here: the browser's "Sign in with Google" button
// returns a signed ID token directly, which this verifies against Google's
// public keys (fetched automatically by the library) and our client ID.
const googleAuthClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

const SMTP_HOST = String(process.env.SMTP_HOST || "").trim();
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_SECURE = String(process.env.SMTP_SECURE || "false").toLowerCase() === "true";
const SMTP_USER = String(process.env.SMTP_USER || "").trim();
const SMTP_PASS = String(process.env.SMTP_PASS || "");
const EMAIL_FROM = String(process.env.EMAIL_FROM || "FamilyLoop <no_reply@familyloop.net>").trim();
const APP_BASE_URL = String(process.env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
const NOTIFICATION_SECRET = String(process.env.NOTIFICATION_SECRET || "").trim();
const NOTIFICATION_LEASE_MS = Math.max(50, Number(process.env.NOTIFICATION_LEASE_MS || "") || 10 * 60 * 1000);
const NOTIFICATION_MAX_ATTEMPTS = Math.max(1, Number(process.env.NOTIFICATION_MAX_ATTEMPTS || "") || 5);
const EXPO_PUSH_URL = String(process.env.NOTIFICATION_TEST_EXPO_URL || "").trim() || "https://exp.host/--/api/v2/push/send";
const FINNHUB_API_KEY = String(process.env.FINNHUB_API_KEY || "").trim();
const FINNHUB_QUOTE_URL = String(process.env.FINNHUB_QUOTE_URL || "").trim() || "https://finnhub.io/api/v1/quote";
const FX_RATES_URL = String(process.env.FX_RATES_URL || "").trim() || "https://api.exchangerate-api.com/v4/latest/USD";
let fxRatesCache = null;
const FX_RATES_CACHE_MS = 60 * 60 * 1000;
const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || "").trim();
const GEMINI_API_BASE_URL = String(process.env.GEMINI_API_BASE_URL || "").trim() || "https://generativelanguage.googleapis.com";
// gemini-2.5-flash-lite is listed by the Models API but returns 404 "no
// longer available to new users" on generateContent for a freshly created
// key - confirmed against the real API, not assumed. gemini-3.1-flash-lite
// is the cheapest tier that's actually reachable.
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || "").trim() || "gemini-3.1-flash-lite";
// When the main model answers "high demand" (503) or is rate limited, the AI calls ask these next instead of giving up. The 2.5 models this list
// used to hold now answer 404 "no longer available to new users" (seen in the logs on 2026-11-12, when a busy main model left nothing to fall back
// to); the 3.5 and 3.8 names are the replacements the API's own 404 message points to, and answer 503 (exist, busy) when overloaded.
const GEMINI_FALLBACK_MODELS = String(process.env.GEMINI_FALLBACK_MODELS || "gemini-3.8-flash,gemini-3.5-flash-lite").split(",").map((model) => model.trim()).filter((model) => model && model !== GEMINI_MODEL);
const SESSION_IDLE_MS = Math.max(
  1000,
  Number(process.env.SESSION_IDLE_MS || "") || Number(process.env.SESSION_IDLE_MINUTES || 30) * 60 * 1000
);
const TEST_EXPOSE_RESET_TOKEN = process.env.NODE_ENV === "test"
  && MEMORY_DB
  && String(process.env.TEST_EXPOSE_RESET_TOKEN || "false").toLowerCase() === "true";
const TEST_EXPOSE_NOTIFICATIONS = process.env.NODE_ENV === "test"
  && MEMORY_DB
  && String(process.env.TEST_EXPOSE_NOTIFICATIONS || "false").toLowerCase() === "true";
const TEST_FORCE_EMAIL_FAILURE = process.env.NODE_ENV === "test"
  && MEMORY_DB
  && String(process.env.NOTIFICATION_TEST_FORCE_EMAIL_FAILURE || "false").toLowerCase() === "true";
// Lets integration tests exercise the Google sign-in account-creation/linking
// logic by supplying already-"verified" claims directly, instead of a real
// signed Google credential -- avoids making real network calls to Google
// (or mocking a third-party library) just to test our own account logic.
const TEST_BYPASS_GOOGLE_AUTH = process.env.NODE_ENV === "test"
  && MEMORY_DB
  && String(process.env.TEST_BYPASS_GOOGLE_AUTH || "false").toLowerCase() === "true";

const pool = MEMORY_DB
  ? null
  : new Pool(CLOUD_SQL_CONNECTION_NAME
      ? {
          user: DB_USER || "household_hub",
          password: DB_PASSWORD,
          database: DB_NAME || "household_hub",
          host: `/cloudsql/${CLOUD_SQL_CONNECTION_NAME}`
        }
      : {
          connectionString: DATABASE_URL,
          ssl: DATABASE_SSL ? { rejectUnauthorized: false } : false
        });

const memoryDb = {
  users: [],
  households: [],
  memberships: [],
  invitations: [],
  sharedModules: [],
  loginEvents: [],
  passwordResetTokens: [],
  emailVerificationTokens: [],
  notificationJobs: [],
  pushDevices: [],
  privateData: [],
  documentFolders: [],
  documents: [],
  noteShares: [],
  noteUserShares: []
};

const app = express();
app.disable("x-powered-by");
app.use("/api/private-data/journal", express.json({ limit: "10mb" }));
app.use("/api/bank-statement", express.json({ limit: "15mb" }));
app.use("/api/reports", express.json({ limit: "20mb" }));
app.use("/api/calendar/reminder-from-image", express.json({ limit: "10mb" }));
app.use("/api/recipes/import", express.json({ limit: "24mb" }));
app.use("/api/recipes/import-video", express.raw({ type: "video/*", limit: RECIPE_VIDEO_MAX_BYTES }));
app.use("/api/receipts", express.json({ limit: "40mb" }));
app.use("/api/internal/receipt-mail", express.json({ limit: "4mb" })); // a forwarded order email (its text and HTML) from a provider
// The whole household is one PUT; every other route stays at 1 MB.
app.use("/api/state", express.json({ limit: HOUSEHOLD_STATE_BODY_LIMIT_BYTES }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser(SESSION_SECRET));
app.use(publicFiles(path.join(__dirname, ".."), express)); // only the files the app needs; see public-files.js

const mailTransport = SMTP_HOST
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined
    })
  : nodemailer.createTransport({ jsonTransport: true });

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

async function sendTransactionalEmail({ to, subject, text, html, attachments }) {
  try {
    const info = await mailTransport.sendMail({ from: EMAIL_FROM, to, subject, text, html, ...(attachments ? { attachments } : {}) });
    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
    const queued = Boolean(SMTP_HOST) && accepted.some((address) => address.toLowerCase() === to.toLowerCase());
    const delivery = {
      queued,
      preview: !SMTP_HOST,
      messageId: info.messageId || "",
      accepted,
      rejected
    };
    if (!SMTP_HOST) {
      console.log(`[email preview] ${subject} -> ${to}`);
    } else {
      console.log(`[email queued] ${subject} -> ${to}; messageId=${delivery.messageId}; response=${info.response || "accepted"}`);
    }
    return delivery;
  } catch (error) {
    console.error(`Email delivery failed for ${to}:`, error.message);
    return { queued: false, preview: false, accepted: [], rejected: [], error: "Email delivery failed" };
  }
}

// A chore/event can now be assigned to several household members at once;
// every one of them with a known email gets their own reminder. Falls back
// to the household's own email only when there are no assignees at all
// (e.g. data saved before multi-assignee support, not yet migrated by the
// client's ensureAssigneesData()).
function recipientEmails(item, fallbackEmail) {
  const assignees = Array.isArray(item.assignees) ? item.assignees : [];
  // Lowercase before deduping — two assignee records for the same inbox but
  // differing only in case (e.g. from an older entry typed with capitals)
  // would otherwise both survive this Set and each get queued as their own
  // notification_jobs row, producing a duplicate email to the one real inbox.
  const emails = [...new Set(assignees.map((assignee) => String(assignee?.email || "").trim().toLowerCase()).filter(Boolean))];
  if (emails.length) return emails;
  return fallbackEmail ? [fallbackEmail] : [];
}

function notificationCandidates(appState, fallbackEmail) {
  // Reminder emails display "Due <date/time>" using this timezone (captured
  // from whichever browser last rendered the app, see app.js's render()) so
  // the displayed time matches what the household actually typed in, instead
  // of whatever timezone the server container happens to be running in.
  const timeZone = appState?.household?.timeZone || "UTC";
  const candidates = [];
  for (const event of appState?.calendar?.events || []) {
    if (!event.id) continue;
    // Birthdays/anniversaries recur every year, so a stale notifyAt (e.g. from
    // an event nobody has revisited since it was added) needs to keep rolling
    // forward. Rather than recomputing the due date from scratch here — which
    // would re-derive the hour/minute using the server's own ambient timezone
    // (typically UTC on Cloud Run) and silently disagree with whatever the
    // client correctly localized to the user's real timezone — we only
    // advance the client's already-correct instant by whole years.
    if (ANNUAL_EVENT_TYPES.includes(event.type)) {
      if (Number(event.reminderDays || 0) < 0) continue;
      const dueAt = rollAnnualNotifyAtForward(event.notifyAt);
      if (!dueAt) continue;
      for (const email of recipientEmails(event, fallbackEmail)) {
        candidates.push({ sourceType: `calendar-${event.type}`, sourceId: event.id, title: event.title || "Calendar reminder", email, dueAt, timeZone });
      }
      continue;
    }
    if (!event.notifyAt) continue;
    // A plain reminder marked done (by every assignee, or by anyone if
    // unassigned) doesn't need to fire, even if it hasn't reached its
    // scheduled time yet - matches how a fully-completed chore stops
    // generating a due candidate too.
    const reminderAssigneeKeys = (event.assignees || []).map((assignee) => assignee?.key).filter(Boolean);
    const reminderCompletedKeys = Array.isArray(event.completedBy) ? event.completedBy : [];
    const reminderComplete = reminderAssigneeKeys.length
      ? reminderAssigneeKeys.every((key) => reminderCompletedKeys.includes(key))
      : reminderCompletedKeys.length > 0;
    if (reminderComplete) continue;
    for (const email of recipientEmails(event, fallbackEmail)) {
      candidates.push({ sourceType: `calendar-${event.type || "event"}`, sourceId: event.id, title: event.title || "Calendar reminder", email, dueAt: event.notifyAt, timeZone });
    }
  }
  for (const chore of appState?.calendar?.chores || []) {
    if (!chore.id) continue;
    // A recurring chore only has its notifyAt advanced to the next occurrence
    // when a client renders the app and re-saves state (app.js's
    // ensureChoreRecurrenceData). Recomputing it here too means the
    // scheduled worker keeps sending reminders for later occurrences even if
    // nobody opens the app between one occurrence firing and the next one
    // coming due — otherwise notification_jobs just never gets a row for
    // that next due date and it silently never fires.
    const dueAt = choreNotifyAt(chore, new Date(), timeZone) || chore.notifyAt;
    if (!dueAt) continue;
    for (const email of recipientEmails(chore, fallbackEmail)) {
      candidates.push({ sourceType: "calendar-chore", sourceId: chore.id, title: chore.title || "Chore reminder", email, dueAt, timeZone });
    }
  }
  for (const note of appState?.notes?.entries || []) {
    if (!note.reminderAt || !note.id || note.trashed) continue;
    candidates.push({ sourceType: "note", sourceId: note.id, title: note.title || "Note reminder", email: fallbackEmail, dueAt: note.reminderAt, timeZone });
  }
  return candidates.filter((item) => item.email && !Number.isNaN(new Date(item.dueAt).getTime()));
}

// A client autosave calls this on essentially every state change, so it runs
// far more often than the scheduled worker's own claim/send cycle - if it
// deleted every unsent row unconditionally, it could delete a row the worker
// has ALREADY claimed and is mid-send on (claimed_at set, sent_at still
// null). The send would then complete against a row that no longer exists,
// silently losing the "mark sent" step, and the fresh row this function
// reinserts for the same still-due candidate would look unclaimed again -
// producing a genuine duplicate email on the worker's next tick. Only rows
// NOT currently within an active claim lease are safe to delete/refresh here
// (the same eligibility window the worker itself uses to decide a claim has
// gone stale) - anything actively leased is left for the worker to resolve
// normally (mark sent, or naturally reclaim once its lease expires).
async function syncNotificationJobs({ householdId, appState, user }) {
  const candidates = notificationCandidates(appState, user.email);
  if (MEMORY_DB) {
    const now = Date.now();
    memoryDb.notificationJobs = memoryDb.notificationJobs.filter((job) => {
      if (job.household_id !== householdId || job.sent_at || job.source_type === "plan-task") return true;
      return Boolean(job.claimed_at) && new Date(job.claimed_at).getTime() >= now - NOTIFICATION_LEASE_MS;
    });
    for (const item of candidates) {
      // A row surviving the filter above (still within its claim lease) must
      // not get a second row inserted alongside it for the same candidate -
      // the DB path gets this for free from its unique index + ON CONFLICT
      // DO NOTHING; this mirrors that here since the in-memory table has no
      // such constraint to enforce it automatically.
      const alreadyLeased = memoryDb.notificationJobs.some((job) =>
        job.household_id === householdId &&
        job.source_type === item.sourceType &&
        job.source_id === item.sourceId &&
        job.recipient_email.toLowerCase() === item.email.toLowerCase() &&
        job.due_at === item.dueAt
      );
      if (alreadyLeased) continue;
      const recipient = memoryDb.users.find((candidate) => candidate.email.toLowerCase() === item.email.toLowerCase());
      memoryDb.notificationJobs.push({ id: crypto.randomUUID(), household_id: householdId, user_id: recipient?.id || null, source_type: item.sourceType, source_id: item.sourceId, title: item.title, recipient_email: item.email, due_at: item.dueAt, time_zone: item.timeZone, sent_at: null, claimed_at: null, attempts: 0, last_error: null });
    }
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM notification_jobs
       WHERE household_id = $1 AND sent_at IS NULL AND source_type <> 'plan-task'
         AND (claimed_at IS NULL OR claimed_at < now() - ($2 || ' milliseconds')::interval)`,
      [householdId, String(NOTIFICATION_LEASE_MS)]
    );
    for (const item of candidates) {
      await client.query(
        `INSERT INTO notification_jobs (household_id, user_id, source_type, source_id, title, recipient_email, due_at, time_zone)
         VALUES ($1, (SELECT id FROM users WHERE lower(email) = lower($2) LIMIT 1), $3, $4, $5, $2, $6, $7)
         ON CONFLICT (household_id, source_type, source_id, recipient_email, due_at) DO NOTHING`,
        [householdId, item.email, item.sourceType, item.sourceId, item.title, item.dueAt, item.timeZone]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Only ever adds a row for a candidate that has no matching job yet -
// never deletes or touches an existing row. syncNotificationJobs's full
// delete-then-reinsert is right for an actual client save (a deliberate,
// authoritative new snapshot of state), but running that on every scheduled
// worker tick for every household would reset claimed_at/attempts on
// in-flight retries and race the FOR UPDATE SKIP LOCKED claim query. This is
// the gentler, additive-only version used purely to backfill a next-due row
// for a recurring item (see refreshAllHouseholdNotificationJobs) - safe to
// call repeatedly against unchanged state since ON CONFLICT DO NOTHING (and
// its manual equivalent for the in-memory test path) makes it a no-op once
// a matching row already exists, sent or not.
async function addMissingNotificationJobs({ householdId, appState, user }) {
  const candidates = notificationCandidates(appState, user.email);
  if (MEMORY_DB) {
    for (const item of candidates) {
      const exists = memoryDb.notificationJobs.some((job) =>
        job.household_id === householdId &&
        job.source_type === item.sourceType &&
        job.source_id === item.sourceId &&
        job.recipient_email.toLowerCase() === item.email.toLowerCase() &&
        job.due_at === item.dueAt
      );
      if (exists) continue;
      const recipient = memoryDb.users.find((candidate) => candidate.email.toLowerCase() === item.email.toLowerCase());
      memoryDb.notificationJobs.push({ id: crypto.randomUUID(), household_id: householdId, user_id: recipient?.id || null, source_type: item.sourceType, source_id: item.sourceId, title: item.title, recipient_email: item.email, due_at: item.dueAt, time_zone: item.timeZone, sent_at: null, claimed_at: null, attempts: 0, last_error: null });
    }
    return;
  }
  for (const item of candidates) {
    await pool.query(
      `INSERT INTO notification_jobs (household_id, user_id, source_type, source_id, title, recipient_email, due_at, time_zone)
       VALUES ($1, (SELECT id FROM users WHERE lower(email) = lower($2) LIMIT 1), $3, $4, $5, $2, $6, $7)
       ON CONFLICT (household_id, source_type, source_id, recipient_email, due_at) DO NOTHING`,
      [householdId, item.email, item.sourceType, item.sourceId, item.title, item.dueAt, item.timeZone]
    );
  }
}

// The scheduled refresh below runs every 30 minutes for every household, so it must not download whole household states (the ledger is by far
// the largest part, and a database host that bills data transfer, like Neon's free plan, counts every byte). notificationCandidates() reads
// only the time zone, the calendar and the notes that carry a reminder, so the database hands back just those, in the same shape.
const NOTIFICATION_STATE_SQL = `SELECT id, jsonb_build_object(
    'household', jsonb_build_object('timeZone', app_state->'household'->'timeZone'),
    'calendar', app_state->'calendar',
    'notes', jsonb_build_object('entries', COALESCE(jsonb_path_query_array(app_state, '$.notes.entries[*] ? (@.reminderAt != null)'), '[]'::jsonb))
  ) AS app_state
  FROM households`;

// syncNotificationJobs only ever runs from PUT /api/state, so a recurring
// chore's due date only advances when a client actually opens the app and
// re-saves between one occurrence and the next. This backfills any missing
// next-due row for every household from whatever state is already stored,
// so the scheduled notification worker keeps chore reminders flowing even
// when nobody has the app open at all.
async function refreshAllHouseholdNotificationJobs() {
  if (MEMORY_DB) {
    for (const household of memoryDb.households) {
      const ownerId = memoryPrimaryOwnerId(household.id);
      const owner = memoryDb.users.find((candidate) => candidate.id === ownerId);
      if (!owner) continue;
      await addMissingNotificationJobs({ householdId: household.id, appState: household.app_state, user: owner });
    }
    return;
  }
  const client = await pool.connect();
  try {
    const households = await client.query(NOTIFICATION_STATE_SQL);
    for (const household of households.rows) {
      const ownerId = await databasePrimaryOwnerId(client, household.id);
      if (!ownerId) continue;
      const ownerResult = await client.query("SELECT email FROM users WHERE id = $1", [ownerId]);
      const ownerEmail = ownerResult.rows[0]?.email;
      if (!ownerEmail) continue;
      await addMissingNotificationJobs({ householdId: household.id, appState: household.app_state, user: { email: ownerEmail } });
    }
  } finally {
    client.release();
  }
}

// Plan reminders: a task in the user's private Plan can ask for an email (when it starts, 10 minutes / 1 hour / a day before). The Plan is
// private to the user, so these jobs are kept apart from the household's own (a household save never deletes them): a Plan save replaces
// that user's unsent ones, and the 30-minute worker adds the next occurrence of repeating tasks even when nobody opens the app.
async function householdTimeZone(householdId) {
  if (MEMORY_DB) return memoryDb.households.find((item) => item.id === householdId)?.app_state?.household?.timeZone || "UTC";
  const result = await pool.query("SELECT app_state->'household'->>'timeZone' AS tz FROM households WHERE id = $1", [householdId]);
  return result.rows[0]?.tz || "UTC";
}

async function syncPlanReminderJobs({ userId, email, householdId, plans, replace }) {
  if (!userId || !email || !householdId) return;
  const candidates = planReminderCandidates(plans, { email, timeZone: await householdTimeZone(householdId) });
  if (MEMORY_DB) {
    const now = Date.now();
    if (replace) {
      memoryDb.notificationJobs = memoryDb.notificationJobs.filter((job) => {
        if (job.user_id !== userId || job.source_type !== "plan-task" || job.sent_at) return true;
        return Boolean(job.claimed_at) && new Date(job.claimed_at).getTime() >= now - NOTIFICATION_LEASE_MS;
      });
    }
    for (const item of candidates) {
      const exists = memoryDb.notificationJobs.some((job) => job.user_id === userId && job.source_type === item.sourceType && job.source_id === item.sourceId && job.due_at === item.dueAt);
      if (exists) continue;
      memoryDb.notificationJobs.push({ id: crypto.randomUUID(), household_id: householdId, user_id: userId, source_type: item.sourceType, source_id: item.sourceId, title: item.title, recipient_email: item.email, due_at: item.dueAt, time_zone: item.timeZone, sent_at: null, claimed_at: null, attempts: 0, last_error: null });
    }
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (replace) {
      await client.query(
        `DELETE FROM notification_jobs
         WHERE user_id = $1 AND source_type = 'plan-task' AND sent_at IS NULL
           AND (claimed_at IS NULL OR claimed_at < now() - ($2 || ' milliseconds')::interval)`,
        [userId, String(NOTIFICATION_LEASE_MS)]
      );
    }
    for (const item of candidates) {
      await client.query(
        `INSERT INTO notification_jobs (household_id, user_id, source_type, source_id, title, recipient_email, due_at, time_zone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (household_id, source_type, source_id, recipient_email, due_at) DO NOTHING`,
        [householdId, userId, item.sourceType, item.sourceId, item.title, item.email, item.dueAt, item.timeZone]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function refreshAllPlanReminderJobs() {
  if (MEMORY_DB) {
    for (const record of memoryDb.privateData) {
      if (!(record.plans?.tasks || []).some((task) => Number.isFinite(task.remindMinutes))) continue;
      const user = memoryDb.users.find((item) => item.id === record.user_id);
      const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
      if (user && membership) await syncPlanReminderJobs({ userId: user.id, email: user.email, householdId: membership.household_id, plans: record.plans, replace: false });
    }
    return;
  }
  const rows = await pool.query(
    `SELECT p.user_id, p.plans, u.email,
            (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
     FROM user_private_data p JOIN users u ON u.id = p.user_id
     WHERE p.plans @? '$.tasks[*] ? (@.remindMinutes != null)'`
  );
  for (const row of rows.rows) {
    await syncPlanReminderJobs({ userId: row.user_id, email: row.email, householdId: row.household_id, plans: row.plans, replace: false });
  }
}

async function sendExpoPush(tokens, title, heading = "FamilyLoop reminder") {
  if (!tokens.length) return { sentCount: 0, invalidTokens: [] };
  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tokens.map((token) => ({ to: token, title: heading, body: title, sound: "default" })))
    });
    const body = await response.json().catch(() => ({}));
    const tickets = Array.isArray(body.data) ? body.data : [];
    let sentCount = 0;
    const invalidTokens = [];
    tokens.forEach((token, index) => {
      const ticket = tickets[index];
      if (ticket?.status === "ok") sentCount += 1;
      else if (ticket?.details?.error === "DeviceNotRegistered") invalidTokens.push(token);
    });
    return { sentCount, invalidTokens };
  } catch (error) {
    console.error("Expo push send failed:", error.message);
    return { sentCount: 0, invalidTokens: [] };
  }
}

// Push a short message to every phone registered by a member of the household (used by the nightly linked-account job).
async function notifyHouseholdMembers(householdId, message) {
  const userIds = MEMORY_DB
    ? memoryDb.memberships.filter((item) => item.household_id === householdId).map((item) => item.user_id)
    : (await pool.query("SELECT user_id FROM household_memberships WHERE household_id = $1", [householdId])).rows.map((row) => row.user_id);
  if (!userIds.length) return;
  const devices = MEMORY_DB
    ? memoryDb.pushDevices.filter((device) => userIds.includes(device.user_id))
    : (await pool.query("SELECT token FROM push_devices WHERE user_id = ANY($1)", [userIds])).rows;
  const tokens = [...new Set(devices.map((device) => device.token))];
  const { invalidTokens } = await sendExpoPush(tokens, message, "FamilyLoop");
  await prunePushDevices(invalidTokens);
}

// Push a short message to one person's registered phones (the overspend, bill and similar alerts); never throws.
async function pushToUser(userId, message) {
  try {
    const devices = MEMORY_DB
      ? memoryDb.pushDevices.filter((device) => device.user_id === userId)
      : (await pool.query("SELECT token FROM push_devices WHERE user_id = $1", [userId])).rows;
    const tokens = [...new Set(devices.map((device) => device.token))];
    if (!tokens.length) return;
    const { invalidTokens } = await sendExpoPush(tokens, message, "FamilyLoop");
    await prunePushDevices(invalidTokens);
  } catch (error) {
    console.error("Push to one person failed:", error.message);
  }
}

// Sends one alert the way the person chose in Profile > Notifications (an email, a phone notification, or both; both by default). Returns false when the email
// was wanted and failed, so the caller tries again next run; a phone-only alert counts as delivered once the push is handed over.
async function deliverAlert(person, flag, { subject, text, push }) {
  const channels = alertChannels(person.plans, flag);
  if (channels.email) {
    const result = await sendTransactionalEmail({ to: person.email, subject, text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>` });
    if (result?.error) return false;
  }
  if (channels.phone) await pushToUser(person.userId, push || subject);
  return true;
}

// Everyone who turned a Profile switch on (`plans.<flag> = true`), with their private plans and where they live.
async function peopleWithPlanFlag(flag) {
  if (MEMORY_DB) {
    return memoryDb.privateData.filter((record) => record.plans?.[flag] === true).map((record) => {
      const user = memoryDb.users.find((item) => item.id === record.user_id);
      const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
      return user ? { userId: user.id, email: user.email, name: user.name || "", householdId: membership?.household_id, plans: record.plans } : null;
    }).filter(Boolean);
  }
  const rows = await pool.query(
    `SELECT p.user_id, p.plans, u.email, u.name,
            (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
     FROM user_private_data p JOIN users u ON u.id = p.user_id
     WHERE p.plans->>$1 = 'true'`, [flag]
  );
  return rows.rows.map((row) => ({ userId: row.user_id, email: row.email, name: row.name || "", householdId: row.household_id, plans: row.plans }));
}

async function prunePushDevices(tokens) {
  if (!tokens.length) return;
  if (MEMORY_DB) {
    memoryDb.pushDevices = memoryDb.pushDevices.filter((device) => !tokens.includes(device.token));
    return;
  }
  await pool.query("DELETE FROM push_devices WHERE token = ANY($1)", [tokens]);
}

// Formats an absolute UTC instant in the household's own timezone (captured
// from the browser, see app.js's render()) so the displayed due time matches
// what was actually typed in, rather than the server container's timezone.
function formatDueLabel(dueAt, timeZone, dateStyle) {
  try {
    return new Date(dueAt).toLocaleString("en-US", { dateStyle, timeStyle: "short", timeZone: timeZone || "UTC" });
  } catch (_error) {
    return new Date(dueAt).toLocaleString("en-US", { dateStyle, timeStyle: "short", timeZone: "UTC" });
  }
}

function sendReminderEmail({ email, title, dueAt, timeZone }) {
  if (TEST_FORCE_EMAIL_FAILURE) {
    return Promise.resolve({ queued: false, preview: false, accepted: [], rejected: [], error: "Forced test failure" });
  }
  const dueLabel = formatDueLabel(dueAt, timeZone, "medium");
  return sendTransactionalEmail({
    to: email,
    subject: `Reminder: ${title}`,
    text: `FamilyLoop reminder: ${title}, due ${dueLabel}. Open ${APP_BASE_URL} for details.`,
    html: `<h2>FamilyLoop reminder</h2><p>${escapeHtml(title)}</p><p>Due ${escapeHtml(dueLabel)}</p><p><a href="${escapeHtml(APP_BASE_URL)}">Open FamilyLoop</a></p>`
  });
}

function sendReminderSms({ phone, carrier, title, dueAt, timeZone }) {
  const gatewayAddress = smsGatewayAddress(phone, carrier);
  if (!gatewayAddress) return Promise.resolve({ skipped: true });
  if (TEST_FORCE_EMAIL_FAILURE) {
    return Promise.resolve({ queued: false, preview: false, accepted: [], rejected: [], error: "Forced test failure" });
  }
  const dueLabel = formatDueLabel(dueAt, timeZone, "short");
  const body = `FamilyLoop: ${title} - due ${dueLabel}`;
  return sendTransactionalEmail({ to: gatewayAddress, subject: "", text: body, html: body });
}

function claimDueNotificationJobsMemory(limit) {
  const now = Date.now();
  const eligible = memoryDb.notificationJobs.filter((job) => {
    if (job.sent_at) return false;
    if (new Date(job.due_at).getTime() > now) return false;
    if (!job.claimed_at) return true;
    return new Date(job.claimed_at).getTime() < now - NOTIFICATION_LEASE_MS;
  });
  eligible.sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime());
  const claimed = eligible.slice(0, limit);
  const claimedAtIso = new Date(now).toISOString();
  claimed.forEach((job) => {
    job.claimed_at = claimedAtIso;
    job.attempts = Number(job.attempts || 0) + 1;
  });
  return claimed;
}

async function claimDueNotificationJobsDb(limit) {
  const result = await pool.query(
    `UPDATE notification_jobs
     SET claimed_at = now(), attempts = attempts + 1
     WHERE id = ANY(
       SELECT id FROM notification_jobs
       WHERE due_at <= now() AND sent_at IS NULL
         AND (claimed_at IS NULL OR claimed_at < now() - ($1 || ' milliseconds')::interval)
       ORDER BY due_at ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, household_id, user_id, source_type, source_id, title, recipient_email, due_at, time_zone, attempts`,
    [String(NOTIFICATION_LEASE_MS), limit]
  );
  return result.rows;
}

async function markNotificationJobSent(jobId) {
  if (MEMORY_DB) {
    const job = memoryDb.notificationJobs.find((item) => item.id === jobId);
    if (job) job.sent_at = new Date().toISOString();
    return;
  }
  await pool.query("UPDATE notification_jobs SET sent_at = now() WHERE id = $1", [jobId]);
}

async function markNotificationJobGivenUp(jobId, errorMessage) {
  if (MEMORY_DB) {
    const job = memoryDb.notificationJobs.find((item) => item.id === jobId);
    if (job) {
      job.sent_at = new Date().toISOString();
      job.last_error = errorMessage;
    }
    return;
  }
  await pool.query("UPDATE notification_jobs SET sent_at = now(), last_error = $2 WHERE id = $1", [jobId, errorMessage]);
}

async function recordNotificationJobError(jobId, errorMessage) {
  if (MEMORY_DB) {
    const job = memoryDb.notificationJobs.find((item) => item.id === jobId);
    if (job) job.last_error = errorMessage;
    return;
  }
  await pool.query("UPDATE notification_jobs SET last_error = $2 WHERE id = $1", [jobId, errorMessage]);
}

function timingSafeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireNotificationSecret(req, res, next) {
  if (!NOTIFICATION_SECRET) return res.status(503).json({ error: "Notification worker is not configured" });
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !timingSafeEqualStrings(token, NOTIFICATION_SECRET)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

function sendWelcomeEmail({ email, name, householdName }) {
  const safeName = escapeHtml(name);
  const safeHousehold = escapeHtml(householdName);
  return sendTransactionalEmail({
    to: email,
    subject: "Welcome to FamilyLoop",
    text: `Hi ${name}, your FamilyLoop login has been created for ${householdName}. Open ${APP_BASE_URL} to get started.`,
    html: `<h2>Welcome to FamilyLoop</h2><p>Hi ${safeName},</p><p>Your login has been created for <strong>${safeHousehold}</strong>.</p><p><a href="${escapeHtml(APP_BASE_URL)}">Open FamilyLoop</a> to get started.</p>`
  });
}

function sendPasswordResetEmail({ email, name, token }) {
  const resetUrl = `${APP_BASE_URL}/index.html?resetToken=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
  return sendTransactionalEmail({
    to: email,
    subject: "Reset your FamilyLoop password",
    text: `Hi ${name}, use this one-time link within 30 minutes to reset your FamilyLoop password: ${resetUrl}`,
    html: `<h2>Reset your FamilyLoop password</h2><p>Hi ${escapeHtml(name)},</p><p>This one-time link expires in 30 minutes.</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`
  });
}

function sendVerificationEmail({ email, name, token }) {
  const verifyUrl = `${APP_BASE_URL}/index.html?verifyToken=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
  return sendTransactionalEmail({
    to: email,
    subject: "Verify your FamilyLoop email",
    text: `Hi ${name}, confirm this is your email address by opening this link within 24 hours: ${verifyUrl}`,
    html: `<h2>Verify your email</h2><p>Hi ${escapeHtml(name)},</p><p>Confirm this is your email address. This link expires in 24 hours.</p><p><a href="${escapeHtml(verifyUrl)}">Verify email</a></p>`
  });
}

function sendHouseholdInvitesEmail({ email, name, inviterName, invites }) {
  const blocks = invites.map(({ householdName, inviteCode, role, scopes }) => {
    const scopeText = scopes.length ? scopes.join(", ") : "household workspace";
    const acceptUrl = `${APP_BASE_URL}/index.html?inviteCode=${encodeURIComponent(inviteCode)}&email=${encodeURIComponent(email)}`;
    return {
      householdName,
      text: `${householdName} as ${role}. Invite code: ${inviteCode}. Shared areas: ${scopeText}. Accept: ${acceptUrl}`,
      html: `<p><strong>${escapeHtml(householdName)}</strong> as ${escapeHtml(role)}.<br>Invite code: <strong>${escapeHtml(inviteCode)}</strong><br>Shared areas: ${escapeHtml(scopeText)}<br><a href="${escapeHtml(acceptUrl)}">Accept invitation</a></p>`
    };
  });
  const subject = invites.length > 1
    ? `${inviterName} shared ${invites.length} households with you`
    : `${inviterName} shared ${invites[0].householdName} with you`;
  return sendTransactionalEmail({
    to: email,
    subject,
    text: `Hi ${name}, ${inviterName} invited you to FamilyLoop:\n\n${blocks.map((block) => block.text).join("\n\n")}\n\nEach household needs its own invite code accepted separately.`,
    html: `<h2>You have been invited to FamilyLoop</h2><p>Hi ${escapeHtml(name)},</p><p><strong>${escapeHtml(inviterName)}</strong> invited you to:</p>${blocks.map((block) => block.html).join("")}${invites.length > 1 ? "<p>Each household needs its own invite code accepted separately.</p>" : ""}`
  });
}

function sendHouseholdAccessRevokedEmail({ email, name, ownerName, householdName }) {
  return sendTransactionalEmail({
    to: email,
    subject: `Your access to ${householdName} was removed`,
    text: `Hi ${name}, ${ownerName} removed your access to ${householdName} in FamilyLoop. Contact the household owner if you believe this was a mistake.`,
    html: `<h2>Household access removed</h2><p>Hi ${escapeHtml(name)},</p><p><strong>${escapeHtml(ownerName)}</strong> removed your access to <strong>${escapeHtml(householdName)}</strong> in FamilyLoop.</p><p>Contact the household owner if you believe this was a mistake.</p>`
  });
}

// A generic top-of-funnel invite, not a household-join invite (no invite
// code, no accept URL tied to a specific household/email pair) - sent the
// first time a friend is added to an IOU/split. Deliberately no dollar
// amount or reason: the recipient hasn't opted into FamilyLoop yet, so this
// stays a plain "someone you know uses FamilyLoop" touch, not a disclosure
// of financial specifics.
function sendFriendInviteEmail({ email, name, inviterName }) {
  const safeName = escapeHtml(name || "there");
  const safeInviter = escapeHtml(inviterName || "A friend");
  return sendTransactionalEmail({
    to: email,
    subject: `${inviterName || "A friend"} added you on FamilyLoop`,
    text: `Hi ${name || "there"}, ${inviterName || "a friend"} added you on FamilyLoop to split a shared expense. FamilyLoop helps households track budgets, bills, and shared costs with friends and family. Join at ${APP_BASE_URL}.`,
    html: `<h2>You were added on FamilyLoop</h2><p>Hi ${safeName},</p><p><strong>${safeInviter}</strong> added you on FamilyLoop to split a shared expense.</p><p>FamilyLoop helps households track budgets, bills, and shared costs with friends and family.</p><p><a href="${escapeHtml(APP_BASE_URL)}">Join FamilyLoop</a></p>`
  });
}

// Shares a note's content by email to any address, member or not - the
// note itself lives client-side (state.notes.entries), so like the friend
// invite above, there's nothing to look up here, just a mail send of
// whatever content the client sent. checklist is a plain [{text, done}]
// array (already flattened/ordered by the client) so the email body can
// render checked/unchecked items without re-implementing bucketChecklistItems.
function sendNoteShareEmail({ to, title, body, checklist, senderName, message, linkUrl }) {
  const safeTitle = escapeHtml(title || "Untitled note");
  const safeSender = escapeHtml(senderName || "Someone");
  const safeBody = escapeHtml(body || "");
  const items = Array.isArray(checklist) ? checklist : [];
  const textChecklist = items.map((item) => `${item.done ? "[x]" : "[ ]"} ${item.text}`).join("\n");
  const htmlChecklist = items.length
    ? `<ul>${items.map((item) => `<li style="${item.done ? "text-decoration:line-through;color:#8a8a8a;" : ""}">${escapeHtml(item.text)}</li>`).join("")}</ul>`
    : "";
  const safeMessage = String(message || "").trim();
  // linkUrl (when present) points at the same live shared-note page the
  // in-app "Copy link" button hands out - included here too so a recipient
  // who only ever sees the email still gets a way to view/check off items/
  // add items without an account, not just a frozen copy of the content.
  return sendTransactionalEmail({
    to,
    subject: `${senderName || "Someone"} shared a note with you: ${title || "Untitled note"}`,
    text: [
      `${senderName || "Someone"} shared a note with you on FamilyLoop.`,
      safeMessage ? `\n${safeMessage}\n` : "",
      `\n${title || "Untitled note"}\n`,
      body || "",
      textChecklist ? `\n${textChecklist}` : "",
      linkUrl ? `\n\nOpen, edit, and check off items: ${linkUrl}` : ""
    ].join(""),
    html: `<h2>${safeSender} shared a note with you</h2>${safeMessage ? `<p>${escapeHtml(safeMessage)}</p>` : ""}<h3>${safeTitle}</h3>${safeBody ? `<p>${safeBody.replaceAll("\n", "<br>")}</p>` : ""}${htmlChecklist}${linkUrl ? `<p><a href="${escapeHtmlAttr(linkUrl)}">Open the note to view, edit, and check off items</a></p>` : ""}<p style="color:#8a8a8a;font-size:0.85em;">Sent from FamilyLoop - no account needed to read this email.</p>`
  });
}

// Notifies an existing FamilyLoop account holder that a note was shared
// directly with their login (as opposed to sendNoteShareEmail above, which
// is a point-in-time copy sent to any address, account or not). No content
// or link in the email itself - the note only exists behind a session, so
// the email just points them at signing in and opening Notes -> Shared
// with me, same as any other "something changed, come look" notification.
function sendNoteUserShareEmail({ to, title, senderName }) {
  const safeTitle = escapeHtml(title || "Untitled note");
  const safeSender = escapeHtml(senderName || "Someone");
  return sendTransactionalEmail({
    to,
    subject: `${senderName || "Someone"} shared a note with you: ${title || "Untitled note"}`,
    text: `${senderName || "Someone"} shared a note with you on FamilyLoop: "${title || "Untitled note"}".\n\nSign in to FamilyLoop and open Notes -> Shared with me to view and edit it: ${APP_BASE_URL}`,
    html: `<h2>${safeSender} shared a note with you</h2><p><strong>${safeTitle}</strong></p><p>Sign in to FamilyLoop and open <strong>Notes &rarr; Shared with me</strong> to view and edit it.</p><p><a href="${escapeHtmlAttr(APP_BASE_URL)}">Open FamilyLoop</a></p>`
  });
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function sharedModulesFromState(appState) {
  return {
    notes: cloneJson(appState?.notes || {}),
    meals: cloneJson(appState?.meals || {}),
    calendar: cloneJson(appState?.calendar || { events: [], chores: [] }),
    // Decisions are family discussions, not tied to any one household's
    // budget/currency — they should read the same regardless of which of the
    // owner's households is currently selected.
    decisions: cloneJson(appState?.decisions || [])
  };
}

function applySharedModules(appState, sharedModules) {
  const merged = cloneJson(appState || {});
  if (sharedModules?.notes) merged.notes = cloneJson(sharedModules.notes);
  if (sharedModules?.meals) merged.meals = cloneJson(sharedModules.meals);
  if (sharedModules?.calendar) merged.calendar = cloneJson(sharedModules.calendar);
  if (sharedModules?.decisions) merged.decisions = cloneJson(sharedModules.decisions);
  return merged;
}

function defaultPrivateData() {
  return { journal: { entries: [] }, plans: { tasks: [] } };
}

function memoryPrimaryOwnerId(householdId) {
  return memoryDb.memberships.find((item) => item.household_id === householdId && item.role === "owner")?.user_id
    || memoryDb.memberships.find((item) => item.household_id === householdId)?.user_id;
}

async function databasePrimaryOwnerId(client, householdId) {
  const result = await client.query(
    `SELECT user_id FROM household_memberships
     WHERE household_id = $1
     ORDER BY (role = 'owner') DESC, created_at ASC
     LIMIT 1`,
    [householdId]
  );
  return result.rows[0]?.user_id;
}

function publicUser(row) {
  return row ? { id: row.id, email: row.email, name: row.name, isAdmin: Boolean(row.is_admin), phone: row.phone || "", carrier: row.carrier || "", emailVerified: Boolean(row.email_verified_at), accessLevel: row.access_level || "edit" } : null;
}

function normalizePhoneAndCarrier(rawPhone, rawCarrier) {
  const phone = String(rawPhone || "").replace(/\D/g, "");
  const carrier = String(rawCarrier || "").trim().toLowerCase();
  if (!phone && !carrier) return { phone: "", carrier: "" };
  if (carrier && !SMS_CARRIERS.some((item) => item.value === carrier)) {
    throw Object.assign(new Error("Choose a valid mobile carrier"), { statusCode: 400 });
  }
  return { phone, carrier };
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    signed: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production"
  };
}

function sessionPayload(userId, now = Date.now()) {
  return Buffer.from(JSON.stringify({ userId, lastSeenAt: now }), "utf8").toString("base64url");
}

function readSessionPayload(req) {
  const raw = req.signedCookies[SESSION_COOKIE];
  if (!raw) return null;
  try {
    const payload = JSON.parse(Buffer.from(String(raw), "base64url").toString("utf8"));
    const lastSeenAt = Number(payload.lastSeenAt);
    if (!payload.userId || !Number.isFinite(lastSeenAt)) return null;
    if (Date.now() - lastSeenAt > SESSION_IDLE_MS) return null;
    return { userId: String(payload.userId), lastSeenAt };
  } catch (_error) {
    return null;
  }
}

function signSession(res, userId) {
  res.cookie(SESSION_COOKIE, sessionPayload(userId), sessionCookieOptions());
}

function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  res.clearCookie(HOUSEHOLD_COOKIE);
}

function refreshSession(res, userId) {
  signSession(res, userId);
}

function selectHousehold(res, householdId) {
  res.cookie(HOUSEHOLD_COOKIE, householdId, {
    httpOnly: true,
    signed: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 14
  });
}

async function migrate() {
  if (MEMORY_DB) return;
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(schema);
  await pool.query(
    "UPDATE users SET email = $1 WHERE email = $2 AND NOT EXISTS (SELECT 1 FROM users WHERE email = $1)",
    [DEMO_EMAIL, LEGACY_DEMO_EMAIL]
  );
  await pool.query(
    "UPDATE households SET app_state = replace(app_state::text, $1, $2)::jsonb WHERE app_state::text LIKE $3",
    [LEGACY_DEMO_EMAIL, DEMO_EMAIL, `%${LEGACY_DEMO_EMAIL}%`]
  );
  // Seeds the deployment-configured admin, but - unlike the old blanket
  // `is_admin = (email = $1)`, which force-reset EVERY user's flag to match
  // only this one email on every single boot - never touches any other
  // user's is_admin. Admin status is now a persistent per-user fact
  // (promoted/demoted via PATCH /api/admin/users/:id by an existing admin),
  // not something resynced from one env var on every deploy.
  if (ADMIN_EMAIL) {
    await pool.query("UPDATE users SET is_admin = true WHERE email = $1", [ADMIN_EMAIL]);
  } else {
    await pool.query("UPDATE users SET is_admin = false WHERE email = $1", [DEMO_EMAIL]);
  }
  // Demo/admin accounts are internally provisioned, not signed up through the
  // public form, and any account authenticated via Google already had its
  // email verified by Google at sign-in time -- none of these should be left
  // showing an "unverified" nag on the Profile page.
  await pool.query(
    "UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE email = ANY($1) OR google_id IS NOT NULL",
    [[DEMO_EMAIL, LEGACY_DEMO_EMAIL, ADMIN_EMAIL].filter(Boolean)]
  );
}

function makeInviteCode() {
  return `HUB-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

// Issues a fresh email-verification token for `user` (invalidating any prior
// unused one) and emails it. Called right after signup, and from the
// "resend verification" endpoint -- both cases just need "make sure exactly
// one live token exists and the owner has a fresh link in their inbox".
async function issueEmailVerification(user) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (MEMORY_DB) {
    memoryDb.emailVerificationTokens.forEach((item) => {
      if (item.user_id === user.id && !item.used_at) item.used_at = new Date().toISOString();
    });
    memoryDb.emailVerificationTokens.push({
      id: crypto.randomUUID(),
      user_id: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt.toISOString(),
      used_at: null,
      created_at: new Date().toISOString()
    });
  } else {
    await pool.query("UPDATE email_verification_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
    await pool.query(
      "INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
      [user.id, tokenHash, expiresAt]
    );
  }
  await sendVerificationEmail({ email: user.email, name: user.name, token });
  return token;
}

function countryCatalog() {
  return Object.entries(countries)
    .map(([code, country]) => ({
      code,
      name: country.name,
      currency: country.currency.find((value) => /^[A-Z]{3}$/.test(value)) || "USD"
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function countryDetails(code) {
  const normalized = String(code || "").toUpperCase();
  const country = countries[normalized];
  if (!country) return null;
  return {
    code: normalized,
    name: country.name,
    currency: country.currency.find((value) => /^[A-Z]{3}$/.test(value)) || "USD"
  };
}

// The budget a new household starts with (saved by the owner on the Admin page; null = the built-in starter budget). Loaded at boot, replaced on save.
let newUserTemplate = null;
async function loadNewUserTemplate() {
  if (MEMORY_DB) return;
  const result = await pool.query("SELECT template FROM app_templates WHERE key = 'new-user-budget'");
  newUserTemplate = result.rows[0]?.template ? sanitizeTemplate(result.rows[0].template) : null;
}

function householdState(name, country = "US", currency = "USD", seededDemo = false) {
  const state = JSON.parse(JSON.stringify(defaultState));
  state.household.name = name;
  state.household.country = country;
  state.household.currency = currency;
  state.household.inviteCode = makeInviteCode();
  if (!seededDemo) {
    const now = new Date();
    state.household.members = [];
    state.household.activity = [];
    state.budget.month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    state.budget.income = 0;
    state.budget.categories = [];
    state.budget.setupStarted = false;
    state.budgetHistory = [];
    state.transactions = [];
    state.paychecks = [];
    state.calendar = { events: [], chores: [] };
    state.notes = {
      initialized: true,
      activeView: "notes",
      activeLabel: "",
      labels: [],
      entries: []
    };
    state.decisions = [];
    state.ious = [];
    state.meals.selectedWeekByMonth = { [state.budget.month]: 1 };
    state.meals.plannedWeek = [];
    state.meals.recipes = [];
    state.meals.savedWeeks = [];
    state.goals = {
      sinkingFunds: [],
      debts: [],
      debtNetWorthLinked: true,
      netWorth: { assets: [], liabilities: [] }
    };
    state.accounts = [];
    state.transfers = [];
    // Never an empty app: the owner's saved budget (or the built-in starter one), the built-in recipes, and starter notes, chores and savings goals.
    applyTemplate(state, newUserTemplate, { currency });
  } else if (country === "IN") {
    state.budget.income = 320000;
    state.paychecks = [
      { date: "2026-05-03", name: "Monthly salary", amount: 320000, assignedLineIds: ["rent", "power-water", "groceries"] }
    ];
    state.budget.categories.forEach((category) => {
      category.lines.forEach((line) => {
        line.planned = Math.round(Number(line.planned || 0) * 40);
      });
    });
    state.transactions = [];
    state.goals.netWorth.assets = [
      { id: "india-bank", name: "India bank account", value: 450000 },
      { name: "India property", value: 8500000 },
      { name: "EPF", value: 1200000 }
    ];
    state.goals.netWorth.liabilities = [
      { id: "india-home-loan", name: "India home loan", value: 3200000 }
    ];
    state.goals.debts = [
      { name: "India home loan", balance: 3200000, rate: 8.5, minimum: 32000 }
    ];
    state.accounts = [
      { id: "india-bank-account", name: "India bank account", type: "checking", openingBalance: 450000, netWorthAssetId: "india-bank", netWorthLiabilityId: "", createdAt: "2026-05-01" }
    ];
    state.transfers = [];
  }
  return state;
}

function duplicateCurrencyMessage(currency) {
  return `You already belong to a household using ${currency}`;
}

function memoryUserHasCurrency(userId, currency, excludeHouseholdId = "") {
  return memoryDb.memberships
    .filter((membership) => membership.user_id === userId && membership.household_id !== excludeHouseholdId)
    .some((membership) => {
      const household = memoryDb.households.find((item) => item.id === membership.household_id);
      return (household?.app_state?.household?.currency || "USD") === currency;
    });
}

async function databaseUserHasCurrency(client, userId, currency, excludeHouseholdId = "") {
  const result = await client.query(
    `SELECT 1
     FROM household_memberships hm
     JOIN households h ON h.id = hm.household_id
     WHERE hm.user_id = $1
       AND COALESCE(h.app_state->'household'->>'currency', 'USD') = $2
       AND ($3 = '' OR h.id::text <> $3)
     LIMIT 1`,
    [userId, currency, excludeHouseholdId]
  );
  return result.rowCount > 0;
}

async function createHouseholdForUser(client, userId, name, state = defaultState) {
  const inviteCode = makeInviteCode();
  state.household.inviteCode = inviteCode;
  const household = await client.query(
    "INSERT INTO households (name, invite_code, app_state) VALUES ($1, $2, $3) RETURNING *",
    [name, inviteCode, state]
  );
  await client.query(
    "INSERT INTO household_memberships (user_id, household_id, role) VALUES ($1, $2, 'owner')",
    [userId, household.rows[0].id]
  );
  await client.query(
    "UPDATE users SET default_household_id = COALESCE(default_household_id, $2) WHERE id = $1",
    [userId, household.rows[0].id]
  );
  return household.rows[0];
}

async function seedDemoUser() {
  if (MEMORY_DB) {
    const existingUser = memoryDb.users.find((user) => user.email === DEMO_EMAIL);
    if (existingUser) {
      existingUser.is_admin = false;
      existingUser.email_verified_at ||= new Date().toISOString();
      return;
    }
    const user = {
      id: crypto.randomUUID(),
      email: DEMO_EMAIL,
      name: "Demo User",
      password_hash: await bcrypt.hash("budget123", 12),
      is_admin: false,
      login_count: 0,
      last_login_at: null,
      disabled_at: null,
      email_verified_at: new Date().toISOString(),
      created_at: new Date().toISOString()
    };
    const usState = householdState("US Household", "US", "USD", true);
    const household = {
      id: crypto.randomUUID(),
      name: "US Household",
      invite_code: usState.household.inviteCode,
      app_state: usState,
      created_at: new Date().toISOString()
    };
    const indiaState = householdState("India Household", "IN", "INR", true);
    const indiaHousehold = {
      id: crypto.randomUUID(),
      name: "India Household",
      invite_code: indiaState.household.inviteCode,
      app_state: indiaState,
      created_at: new Date().toISOString()
    };
    memoryDb.users.push(user);
    memoryDb.households.push(household, indiaHousehold);
    memoryDb.memberships.push({ user_id: user.id, household_id: household.id, role: "owner" });
    memoryDb.memberships.push({ user_id: user.id, household_id: indiaHousehold.id, role: "owner" });
    user.default_household_id = household.id;
    return;
  }

  const existing = await pool.query("SELECT id FROM users WHERE email = $1", [DEMO_EMAIL]);
  if (existing.rowCount > 0) {
    const userId = existing.rows[0].id;
    const memberships = await pool.query(
      `SELECT h.id, h.name,
              COALESCE(h.app_state->'household'->>'country', 'US') AS country,
              COALESCE(h.app_state->'household'->>'currency', 'USD') AS currency
       FROM households h
       JOIN household_memberships hm ON hm.household_id = h.id
       WHERE hm.user_id = $1`,
      [userId]
    );
    const names = new Set(memberships.rows.map((row) => row.name));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const household of memberships.rows.filter((row) => row.name === "US Household")) {
        if (household.country !== "US" || household.currency !== "USD") {
          await client.query(
            `UPDATE households
             SET app_state = $1
             WHERE id = $2`,
            [householdState("US Household", "US", "USD", true), household.id]
          );
        }
      }
      if (!names.has("US Household")) {
        const existingHousehold = memberships.rows.find((row) => row.name !== "India Household");
        if (existingHousehold) {
          await client.query(
            `UPDATE households
             SET name = 'US Household',
                 app_state = $1
             WHERE id = $2`,
            [householdState("US Household", "US", "USD", true), existingHousehold.id]
          );
        } else {
          await createHouseholdForUser(client, userId, "US Household", householdState("US Household", "US", "USD", true));
        }
      }
      if (!names.has("India Household")) {
        await createHouseholdForUser(client, userId, "India Household", householdState("India Household", "IN", "INR", true));
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hash = await bcrypt.hash("budget123", 12);
    const user = await client.query(
      "INSERT INTO users (email, password_hash, name, is_admin) VALUES ($1, $2, $3, false) RETURNING id",
      [DEMO_EMAIL, hash, "Demo User"]
    );
    await createHouseholdForUser(client, user.rows[0].id, "US Household", householdState("US Household", "US", "USD", true));
    await createHouseholdForUser(client, user.rows[0].id, "India Household", householdState("India Household", "IN", "INR", true));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function seedAdminUser() {
  if (!ADMIN_EMAIL || ADMIN_PASSWORD.length < 12) {
    console.warn("Private admin provisioning skipped: set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters");
    return;
  }

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  if (MEMORY_DB) {
    let user = memoryDb.users.find((item) => item.email === ADMIN_EMAIL);
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        email: ADMIN_EMAIL,
        name: ADMIN_NAME,
        password_hash: passwordHash,
        is_admin: true,
        login_count: 0,
        last_login_at: null,
        disabled_at: null,
        email_verified_at: new Date().toISOString(),
        created_at: new Date().toISOString()
      };
      const state = householdState("Administrator Household", "US", "USD");
      const household = {
        id: crypto.randomUUID(),
        name: "Administrator Household",
        invite_code: state.household.inviteCode,
        app_state: state,
        created_at: new Date().toISOString()
      };
      memoryDb.users.push(user);
      memoryDb.households.push(household);
      memoryDb.memberships.push({ user_id: user.id, household_id: household.id, role: "owner" });
    }
    user.is_admin = true;
    user.disabled_at = null;
    user.email_verified_at ||= new Date().toISOString();
    user.default_household_id ||= memoryDb.memberships.find((item) => item.user_id === user.id)?.household_id;
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let user = await client.query(
      `INSERT INTO users (email, password_hash, name, is_admin)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (email)
       DO UPDATE SET is_admin = true,
                     disabled_at = NULL,
                     email_verified_at = COALESCE(users.email_verified_at, now())
       RETURNING id`,
      [ADMIN_EMAIL, passwordHash, ADMIN_NAME]
    );
    const membership = await client.query(
      "SELECT 1 FROM household_memberships WHERE user_id = $1 LIMIT 1",
      [user.rows[0].id]
    );
    if (membership.rowCount === 0) {
      await createHouseholdForUser(
        client,
        user.rows[0].id,
        "Administrator Household",
        householdState("Administrator Household", "US", "USD")
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function getSession(req) {
  const activeSession = readSessionPayload(req);
  const userId = activeSession?.userId;
  const selectedHouseholdId = req.signedCookies[HOUSEHOLD_COOKIE];
  if (!userId) return null;
  if (MEMORY_DB) {
    const user = memoryDb.users.find((item) => item.id === userId);
    const memberships = memoryDb.memberships.filter((item) => item.user_id === userId);
    const membership = memberships.find((item) => item.household_id === selectedHouseholdId)
      || memberships.find((item) => item.household_id === user?.default_household_id)
      || memberships[0];
    const household = memoryDb.households.find((item) => item.id === membership?.household_id);
    if (!user || !household) return null;
    return { ...user, household_id: household.id, household_name: household.name, access_level: membership?.access_level || "edit" };
  }

  const result = await pool.query(
    `SELECT u.id, u.email, u.name, u.is_admin, u.disabled_at, u.default_household_id, u.email_verified_at,
            h.id AS household_id, h.name AS household_name, hm.access_level
     FROM users u
     JOIN household_memberships hm ON hm.user_id = u.id
     JOIN households h ON h.id = hm.household_id
     WHERE u.id = $1
     ORDER BY (h.id::text = $2) DESC, (h.id = u.default_household_id) DESC, hm.created_at ASC
     LIMIT 1`,
    [userId, selectedHouseholdId || ""]
  );
  return result.rows[0] || null;
}

async function requireAdmin(req, res, next) {
  try {
    const session = await getSession(req);
    if (!session) {
      clearSession(res);
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!session.is_admin) return res.status(403).json({ error: "Admin access required" });
    refreshSession(res, session.id);
    req.sessionUser = session;
    return next();
  } catch (error) {
    return next(error);
  }
}

function adminUserRow(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: Boolean(user.is_admin),
    disabled: Boolean(user.disabled_at),
    loginCount: Number(user.login_count || 0),
    lastLoginAt: user.last_login_at || null,
    createdAt: user.created_at || null
  };
}

async function recordLogin(userId) {
  const now = new Date().toISOString();
  if (MEMORY_DB) {
    const user = memoryDb.users.find((item) => item.id === userId);
    if (user) {
      user.login_count = Number(user.login_count || 0) + 1;
      user.last_login_at = now;
      memoryDb.loginEvents.push({ id: crypto.randomUUID(), user_id: userId, created_at: now });
    }
    return;
  }

  await pool.query("UPDATE users SET login_count = login_count + 1, last_login_at = now() WHERE id = $1", [userId]);
  await pool.query("INSERT INTO login_events (user_id) VALUES ($1)", [userId]);
}

function monthKey(value) {
  const date = value ? new Date(value) : new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabelFromKey(value) {
  const [year, month] = value.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function recentMonthKeys(count = 12) {
  const now = new Date();
  return Array.from({ length: count }, (_item, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (count - 1 - index), 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

async function requireSession(req, res, next) {
  try {
    const session = await getSession(req);
    if (!session) {
      clearSession(res);
      return res.status(401).json({ error: "Authentication required" });
    }
    refreshSession(res, session.id);
    req.sessionUser = session;
    return next();
  } catch (error) {
    return next(error);
  }
}

// Chained after requireSession on every route that actually mutates
// household data. A "view only" member (household_memberships.access_level)
// can still read everything - this only blocks the write, so a viewer isn't
// silently locked out of pages, just their attempts to change something.
function requireEditAccess(req, res, next) {
  if (req.sessionUser?.access_level === "view") {
    return res.status(403).json({ error: "You have view-only access to this household" });
  }
  next();
}

app.get("/healthz", (_req, res) => {
  res.type("text/plain").send("ok");
});

app.get("/readyz", async (_req, res) => {
  try {
    if (!MEMORY_DB) await pool.query("SELECT 1");
    res.type("text/plain").send("ready");
  } catch (_error) {
    res.status(503).type("text/plain").send("not ready");
  }
});

app.get("/api/countries", (_req, res) => {
  res.json(countryCatalog());
});

// The client sends a short plain-text summary it already assembled from its
// own state (today's completed chores, notes, calendar items) - the server
// never reconstructs household data itself, it's just a thin proxy that adds
// the API key and forwards to Gemini. Capped well under what a legitimate
// daily-activity summary would ever reach, so a client bug can't run up an
// unbounded bill on this endpoint.
const JOURNAL_REFLECTION_MAX_CONTEXT_CHARS = 4000;

app.post("/api/journal/reflection", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI reflections are not configured for this deployment" });
    const context = String(req.body?.context || "").trim();
    if (!context) return res.status(400).json({ error: "Nothing to reflect on yet - do something today first" });
    if (context.length > JOURNAL_REFLECTION_MAX_CONTEXT_CHARS) return res.status(400).json({ error: "That summary is too long" });

    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: context }] }],
        systemInstruction: { parts: [{ text: "You are a gentle, warm journaling companion for a household app. Given a short factual summary of what someone did today, write one or two short encouraging sentences reflecting on it - specific to what's listed, never generic. Warm but not saccharine, no exclamation-point overload, no emoji. Only reference facts given to you; never invent details." }] },
        generationConfig: { maxOutputTokens: 150 }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The reflection service is unavailable right now" });
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) return res.status(502).json({ error: "The reflection service returned nothing usable" });
    res.json({ message: text });
  } catch (error) {
    next(error);
  }
});

// The home screen's AI briefing. Like the journal reflection above, the client sends the plain-text facts it already assembled from its
// own state (spending vs budget, what is due, what is coming up) and the server only adds the API key and forwards them; the reply is a
// short structured summary, trimmed by parseHomeBriefing. Capped so a client bug cannot run up an unbounded bill.
const HOME_BRIEFING_MAX_CONTEXT_CHARS = 6000;

app.post("/api/home/briefing", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "The AI briefing is not configured for this deployment" });
    const context = String(req.body?.context || "").trim();
    if (!context) return res.status(400).json({ error: "Nothing to summarize yet" });
    if (context.length > HOME_BRIEFING_MAX_CONTEXT_CHARS) return res.status(400).json({ error: "That summary is too long" });
    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: context }] }],
        systemInstruction: { parts: [{ text: "You are the assistant on the home screen of a family household app (budget, calendar, chores, notes). Given today's facts, reply with ONLY a JSON object - no markdown: {\"headline\": one sentence sizing up today for this household, \"points\": an array of 2 to 5 short bullet strings with the most useful things to know (spending against the budget and its pace, things that need attention today, what is coming up this week, anything waiting for review). When the facts include a \"Bank sync:\" section, one of the points MUST be about it: say plainly whether last night's sync finished for each connection, name anything missing (a connection that needs signing in, an account whose data is behind, months that were not imported and need a statement import, rows waiting or needing a category), and give a useful FYI such as how many transactions were added. Never say a sync completed unless the facts say so, and if everything is fine say that in one short sentence. \"tip\": one practical suggestion that follows from the facts}. Use ONLY the facts given: never invent numbers, dates, names or events, quote amounts exactly as given, and say nothing about data that was not provided. Warm, plain and brief; no emoji." }] },
        generationConfig: { maxOutputTokens: 1500, responseMimeType: "application/json" }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The briefing service is unavailable right now" });
    const briefing = parseHomeBriefing(body.candidates?.[0]?.content?.parts?.[0]?.text || "");
    if (!briefing) return res.status(502).json({ error: "The briefing service returned nothing usable" });
    res.json({ briefing });
  } catch (error) {
    next(error);
  }
});

// "Ask FamilyLoop": the household types a request and the AI only plans - it answers with a short list of actions from a fixed set, each
// naming real objects by the ids the client sent. parseAssistantPlan keeps only whole, known actions whose ids are in that context; the client
// then re-checks them against the live data, writes the confirmation text itself and applies nothing until the household confirms. Capped so a
// client bug cannot run up an unbounded bill.
const ASSISTANT_MAX_REQUEST_CHARS = 500;
const ASSISTANT_MAX_CONTEXT_CHARS = 20000;
const ASSISTANT_MAX_FACTS_CHARS = 12000;
const ASSISTANT_SYSTEM_PROMPT = [
  "You plan changes for a family household finance app. The user asks for a change in plain words. Reply with ONLY a JSON object, no markdown:",
  '{"say":"one short sentence in plain words about what you understood","clarify":"a question if the request is ambiguous or you cannot tell which account/group is meant, else empty","actions":[...]}',
  "Each action is one of (use ONLY ids that appear in the context, never invent one):",
  '{"type":"close_account","accountId":"...","closedAt":"YYYY-MM-DD optional"} - a bank/cash/card account was closed.',
  '{"type":"merge_holdings_group","fromGroupId":"...","intoGroupId":"..."} - a brokerage/investment account (a holdings group) was closed or moved: its holdings go into another existing group.',
  '{"type":"rename_account","accountId":"...","name":"..."}',
  '{"type":"rename_holdings_group","groupId":"...","name":"..."}',
  '{"type":"set_payee_category","payee":"...","lineId":"..."} - always file a payee under one budget Subcategory.',
  'QUESTIONS: if the user asks a question instead of asking for a change (summarize, how much, what is my net worth, where am I over budget), put the reply in "answer": short plain text, bullet lines starting with "- " are fine, 12 lines at most, with the amounts exactly as written in the FACTS. Use ONLY the FACTS; never estimate or invent a number; if the FACTS do not contain what was asked, say that. Return no actions for a question. If the user quotes a figure that differs from the FACTS, state what the FACTS say and say you cannot see where their figure came from - never guess a reason or invent names or categories.',
  "Rules: never delete anything; never touch individual transactions; if the request needs something not listed, return no actions and say so in \"say\". If two groups or accounts could match the name, ask in \"clarify\" and return no actions. Match names loosely (case, spacing) against the context names."
].join("\n");

app.post("/api/assistant/plan", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "The assistant is not configured for this deployment" });
    const request = String(req.body?.request || "").trim();
    if (!request) return res.status(400).json({ error: "Tell me what to change" });
    if (request.length > ASSISTANT_MAX_REQUEST_CHARS) return res.status(400).json({ error: "That request is too long - keep it to a sentence or two" });
    const context = req.body?.context;
    if (!context || typeof context !== "object" || JSON.stringify(context).length > ASSISTANT_MAX_CONTEXT_CHARS) return res.status(400).json({ error: "The household summary was missing or too large" });
    const facts = String(req.body?.facts || "").trim();
    if (facts.length > ASSISTANT_MAX_FACTS_CHARS) return res.status(400).json({ error: "The household summary was too large" });
    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `Context (ids you may use):\n${JSON.stringify(context)}${facts ? `\n\nFACTS (the household's own numbers - answer questions only from these):\n${facts}` : ""}\n\nRequest: ${request}` }] }],
        systemInstruction: { parts: [{ text: ASSISTANT_SYSTEM_PROMPT }] },
        generationConfig: { maxOutputTokens: 1500, responseMimeType: "application/json" }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The assistant is unavailable right now" });
    const plan = parseAssistantPlan(body.candidates?.[0]?.content?.parts?.[0]?.text || "", context);
    if (!plan) return res.status(502).json({ error: "The assistant returned nothing usable - try rewording the request" });
    res.json(plan);
  } catch (error) {
    next(error);
  }
});

// AI fallback for suggestSubcategoryFromHistory (lib/shared-logic.js): only
// worth calling for a payee history has never seen before - the client is
// expected to try the free, instant, local history match first and only
// reach this endpoint when that comes up empty, so this is a deliberately
// user/row-triggered action (a button click), never fired automatically
// across a whole import - a 200-row statement import would mean 200 paid
// API calls if it were. The model is asked to answer with the bare
// subcategory id and nothing else (not JSON) to keep parsing trivial and
// avoid the model wrapping its answer in markdown/prose; the returned id is
// still validated against the exact list this request sent before ever
// being trusted, since a model can hallucinate an id that was never offered.
const SUBCATEGORY_SUGGEST_MAX_PAYEE_CHARS = 200;
const SUBCATEGORY_SUGGEST_MAX_LINES = 300;

app.post("/api/transactions/suggest-subcategory", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI suggestions are not configured for this deployment" });
    const payee = String(req.body?.payee || "").trim();
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!payee) return res.status(400).json({ error: "No payee to categorize" });
    if (payee.length > SUBCATEGORY_SUGGEST_MAX_PAYEE_CHARS) return res.status(400).json({ error: "Payee text is too long" });
    if (!lines.length) return res.status(400).json({ error: "No subcategories to choose from yet - add a budget category first" });
    if (lines.length > SUBCATEGORY_SUGGEST_MAX_LINES) return res.status(400).json({ error: "Too many subcategories to suggest from" });
    const validIds = new Set(lines.map((line) => String(line?.id || "")).filter(Boolean));
    const optionsText = lines.map((line) => `${line.id}: ${line.label}`).join("\n");
    const learnedText = learnedExamplesText(cleanLearnedExamples(req.body?.examples, [...validIds], [])).join("\n");

    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `Payee: ${payee}\n\nOptions:\n${optionsText}${learnedText ? `\n\n${learnedText}` : ""}` }] }],
        systemInstruction: { parts: [{ text: "You are categorizing a household bank transaction for a budgeting app. Given a payee name and a list of budget subcategory options (each line is \"id: Category - Name\"), reply with ONLY the exact id of the single best-matching option - nothing else, no explanation, no punctuation, no quotes. If nothing listed is a reasonable, confident match, reply with exactly: none" }] },
        generationConfig: { maxOutputTokens: 20 }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The AI suggestion service is unavailable right now" });
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    res.json({ lineId: text && validIds.has(text) ? text : null });
  } catch (error) {
    next(error);
  }
});

// Batch version of suggest-subcategory + suggest-account for a whole statement import: one model call per chunk of rows instead of
// one per row (a 200-row statement would otherwise be 200 paid calls). Same trust rules as the single-row endpoints - the reply is
// validated against the exact row/line/account ids this request sent (parseBatchSuggestions) - and the client still decides what
// is safe to post (autoAcceptDecision); this endpoint only ever suggests.
const BATCH_SUGGEST_MAX_ROWS = 60;
const BATCH_SUGGEST_MAX_LINES = 300;
const BATCH_SUGGEST_MAX_ACCOUNTS = 100;
const BATCH_SUGGEST_MAX_PAYEE_CHARS = 200;

// One batched Gemini call that categorizes cleaned rows (see the endpoint below for the validation that produces them). Shared by the
// endpoint and the overnight bank sync; every id in the answer is checked against what was offered. Throws with statusCode 502 when the
// AI service fails and 503 when it is not configured.
// What the household has already decided (payee -> Subcategory id [account id]), sent by the client from its own rules and ledger and
// validated here against the ids the request offers. The model is told to follow it, so every correction the household makes is learned.
function cleanLearnedExamples(examples, lineIds, accountIds) {
  const lines = new Set(lineIds);
  const accounts = new Set(accountIds);
  return (Array.isArray(examples) ? examples : []).slice(0, 80).map((example) => ({
    payee: String(example?.payee || "").trim().replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").slice(0, 60),
    lineId: String(example?.lineId || ""),
    accountId: String(example?.accountId || "")
  })).filter((example) => example.payee && lines.has(example.lineId)).map((example) => ({ ...example, accountId: accounts.has(example.accountId) ? example.accountId : "" })).slice(0, 60);
}

function learnedExamplesText(examples) {
  return examples.length
    ? ["Decisions this household has already made (payee | subcategory id | account id). Follow them for the same payee or a very similar one - they override your own guess:", ...examples.map((example) => `${example.payee} | ${example.lineId} | ${example.accountId || "-"}`), ""]
    : [];
}

// One JSON-answering Gemini call with the same busy-model handling as geminiBatchSuggest (next model in the list, one more pass after a pause).
// Any mix of parts (text, inline photos, a YouTube link) with the same fallback models as the text-only helper; timeoutMs bounds one attempt (a video read is slow).
// `rounds` is how many times the whole model list is tried when they answer busy (default one, with one extra try of the first model after a
// pause); a long video read is worth waiting out a demand spike for, so the recipe import asks for more.
const GEMINI_RETRY_PAUSE_MS = Math.max(0, Number(process.env.GEMINI_RETRY_PAUSE_MS) || 3000);
async function geminiGenerate({ parts, system, maxOutputTokens = 6000, timeoutMs = 0, rounds = 1, temperature }) {
  if (!GEMINI_API_KEY) { const failure = new Error("AI suggestions are not configured for this deployment"); failure.statusCode = 503; throw failure; }
  const request = (model) => fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
    method: "POST",
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts }], systemInstruction: { parts: [{ text: system }] }, generationConfig: { maxOutputTokens, responseMimeType: "application/json", ...(temperature === undefined ? {} : { temperature }) } })
  });
  const models = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS];
  let response;
  let body;
  const attempts = models.length * Math.max(1, rounds) + 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const model = models[attempt % models.length];
    response = await request(model);
    body = await response.json().catch(() => ({}));
    if (response.ok || ![404, 429, 500, 502, 503, 504].includes(response.status)) break;
    console.warn(`Gemini ${model} attempt ${attempt + 1} failed: HTTP ${response.status} ${String(body?.error?.message || "").slice(0, 200)}`);
    if ((attempt + 1) % models.length === 0 && attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, GEMINI_RETRY_PAUSE_MS));
  }
  if (!response.ok) { const failure = new Error(body?.error?.message || "The AI suggestion service is unavailable right now"); failure.statusCode = 502; throw failure; }
  return body.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

async function geminiGenerateText({ prompt, system, maxOutputTokens = 6000 }) {
  return geminiGenerate({ parts: [{ text: prompt }], system, maxOutputTokens });
}

async function geminiBatchSuggest({ cleanRows, lines, accounts, knownTags, examples = [] }) {
  if (!GEMINI_API_KEY) { const failure = new Error("AI suggestions are not configured for this deployment"); failure.statusCode = 503; throw failure; }
  const lineIds = lines.map((line) => String(line?.id || "")).filter(Boolean);
  const accountIds = accounts.map((account) => String(account?.id || "")).filter(Boolean);
  const prompt = [
    "Budget subcategory options (id: label):",
    ...lines.map((line) => `${line.id}: ${line.label}`),
    "",
    accountIds.length ? "Account options (id: label):" : "No account options - leave accountId null.",
    ...accounts.map((account) => `${account.id}: ${account.label}`),
    "",
    knownTags.length ? `Tags already in use (reuse one when it fits): ${knownTags.join(", ")}` : "No tags are in use yet.",
    "",
    ...learnedExamplesText(cleanLearnedExamples(examples, lineIds, accountIds)),
    "Transactions (id | payee | amount | date). Positive amounts are purchases, negative are refunds or deposits:",
    ...cleanRows.map((row) => `${row.id} | ${row.payee} | ${row.amount} | ${row.date}`)
  ].join("\n");

  const request = (model) => fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      systemInstruction: { parts: [{ text: "You are categorizing household bank transactions for a budgeting app. For each transaction choose the single best budget subcategory id and, when account options exist, the account it most likely belongs to. Reply with ONLY a JSON array - no markdown, no explanation - with one object per transaction: {\"id\": the transaction id, \"lineId\": exact subcategory id or null, \"accountId\": exact account id or null, \"confidence\": \"high\" or \"low\", \"tags\": array of at most 2 short lowercase tags (1-2 words, e.g. \"subscription\", \"florida trip\", \"reimbursable\") that help find this transaction later, preferring tags already in use, or [] when none clearly apply}. Use \"high\" only when the payee clearly belongs to that subcategory; use null and \"low\" when unsure. Never invent ids." }] },
      generationConfig: { maxOutputTokens: 8000, responseMimeType: "application/json" }
    })
  });
  // A busy or rate-limited AI model (429, 5xx - "high demand" 503s are common and last minutes) is not waited on: the same request goes to the
  // next model in the list, then once more round the list after a pause, before the rows are given up on. Every failed attempt is logged with
  // its reason so a persistent failure can be told apart from a busy moment. A model that does not exist (404) is skipped like a busy one.
  const models = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS];
  let response;
  let body;
  for (let attempt = 0; attempt < models.length + 1; attempt += 1) {
    const model = models[attempt % models.length];
    response = await request(model);
    body = await response.json().catch(() => ({}));
    if (response.ok || ![404, 429, 500, 502, 503, 504].includes(response.status)) break;
    console.warn(`Gemini batch suggest ${model} attempt ${attempt + 1} failed: HTTP ${response.status} ${String(body?.error?.message || "").slice(0, 200)}`);
    if (attempt + 1 === models.length) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  if (!response.ok) { const failure = new Error(body?.error?.message || "The AI suggestion service is unavailable right now"); failure.statusCode = 502; console.warn(`Gemini batch suggest gave up: HTTP ${response.status} ${String(body?.error?.message || "").slice(0, 200)}`); throw failure; }
  const text = body.candidates?.[0]?.content?.parts?.[0]?.text || "";
  return parseBatchSuggestions(text, cleanRows.map((row) => row.id), lineIds, accountIds);
}

app.post("/api/transactions/suggest-batch", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI suggestions are not configured for this deployment" });
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const accounts = Array.isArray(req.body?.accounts) ? req.body.accounts : [];
    // Tags the household already uses, so the model reuses them instead of inventing near-duplicates.
    const knownTags = (Array.isArray(req.body?.tags) ? req.body.tags : []).map((tag) => String(tag || "").trim().slice(0, 40)).filter(Boolean).slice(0, 60);
    if (!rows.length) return res.status(400).json({ error: "No transactions to categorize" });
    if (rows.length > BATCH_SUGGEST_MAX_ROWS) return res.status(400).json({ error: `At most ${BATCH_SUGGEST_MAX_ROWS} transactions per request` });
    if (!lines.length) return res.status(400).json({ error: "No subcategories to choose from yet - add a budget category first" });
    if (lines.length > BATCH_SUGGEST_MAX_LINES) return res.status(400).json({ error: "Too many subcategories to suggest from" });
    if (accounts.length > BATCH_SUGGEST_MAX_ACCOUNTS) return res.status(400).json({ error: "Too many accounts to suggest from" });
    const cleanRows = rows.map((row) => ({ id: String(row?.id || ""), payee: String(row?.payee || "").trim().slice(0, BATCH_SUGGEST_MAX_PAYEE_CHARS), amount: Number(row?.amount) || 0, date: String(row?.date || "").slice(0, 10) })).filter((row) => row.id && row.payee);
    if (!cleanRows.length) return res.status(400).json({ error: "No transactions to categorize" });
    let results;
    try {
      results = await geminiBatchSuggest({ cleanRows, lines, accounts, knownTags, examples: req.body?.examples });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      throw error;
    }
    res.json({ results });
  } catch (error) {
    next(error);
  }
});

// One AI pass over rows of the shared account: what each is (rent, loan, HOA, repair, a partner's contribution, personal...), for which property and partner.
// Shared by the Partners page button and the overnight sync; the reply is checked against the exact ids offered, and callers act only on "high".
async function partnersAiSuggest({ rows, properties, partners, examples, customKinds = [] }) {
  const text = (value, max) => String(value == null ? "" : value).replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  examples = (Array.isArray(examples) ? examples : []).slice(0, 60)
    .map((item) => ({ payee: text(item?.payee, 60), kind: text(item?.kind, 20), propertyId: text(item?.propertyId, 60), partnerId: text(item?.partnerId, 60) }))
    .filter((item) => item.payee && (PARTNER_KINDS.some((kind) => kind.id === item.kind) || customKinds.some((kind) => kind.id === item.kind)));
  const kindIds = [...PARTNER_KINDS.map((kind) => kind.id), ...customKinds.map((kind) => kind.id)];
  const prompt = [
    "Kinds (id: meaning):",
    "rent: rent received from a tenant (money in)",
    "contribution: money one of the partners sent into the account (money in; set partnerId to that partner)",
    "loan: a mortgage or loan payment (money out)",
    "hoa: homeowners association dues or fees (money out)",
    "repair: repairs, maintenance, contractors (money out)",
    "expense: any other cost of running a property (money out)",
    "interest: interest the account earned",
    "personal: nothing to do with the properties (one partner's personal money passing through, unrelated transfers)",
    "other_income: income other than rent (late fees, a deposit the owners kept)",
    "tax: property tax; insurance: insurance premiums; utilities: water, power, gas, internet; management: property management or agent fees",
    "withdrawal: money paid out of the account to one of the partners (set partnerId to that partner)",
    "deposit_in: a security deposit or advance rent received from a tenant, to be returned at the end of the lease (money in, NOT income; set propertyId); deposit_out: a deposit returned to a tenant (money out); deposit_kept: part of a deposit the owners keep (no money moves)",
    ...customKinds.map((kind) => `${kind.id}: ${kind.label} (${kind.group === "income" ? "income" : "a cost"} the group defined)`),
    "",
    "Properties (id: name):", ...properties.map((item) => `${item.id}: ${item.name}`), "",
    "Partners (id: name):", ...partners.map((item) => `${item.id}: ${item.name}`), "",
    examples.length ? "Decisions already made for this account (payee | kind | property id | partner id). Follow them for the same or a very similar payee:" : "",
    ...examples.map((item) => `${item.payee} | ${item.kind} | ${item.propertyId} | ${item.partnerId}`), "",
    "Rows (id | payee | money in (+) or out (-) | date):", ...rows.map((row) => `${row.id} | ${row.payee} | ${row.money} | ${row.date}`)
  ].join("\n");
  const system = "You sort the rows of a shared rental-property bank account for the partners who own the properties together. For each row return the single best kind, the property id when it clearly belongs to one property, and the partner id when it is a partner's contribution. Reply with only a JSON array of {\"id\": string, \"kind\": string, \"propertyId\": string or null, \"partnerId\": string or null, \"confidence\": \"high\" or \"low\"}. Use only the ids offered. Say \"high\" only when the payee text makes it clear (a partner's name on a Zelle that sends money in, the lender's name, the HOA's name, a tenant already seen); otherwise \"low\". Never invent a person or property.";

  const answer = await geminiGenerateText({ prompt, system, maxOutputTokens: 6000 });
  return partnersParseAiSuggestions(answer, rows.map((row) => row.id), properties.map((item) => item.id), partners.map((item) => item.id), kindIds);
}

// Partners page: suggests what each unmatched row of the shared account is (rent, loan, HOA, repair, a partner's contribution, personal...), for which
// property and partner. Same trust rules as the categorizing endpoint: the reply is checked against the exact ids this request offered, only
// confident answers are acted on by the client, and the client records them as per-row choices that can be reset.
const PARTNERS_SUGGEST_MAX_ROWS = 60;
app.post("/api/partners/suggest", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI suggestions are not configured for this deployment" });
    const text = (value, max) => String(value == null ? "" : value).replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    const rows = (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, PARTNERS_SUGGEST_MAX_ROWS)
      .map((row) => ({ id: text(row?.id, 60), payee: text(row?.payee, 200), money: Number(row?.money) || 0, date: text(row?.date, 10) })).filter((row) => row.id && row.payee);
    const properties = (Array.isArray(req.body?.properties) ? req.body.properties : []).slice(0, 60).map((item) => ({ id: text(item?.id, 60), name: text(item?.name, 80) })).filter((item) => item.id && item.name);
    const partners = (Array.isArray(req.body?.partners) ? req.body.partners : []).slice(0, 60).map((item) => ({ id: text(item?.id, 60), name: text(item?.name, 80) })).filter((item) => item.id && item.name);
    if (!rows.length) return res.status(400).json({ error: "No transactions to assign" });
    if (!properties.length || !partners.length) return res.status(400).json({ error: "Set up the properties and partners first" });
    const customKinds = partnersSanitizeConfig({ customKinds: req.body?.customKinds }).customKinds;
    const results = await partnersAiSuggest({ rows, properties, partners, examples: req.body?.examples, customKinds });
    res.json({ results });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

// AI fallback for suggestAccountFromHistory (lib/shared-logic.js) - same
// pattern and same reasoning as /api/transactions/suggest-subcategory above:
// history-first on the client, this only fires on an explicit per-row button
// click, and the model's answer is validated against the exact account id
// list the request sent before ever being trusted.
const ACCOUNT_SUGGEST_MAX_PAYEE_CHARS = 200;
const ACCOUNT_SUGGEST_MAX_ACCOUNTS = 100;

app.post("/api/transactions/suggest-account", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI suggestions are not configured for this deployment" });
    const payee = String(req.body?.payee || "").trim();
    const accounts = Array.isArray(req.body?.accounts) ? req.body.accounts : [];
    if (!payee) return res.status(400).json({ error: "No payee to link" });
    if (payee.length > ACCOUNT_SUGGEST_MAX_PAYEE_CHARS) return res.status(400).json({ error: "Payee text is too long" });
    if (!accounts.length) return res.status(400).json({ error: "No accounts to choose from yet - add a Wealth account first" });
    if (accounts.length > ACCOUNT_SUGGEST_MAX_ACCOUNTS) return res.status(400).json({ error: "Too many accounts to suggest from" });
    const validIds = new Set(accounts.map((account) => String(account?.id || "")).filter(Boolean));
    const optionsText = accounts.map((account) => `${account.id}: ${account.label}`).join("\n");
    // Payees this household has already linked to an account (payee | account id), so the answer follows what it decided before.
    const linked = (Array.isArray(req.body?.examples) ? req.body.examples : []).slice(0, 80).map((example) => ({ payee: String(example?.payee || "").trim().replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").slice(0, 60), accountId: String(example?.accountId || "") })).filter((example) => example.payee && validIds.has(example.accountId)).slice(0, 60);
    const learnedText = linked.length ? `Accounts this household already linked payees to (payee | account id) - follow them for the same or a very similar payee:\n${linked.map((example) => `${example.payee} | ${example.accountId}`).join("\n")}` : "";

    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `Payee: ${payee}\n\nOptions:\n${optionsText}${learnedText ? `\n\n${learnedText}` : ""}` }] }],
        systemInstruction: { parts: [{ text: "You are linking a household bank transaction to the account it belongs to, for a budgeting app. Given a payee name and a list of account options (each line is \"id: Account name (type)\"), reply with ONLY the exact id of the single best-matching option - nothing else, no explanation, no punctuation, no quotes. If nothing listed is a reasonable, confident match, reply with exactly: none" }] },
        generationConfig: { maxOutputTokens: 20 }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The AI suggestion service is unavailable right now" });
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    res.json({ accountId: text && validIds.has(text) ? text : null });
  } catch (error) {
    next(error);
  }
});

// Lets a photo of an invitation, appointment card, flyer, etc. become a
// Calendar reminder: the image never touches storage, it's sent inline to
// the vision model and the extracted draft is handed back for the user to
// review/edit before it's added client-side (mirrors the calendar .ics/.csv
// import preview - AI output is always a draft, never auto-committed).
const REMINDER_IMAGE_ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const REMINDER_IMAGE_MAX_BASE64_CHARS = 8 * 1024 * 1024; // ~6MB of actual image bytes

app.post("/api/calendar/reminder-from-image", requireSession, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI photo reading is not configured for this deployment" });
    const mimeType = String(req.body?.mimeType || "").trim().toLowerCase();
    const imageBase64 = String(req.body?.imageBase64 || "").trim();
    if (!REMINDER_IMAGE_ALLOWED_TYPES.has(mimeType)) return res.status(400).json({ error: "Unsupported image type - use a JPEG, PNG, WEBP, or HEIC photo" });
    if (!imageBase64) return res.status(400).json({ error: "No image provided" });
    if (imageBase64.length > REMINDER_IMAGE_MAX_BASE64_CHARS) return res.status(400).json({ error: "That photo is too large - try a smaller image" });

    const today = new Date().toISOString().slice(0, 10);
    const response = await fetch(`${GEMINI_API_BASE_URL}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [
            { inlineData: { mimeType, data: imageBase64 } },
            { text: `Today's date is ${today}. Read this photo (an invitation, appointment card, flyer, screenshot, or similar) and extract a single calendar reminder from it.` }
          ]
        }],
        systemInstruction: {
          parts: [{
            text: "You are extracting a single reminder/event from a photo for a household calendar app. Reply with ONLY a JSON object - no markdown fences, no explanation - with exactly these keys: \"title\" (short event name), \"date\" (YYYY-MM-DD, resolved against today's date if the photo only shows a relative or partial date; empty string if genuinely undeterminable), \"time\" (24-hour HH:MM; empty string if no time is shown), \"location\" (empty string if none). Never invent a date, time, or location that isn't actually supported by the image."
          }]
        },
        generationConfig: { maxOutputTokens: 300 }
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body?.error?.message || "The AI photo reading service is unavailable right now" });
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text || "";
    res.json(parseImageReminderDraft(text));
  } catch (error) {
    next(error);
  }
});

// A public video link (YouTube, Instagram, Facebook, TikTok...), the caption posted with it and/or screenshots of an ingredient list become a DRAFT
// recipe (name, ingredients, steps, tips) handed back for the person to review and edit; nothing is saved here and the photos are never stored.
// Only YouTube can be watched by the AI; for the other sites the caption is read from the post's public page when the site shows it, or pasted by
// the person when it does not. Same pattern as the Calendar photo import, plus a per-person hourly limit because reading a video costs far more
// than reading a photo (the AI key is shared by every household).
const recipeImportLimiter = createImportLimiter({ max: 10, windowMs: 60 * 60 * 1000 });
const recipeCaptionLimiter = createImportLimiter({ max: 60, windowMs: 60 * 60 * 1000 });
// Tests never reach the real sites: the page reader is off in test mode unless it is pointed at a local stand-in.
const RECIPE_CAPTION_TEST_BASE = process.env.NODE_ENV === "test" ? String(process.env.RECIPE_CAPTION_TEST_BASE || "") : "";
// A video file the person picked (a saved or screen-recorded reel, which is how Instagram, Facebook and TikTok videos get in) is handed to Gemini's
// file service and remembered here for one hour under an id only that person can use in the import call. Nothing is stored on this server.
const recipeVideoUploads = new Map(); // id -> { userId, name, uri, mimeType, at }
const recipeVideoLimiter = createImportLimiter({ max: 10, windowMs: 60 * 60 * 1000 });
const takeRecipeVideoUpload = (id, userId) => {
  const upload = recipeVideoUploads.get(id);
  if (!upload || upload.userId !== userId || Date.now() - upload.at > 60 * 60 * 1000) return null;
  return upload;
};
app.post("/api/recipes/import-video", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI recipe reading is not configured for this deployment" });
    const mimeType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!RECIPE_VIDEO_TYPES.has(mimeType)) return res.status(400).json({ error: "Unsupported video type - use an MP4, MOV or WEBM file" });
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!bytes.length) return res.status(400).json({ error: "That video file was empty" });
    if (!recipeVideoLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have sent several videos in the last hour - try again a little later" });
    for (const [id, upload] of recipeVideoUploads) if (Date.now() - upload.at > 60 * 60 * 1000) recipeVideoUploads.delete(id);
    const file = await uploadGeminiVideo({ baseUrl: GEMINI_API_BASE_URL, apiKey: GEMINI_API_KEY, bytes, mimeType, pollMs: Number(process.env.GEMINI_FILE_POLL_MS) || 1500 });
    const id = crypto.randomBytes(18).toString("base64url");
    recipeVideoUploads.set(id, { userId: req.sessionUser.id, ...file, at: Date.now() });
    res.json({ videoUploadId: id });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") return res.status(504).json({ error: "Sending that video took too long. Try a shorter one." });
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});
app.post("/api/recipes/import", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI recipe reading is not configured for this deployment" });
    const request = validateRecipeImportRequest(req.body);
    if (request.error) return res.status(400).json({ error: request.error });
    if (!recipeCaptionLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have read several recipes in the last hour - try again a little later" });
    // The caption on the post's page (if the site shows it) plus anything the person pasted.
    let written = { title: "", caption: "" };
    if (request.link && (process.env.NODE_ENV !== "test" || RECIPE_CAPTION_TEST_BASE)) {
      written = await fetchRecipeCaption(request.link, RECIPE_CAPTION_TEST_BASE ? { rewrite: (url) => `${RECIPE_CAPTION_TEST_BASE}/page?u=${encodeURIComponent(url)}` } : {});
    }
    const caption = [written.caption, request.caption].filter(Boolean).join("\n\n").slice(0, 8000);
    const uploaded = request.uploadId ? takeRecipeVideoUpload(request.uploadId, req.sessionUser.id) : null;
    if (request.uploadId && !uploaded) return res.status(410).json({ error: "That video upload has expired. Pick the video again." });
    if (request.link && !request.videoId && !uploaded && !caption && !request.images.length) {
      return res.status(422).json({ needsCaption: true, error: `I could not read the caption from that ${request.link.label} link - ${request.link.label} does not show it to other apps. Paste the caption text from the post into the box, or add a screenshot of the ingredients.` });
    }
    if (!recipeImportLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have read several recipes in the last hour - try again a little later" });
    let text;
    try {
      text = await geminiGenerate({
        parts: buildRecipeImportParts({ videoId: request.videoId, uploadedVideo: uploaded, images: request.images, caption, title: written.title, platform: request.link?.label || "" }),
        system: RECIPE_IMPORT_SYSTEM, maxOutputTokens: 8000, timeoutMs: 150000, rounds: 3
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") return res.status(504).json({ error: "Reading that took too long. A shorter video, or just the ingredient photos, will be quicker." });
      // Google's own wording for an overloaded model ("experiencing high demand...") says nothing the person can act on; say what to do.
      if (error?.statusCode === 502 && /high demand|overloaded|try again later|quota|resource.?exhausted/i.test(String(error.message))) return res.status(503).json({ error: "The AI service is very busy right now. I tried several times; please try again in a minute or two." });
      throw error;
    }
    const draft = parseRecipeDraft(text);
    // Done with the video: forget it and delete it from Gemini. (After a failed reading it stays for a retry, and expires by itself within the hour.)
    if (uploaded) { recipeVideoUploads.delete(request.uploadId); deleteGeminiFile({ baseUrl: GEMINI_API_BASE_URL, apiKey: GEMINI_API_KEY, name: uploaded.name }); }
    res.json({
      ...draft,
      sourceUrl: request.link?.url || "",
      sourceLabel: request.link?.label || "",
      used: [(request.videoId || uploaded) && "video", caption && "caption", request.images.length && "photos"].filter(Boolean)
    });
  } catch (error) {
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

// Comparing a newly read video of a recipe with what the recipe is so far, with the AI (optional: the app's own matching is the default). The AI only
// ever sees the two recipes' text; its answer is checked into plain strings (parseRecipeCompare) and nothing is saved here.
const recipeCompareLimiter = createImportLimiter({ max: 20, windowMs: 60 * 60 * 1000 });
app.use("/api/recipes/compare", express.json({ limit: "1mb" }));
app.post("/api/recipes/compare", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    if (!GEMINI_API_KEY) return res.status(503).json({ error: "AI comparison is not configured for this deployment" });
    const request = validateRecipeCompareRequest(req.body);
    if (request.error) return res.status(400).json({ error: request.error });
    if (!recipeCompareLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have compared several recipes in the last hour - try again a little later" });
    let text;
    try {
      text = await geminiGenerate({ parts: buildRecipeCompareParts(request), system: RECIPE_COMPARE_SYSTEM, maxOutputTokens: 3000, timeoutMs: 60000, rounds: 2, temperature: 0 });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") return res.status(504).json({ error: "The AI comparison took too long." });
      if (error?.statusCode === 502 && /high demand|overloaded|try again later|quota|resource.?exhausted/i.test(String(error.message))) return res.status(503).json({ error: "The AI service is very busy right now." });
      throw error;
    }
    res.json(parseRecipeCompare(text));
  } catch (error) {
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
    next(error);
  }
});

// Receipts attached to transactions, and the items read from them (see server/receipts.js). The files are Documents; reading them goes through
// the same AI helper (with the same fallback models and an overloaded AI reported plainly) as the recipe import.
async function findReceiptDocuments(req, ids) {
  const documents = await loadOwnerDocuments(await resolveOwnerId(req));
  return ids.map((id) => documents.find((item) => item.id === id)).filter(Boolean);
}
async function loadReceiptDocumentFiles(documents) {
  if (MEMORY_DB) return null; // the demo has no storage to read back from
  const files = [];
  for (const document of documents.slice(0, 6)) {
    const mimeType = String(document.content_type || "").toLowerCase().replace("image/jpg", "image/jpeg");
    if (!RECEIPT_IMAGE_TYPES.has(mimeType)) continue;
    const chunks = [];
    let size = 0;
    for await (const chunk of getObjectStream(document.storage_object)) {
      size += chunk.length;
      if (size > 12 * 1024 * 1024) { chunks.length = 0; break; }
      chunks.push(chunk);
    }
    if (chunks.length) files.push({ mimeType, imageBase64: Buffer.concat(chunks).toString("base64") });
  }
  return files;
}
// One reading. A busy or slow AI becomes a plain message for the person (userMessage), never the AI service's own wording.
async function askReceiptAi(files, temperature) {
  return askReceiptDraft({ parts: buildReceiptReadParts(files), system: RECEIPT_READ_SYSTEM, temperature });
}
async function askReceiptDraft({ parts, system, temperature }) {
  let text;
  try {
    text = await geminiGenerate({ parts, system, maxOutputTokens: 8000, timeoutMs: 120000, rounds: 3, temperature });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") throw Object.assign(new Error("timeout"), { statusCode: 504, userMessage: "Reading that took too long. Try a smaller or clearer photo." });
    if (error?.statusCode === 502 && /high demand|overloaded|try again later|quota|resource.?exhausted/i.test(String(error.message))) throw Object.assign(new Error("busy"), { statusCode: 503, userMessage: "The AI service is very busy right now. The receipt is saved; try Read again in a minute or two." });
    throw error;
  }
  return parseReceiptDraft(text);
}
// Reading a photo is not perfectly repeatable: one run may miss a discount line or a few items. So when the items do not add up to the receipt's own
// printed subtotal, it is read again (up to three readings, the first at temperature 0 for the steadiest result) and the closest one is kept. A receipt
// that prints no subtotal has nothing to check against and is read once. The page still shows whether the final items add up.
async function readReceiptWithAi(files) {
  return readBestReceiptDraft((temperature) => askReceiptAi(files, temperature));
}
// The same, for the text of an order email (an order email prints its own subtotal, so the same "does it add up" check applies).
async function readReceiptEmailWithAi(email) {
  return readBestReceiptDraft((temperature) => askReceiptDraft({ parts: buildReceiptEmailParts(email), system: RECEIPT_EMAIL_SYSTEM, temperature }));
}
async function readBestReceiptDraft(ask) {
  let best = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let draft;
    try { draft = await ask(attempt === 0 ? 0 : 0.4); } catch (error) { if (best) break; throw error; }
    const check = receiptCheck(draft);
    const distance = check.difference === null ? 0 : Math.abs(check.difference);
    if (!best || distance < best.distance) best = { draft, distance };
    if (check.difference === null || check.adds_up) break;
  }
  return best.draft;
}
const receiptStore = createReceiptStore({ pool: MEMORY_DB ? null : pool, memory: MEMORY_DB });
// The tax pack zip: text files the page built, then each named receipt's stored files. Like the folder download, a missing storage object is skipped
// rather than failing the pack, and the demo (no real file bytes) answers before any header is sent.
async function sendReceiptPack({ req, res, files, entries, packName }) {
  if (MEMORY_DB) return res.status(501).json({ error: "The tax pack with receipt photos needs live cloud storage and isn't available in demo/local mode" });
  const documents = await findReceiptDocuments(req, entries.map((entry) => entry.documentId));
  const byId = new Map(documents.map((document) => [document.id, document]));
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${packName}"`);
  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on("error", (error) => res.destroy(error));
  archive.pipe(res);
  files.forEach((file) => archive.append(Buffer.from(file.text, "utf8"), { name: file.name }));
  const missing = [];
  entries.forEach((entry) => {
    const document = byId.get(entry.documentId);
    if (document && document.status === "ready" && document.storage_object) archive.append(getObjectStream(document.storage_object), { name: entry.zipPath });
    else missing.push(entry.zipPath);
  });
  // A receipt whose file is gone or still processing is left out of the zip: say which, so the preparer (and you) know the pack is not complete.
  if (missing.length) archive.append(Buffer.from(receiptsNotIncludedText(missing), "utf8"), { name: "receipts/NOT-INCLUDED.txt" });
  await archive.finalize();
}
registerReceiptRoutes({
  app, store: receiptStore, requireSession, requireEditAccess, sendReceiptPack,
  findDocuments: findReceiptDocuments, loadDocumentFiles: loadReceiptDocumentFiles, readReceipt: readReceiptWithAi, aiConfigured: Boolean(GEMINI_API_KEY)
});

// Receipts by email: order emails forwarded to the household's own address (the shared mailbox plus a private token) become receipts. The mailbox is
// read by a scheduler calling the poll route; a mail provider may instead post each email to the receipt-mail route.
const RECEIPT_MAILBOX_USER = String(process.env.RECEIPT_MAILBOX_USER || "").trim();
const RECEIPT_MAILBOX_PASS = String(process.env.RECEIPT_MAILBOX_PASS || "");
const RECEIPT_MAILBOX_ADDRESS = String(process.env.RECEIPT_MAILBOX_ADDRESS || RECEIPT_MAILBOX_USER).trim();
const receiptMailboxConfig = { host: String(process.env.RECEIPT_MAILBOX_HOST || "imap.gmail.com").trim(), port: Number(process.env.RECEIPT_MAILBOX_PORT || 993), user: RECEIPT_MAILBOX_USER, pass: RECEIPT_MAILBOX_PASS };
const receiptMailStore = createMailboxStore({ pool: MEMORY_DB ? null : pool, memory: MEMORY_DB });
const receiptMailIngest = (message) => ingestReceiptEmail({ mailStore: receiptMailStore, receiptStore, readEmail: readReceiptEmailWithAi, message });
registerReceiptMailRoutes({
  app, mailStore: receiptMailStore, receiptStore, requireSession, requireEditAccess, requireJobSecret: requireNotificationSecret, readEmail: readReceiptEmailWithAi,
  config: { mailbox: RECEIPT_MAILBOX_ADDRESS || null },
  poll: RECEIPT_MAILBOX_USER && RECEIPT_MAILBOX_PASS ? () => pollReceiptMailbox({ config: receiptMailboxConfig, ingest: receiptMailIngest }) : null
});

// Today's price for one ticker, or null when the quote service has none.
async function fetchStockPrice(symbol) {
  const response = await fetch(`${FINNHUB_QUOTE_URL}?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(FINNHUB_API_KEY)}`);
  const body = await response.json().catch(() => ({}));
  const price = Number(body.c);
  return response.ok && Number.isFinite(price) && price > 0 ? price : null;
}

// The nightly price refresh, called by Cloud Scheduler. Each ticker is quoted once however many households hold it, spaced to stay under the quote
// service's per-minute limit; a household being edited at the same moment is reloaded and written again rather than overwritten.
const PRICE_REFRESH_DELAY_MS = Number(process.env.PRICE_REFRESH_DELAY_MS ?? 1100);
app.post("/api/internal/refresh-prices", requireNotificationSecret, async (_req, res, next) => {
  try {
    if (!FINNHUB_API_KEY) return res.json({ ok: true, skipped: "Live stock pricing is not configured" });
    const householdIds = MEMORY_DB ? memoryDb.households.map((item) => item.id) : (await pool.query("SELECT id FROM households")).rows.map((row) => row.id);
    const quotes = new Map();
    let households = 0;
    let holdings = 0;
    let failed = 0;
    for (const householdId of householdIds) {
      try {
        const first = await loadHouseholdStateVersioned(householdId);
        const symbols = holdingSymbols(first?.state);
        if (!symbols.length) continue;
        for (const symbol of symbols.filter((item) => !quotes.has(item))) {
          if (quotes.size && PRICE_REFRESH_DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, PRICE_REFRESH_DELAY_MS));
          quotes.set(symbol, await fetchStockPrice(symbol).catch(() => null));
        }
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const loaded = attempt === 0 ? first : await loadHouseholdStateVersioned(householdId);
          if (!loaded) break;
          const priced = applyQuotes(loaded.state, quotes, new Date().toISOString());
          if (!priced) break;
          if (await saveHouseholdStateIfVersion(householdId, loaded.state, loaded.version)) { households += 1; holdings += priced; break; }
          if (attempt === 2) failed += 1;
        }
      } catch (error) {
        failed += 1;
        console.error("Price refresh failed for one household:", error.message);
      }
    }
    res.json({ ok: true, households, holdings, symbols: quotes.size, noQuote: [...quotes.values()].filter((price) => price === null).length, failed });
  } catch (error) {
    next(error);
  }
});

app.get("/api/stock-quote", requireSession, async (req, res, next) => {
  try {
    const symbol = String(req.query.symbol || "").trim().toUpperCase();
    if (!symbol) return res.status(400).json({ error: "Enter a stock symbol first" });
    if (!FINNHUB_API_KEY) return res.status(503).json({ error: "Live stock pricing is not configured for this deployment" });
    const price = await fetchStockPrice(symbol);
    if (price === null) return res.status(404).json({ error: `No live price found for ${symbol}` });
    res.json({ symbol, price });
  } catch (error) {
    next(error);
  }
});

app.get("/api/fx-rates", requireSession, async (_req, res, next) => {
  try {
    if (fxRatesCache && Date.now() - fxRatesCache.fetchedAt < FX_RATES_CACHE_MS) {
      return res.json({ base: "USD", rates: fxRatesCache.rates, date: fxRatesCache.date });
    }
    const response = await fetch(FX_RATES_URL);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.rates) return res.status(502).json({ error: "Exchange rates are unavailable right now" });
    fxRatesCache = { rates: body.rates, date: body.date || "", fetchedAt: Date.now() };
    res.json({ base: "USD", rates: fxRatesCache.rates, date: fxRatesCache.date });
  } catch (error) {
    next(error);
  }
});

app.get("/api/session", async (req, res, next) => {
  try {
    const session = await getSession(req);
    if (session) {
      refreshSession(res, session.id);
    } else {
      clearSession(res);
    }
    res.json({
      authenticated: Boolean(session),
      user: publicUser(session),
      household: session ? { id: session.household_id, name: session.household_name } : null,
      googleClientId: GOOGLE_CLIENT_ID,
      googleMapsApiKey: GOOGLE_MAPS_API_KEY
    });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/auth/me", requireSession, async (req, res, next) => {
  try {
    if (req.sessionUser.email === DEMO_EMAIL || req.sessionUser.email === LEGACY_DEMO_EMAIL) {
      return res.status(403).json({ error: "The consumer demo account can't be edited" });
    }
    const name = typeof req.body.name === "string" ? req.body.name.trim() : undefined;
    const newPassword = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
    const currentPassword = typeof req.body.currentPassword === "string" ? req.body.currentPassword : "";
    if (name === undefined && !newPassword) {
      return res.status(400).json({ error: "No changes supplied" });
    }
    if (name !== undefined && !name) {
      return res.status(400).json({ error: "Name cannot be blank" });
    }

    let passwordHash;
    if (newPassword) {
      if (newPassword.length < 8) return res.status(400).json({ error: "New password must be at least 8 characters" });
      const existingHash = MEMORY_DB
        ? memoryDb.users.find((item) => item.id === req.sessionUser.id)?.password_hash
        : (await pool.query("SELECT password_hash FROM users WHERE id = $1", [req.sessionUser.id])).rows[0]?.password_hash;
      if (!existingHash) return res.status(400).json({ error: "This account signs in with Google and has no password to change" });
      if (!(await bcrypt.compare(currentPassword, existingHash))) {
        return res.status(401).json({ error: "Current password is incorrect" });
      }
      passwordHash = await bcrypt.hash(newPassword, 12);
    }

    if (MEMORY_DB) {
      const user = memoryDb.users.find((item) => item.id === req.sessionUser.id);
      if (name !== undefined) user.name = name;
      if (passwordHash) user.password_hash = passwordHash;
      return res.json(publicUser(user));
    }

    const updates = [];
    const values = [];
    if (name !== undefined) { values.push(name); updates.push(`name = $${values.length}`); }
    if (passwordHash) { values.push(passwordHash); updates.push(`password_hash = $${values.length}`); }
    values.push(req.sessionUser.id);
    const result = await pool.query(
      `UPDATE users SET ${updates.join(", ")} WHERE id = $${values.length} RETURNING id, email, name, is_admin, phone, carrier, email_verified_at`,
      values
    );
    res.json(publicUser(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/signup", async (req, res, next) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const name = String(req.body.name || "Household Owner").trim();
  const householdName = String(req.body.householdName || "My Household").trim();
  const countryInfo = countryDetails(req.body.country || "US");
  const country = countryInfo?.code;
  const currency = countryInfo?.currency;

  if (!email || password.length < 8 || !countryInfo) {
    return res.status(400).json({ error: "Email and an 8+ character password are required" });
  }
  if (email === DEMO_EMAIL || email === LEGACY_DEMO_EMAIL || (ADMIN_EMAIL && email === ADMIN_EMAIL)) {
    return res.status(409).json({ error: "That email is reserved" });
  }
  let phone, carrier;
  try {
    ({ phone, carrier } = normalizePhoneAndCarrier(req.body.phone, req.body.carrier));
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message });
  }

  if (MEMORY_DB) {
    if (memoryDb.users.some((user) => user.email === email)) {
      return res.status(409).json({ error: "That email is already registered" });
    }
    const user = {
      id: crypto.randomUUID(),
      email,
      name,
      password_hash: await bcrypt.hash(password, 12),
      is_admin: false,
      login_count: 0,
      last_login_at: null,
      disabled_at: null,
      phone,
      carrier,
      created_at: new Date().toISOString()
    };
    const state = householdState(householdName, country, currency);
    const household = {
      id: crypto.randomUUID(),
      name: householdName,
      invite_code: state.household.inviteCode,
      app_state: state,
      created_at: new Date().toISOString()
    };
    memoryDb.users.push(user);
    memoryDb.households.push(household);
    memoryDb.memberships.push({ user_id: user.id, household_id: household.id, role: "owner" });
    user.default_household_id = household.id;
    const emailDelivery = await sendWelcomeEmail({ email, name, householdName });
    const verificationToken = await issueEmailVerification(user);
    signSession(res, user.id);
    selectHousehold(res, household.id);
    const response = { user: publicUser(user), email: emailDelivery };
    if (TEST_EXPOSE_RESET_TOKEN) response.verificationToken = verificationToken;
    return res.status(201).json(response);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const hash = await bcrypt.hash(password, 12);
    const user = await client.query(
      "INSERT INTO users (email, password_hash, name, is_admin, phone, carrier) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, email, name, is_admin, phone, carrier, email_verified_at",
      [email, hash, name, false, phone || null, carrier || null]
    );
    const state = householdState(householdName, country, currency);
    const household = await createHouseholdForUser(client, user.rows[0].id, householdName, state);
    await client.query("COMMIT");
    const emailDelivery = await sendWelcomeEmail({ email, name, householdName });
    const verificationToken = await issueEmailVerification(user.rows[0]);
    signSession(res, user.rows[0].id);
    selectHousehold(res, household.id);
    const response = { user: publicUser(user.rows[0]), email: emailDelivery };
    if (TEST_EXPOSE_RESET_TOKEN) response.verificationToken = verificationToken;
    res.status(201).json(response);
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") return res.status(409).json({ error: "That email is already registered" });
    next(error);
  } finally {
    client.release();
  }
});

app.post("/api/auth/signin", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (email === DEMO_EMAIL) {
      return res.status(400).json({ error: "Use Try demo to open the consumer demo" });
    }
    if (MEMORY_DB) {
      const user = memoryDb.users.find((item) => item.email === email);
      if (!user || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(401).json({ error: "Invalid email or password" });
      }
      if (user.disabled_at) return res.status(403).json({ error: "This login has been disabled" });
      await recordLogin(user.id);
      signSession(res, user.id);
      const defaultHouseholdId = user.default_household_id
        || memoryDb.memberships.find((membership) => membership.user_id === user.id)?.household_id;
      if (defaultHouseholdId) selectHousehold(res, defaultHouseholdId);
      return res.json({ user: publicUser(user) });
    }

    const result = await pool.query("SELECT id, email, name, password_hash, is_admin, disabled_at, default_household_id, email_verified_at FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
    if (!user || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (user.disabled_at) return res.status(403).json({ error: "This login has been disabled" });
    await recordLogin(user.id);
    signSession(res, user.id);
    const defaultResult = await pool.query(
      `SELECT hm.household_id
       FROM household_memberships hm
       WHERE hm.user_id = $1
       ORDER BY (hm.household_id = $2) DESC, hm.created_at ASC
       LIMIT 1`,
      [user.id, user.default_household_id]
    );
    if (defaultResult.rows[0]) selectHousehold(res, defaultResult.rows[0].household_id);
    res.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/google", async (req, res, next) => {
  try {
    if (!googleAuthClient && !TEST_BYPASS_GOOGLE_AUTH) return res.status(503).json({ error: "Google sign-in is not configured" });

    let payload;
    if (TEST_BYPASS_GOOGLE_AUTH) {
      payload = req.body.testPayload || null;
      if (!payload) return res.status(400).json({ error: "Missing Google credential" });
    } else {
      const credential = String(req.body.credential || "");
      if (!credential) return res.status(400).json({ error: "Missing Google credential" });
      try {
        const ticket = await googleAuthClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
        payload = ticket.getPayload();
      } catch (_error) {
        return res.status(401).json({ error: "Invalid Google credential" });
      }
    }
    if (!payload?.email || !payload.email_verified) {
      return res.status(401).json({ error: "Google account email is not verified" });
    }

    const email = String(payload.email).trim().toLowerCase();
    const googleId = String(payload.sub);
    const name = String(payload.name || payload.given_name || email.split("@")[0]);

    if (email === DEMO_EMAIL || email === LEGACY_DEMO_EMAIL || (ADMIN_EMAIL && email === ADMIN_EMAIL)) {
      return res.status(409).json({ error: "That email is reserved" });
    }

    if (MEMORY_DB) {
      const existingUser = memoryDb.users.find((item) => item.email === email);
      // Deliberately not linked: a password account and a Google account never
      // merge just because the email matches, so signing in one way never
      // silently grants access to data created the other way.
      if (existingUser && !existingUser.google_id) {
        return res.status(409).json({ error: "An account with this email already exists. Sign in with your password instead." });
      }
      if (existingUser) {
        if (existingUser.disabled_at) return res.status(403).json({ error: "This login has been disabled" });
        await recordLogin(existingUser.id);
        signSession(res, existingUser.id);
        const defaultHouseholdId = existingUser.default_household_id
          || memoryDb.memberships.find((membership) => membership.user_id === existingUser.id)?.household_id;
        if (defaultHouseholdId) selectHousehold(res, defaultHouseholdId);
        return res.json({ user: publicUser(existingUser) });
      }
      const user = {
        id: crypto.randomUUID(),
        email,
        name,
        password_hash: null,
        google_id: googleId,
        is_admin: false,
        login_count: 1,
        last_login_at: new Date().toISOString(),
        disabled_at: null,
        phone: "",
        carrier: "",
        email_verified_at: new Date().toISOString(),
        created_at: new Date().toISOString()
      };
      const state = householdState(`${name}'s Household`, "US", "USD");
      const household = {
        id: crypto.randomUUID(),
        name: state.household.name,
        invite_code: state.household.inviteCode,
        app_state: state,
        created_at: new Date().toISOString()
      };
      memoryDb.users.push(user);
      memoryDb.households.push(household);
      memoryDb.memberships.push({ user_id: user.id, household_id: household.id, role: "owner" });
      user.default_household_id = household.id;
      signSession(res, user.id);
      selectHousehold(res, household.id);
      return res.status(201).json({ user: publicUser(user) });
    }

    const existingResult = await pool.query(
      "SELECT id, email, name, google_id, is_admin, disabled_at, default_household_id, email_verified_at FROM users WHERE email = $1",
      [email]
    );
    const existingUser = existingResult.rows[0];
    if (existingUser && !existingUser.google_id) {
      return res.status(409).json({ error: "An account with this email already exists. Sign in with your password instead." });
    }
    if (existingUser) {
      if (existingUser.disabled_at) return res.status(403).json({ error: "This login has been disabled" });
      await recordLogin(existingUser.id);
      signSession(res, existingUser.id);
      const defaultResult = await pool.query(
        `SELECT hm.household_id
         FROM household_memberships hm
         WHERE hm.user_id = $1
         ORDER BY (hm.household_id = $2) DESC, hm.created_at ASC
         LIMIT 1`,
        [existingUser.id, existingUser.default_household_id]
      );
      if (defaultResult.rows[0]) selectHousehold(res, defaultResult.rows[0].household_id);
      return res.json({ user: publicUser(existingUser) });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const insertedUser = await client.query(
        "INSERT INTO users (email, name, google_id, is_admin, email_verified_at) VALUES ($1, $2, $3, false, now()) RETURNING id, email, name, is_admin, email_verified_at",
        [email, name, googleId]
      );
      const state = householdState(`${name}'s Household`, "US", "USD");
      const household = await createHouseholdForUser(client, insertedUser.rows[0].id, state.household.name, state);
      await client.query("COMMIT");
      signSession(res, insertedUser.rows[0].id);
      selectHousehold(res, household.id);
      res.status(201).json({ user: publicUser(insertedUser.rows[0]) });
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") return res.status(409).json({ error: "That Google account is already linked to another user" });
      next(error);
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/password-reset/request", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const response = { ok: true, message: "If that login exists, a password reset email has been queued." };
    let user;
    if (MEMORY_DB) {
      user = memoryDb.users.find((item) => item.email === email && !item.disabled_at);
    } else {
      const result = await pool.query(
        "SELECT id, email, name FROM users WHERE email = $1 AND disabled_at IS NULL",
        [email]
      );
      user = result.rows[0];
    }
    if (!user) return res.status(202).json(response);

    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    if (MEMORY_DB) {
      const recentRequest = memoryDb.passwordResetTokens.some((item) =>
        item.user_id === user.id && Date.now() - new Date(item.created_at).getTime() < 60 * 1000
      );
      if (recentRequest) return res.status(202).json(response);
      memoryDb.passwordResetTokens.forEach((item) => {
        if (item.user_id === user.id && !item.used_at) item.used_at = new Date().toISOString();
      });
      memoryDb.passwordResetTokens.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        token_hash: tokenHash,
        expires_at: expiresAt.toISOString(),
        used_at: null,
        created_at: new Date().toISOString()
      });
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const recentRequest = await client.query(
          "SELECT 1 FROM password_reset_tokens WHERE user_id = $1 AND created_at > now() - interval '60 seconds' LIMIT 1",
          [user.id]
        );
        if (recentRequest.rowCount > 0) {
          await client.query("ROLLBACK");
          return res.status(202).json(response);
        }
        await client.query(
          "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
          [user.id]
        );
        await client.query(
          "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
          [user.id, tokenHash, expiresAt]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    await sendPasswordResetEmail({ email: user.email, name: user.name, token });
    if (TEST_EXPOSE_RESET_TOKEN) response.resetToken = token;
    return res.status(202).json(response);
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/password-reset/confirm", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const tokenHash = hashToken(req.body.token || "");
    const password = String(req.body.password || "");
    if (!email || password.length < 12) {
      return res.status(400).json({ error: "Enter the account email and a password of at least 12 characters" });
    }

    let user;
    if (MEMORY_DB) {
      user = memoryDb.users.find((item) => item.email === email && !item.disabled_at);
      const resetToken = memoryDb.passwordResetTokens.find((item) =>
        item.user_id === user?.id
        && item.token_hash === tokenHash
        && !item.used_at
        && new Date(item.expires_at).getTime() > Date.now()
      );
      if (!user || !resetToken) return res.status(400).json({ error: "That reset link is invalid or expired" });
      resetToken.used_at = new Date().toISOString();
      user.password_hash = await bcrypt.hash(password, 12);
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          `SELECT u.id
           FROM password_reset_tokens prt
           JOIN users u ON u.id = prt.user_id
           WHERE u.email = $1
             AND u.disabled_at IS NULL
             AND prt.token_hash = $2
             AND prt.used_at IS NULL
             AND prt.expires_at > now()
           FOR UPDATE`,
          [email, tokenHash]
        );
        user = result.rows[0];
        if (!user) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "That reset link is invalid or expired" });
        }
        await client.query(
          "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND token_hash = $2",
          [user.id, tokenHash]
        );
        await client.query(
          "UPDATE users SET password_hash = $1 WHERE id = $2",
          [await bcrypt.hash(password, 12), user.id]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    clearSession(res);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/verify-email/confirm", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const tokenHash = hashToken(req.body.token || "");
    if (!email || !req.body.token) {
      return res.status(400).json({ error: "Missing verification link details" });
    }

    if (MEMORY_DB) {
      const user = memoryDb.users.find((item) => item.email === email);
      const verifyToken = memoryDb.emailVerificationTokens.find((item) =>
        item.user_id === user?.id
        && item.token_hash === tokenHash
        && !item.used_at
        && new Date(item.expires_at).getTime() > Date.now()
      );
      if (!user || !verifyToken) return res.status(400).json({ error: "That verification link is invalid or expired" });
      verifyToken.used_at = new Date().toISOString();
      user.email_verified_at ||= new Date().toISOString();
      return res.json({ ok: true });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `SELECT u.id
         FROM email_verification_tokens evt
         JOIN users u ON u.id = evt.user_id
         WHERE u.email = $1
           AND evt.token_hash = $2
           AND evt.used_at IS NULL
           AND evt.expires_at > now()
         FOR UPDATE`,
        [email, tokenHash]
      );
      const user = result.rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "That verification link is invalid or expired" });
      }
      await client.query(
        "UPDATE email_verification_tokens SET used_at = now() WHERE user_id = $1 AND token_hash = $2",
        [user.id, tokenHash]
      );
      await client.query(
        "UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1",
        [user.id]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/verify-email/resend", requireSession, async (req, res, next) => {
  try {
    if (req.sessionUser.email === DEMO_EMAIL || req.sessionUser.email === LEGACY_DEMO_EMAIL) {
      return res.status(400).json({ error: "The demo account's email is already verified" });
    }

    let user;
    if (MEMORY_DB) {
      user = memoryDb.users.find((item) => item.id === req.sessionUser.id);
    } else {
      const result = await pool.query(
        "SELECT id, email, name, email_verified_at FROM users WHERE id = $1",
        [req.sessionUser.id]
      );
      user = result.rows[0];
    }
    if (!user) return res.status(404).json({ error: "Account not found" });
    if (user.email_verified_at) return res.status(400).json({ error: "This email is already verified" });

    const response = { ok: true, message: "Verification email sent." };
    if (MEMORY_DB) {
      const recentRequest = memoryDb.emailVerificationTokens.some((item) =>
        item.user_id === user.id && Date.now() - new Date(item.created_at).getTime() < 60 * 1000
      );
      if (recentRequest) return res.status(202).json({ ok: true, message: "A verification email was already sent recently." });
    } else {
      const recentRequest = await pool.query(
        "SELECT 1 FROM email_verification_tokens WHERE user_id = $1 AND created_at > now() - interval '60 seconds' LIMIT 1",
        [user.id]
      );
      if (recentRequest.rowCount > 0) return res.status(202).json({ ok: true, message: "A verification email was already sent recently." });
    }

    const verificationToken = await issueEmailVerification(user);
    if (TEST_EXPOSE_RESET_TOKEN) response.verificationToken = verificationToken;
    res.status(202).json(response);
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/invitations/accept", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const inviteCode = String(req.body.inviteCode || "").trim().toUpperCase();
    const password = String(req.body.password || "");
    const requestedName = String(req.body.name || "").trim();
    if (!isValidEmail(email) || !inviteCode) {
      return res.status(400).json({ error: "Enter the invited email address and invite code" });
    }
    if (email === DEMO_EMAIL) {
      return res.status(400).json({ error: "The consumer demo cannot accept household invitations" });
    }
    let phone, carrier;
    try {
      ({ phone, carrier } = normalizePhoneAndCarrier(req.body.phone, req.body.carrier));
    } catch (error) {
      return res.status(error.statusCode || 400).json({ error: error.message });
    }

    let user;
    let household;
    if (MEMORY_DB) {
      const invitation = memoryDb.invitations.find((item) =>
        item.email === email && item.invite_code === inviteCode && item.status === "pending"
      );
      if (!invitation) return res.status(400).json({ error: "That invitation is invalid or has already been used" });
      household = memoryDb.households.find((item) => item.id === invitation.household_id);
      user = memoryDb.users.find((item) => item.email === email);
      if (user) {
        if (user.disabled_at) return res.status(403).json({ error: "This login has been disabled" });
        if (!(await bcrypt.compare(password, user.password_hash))) {
          return res.status(401).json({ error: "Enter the password for the existing account" });
        }
        const invitedCurrency = household?.app_state?.household?.currency || "USD";
        if (memoryUserHasCurrency(user.id, invitedCurrency, invitation.household_id)) {
          return res.status(409).json({ error: duplicateCurrencyMessage(invitedCurrency) });
        }
      } else {
        if (password.length < 12) {
          return res.status(400).json({ error: "Create a password of at least 12 characters" });
        }
        user = {
          id: crypto.randomUUID(),
          email,
          name: requestedName || invitation.name || "Household member",
          password_hash: await bcrypt.hash(password, 12),
          is_admin: false,
          login_count: 0,
          last_login_at: null,
          disabled_at: null,
          phone,
          carrier,
          created_at: new Date().toISOString()
        };
        memoryDb.users.push(user);
      }
      const membershipRole = /co-owner/i.test(invitation.role) ? "owner" : "member";
      const membership = memoryDb.memberships.find((item) =>
        item.user_id === user.id && item.household_id === invitation.household_id
      );
      if (membership) {
        membership.role = membershipRole;
        membership.scopes = invitation.scopes;
      } else {
        memoryDb.memberships.push({
          user_id: user.id,
          household_id: invitation.household_id,
          role: membershipRole,
          scopes: invitation.scopes
        });
      }
      user.default_household_id ||= invitation.household_id;
      invitation.status = "accepted";
      invitation.accepted_at = new Date().toISOString();
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const invitationResult = await client.query(
          `SELECT hi.*, h.name AS household_name
           FROM household_invitations hi
           JOIN households h ON h.id = hi.household_id
           WHERE hi.email = $1 AND hi.invite_code = $2 AND hi.status = 'pending'
           FOR UPDATE`,
          [email, inviteCode]
        );
        const invitation = invitationResult.rows[0];
        if (!invitation) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "That invitation is invalid or has already been used" });
        }
        household = { id: invitation.household_id, name: invitation.household_name };
        const userResult = await client.query(
          "SELECT id, email, name, password_hash, is_admin, disabled_at, email_verified_at FROM users WHERE email = $1",
          [email]
        );
        user = userResult.rows[0];
        if (user) {
          if (user.disabled_at) {
            await client.query("ROLLBACK");
            return res.status(403).json({ error: "This login has been disabled" });
          }
          if (!(await bcrypt.compare(password, user.password_hash))) {
            await client.query("ROLLBACK");
            return res.status(401).json({ error: "Enter the password for the existing account" });
          }
          const currencyResult = await client.query(
            "SELECT COALESCE(app_state->'household'->>'currency', 'USD') AS currency FROM households WHERE id = $1",
            [invitation.household_id]
          );
          const invitedCurrency = currencyResult.rows[0]?.currency || "USD";
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [user.id]);
          if (await databaseUserHasCurrency(client, user.id, invitedCurrency, String(invitation.household_id))) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: duplicateCurrencyMessage(invitedCurrency) });
          }
        } else {
          if (password.length < 12) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Create a password of at least 12 characters" });
          }
          const created = await client.query(
            `INSERT INTO users (email, password_hash, name, is_admin, phone, carrier)
             VALUES ($1, $2, $3, false, $4, $5)
             RETURNING id, email, name, is_admin, disabled_at, phone, carrier, email_verified_at`,
            [email, await bcrypt.hash(password, 12), requestedName || invitation.name || "Household member", phone || null, carrier || null]
          );
          user = created.rows[0];
        }
        const membershipRole = /co-owner/i.test(invitation.role) ? "owner" : "member";
        await client.query(
          `INSERT INTO household_memberships (user_id, household_id, role, scopes)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, household_id)
           DO UPDATE SET role = EXCLUDED.role, scopes = EXCLUDED.scopes`,
          [user.id, invitation.household_id, membershipRole, JSON.stringify(invitation.scopes || [])]
        );
        await client.query(
          "UPDATE users SET default_household_id = COALESCE(default_household_id, $2) WHERE id = $1",
          [user.id, invitation.household_id]
        );
        await client.query(
          "UPDATE household_invitations SET status = 'accepted', updated_at = now() WHERE id = $1",
          [invitation.id]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    await recordLogin(user.id);
    signSession(res, user.id);
    selectHousehold(res, household.id);
    res.json({
      user: publicUser(user),
      household: { id: household.id, name: household.name }
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/demo", async (_req, res, next) => {
  try {
    let user;
    let household;
    if (MEMORY_DB) {
      user = memoryDb.users.find((item) => item.email === DEMO_EMAIL);
      const memberships = memoryDb.memberships.filter((item) => item.user_id === user?.id);
      household = memberships
        .map((membership) => memoryDb.households.find((item) => item.id === membership.household_id))
        .find((item) => item?.app_state?.household?.country === "US" && item?.app_state?.household?.currency === "USD");
    } else {
      const result = await pool.query(
        "SELECT id, email, name, is_admin, disabled_at FROM users WHERE email = $1",
        [DEMO_EMAIL]
      );
      user = result.rows[0];
      if (user) {
        const householdResult = await pool.query(
          `SELECT h.id, h.name
           FROM households h
           JOIN household_memberships hm ON hm.household_id = h.id
           WHERE hm.user_id = $1
             AND COALESCE(h.app_state->'household'->>'country', 'US') = 'US'
             AND COALESCE(h.app_state->'household'->>'currency', 'USD') = 'USD'
           ORDER BY (h.name = 'US Household') DESC, hm.created_at ASC
           LIMIT 1`,
          [user.id]
        );
        household = householdResult.rows[0];
      }
    }
    if (!user || user.disabled_at || !household) {
      return res.status(503).json({ error: "Demo access is temporarily unavailable" });
    }
    await recordLogin(user.id);
    signSession(res, user.id);
    selectHousehold(res, household.id);
    res.json({ user: publicUser(user), household: { id: household.id, name: household.name } });
  } catch (error) {
    next(error);
  }
});

// The budget new households start with: what is saved now, saving one of the owner's own months (read from their saved household, so it is exactly what
// the Budget page shows), and going back to the built-in starter budget. Existing households are never changed by any of this.
app.get("/api/admin/new-user-template", requireAdmin, (_req, res) => {
  res.json(describeTemplate(newUserTemplate));
});
// What a brand-new household would get right now, built by the very function that creates one (nothing is saved): lets the owner see the effect of the
// saved budget without making a test account.
app.get("/api/admin/new-user-preview", requireAdmin, (req, res) => {
  const currency = /^[A-Z]{3}$/.test(String(req.query.currency || "")) ? String(req.query.currency) : "USD";
  const fresh = householdState("Preview household", "US", currency);
  const categories = (fresh.budget.categories || []).map((category) => ({ name: category.name, color: category.color, lines: (category.lines || []).map((line) => ({ name: line.name, planned: Number(line.planned) || 0 })) }));
  res.json({
    currency,
    categories,
    plannedTotal: categories.reduce((sum, category) => sum + category.lines.reduce((inner, line) => inner + line.planned, 0), 0),
    recipes: (fresh.meals.recipes || []).map((recipe) => recipe.name),
    notes: (fresh.notes.entries || []).map((note) => note.title),
    chores: (fresh.calendar.chores || []).map((chore) => `${chore.title} (${chore.cadence.toLowerCase()})`),
    goals: (fresh.goals.sinkingFunds || []).map((fund) => ({ name: fund.name, target: fund.target })),
    startsEmpty: {
      income: Number(fresh.budget.income) === 0,
      accounts: !(fresh.accounts || []).length,
      transactions: !(fresh.transactions || []).length,
      debts: !(fresh.goals.debts || []).length
    }
  });
});
app.put("/api/admin/new-user-template", requireAdmin, async (req, res, next) => {
  try {
    const month = String(req.body?.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: "Choose the month to save" });
    const loaded = await loadHouseholdStateVersioned(req.sessionUser.household_id);
    if (!loaded?.state) return res.status(404).json({ error: "Your household was not found" });
    const built = templateFromState(loaded.state, month);
    if (built.error) return res.status(422).json({ error: built.error });
    if (!MEMORY_DB) {
      await pool.query(
        `INSERT INTO app_templates (key, template, updated_by) VALUES ('new-user-budget', $1, $2)
         ON CONFLICT (key) DO UPDATE SET template = EXCLUDED.template, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [built.template, req.sessionUser.id]
      );
    }
    newUserTemplate = built.template;
    res.json(describeTemplate(newUserTemplate));
  } catch (error) { next(error); }
});
app.delete("/api/admin/new-user-template", requireAdmin, async (_req, res, next) => {
  try {
    if (!MEMORY_DB) await pool.query("DELETE FROM app_templates WHERE key = 'new-user-budget'");
    newUserTemplate = null;
    res.json(describeTemplate(null));
  } catch (error) { next(error); }
});

app.get("/api/admin/session", requireAdmin, (req, res) => {
  res.json({ authorized: true, user: publicUser(req.sessionUser) });
});

app.get("/api/admin/stats", requireAdmin, async (_req, res, next) => {
  try {
    if (MEMORY_DB) {
      const users = memoryDb.users;
      return res.json({
        users: users.length,
        activeUsers: users.filter((user) => !user.disabled_at).length,
        admins: users.filter((user) => user.is_admin).length,
        households: memoryDb.households.length,
        totalLogins: users.reduce((sum, user) => sum + Number(user.login_count || 0), 0),
        recentLogins: new Set(memoryDb.loginEvents.filter((event) => Date.now() - new Date(event.created_at).getTime() <= 1000 * 60 * 60 * 24 * 30).map((event) => event.user_id)).size
      });
    }

    const result = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM users WHERE disabled_at IS NULL) AS active_users,
        (SELECT count(*)::int FROM users WHERE is_admin) AS admins,
        (SELECT count(*)::int FROM households) AS households,
        (SELECT COALESCE(sum(login_count), 0)::int FROM users) AS total_logins,
        (SELECT count(DISTINCT user_id)::int FROM login_events WHERE created_at > now() - interval '30 days') AS recent_logins
    `);
    const row = result.rows[0];
    res.json({
      users: row.users,
      activeUsers: row.active_users,
      admins: row.admins,
      households: row.households,
      totalLogins: row.total_logins,
      recentLogins: row.recent_logins
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/monthly-stats", requireAdmin, async (_req, res, next) => {
  try {
    if (MEMORY_DB) {
      const rows = recentMonthKeys().map((month) => {
        const loginEvents = memoryDb.loginEvents.filter((event) => monthKey(event.created_at) === month);
        return {
          month,
          label: monthLabelFromKey(month),
          usersCreated: memoryDb.users.filter((user) => monthKey(user.created_at) === month).length,
          householdsCreated: memoryDb.households.filter((household) => monthKey(household.created_at) === month).length,
          logins: loginEvents.length,
          uniqueLoginUsers: new Set(loginEvents.map((event) => event.user_id)).size
        };
      });
      return res.json(rows);
    }

    const result = await pool.query(`
      WITH months AS (
        SELECT generate_series(
          date_trunc('month', now()) - interval '11 months',
          date_trunc('month', now()),
          interval '1 month'
        ) AS month_start
      )
      SELECT
        to_char(months.month_start, 'YYYY-MM') AS month,
        to_char(months.month_start, 'FMMonth YYYY') AS label,
        COALESCE(users_created.count, 0)::int AS users_created,
        COALESCE(households_created.count, 0)::int AS households_created,
        COALESCE(logins.count, 0)::int AS logins,
        COALESCE(logins.unique_users, 0)::int AS unique_login_users
      FROM months
      LEFT JOIN (
        SELECT date_trunc('month', created_at) AS month_start, count(*) AS count
        FROM users
        GROUP BY 1
      ) users_created ON users_created.month_start = months.month_start
      LEFT JOIN (
        SELECT date_trunc('month', created_at) AS month_start, count(*) AS count
        FROM households
        GROUP BY 1
      ) households_created ON households_created.month_start = months.month_start
      LEFT JOIN (
        SELECT date_trunc('month', created_at) AS month_start, count(*) AS count, count(DISTINCT user_id) AS unique_users
        FROM login_events
        GROUP BY 1
      ) logins ON logins.month_start = months.month_start
      ORDER BY months.month_start DESC
    `);
    res.json(result.rows.map((row) => ({
      month: row.month,
      label: row.label,
      usersCreated: row.users_created,
      householdsCreated: row.households_created,
      logins: row.logins,
      uniqueLoginUsers: row.unique_login_users
    })));
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/users", requireAdmin, async (_req, res, next) => {
  try {
    if (MEMORY_DB) {
      return res.json(memoryDb.users.map(adminUserRow).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
    }

    const result = await pool.query(
      "SELECT id, email, name, is_admin, login_count, last_login_at, disabled_at, created_at FROM users ORDER BY created_at DESC"
    );
    res.json(result.rows.map(adminUserRow));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/users/:id", requireAdmin, async (req, res, next) => {
  try {
    const userId = req.params.id;
    const { disabled, isAdmin, name, password } = req.body || {};
    if (userId === req.sessionUser.id && disabled === true) {
      return res.status(400).json({ error: "You cannot disable your own admin login" });
    }
    // Any admin can promote or demote any OTHER user, but never themselves -
    // this is the only guard against a self-inflicted lockout (there's no
    // separate "last admin standing" check because it isn't needed: the
    // acting admin can only ever demote someone else, never their own
    // account, so at least one admin always remains after this call).
    if (userId === req.sessionUser.id && isAdmin === false) {
      return res.status(400).json({ error: "You cannot remove your own admin access" });
    }

    if (MEMORY_DB) {
      const user = memoryDb.users.find((item) => item.id === userId);
      if (!user) return res.status(404).json({ error: "User not found" });
      if (typeof disabled === "boolean") user.disabled_at = disabled ? new Date().toISOString() : null;
      if (typeof isAdmin === "boolean") user.is_admin = isAdmin;
      if (typeof name === "string" && name.trim()) user.name = name.trim();
      if (typeof password === "string" && password.length >= 8) user.password_hash = await bcrypt.hash(password, 12);
      return res.json(adminUserRow(user));
    }

    const updates = [];
    const values = [];
    if (typeof disabled === "boolean") {
      values.push(disabled);
      updates.push(`disabled_at = CASE WHEN $${values.length} THEN now() ELSE NULL END`);
    }
    if (typeof isAdmin === "boolean") {
      values.push(isAdmin);
      updates.push(`is_admin = $${values.length}`);
    }
    if (typeof name === "string" && name.trim()) {
      values.push(name.trim());
      updates.push(`name = $${values.length}`);
    }
    if (typeof password === "string" && password.length >= 8) {
      values.push(await bcrypt.hash(password, 12));
      updates.push(`password_hash = $${values.length}`);
    }
    if (updates.length === 0) return res.status(400).json({ error: "No supported user changes supplied" });
    values.push(userId);
    const result = await pool.query(
      `UPDATE users SET ${updates.join(", ")} WHERE id = $${values.length}
       RETURNING id, email, name, is_admin, login_count, last_login_at, disabled_at, created_at`,
      values
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "User not found" });
    res.json(adminUserRow(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/signout", (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

app.get("/api/households", requireSession, async (req, res, next) => {
  try {
    if (MEMORY_DB) {
      const households = memoryDb.memberships
        .filter((membership) => membership.user_id === req.sessionUser.id)
        .map((membership) => {
          const household = memoryDb.households.find((item) => item.id === membership.household_id);
          return {
            id: household.id,
            name: household.name,
            role: membership.role,
            country: household.app_state?.household?.country || "US",
            currency: household.app_state?.household?.currency || "USD",
            selected: household.id === req.sessionUser.household_id,
            isDefault: household.id === req.sessionUser.default_household_id
          };
        });
      return res.json(households);
    }

    const result = await pool.query(
      `SELECT h.id, h.name, hm.role, (h.id = u.default_household_id) AS is_default,
              COALESCE(h.app_state->'household'->>'country', 'US') AS country,
              COALESCE(h.app_state->'household'->>'currency', 'USD') AS currency
       FROM households h
       JOIN household_memberships hm ON hm.household_id = h.id
       JOIN users u ON u.id = hm.user_id
       WHERE hm.user_id = $1
       ORDER BY hm.created_at ASC`,
      [req.sessionUser.id]
    );
    res.json(result.rows.map((household) => ({
      ...household,
      isDefault: household.is_default,
      selected: household.id === req.sessionUser.household_id
    })));
  } catch (error) {
    next(error);
  }
});

app.post("/api/households", requireSession, async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim();
    const countryInfo = countryDetails(req.body.country || "US");
    if (!name) return res.status(400).json({ error: "Household name is required" });
    if (!countryInfo) return res.status(400).json({ error: "Select a valid country" });
    const country = countryInfo.code;
    const currency = countryInfo.currency;
    const state = householdState(name, country, currency);

    if (MEMORY_DB) {
      if (memoryUserHasCurrency(req.sessionUser.id, currency)) {
        return res.status(409).json({ error: duplicateCurrencyMessage(currency) });
      }
      const household = {
        id: crypto.randomUUID(),
        name,
        invite_code: state.household.inviteCode,
        app_state: state,
        created_at: new Date().toISOString()
      };
      memoryDb.households.push(household);
      memoryDb.memberships.push({ user_id: req.sessionUser.id, household_id: household.id, role: "owner" });
      selectHousehold(res, household.id);
      return res.status(201).json({ id: household.id, name, country, currency, selected: true });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [req.sessionUser.id]);
      if (await databaseUserHasCurrency(client, req.sessionUser.id, currency)) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: duplicateCurrencyMessage(currency) });
      }
      const household = await createHouseholdForUser(client, req.sessionUser.id, name, state);
      await client.query("COMMIT");
      selectHousehold(res, household.id);
      return res.status(201).json({ id: household.id, name, country, currency, selected: true });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

app.post("/api/households/select", requireSession, async (req, res, next) => {
  try {
    const householdId = String(req.body.householdId || "");
    let allowed = false;
    if (MEMORY_DB) {
      allowed = memoryDb.memberships.some((membership) =>
        membership.user_id === req.sessionUser.id && membership.household_id === householdId
      );
    } else {
      const result = await pool.query(
        "SELECT 1 FROM household_memberships WHERE user_id = $1 AND household_id::text = $2",
        [req.sessionUser.id, householdId]
      );
      allowed = result.rowCount > 0;
    }
    if (!allowed) return res.status(404).json({ error: "Household not found" });
    selectHousehold(res, householdId);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/households/default", requireSession, async (req, res, next) => {
  try {
    const householdId = String(req.body.householdId || "");
    let allowed = false;
    if (MEMORY_DB) {
      allowed = memoryDb.memberships.some((membership) =>
        membership.user_id === req.sessionUser.id && membership.household_id === householdId
      );
      if (allowed) {
        const user = memoryDb.users.find((item) => item.id === req.sessionUser.id);
        user.default_household_id = householdId;
      }
    } else {
      const result = await pool.query(
        `UPDATE users u
         SET default_household_id = $2::uuid
         WHERE u.id = $1
           AND EXISTS (
             SELECT 1 FROM household_memberships hm
             WHERE hm.user_id = u.id AND hm.household_id = $2::uuid
           )`,
        [req.sessionUser.id, householdId]
      );
      allowed = result.rowCount > 0;
    }
    if (!allowed) return res.status(404).json({ error: "Household not found" });
    res.json({ ok: true, defaultHouseholdId: householdId });
  } catch (error) {
    next(error);
  }
});

app.post("/api/households/invitations", requireSession, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const name = String(req.body.name || "Household member").trim();
    const role = String(req.body.role || "Member").trim();
    const scopes = Array.isArray(req.body.scopes)
      ? req.body.scopes.map((scope) => String(scope).trim()).filter(Boolean).slice(0, 50)
      : [];

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "Enter a valid invitation email" });
    }

    const requestedHouseholdIds = Array.isArray(req.body.householdIds)
      ? [...new Set(req.body.householdIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, 20)
      : [];
    const targetHouseholdIds = requestedHouseholdIds.length ? requestedHouseholdIds : [req.sessionUser.household_id];

    const invites = [];

    if (MEMORY_DB) {
      for (const householdId of targetHouseholdIds) {
        const membership = memoryDb.memberships.find((item) =>
          item.user_id === req.sessionUser.id && item.household_id === householdId
        );
        if (!membership || membership.role !== "owner") continue;
        const household = memoryDb.households.find((item) => item.id === householdId);
        if (!household) continue;
        const inviteCode = household.invite_code || makeInviteCode();
        household.invite_code = inviteCode;
        const existing = memoryDb.invitations.find((item) =>
          item.household_id === household.id && item.email === email
        );
        const invitation = existing || { id: crypto.randomUUID(), household_id: household.id, email };
        Object.assign(invitation, {
          name,
          role,
          scopes,
          invite_code: inviteCode,
          status: "pending",
          invited_by: req.sessionUser.id,
          updated_at: new Date().toISOString()
        });
        if (!existing) memoryDb.invitations.push(invitation);
        invites.push({ householdName: household.name, inviteCode, role, scopes });
      }
    } else {
      for (const householdId of targetHouseholdIds) {
        const result = await pool.query(
          `SELECT h.id, h.name, h.invite_code, hm.role
           FROM households h
           JOIN household_memberships hm ON hm.household_id = h.id
           WHERE h.id = $1 AND hm.user_id = $2`,
          [householdId, req.sessionUser.id]
        );
        const household = result.rows[0];
        if (!household || household.role !== "owner") continue;
        const inviteCode = household.invite_code;
        await pool.query(
          `INSERT INTO household_invitations
            (household_id, invited_by, email, name, role, scopes, invite_code, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
           ON CONFLICT (household_id, email)
           DO UPDATE SET
             invited_by = EXCLUDED.invited_by,
             name = EXCLUDED.name,
             role = EXCLUDED.role,
             scopes = EXCLUDED.scopes,
             invite_code = EXCLUDED.invite_code,
             status = 'pending',
             updated_at = now()`,
          [household.id, req.sessionUser.id, email, name, role, JSON.stringify(scopes), inviteCode]
        );
        invites.push({ householdName: household.name, inviteCode, role, scopes });
      }
    }

    if (!invites.length) {
      return res.status(403).json({ error: "Only the household owner can send invitations" });
    }

    const emailDelivery = await sendHouseholdInvitesEmail({
      email,
      name,
      inviterName: req.sessionUser.name,
      invites
    });

    const inviteCode = invites[0].inviteCode;
    res.status(201).json({
      invitation: { email, name, role, scopes, inviteCode, status: "pending" },
      invitations: invites.map((invite) => ({ email, name, role, scopes, householdName: invite.householdName, inviteCode: invite.inviteCode, status: "pending" })),
      email: emailDelivery
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/households/access", requireSession, async (req, res, next) => {
  try {
    if (MEMORY_DB) {
      const ownerId = memoryPrimaryOwnerId(req.sessionUser.household_id);
      const activeMembers = memoryDb.memberships
        .filter((item) => item.household_id === req.sessionUser.household_id)
        .map((membership) => {
          const user = memoryDb.users.find((item) => item.id === membership.user_id);
          return {
            name: user?.name || "Household member",
            email: user?.email || "",
            role: membership.role,
            status: "active",
            isOwner: membership.user_id === ownerId,
            accessLevel: membership.user_id === ownerId ? "edit" : (membership.access_level || "edit")
          };
        });
      const activeEmails = new Set(activeMembers.map((member) => member.email));
      const pendingMembers = memoryDb.invitations
        .filter((item) => item.household_id === req.sessionUser.household_id && item.status === "pending" && !activeEmails.has(item.email))
        .map((item) => ({ name: item.name, email: item.email, role: item.role, status: "pending", isOwner: false }));
      return res.json({ canManage: req.sessionUser.id === ownerId, members: [...activeMembers, ...pendingMembers] });
    }

    const ownerId = await databasePrimaryOwnerId(pool, req.sessionUser.household_id);
    const [activeResult, pendingResult] = await Promise.all([
      pool.query(
        `SELECT u.name, u.email, hm.role, hm.user_id, hm.access_level
         FROM household_memberships hm
         JOIN users u ON u.id = hm.user_id
         WHERE hm.household_id = $1
         ORDER BY hm.created_at ASC`,
        [req.sessionUser.household_id]
      ),
      pool.query(
        `SELECT hi.name, hi.email, hi.role
         FROM household_invitations hi
         WHERE hi.household_id = $1 AND hi.status = 'pending'
           AND NOT EXISTS (
             SELECT 1 FROM household_memberships hm
             JOIN users u ON u.id = hm.user_id
             WHERE hm.household_id = hi.household_id AND lower(u.email) = lower(hi.email)
           )
         ORDER BY hi.created_at ASC`,
        [req.sessionUser.household_id]
      )
    ]);
    res.json({
      canManage: req.sessionUser.id === ownerId,
      members: [
        ...activeResult.rows.map((item) => ({ ...item, status: "active", isOwner: item.user_id === ownerId, accessLevel: item.user_id === ownerId ? "edit" : (item.access_level || "edit") })),
        ...pendingResult.rows.map((item) => ({ ...item, status: "pending", isOwner: false, accessLevel: "edit" }))
      ]
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/calendar/members", requireSession, async (req, res, next) => {
  try {
    if (MEMORY_DB) {
      const householdIds = new Set(memoryDb.memberships
        .filter((membership) => membership.user_id === req.sessionUser.id)
        .map((membership) => membership.household_id));
      const seen = new Set();
      const members = memoryDb.memberships
        .filter((membership) => householdIds.has(membership.household_id))
        .map((membership) => memoryDb.users.find((user) => user.id === membership.user_id))
        .filter((user) => user && !user.disabled_at && !seen.has(user.email) && seen.add(user.email))
        .map((user) => ({ id: user.id, name: user.name, email: user.email, status: "active" }));
      return res.json(members);
    }

    const result = await pool.query(
      `SELECT DISTINCT u.id, u.name, u.email
       FROM household_memberships visible
       JOIN household_memberships mine ON mine.household_id = visible.household_id
       JOIN users u ON u.id = visible.user_id
       WHERE mine.user_id = $1 AND u.disabled_at IS NULL
       ORDER BY u.name, u.email`,
      [req.sessionUser.id]
    );
    res.json(result.rows.map((user) => ({ ...user, status: "active" })));
  } catch (error) {
    next(error);
  }
});

// Owner-only, same as the DELETE right below - sets a member's access
// level to "edit" or "view". A view-only member keeps seeing everything
// (this never touches read routes) but every mutating request they make
// gets rejected by requireEditAccess, not just hidden client-side.
app.patch("/api/households/access", requireSession, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const accessLevel = String(req.body.accessLevel || "").trim();
    if (!isValidEmail(email)) return res.status(400).json({ error: "Enter a valid email" });
    if (!["edit", "view"].includes(accessLevel)) return res.status(400).json({ error: "Access level must be 'edit' or 'view'" });

    if (MEMORY_DB) {
      const ownerId = memoryPrimaryOwnerId(req.sessionUser.household_id);
      if (req.sessionUser.id !== ownerId) return res.status(403).json({ error: "Only the household owner can change access levels" });
      const targetUser = memoryDb.users.find((item) => item.email === email);
      if (targetUser?.id === ownerId) return res.status(400).json({ error: "The household owner's access level can't be changed" });
      const membership = targetUser
        ? memoryDb.memberships.find((item) => item.user_id === targetUser.id && item.household_id === req.sessionUser.household_id)
        : null;
      if (!membership) return res.status(404).json({ error: "Household member not found" });
      membership.access_level = accessLevel;
      return res.json({ ok: true, email, accessLevel });
    }

    const ownerId = await databasePrimaryOwnerId(pool, req.sessionUser.household_id);
    if (req.sessionUser.id !== ownerId) return res.status(403).json({ error: "Only the household owner can change access levels" });
    const userResult = await pool.query("SELECT id FROM users WHERE lower(email) = $1", [email]);
    const targetUser = userResult.rows[0];
    if (!targetUser) return res.status(404).json({ error: "Household member not found" });
    if (targetUser.id === ownerId) return res.status(400).json({ error: "The household owner's access level can't be changed" });
    const updateResult = await pool.query(
      "UPDATE household_memberships SET access_level = $1 WHERE user_id = $2 AND household_id = $3",
      [accessLevel, targetUser.id, req.sessionUser.household_id]
    );
    if (!updateResult.rowCount) return res.status(404).json({ error: "Household member not found" });
    res.json({ ok: true, email, accessLevel });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/households/access", requireSession, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) return res.status(400).json({ error: "Enter a valid email" });
    let removedName = "Household member";
    let householdName = "your household";

    if (MEMORY_DB) {
      const ownerId = memoryPrimaryOwnerId(req.sessionUser.household_id);
      if (req.sessionUser.id !== ownerId) return res.status(403).json({ error: "Only the household owner can revoke access" });
      const targetUser = memoryDb.users.find((item) => item.email === email);
      if (targetUser?.id === ownerId) return res.status(400).json({ error: "The household owner's access cannot be revoked" });
      const household = memoryDb.households.find((item) => item.id === req.sessionUser.household_id);
      householdName = household?.name || householdName;
      const membershipIndex = targetUser
        ? memoryDb.memberships.findIndex((item) => item.user_id === targetUser.id && item.household_id === req.sessionUser.household_id)
        : -1;
      const invitation = memoryDb.invitations.find((item) => item.household_id === req.sessionUser.household_id && item.email === email && ["pending", "accepted"].includes(item.status));
      if (membershipIndex < 0 && !invitation) return res.status(404).json({ error: "Household access not found" });
      if (membershipIndex >= 0) memoryDb.memberships.splice(membershipIndex, 1);
      if (invitation) invitation.status = "revoked";
      removedName = targetUser?.name || invitation?.name || removedName;
      if (targetUser?.default_household_id === req.sessionUser.household_id) {
        targetUser.default_household_id = memoryDb.memberships.find((item) => item.user_id === targetUser.id)?.household_id || null;
      }
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const ownerId = await databasePrimaryOwnerId(client, req.sessionUser.household_id);
        if (req.sessionUser.id !== ownerId) {
          await client.query("ROLLBACK");
          return res.status(403).json({ error: "Only the household owner can revoke access" });
        }
        const householdResult = await client.query("SELECT name FROM households WHERE id = $1", [req.sessionUser.household_id]);
        householdName = householdResult.rows[0]?.name || householdName;
        const userResult = await client.query("SELECT id, name FROM users WHERE lower(email) = $1", [email]);
        const targetUser = userResult.rows[0];
        if (targetUser?.id === ownerId) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "The household owner's access cannot be revoked" });
        }
        let membershipRemoved = false;
        if (targetUser) {
          const deleted = await client.query(
            "DELETE FROM household_memberships WHERE household_id = $1 AND user_id = $2 RETURNING user_id",
            [req.sessionUser.household_id, targetUser.id]
          );
          membershipRemoved = deleted.rowCount > 0;
          if (membershipRemoved) {
            await client.query(
              `UPDATE users SET default_household_id = (
                 SELECT household_id FROM household_memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1
               ) WHERE id = $1 AND default_household_id = $2`,
              [targetUser.id, req.sessionUser.household_id]
            );
          }
        }
        const revoked = await client.query(
          `UPDATE household_invitations SET status = 'revoked', updated_at = now()
           WHERE household_id = $1 AND lower(email) = $2 AND status IN ('pending', 'accepted')
           RETURNING name`,
          [req.sessionUser.household_id, email]
        );
        if (!membershipRemoved && revoked.rowCount === 0) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Household access not found" });
        }
        removedName = targetUser?.name || revoked.rows[0]?.name || removedName;
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const emailDelivery = await sendHouseholdAccessRevokedEmail({
      email,
      name: removedName,
      ownerName: req.sessionUser.name,
      householdName
    });
    res.json({ ok: true, email: emailDelivery });
  } catch (error) {
    next(error);
  }
});

// Invites a friend added to an IOU/split for the first time. Purely a mail
// send - the friend record itself lives client-side in state.friends (the
// same generic, unvalidated state blob every other collection like ious
// already persists through), so there's nothing to look up or store here.
app.post("/api/friends/invite", requireSession, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const name = String(req.body.name || "").trim();
    const inviterName = String(req.body.inviterName || "").trim() || req.sessionUser.name;
    if (!isValidEmail(email)) return res.status(400).json({ error: "Enter a valid email" });
    const emailDelivery = await sendFriendInviteEmail({ email, name, inviterName });
    res.json({ ok: true, email: emailDelivery });
  } catch (error) {
    next(error);
  }
});

// Cosmetic only - the token alone is what resolveSharedNote() looks up, so
// a mismatched or missing slug in the URL still works, it just won't have
// the friendly title on the link when someone glances at it before opening.
function slugify(text) {
  return String(text || "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60);
}

function shareUrlForToken(token, title) {
  const slug = slugify(title);
  return `${APP_BASE_URL}/shared-notes/${token}${slug ? `/${slug}` : ""}`;
}

// Get-or-create: repeat calls for the same note return the same live token
// rather than minting a new one each time (UNIQUE(household_id, note_id) +
// ON CONFLICT DO UPDATE, the no-op SET makes RETURNING still hand back the
// existing row's token instead of nothing). Shared by both the "Copy link"
// button and the email-share flow below, which now includes the same link.
async function getOrCreateNoteShareToken(householdId, noteId, userId) {
  if (MEMORY_DB) {
    let share = memoryDb.noteShares.find((item) => item.household_id === householdId && item.note_id === noteId);
    if (!share) {
      share = { token: crypto.randomBytes(32).toString("base64url"), household_id: householdId, note_id: noteId, created_by: userId, created_at: new Date().toISOString() };
      memoryDb.noteShares.push(share);
    }
    return share.token;
  }
  const candidateToken = crypto.randomBytes(32).toString("base64url");
  const result = await pool.query(
    `INSERT INTO note_shares (token, household_id, note_id, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (household_id, note_id) DO UPDATE SET household_id = EXCLUDED.household_id
     RETURNING token`,
    [candidateToken, householdId, noteId, userId]
  );
  return result.rows[0].token;
}

// Shares a note by email to anyone, including someone with no FamilyLoop
// account - requireSession only guards against an anonymous caller
// spamming arbitrary addresses, it has nothing to do with the recipient.
// When the client sends a noteId (real, non-trashed note in the caller's
// household), a live share link is minted/reused and included in the email
// alongside the point-in-time content, so the recipient can also open the
// note directly to view, edit, and check off items rather than only reading
// a snapshot.
app.post("/api/notes/share", requireSession, async (req, res, next) => {
  try {
    const to = String(req.body.to || "").trim().toLowerCase();
    if (!isValidEmail(to)) return res.status(400).json({ error: "Enter a valid email" });
    const title = String(req.body.title || "").slice(0, 200);
    const body = String(req.body.body || "").slice(0, 20000);
    const message = String(req.body.message || "").slice(0, 2000);
    const checklist = Array.isArray(req.body.checklist)
      ? req.body.checklist.slice(0, 200).map((item) => ({ text: String(item?.text || "").slice(0, 500), done: Boolean(item?.done) })).filter((item) => item.text)
      : [];
    const senderName = req.sessionUser.name;
    const noteId = String(req.body.noteId || "").trim();
    let linkUrl = "";
    if (noteId) {
      const householdId = req.sessionUser.household_id;
      const note = await findHouseholdNoteById(householdId, noteId);
      if (note && !note.trashed) {
        const token = await getOrCreateNoteShareToken(householdId, noteId, req.sessionUser.id);
        linkUrl = shareUrlForToken(token, note.title || title);
      }
    }
    const emailDelivery = await sendNoteShareEmail({ to, title, body, checklist, senderName, message, linkUrl });
    res.json({ ok: true, email: emailDelivery, url: linkUrl });
  } catch (error) {
    next(error);
  }
});

app.post("/api/notes/share-link", requireSession, async (req, res, next) => {
  try {
    const noteId = String(req.body.noteId || "").trim();
    if (!noteId) return res.status(400).json({ error: "Missing noteId" });
    const householdId = req.sessionUser.household_id;
    const note = await findHouseholdNoteById(householdId, noteId);
    if (!note || note.trashed) return res.status(404).json({ error: "Note not found" });
    const token = await getOrCreateNoteShareToken(householdId, noteId, req.sessionUser.id);
    res.json({ ok: true, url: shareUrlForToken(token, note.title) });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/notes/share-link", requireSession, async (req, res, next) => {
  try {
    const noteId = String(req.body.noteId || "").trim();
    const householdId = req.sessionUser.household_id;
    if (MEMORY_DB) {
      memoryDb.noteShares = memoryDb.noteShares.filter((item) => !(item.household_id === householdId && item.note_id === noteId));
    } else {
      await pool.query("DELETE FROM note_shares WHERE household_id = $1 AND note_id = $2", [householdId, noteId]);
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// The changes a guest can make to a shared note, the same for the public link and for "shared with me". Each one stamps what it touched
// (server/guest-notes.js) so a household save made from an older copy cannot put the old checklist back.
function toggleNoteItem(note, itemId, done) {
  const item = (note.checklist || []).find((entry) => entry.id === itemId);
  if (!item) return { status: 404, error: "Checklist item not found." };
  if (Boolean(item.done) !== done) {
    item.done = done;
    markItem(note, item, "done");
  }
  return {};
}

function renameNoteItem(note, itemId, value) {
  const item = (note.checklist || []).find((entry) => entry.id === itemId);
  if (!item) return { status: 404, error: "Checklist item not found." };
  const text = String(value || "").trim().slice(0, 500);
  if (!text) return { status: 400, error: "Enter item text" };
  if (item.text !== text) {
    item.text = text;
    markItem(note, item, "text");
  }
  return {};
}

function addNoteItem(note, value) {
  const text = String(value || "").trim().slice(0, 500);
  if (!text) return { status: 400, error: "Enter item text" };
  if ((note.checklist || []).length >= 200) return { status: 400, error: "This checklist is full" };
  const item = addChecklistItemToNote(note, text);
  markItem(note, item, "added");
  return { item };
}

function removeNoteItem(note, itemId) {
  const items = note.checklist || [];
  const index = items.findIndex((entry) => entry.id === itemId);
  if (index === -1) return { status: 404, error: "Checklist item not found." };
  items.splice(index, 1);
  markRemoved(note, itemId);
  return {};
}

function sendNoteChange(res, outcome) {
  if (outcome.error) return res.status(outcome.status || 400).json({ error: outcome.error });
  res.json({ ok: true, ...(outcome.item ? { item: outcome.item } : {}) });
}

const LINK_GONE = "This shared note is no longer available.";

async function changeByLink(req, res, change) {
  const share = await findNoteShare(String(req.params.token || ""));
  if (!share) return res.status(404).json({ error: LINK_GONE });
  return sendNoteChange(res, await changeSharedNote(share, LINK_GONE, change));
}

// Public - no session, same reasoning as GET /shared-notes/:token above. The open page asks for this every few seconds, so people working on
// one list see each other's changes.
app.get("/api/shared-notes/:token", async (req, res, next) => {
  try {
    const resolved = await resolveSharedNote(String(req.params.token || ""));
    if (!resolved) return res.status(404).json({ error: LINK_GONE });
    res.set("Cache-Control", "no-store");
    res.json({ checklist: (resolved.note.checklist || []).map((item) => ({ id: item.id, text: item.text || "", done: Boolean(item.done), nested: Boolean(item.parentId) })) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/shared-notes/:token/toggle", async (req, res, next) => {
  try {
    await changeByLink(req, res, (note) => toggleNoteItem(note, String(req.body.itemId || ""), Boolean(req.body.done)));
  } catch (error) {
    next(error);
  }
});

// Public - no session. Lets a link recipient edit an existing item's text
// in place (same threat model as the toggle endpoint above: the token is
// the credential).
app.put("/api/shared-notes/:token/items/:itemId", async (req, res, next) => {
  try {
    await changeByLink(req, res, (note) => renameNoteItem(note, req.params.itemId, req.body.text));
  } catch (error) {
    next(error);
  }
});

// Public - no session. Adds a new top-level checklist item (parentId "" -
// the shared page has no concept of nesting, so new items always land at
// the top level regardless of where the rest of the list nests).
app.post("/api/shared-notes/:token/items", async (req, res, next) => {
  try {
    await changeByLink(req, res, (note) => addNoteItem(note, req.body.text));
  } catch (error) {
    next(error);
  }
});

// Public - no session. Deletes a checklist item entirely (as opposed to
// the toggle endpoint, which only marks it done/not done).
app.delete("/api/shared-notes/:token/items/:itemId", async (req, res, next) => {
  try {
    await changeByLink(req, res, (note) => removeNoteItem(note, req.params.itemId));
  } catch (error) {
    next(error);
  }
});

// Owner-side: who has this note been directly shared with (not counting
// the public link) - drives the "shared with" list in the Share dialog.
app.get("/api/notes/:noteId/shares", requireSession, async (req, res, next) => {
  try {
    const noteId = String(req.params.noteId || "");
    const householdId = req.sessionUser.household_id;
    const note = await findHouseholdNoteById(householdId, noteId);
    if (!note) return res.status(404).json({ error: "Note not found" });
    res.json({ shares: await listNoteUserShares(householdId, noteId) });
  } catch (error) {
    next(error);
  }
});

// Shares a note with a specific existing FamilyLoop account holder (as
// opposed to POST /api/notes/share above, which is a one-off email to
// anyone, and /api/notes/share-link, which is a public no-login link).
// The recipient sees it under their own login regardless of which
// household(s) they belong to - see GET /api/notes/shared-with-me below.
app.post("/api/notes/share-user", requireSession, async (req, res, next) => {
  try {
    const noteId = String(req.body.noteId || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!noteId) return res.status(400).json({ error: "Missing noteId" });
    if (!isValidEmail(email)) return res.status(400).json({ error: "Enter a valid email" });
    const householdId = req.sessionUser.household_id;
    const note = await findHouseholdNoteById(householdId, noteId);
    if (!note || note.trashed) return res.status(404).json({ error: "Note not found" });
    const target = await findUserByEmail(email);
    if (!target) return res.status(404).json({ error: "No FamilyLoop account with that email" });
    if (target.id === req.sessionUser.id) return res.status(400).json({ error: "That's your own account" });
    if (await isHouseholdMember(householdId, target.id)) {
      return res.status(400).json({ error: "They're already a member of this household and can already see this note" });
    }
    await createNoteUserShare(householdId, noteId, req.sessionUser.id, target.id);
    const emailDelivery = await sendNoteUserShareEmail({ to: target.email, title: note.title, senderName: req.sessionUser.name });
    res.json({ ok: true, shares: await listNoteUserShares(householdId, noteId), email: emailDelivery });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/notes/share-user", requireSession, async (req, res, next) => {
  try {
    const noteId = String(req.body.noteId || "").trim();
    const sharedWithUserId = String(req.body.sharedWithUserId || "").trim();
    const householdId = req.sessionUser.household_id;
    await removeNoteUserShare(householdId, noteId, sharedWithUserId);
    res.json({ ok: true, shares: await listNoteUserShares(householdId, noteId) });
  } catch (error) {
    next(error);
  }
});

// Recipient-side: every note directly shared with the signed-in user,
// resolved live (current title/body/checklist, not a snapshot from when
// it was shared) - same reasoning as resolveSharedNote() for the public
// link. A note that's since been trashed, or a share that's been removed,
// simply drops out of this list rather than erroring.
app.get("/api/notes/shared-with-me", requireSession, async (req, res, next) => {
  try {
    const rows = MEMORY_DB
      ? memoryDb.noteUserShares.filter((item) => item.shared_with_user_id === req.sessionUser.id)
      : (await pool.query("SELECT * FROM note_user_shares WHERE shared_with_user_id = $1", [req.sessionUser.id])).rows;
    const notes = [];
    for (const share of rows) {
      const note = (await loadHouseholdNotes(share.household_id))?.entries?.find((item) => item.id === share.note_id);
      if (!note || note.trashed) continue;
      notes.push({
        shareId: share.id,
        noteId: note.id,
        title: note.title || "",
        body: note.body || "",
        checklist: note.checklist || [],
        sharedFromHousehold: await loadHouseholdName(share.household_id)
      });
    }
    res.json({ notes });
  } catch (error) {
    next(error);
  }
});

const SHARE_GONE = "This note is no longer shared with you.";

async function changeByShare(req, res, change) {
  const share = await findNoteUserShare(req.params.shareId);
  if (!share || share.shared_with_user_id !== req.sessionUser.id) return res.status(404).json({ error: SHARE_GONE });
  return sendNoteChange(res, await changeSharedNote(share, SHARE_GONE, change));
}

app.put("/api/notes/shared-with-me/:shareId", requireSession, async (req, res, next) => {
  try {
    await changeByShare(req, res, (note) => {
      for (const [field, limit] of [["title", 200], ["body", 20000]]) {
        if (req.body[field] === undefined) continue;
        const value = String(req.body[field]).slice(0, limit);
        if (note[field] === value) continue;
        note[field] = value;
        markField(note, field);
      }
      return {};
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/notes/shared-with-me/:shareId/toggle", requireSession, async (req, res, next) => {
  try {
    await changeByShare(req, res, (note) => toggleNoteItem(note, String(req.body.itemId || ""), Boolean(req.body.done)));
  } catch (error) {
    next(error);
  }
});

app.put("/api/notes/shared-with-me/:shareId/items/:itemId", requireSession, async (req, res, next) => {
  try {
    await changeByShare(req, res, (note) => renameNoteItem(note, req.params.itemId, req.body.text));
  } catch (error) {
    next(error);
  }
});

app.post("/api/notes/shared-with-me/:shareId/items", requireSession, async (req, res, next) => {
  try {
    await changeByShare(req, res, (note) => addNoteItem(note, req.body.text));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/notes/shared-with-me/:shareId/items/:itemId", requireSession, async (req, res, next) => {
  try {
    await changeByShare(req, res, (note) => removeNoteItem(note, req.params.itemId));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/households/:id", requireSession, async (req, res, next) => {
  try {
    const householdId = String(req.params.id || "");
    if (MEMORY_DB) {
      const memberships = memoryDb.memberships.filter((membership) => membership.user_id === req.sessionUser.id);
      const membership = memberships.find((item) => item.household_id === householdId);
      if (!membership) return res.status(404).json({ error: "Household not found" });
      if (membership.role !== "owner") return res.status(403).json({ error: "Only the household owner can remove it" });
      if (memberships.length <= 1) return res.status(400).json({ error: "You must keep at least one household" });
      const memberCount = memoryDb.memberships.filter((item) => item.household_id === householdId).length;
      if (memberCount > 1) return res.status(400).json({ error: "Remove other members before deleting this household" });
      memoryDb.memberships = memoryDb.memberships.filter((item) => item.household_id !== householdId);
      memoryDb.households = memoryDb.households.filter((item) => item.id !== householdId);
      const nextHouseholdId = memoryDb.memberships.find((item) => item.user_id === req.sessionUser.id)?.household_id;
      const user = memoryDb.users.find((item) => item.id === req.sessionUser.id);
      if (user.default_household_id === householdId) user.default_household_id = nextHouseholdId;
      selectHousehold(res, nextHouseholdId);
      return res.json({ ok: true, selectedHouseholdId: nextHouseholdId });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const membershipResult = await client.query(
        `SELECT hm.role,
                (SELECT count(*)::int FROM household_memberships WHERE user_id = $1) AS user_household_count,
                (SELECT count(*)::int FROM household_memberships WHERE household_id::text = $2) AS household_member_count
         FROM household_memberships hm
         WHERE hm.user_id = $1 AND hm.household_id::text = $2`,
        [req.sessionUser.id, householdId]
      );
      const membership = membershipResult.rows[0];
      if (!membership) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Household not found" });
      }
      if (membership.role !== "owner") {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Only the household owner can remove it" });
      }
      if (membership.user_household_count <= 1) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "You must keep at least one household" });
      }
      if (membership.household_member_count > 1) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Remove other members before deleting this household" });
      }
      await client.query("DELETE FROM households WHERE id::text = $1", [householdId]);
      const nextResult = await client.query(
        "SELECT household_id FROM household_memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1",
        [req.sessionUser.id]
      );
      await client.query(
        "UPDATE users SET default_household_id = $2 WHERE id = $1 AND default_household_id::text = $3",
        [req.sessionUser.id, nextResult.rows[0].household_id, householdId]
      );
      await client.query("COMMIT");
      const nextHouseholdId = nextResult.rows[0].household_id;
      selectHousehold(res, nextHouseholdId);
      res.json({ ok: true, selectedHouseholdId: nextHouseholdId });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

app.get("/api/state", requireSession, async (req, res, next) => {
  try {
    if (MEMORY_DB) {
      const household = memoryDb.households.find((item) => item.id === req.sessionUser.household_id);
      const ownerId = memoryPrimaryOwnerId(req.sessionUser.household_id);
      let shared = memoryDb.sharedModules.find((item) => item.owner_user_id === ownerId);
      if (!shared) {
        shared = { owner_user_id: ownerId, app_state: sharedModulesFromState(household.app_state) };
        memoryDb.sharedModules.push(shared);
      }
      res.set("X-State-Version", String(household.applied_version || 0));
      return res.json(applySharedModules(household.app_state, shared.app_state));
    }

    const result = await pool.query("SELECT app_state, applied_version FROM households WHERE id = $1", [req.sessionUser.household_id]);
    const ownerId = await databasePrimaryOwnerId(pool, req.sessionUser.household_id);
    let sharedResult = await pool.query("SELECT app_state FROM user_shared_modules WHERE owner_user_id = $1", [ownerId]);
    if (sharedResult.rowCount === 0) {
      sharedResult = await pool.query(
        `INSERT INTO user_shared_modules (owner_user_id, app_state) VALUES ($1, $2)
         ON CONFLICT (owner_user_id) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id
         RETURNING app_state`,
        [ownerId, sharedModulesFromState(result.rows[0].app_state)]
      );
    }
    res.set("X-State-Version", String(result.rows[0].applied_version || 0));
    res.json(applySharedModules(result.rows[0].app_state, sharedResult.rows[0].app_state));
  } catch (error) {
    next(error);
  }
});

// A cheap way for an open app to learn that the server applied linked-account data to the household (the overnight bank sync) so it can
// reload instead of later saving a stale copy over it.
app.get("/api/state/version", requireSession, async (req, res, next) => {
  try {
    // `guest` moves when someone changes a shared note from outside; the open screen reloads for that too (without being refused on save).
    const guest = guestRevTotal(await loadHouseholdNotes(req.sessionUser.household_id));
    if (MEMORY_DB) return res.json({ version: memoryDb.households.find((item) => item.id === req.sessionUser.household_id)?.applied_version || 0, guest });
    const result = await pool.query("SELECT applied_version FROM households WHERE id = $1", [req.sessionUser.household_id]);
    res.json({ version: Number(result.rows[0]?.applied_version || 0), guest });
  } catch (error) {
    next(error);
  }
});

app.put("/api/state", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    // The client stamps every save with the household id it believed it was
    // editing when the save was scheduled. hh_household is one cookie shared
    // by the whole browser, so a household switch in one tab (or in this same
    // tab, mid-transition) can flip req.sessionUser.household_id out from
    // under a save that was queued for the previous household - reject rather
    // than silently writing one household's state into another's row.
    const declaredHouseholdId = req.get("X-Household-Id");
    if (declaredHouseholdId && declaredHouseholdId !== req.sessionUser.household_id) {
      return res.status(409).json({ error: "Household changed before this save could complete" });
    }
    // A real household state always has every one of defaultState's
    // top-level keys (see householdState()) - reject anything else outright
    // rather than overwrite a household's row with a malformed/incomplete
    // payload. Deriving the required set from defaultState itself (rather
    // than hand-picking a few "important" ones) closes exactly the gap that
    // let a save missing only `notes`/`meals` slip through and silently
    // corrupt user_shared_modules with an empty {} for those fields - this
    // is the backstop against any client-side bug (a bad render(), a race
    // during a household switch, manual testing against the wrong tab)
    // that could otherwise silently wipe real data with no way to recover.
    capHouseholdState(req.body);
    const REQUIRED_STATE_KEYS = Object.keys(defaultState);
    const missingKeys = REQUIRED_STATE_KEYS.filter((key) => !req.body || !(key in req.body));
    if (missingKeys.length > 0) {
      return res.status(400).json({ error: `Save rejected: state is missing required field(s) ${missingKeys.join(", ")}` });
    }
    // A client that names the version it loaded (X-Base-Version) is refused when the server has applied linked-account data to the household
    // since (the overnight bank sync), so it reloads instead of overwriting that. Saves from other tabs or devices do not count: those are
    // last-writer-wins as they always were. Clients that send no version (older mobile builds) save unconditionally.
    const baseHeader = req.get("X-Base-Version");
    const baseVersion = baseHeader !== undefined && /^\d+$/.test(baseHeader) ? Number(baseHeader) : null;
    const staleResponse = () => res.status(409).json({ error: "This household was updated elsewhere (for example new bank transactions applied overnight), so your screen was refreshed - repeat your last change if it is missing." });
    // A save that would drop most of the ledger is almost always an out-of-date screen (a second tab or device that loaded the household
    // before an import and keeps autosaving its older copy - every few minutes with live prices). It is refused, not applied; the screen
    // reloads the current household. A deliberate removal (the Clean up tool) says so with X-Allow-Shrink.
    const allowShrink = req.get("X-Allow-Shrink") === "1";
    const incomingLedger = Array.isArray(req.body.transactions) ? req.body.transactions.length : 0;
    const shrinkResponse = (existing) => res.status(409).json({ error: `This household was updated elsewhere - saving this screen would have removed most of your ledger (${incomingLedger} of ${existing} transactions), so it was refused and the screen refreshed. Nothing was lost.` });
    const SHRINK_GUARD_MIN_ROWS = 40;
    // Entries that came from a linked bank (they carry the bank's transaction id) are never dropped by a save unless the person asked for that
    // (deleting the entry, moving it to Transfers, splitting it entirely with friends, or Clean up all send X-Allow-Shrink). An out-of-date
    // screen that simply does not have them yet is refused instead.
    const incomingBankIds = new Set((Array.isArray(req.body.transactions) ? req.body.transactions : []).map((transaction) => transaction?.externalId).filter(Boolean));
    const droppedBankEntries = (storedIds) => (allowShrink ? 0 : storedIds.filter((id) => !incomingBankIds.has(id)).length);
    const droppedResponse = (count) => res.status(409).json({ error: `This household was updated elsewhere - saving this screen would have removed ${count} bank-imported ledger entr${count === 1 ? "y" : "ies"}, so it was refused and the screen refreshed. Nothing was lost. (Deleting an entry yourself still works.)` });
    if (MEMORY_DB) {
      const household = memoryDb.households.find((item) => item.id === req.sessionUser.household_id);
      if (baseVersion !== null && baseVersion !== (household.applied_version || 0)) return staleResponse();
      const existingLedger = Array.isArray(household.app_state?.transactions) ? household.app_state.transactions.length : 0;
      if (!allowShrink && existingLedger >= SHRINK_GUARD_MIN_ROWS && incomingLedger < existingLedger * 0.5) return shrinkResponse(existingLedger);
      const droppedMem = droppedBankEntries((household.app_state?.transactions || []).map((transaction) => transaction?.externalId).filter(Boolean));
      if (droppedMem) return droppedResponse(droppedMem);
      const ownerId = memoryPrimaryOwnerId(req.sessionUser.household_id);
      const stored = applySharedModules(household.app_state, memoryDb.sharedModules.find((item) => item.owner_user_id === ownerId)?.app_state);
      const merged = mergeGuestNotes(req.body.notes, stored.notes);
      writeMemoryHouseholdState(household, req.body);
      await syncNotificationJobs({ householdId: req.sessionUser.household_id, appState: req.body, user: req.sessionUser });
      res.set("X-State-Version", String(household.applied_version || 0));
      return res.json({ ok: true, ...(merged ? { merged: true } : {}) });
    }

    if (!allowShrink) {
      const existing = await pool.query("SELECT jsonb_array_length(COALESCE(app_state->'transactions', '[]'::jsonb)) AS ledger FROM households WHERE id = $1", [req.sessionUser.household_id]);
      const existingLedger = Number(existing.rows[0]?.ledger || 0);
      if (existingLedger >= SHRINK_GUARD_MIN_ROWS && incomingLedger < existingLedger * 0.5) return shrinkResponse(existingLedger);
      const storedBankIds = await pool.query("SELECT t->>'externalId' AS id FROM households, jsonb_array_elements(COALESCE(app_state->'transactions', '[]'::jsonb)) AS t WHERE households.id = $1 AND t->>'externalId' IS NOT NULL", [req.sessionUser.household_id]);
      const droppedDb = droppedBankEntries(storedBankIds.rows.map((row) => row.id));
      if (droppedDb) return droppedResponse(droppedDb);
    }
    // Read and written under one lock, so a shared note changed by someone else while this was on its way is laid over it, not erased.
    const saved = await withLockedHousehold(req.sessionUser.household_id, async (stored, write, appliedVersion) => {
      if (!stored || (baseVersion !== null && baseVersion !== appliedVersion)) return { stale: true };
      const merged = mergeGuestNotes(req.body.notes, stored.notes);
      await write(req.body);
      return { merged, appliedVersion };
    });
    if (saved.stale) return staleResponse();
    await syncNotificationJobs({ householdId: req.sessionUser.household_id, appState: req.body, user: req.sessionUser });
    res.set("X-State-Version", String(saved.appliedVersion));
    res.json({ ok: true, ...(saved.merged ? { merged: true } : {}) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/private-data", requireSession, async (req, res, next) => {
  try {
    if (MEMORY_DB) {
      let record = memoryDb.privateData.find((item) => item.user_id === req.sessionUser.id);
      if (!record) {
        record = { user_id: req.sessionUser.id, ...defaultPrivateData() };
        memoryDb.privateData.push(record);
      }
      return res.json({ journal: record.journal, plans: plansForBrowser(record.plans) });
    }

    const defaults = defaultPrivateData();
    const result = await pool.query(
      `INSERT INTO user_private_data (user_id, journal, plans) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
       RETURNING journal, plans`,
      [req.sessionUser.id, defaults.journal, defaults.plans]
    );
    // Connected Canvas links stay on the server: the browser gets the feeds without their (secret) links.
    res.json({ ...result.rows[0], plans: plansForBrowser(result.rows[0].plans) });
  } catch (error) {
    next(error);
  }
});

app.put("/api/private-data/journal", requireSession, async (req, res, next) => {
  try {
    const validationError = validateJournalPayload(req.body);
    if (validationError) return res.status(400).json({ error: validationError });

    if (MEMORY_DB) {
      let record = memoryDb.privateData.find((item) => item.user_id === req.sessionUser.id);
      if (record) record.journal = req.body;
      else memoryDb.privateData.push({ user_id: req.sessionUser.id, journal: req.body, plans: defaultPrivateData().plans });
      return res.json({ ok: true });
    }

    await pool.query(
      `INSERT INTO user_private_data (user_id, journal, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET journal = EXCLUDED.journal, updated_at = now()`,
      [req.sessionUser.id, req.body]
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// The user's private Plan data as stored (with the encrypted Canvas links), and a way to write it back. Used by the Canvas routes.
async function loadStoredPlans(userId) {
  if (MEMORY_DB) return memoryDb.privateData.find((item) => item.user_id === userId)?.plans || null;
  const result = await pool.query("SELECT plans FROM user_private_data WHERE user_id = $1", [userId]);
  return result.rows[0]?.plans || null;
}
async function saveStoredPlans(userId, plans) {
  if (MEMORY_DB) {
    const record = memoryDb.privateData.find((item) => item.user_id === userId);
    if (record) record.plans = plans;
    else memoryDb.privateData.push({ user_id: userId, journal: defaultPrivateData().journal, plans });
    return;
  }
  await pool.query(
    `INSERT INTO user_private_data (user_id, plans, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET plans = EXCLUDED.plans, updated_at = now()`,
    [userId, plans]
  );
}

app.put("/api/private-data/plans", requireSession, async (req, res, next) => {
  try {
    // A save from the browser never changes the connected Canvas links (it only ever held them without their secret links): the stored ones are kept.
    const plans = plansWithStoredFeeds(req.body, await loadStoredPlans(req.sessionUser.id));
    if (plans.alertChannels !== undefined) plans.alertChannels = cleanAlertChannels(plans.alertChannels);
    await saveStoredPlans(req.sessionUser.id, plans);
    // A reminder that fails to schedule must not fail the save itself.
    await syncPlanReminderJobs({ userId: req.sessionUser.id, email: req.sessionUser.email, householdId: req.sessionUser.household_id, plans, replace: true })
      .catch((error) => console.error("Plan reminder sync failed:", error.message));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// School (Canvas): a child's assignments (calendar feed) and course announcements (RSS feeds) for Plan; see server/canvas-feeds.js.
const canvas = registerCanvasRoutes({
  app, requireSession, loadPlans: loadStoredPlans, savePlans: saveStoredPlans,
  limiter: createImportLimiter({ max: 60, windowMs: 60 * 60 * 1000 }),
  encryptionKey: process.env.LINK_ENCRYPTION_KEY,
  extraHosts: String(process.env.CANVAS_EXTRA_HOSTS || "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean),
  allowLocal: process.env.NODE_ENV === "test" && process.env.CANVAS_ALLOW_LOCAL_HOSTS === "true"
});

// The daily school email, for people who turned it on in Plan, School. Called by Cloud Scheduler each morning; one email per person per day, and
// none when nothing is due today or tomorrow and nothing new was announced.
app.post("/api/internal/school/digest", requireNotificationSecret, async (req, res, next) => {
  try {
    const people = [];
    if (MEMORY_DB) {
      for (const record of memoryDb.privateData) {
        if (record.plans?.canvasDigest !== true) continue;
        const user = memoryDb.users.find((item) => item.id === record.user_id);
        const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
        if (user) people.push({ userId: user.id, email: user.email, householdId: membership?.household_id, plans: record.plans });
      }
    } else {
      const rows = await pool.query(
        `SELECT p.user_id, p.plans, u.email,
                (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
         FROM user_private_data p JOIN users u ON u.id = p.user_id
         WHERE p.plans->>'canvasDigest' = 'true'`
      );
      rows.rows.forEach((row) => people.push({ userId: row.user_id, email: row.email, householdId: row.household_id, plans: row.plans }));
    }
    let sent = 0;
    let skipped = 0;
    for (const person of people) {
      const lastAt = Date.parse(person.plans?.canvasServer?.digestAt || "");
      if (Number.isFinite(lastAt) && Date.now() - lastAt < 20 * 3600 * 1000) { skipped += 1; continue; }
      if (!(person.plans?.canvasFeeds || []).length) { skipped += 1; continue; }
      try {
        const found = await canvas.readItems(person.plans);
        const digest = buildSchoolDigest({ assignments: found.assignments, announcements: found.announcements, timeZone: person.householdId ? await householdTimeZone(person.householdId) : "UTC" });
        if (!digest) { skipped += 1; continue; }
        const result = await sendTransactionalEmail({ to: person.email, subject: digest.subject, text: digest.text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(digest.text)}</pre>` });
        if (result?.error) { skipped += 1; continue; }
        const latest = (await loadStoredPlans(person.userId)) || person.plans;
        await saveStoredPlans(person.userId, { ...latest, canvasServer: { ...(latest.canvasServer || {}), digestAt: new Date().toISOString() } });
        sent += 1;
      } catch (error) {
        console.error("School digest failed for one person:", error.message);
      }
    }
    res.json({ ok: true, sent, skipped });
  } catch (error) {
    next(error);
  }
});

// The monthly summary email, for people who turned it on in Profile. Called by Cloud Scheduler on the first days of each month; one email per
// person per month (the month just ended is recorded, so a repeat call or a catch-up day sends nothing twice). The journal contributes counts only.
app.post("/api/internal/monthly-digest", requireNotificationSecret, async (req, res, next) => {
  try {
    const people = [];
    if (MEMORY_DB) {
      for (const record of memoryDb.privateData) {
        if (record.plans?.monthlyDigest !== true) continue;
        const user = memoryDb.users.find((item) => item.id === record.user_id);
        const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
        if (user) people.push({ userId: user.id, email: user.email, name: user.name || "", householdId: membership?.household_id, plans: record.plans, journal: record.journal });
      }
    } else {
      const rows = await pool.query(
        `SELECT p.user_id, p.plans, p.journal, u.email, u.name,
                (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
         FROM user_private_data p JOIN users u ON u.id = p.user_id
         WHERE p.plans->>'monthlyDigest' = 'true'`
      );
      rows.rows.forEach((row) => people.push({ userId: row.user_id, email: row.email, name: row.name || "", householdId: row.household_id, plans: row.plans, journal: row.journal }));
    }
    let sent = 0;
    let skipped = 0;
    for (const person of people) {
      try {
        if (!person.householdId) { skipped += 1; continue; }
        const timeZone = await householdTimeZone(person.householdId);
        const monthKey = lastMonthKey(new Date(), timeZone);
        if (person.plans?.monthlyServer?.monthKey === monthKey) { skipped += 1; continue; }
        const loaded = await loadHouseholdStateVersioned(person.householdId);
        if (!loaded) { skipped += 1; continue; }
        const digest = buildMonthlyDigest({ state: loaded.state, journalEntries: person.journal?.entries || [], monthKey, name: String(person.name || "").split(" ")[0] });
        // Nothing to say still counts as handled for the month, so it is not retried every day.
        if (digest) {
          const result = await sendTransactionalEmail({ to: person.email, subject: digest.subject, text: digest.text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(digest.text)}</pre>` });
          if (result?.error) { skipped += 1; continue; }
          sent += 1;
        } else {
          skipped += 1;
        }
        const latest = (await loadStoredPlans(person.userId)) || person.plans;
        await saveStoredPlans(person.userId, { ...latest, monthlyServer: { monthKey, sentAt: new Date().toISOString() } });
      } catch (error) {
        console.error("Monthly digest failed for one person:", error.message);
      }
    }
    let backups = 0;
    try { backups = await runMonthlyBackups(); } catch (error) { console.error("Monthly backups failed:", error.message); }
    res.json({ ok: true, sent, skipped, backups });
  } catch (error) {
    next(error);
  }
});

// The backup zip (budget, transactions, shared expenses, assets and debts, notes, recipes; never the journal) as one Buffer, in the same layout the page's
// "Download everything" makes, so "Add what is missing from a backup zip" reads it back.
async function backupZipBuffer(files) {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const chunks = [];
  archive.on("data", (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve, reject) => { archive.on("end", resolve); archive.on("error", reject); });
  files.forEach((file) => archive.append(Buffer.from(file.text, "utf8"), { name: file.name }));
  await archive.finalize();
  await finished;
  return Buffer.concat(chunks);
}

async function sendBackupEmail({ email, householdId, name }) {
  const loaded = householdId ? await loadHouseholdStateVersioned(householdId) : null;
  if (!loaded) return { error: "No household found" };
  const timeZone = await householdTimeZone(householdId);
  const { today } = backupMonthKey(new Date(), timeZone);
  const zip = await backupZipBuffer(backupFilesFromState(loaded.state, today));
  const first = String(name || "").split(" ")[0];
  const text = `${first ? `Hi ${first},\n\n` : ""}Your FamilyLoop backup for ${today} is attached: a zip with your budget, transactions, shared expenses, assets and debts, notes and recipes. The spreadsheets open in Excel or Numbers.\n\nTo put it back: FamilyLoop > Profile > Your data > "Add what is missing from a backup zip". It only adds what is missing and never deletes anything. Your journal is not included.\n\nThis zip holds your household's money details: keep it somewhere private. You can turn this email off in Profile.`;
  return sendTransactionalEmail({ to: email, subject: `Your FamilyLoop backup, ${today}`, text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`, attachments: [{ filename: `familyloop-backup-${today}.zip`, content: zip, contentType: "application/zip" }] });
}

// The monthly backup email, for people who turned it on in Profile: sent once per calendar month, by the same scheduler job as the monthly summary
// (which runs on the 1st to 3rd), then recorded in plans.backupServer (the browser never writes that).
async function runMonthlyBackups() {
  const people = [];
  if (MEMORY_DB) {
    for (const record of memoryDb.privateData) {
      if (record.plans?.monthlyBackup !== true) continue;
      const user = memoryDb.users.find((item) => item.id === record.user_id);
      const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
      if (user) people.push({ userId: user.id, email: user.email, name: user.name || "", householdId: membership?.household_id, plans: record.plans });
    }
  } else {
    const rows = await pool.query(
      `SELECT p.user_id, p.plans, u.email, u.name,
              (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
       FROM user_private_data p JOIN users u ON u.id = p.user_id
       WHERE p.plans->>'monthlyBackup' = 'true'`
    );
    rows.rows.forEach((row) => people.push({ userId: row.user_id, email: row.email, name: row.name || "", householdId: row.household_id, plans: row.plans }));
  }
  let sent = 0;
  for (const person of people) {
    try {
      if (!person.householdId) continue;
      const { monthKey } = backupMonthKey(new Date(), await householdTimeZone(person.householdId));
      if (person.plans?.backupServer?.monthKey === monthKey) continue;
      const result = await sendBackupEmail({ email: person.email, householdId: person.householdId, name: person.name });
      if (!result || result.error) continue;
      sent += 1;
      const latest = (await loadStoredPlans(person.userId)) || person.plans;
      await saveStoredPlans(person.userId, { ...latest, backupServer: { monthKey, sentAt: new Date().toISOString() } });
    } catch (error) {
      console.error("Monthly backup failed for one person:", error.message);
    }
  }
  return sent;
}

// "Send me a backup now" from Profile: to the signed-in person's own address only (nothing is recorded, so the monthly one still goes).
const backupEmailLimiter = createImportLimiter({ max: 3, windowMs: 60 * 60 * 1000 });
app.post("/api/backup-email/send", requireSession, async (req, res, next) => {
  try {
    if (!backupEmailLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have asked for several backups in the last hour - try again a little later" });
    const result = await sendBackupEmail({ email: req.sessionUser.email, householdId: req.sessionUser.household_id, name: req.sessionUser.name });
    if (!result || result.error) return res.status(result && result.error === "No household found" ? 404 : 502).json({ error: result && result.error === "No household found" ? "No household found" : "The email could not be sent. Try again in a moment." });
    res.json({ ok: true, message: `A backup is on its way to ${req.sessionUser.email}.` });
  } catch (error) {
    next(error);
  }
});

// A sample of the monthly summary, sent to the signed-in person's own address on request from Profile (nothing is recorded, so the real one still goes).
const monthlySampleLimiter = createImportLimiter({ max: 5, windowMs: 60 * 60 * 1000 });
app.post("/api/monthly-digest/sample", requireSession, async (req, res, next) => {
  try {
    if (!monthlySampleLimiter.take(req.sessionUser.id)) return res.status(429).json({ error: "You have asked for several samples in the last hour - try again a little later" });
    const householdId = req.sessionUser.household_id;
    const loaded = householdId ? await loadHouseholdStateVersioned(householdId) : null;
    if (!loaded) return res.status(404).json({ error: "No household found" });
    const timeZone = await householdTimeZone(householdId);
    const journal = MEMORY_DB
      ? memoryDb.privateData.find((item) => item.user_id === req.sessionUser.id)?.journal
      : (await pool.query("SELECT journal FROM user_private_data WHERE user_id = $1", [req.sessionUser.id])).rows[0]?.journal;
    const monthKey = lastMonthKey(new Date(), timeZone);
    const digest = buildMonthlyDigest({ state: loaded.state, journalEntries: journal?.entries || [], monthKey, name: String(req.sessionUser.name || "").split(" ")[0] });
    if (!digest) return res.json({ ok: true, sent: false, message: "There is nothing to summarise for last month yet (no spending, net worth items or journal entries)." });
    const result = await sendTransactionalEmail({ to: req.sessionUser.email, subject: `[Sample] ${digest.subject}`, text: digest.text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(digest.text)}</pre>` });
    if (result?.error) return res.status(502).json({ error: "The email could not be sent. Try again in a moment." });
    res.json({ ok: true, sent: true, message: `A sample for ${digest.subject.replace(/^Your | in FamilyLoop$/g, "")} is on its way to ${req.sessionUser.email}.` });
  } catch (error) {
    next(error);
  }
});

// The overspend alert email, for people who turned it on in Profile. Called daily by Cloud Scheduler; one email per person per day, only when a budget
// line newly reached 80% or 100% of its planned amount this month. What was already sent is recorded (per month) so nothing repeats.
app.post("/api/internal/overspend-alerts", requireNotificationSecret, async (req, res, next) => {
  try {
    const people = [];
    if (MEMORY_DB) {
      for (const record of memoryDb.privateData) {
        if (record.plans?.overspendAlert !== true) continue;
        const user = memoryDb.users.find((item) => item.id === record.user_id);
        const membership = memoryDb.memberships.find((item) => item.user_id === record.user_id);
        if (user) people.push({ userId: user.id, email: user.email, name: user.name || "", householdId: membership?.household_id, plans: record.plans });
      }
    } else {
      const rows = await pool.query(
        `SELECT p.user_id, p.plans, u.email, u.name,
                (SELECT household_id FROM household_memberships m WHERE m.user_id = p.user_id ORDER BY m.created_at ASC LIMIT 1) AS household_id
         FROM user_private_data p JOIN users u ON u.id = p.user_id
         WHERE p.plans->>'overspendAlert' = 'true'`
      );
      rows.rows.forEach((row) => people.push({ userId: row.user_id, email: row.email, name: row.name || "", householdId: row.household_id, plans: row.plans }));
    }
    let sent = 0;
    let skipped = 0;
    for (const person of people) {
      try {
        if (!person.householdId) { skipped += 1; continue; }
        const timeZone = await householdTimeZone(person.householdId);
        const monthKey = currentMonthKey(new Date(), timeZone);
        const loaded = await loadHouseholdStateVersioned(person.householdId);
        if (!loaded) { skipped += 1; continue; }
        const already = person.plans?.alertServer?.monthKey === monthKey ? person.plans.alertServer.sent || [] : [];
        const fresh = newOverspend(overspendLines(loaded.state, monthKey), already);
        const email = buildOverspendEmail({ lines: fresh, monthKey, currency: loaded.state.household?.currency, name: String(person.name || "").split(" ")[0] });
        if (!email) { skipped += 1; continue; }
        if (!(await deliverAlert(person, "overspendAlert", { subject: email.subject, text: email.text }))) { skipped += 1; continue; }
        const latest = (await loadStoredPlans(person.userId)) || person.plans;
        await saveStoredPlans(person.userId, { ...latest, alertServer: { monthKey, sent: [...new Set([...already, ...fresh.map((line) => `${line.id}:${line.level}`)])] } });
        sent += 1;
      } catch (error) {
        console.error("Overspend alert failed for one person:", error.message);
      }
    }
    res.json({ ok: true, sent, skipped });
  } catch (error) {
    next(error);
  }
});

// Emails people who asked (Profile) about documents that are about to run out: 30 days ahead, a week ahead and on the day, each once per date.
async function sendExpiryReminders() {
  let sent = 0;
  for (const person of await peopleWithPlanFlag("expiryReminders")) {
    try {
      if (!person.householdId) continue;
      const todayKey = todayKeyIn(await householdTimeZone(person.householdId));
      const ownerId = MEMORY_DB ? memoryPrimaryOwnerId(person.householdId) : await databasePrimaryOwnerId(pool, person.householdId);
      const already = new Set(person.plans?.expiryServer?.sent || []);
      const keyFor = (document) => `${document.id}:${document.expiryDate}:${expiryStage(document.days)}`;
      const due = expiringDocuments((await loadOwnerDocuments(ownerId)).map(toClientDocument), todayKey).filter((document) => !already.has(keyFor(document)));
      if (!due.length) continue;
      const lines = due.map((document) => `  - ${document.name}: ${expiryWhen(document.days)} (${document.expiryDate})`);
      const text = [`${person.name ? `Hi ${String(person.name).split(" ")[0]}, these` : "These"} documents need a look:`, "", ...lines, "", "Open Documents in FamilyLoop to see them or set a new date.", "You are getting this because you turned on expiry reminders in Profile. Turn them off there any time."].join("\n");
      const subject = due.length === 1 ? `${due[0].name} ${expiryWhen(due[0].days)}` : `${due.length} documents are expiring`;
      if (!(await deliverAlert(person, "expiryReminders", { subject, text }))) continue;
      const latest = (await loadStoredPlans(person.userId)) || person.plans;
      await saveStoredPlans(person.userId, { ...latest, expiryServer: { sent: [...already, ...due.map(keyFor)].slice(-120) } });
      sent += 1;
    } catch (error) {
      console.error("Expiry reminder failed for one person:", error.message);
    }
  }
  return sent;
}

// Emails (and pushes) people who turned on odd-charge alerts in Profile: a charge far above its payee's usual, or a new monthly subscription. Each charge once.
async function sendOddChargeAlerts() {
  let sent = 0;
  for (const person of await peopleWithPlanFlag("oddChargeAlerts")) {
    try {
      if (!person.householdId) continue;
      const loaded = await loadHouseholdStateVersioned(person.householdId);
      if (!loaded) continue;
      const todayKey = todayKeyIn(await householdTimeZone(person.householdId));
      const already = person.plans?.oddServer?.sent || [];
      const fresh = newOddCharges(loaded.state, todayKey, already);
      const email = buildOddChargeEmail({ charges: fresh, currency: loaded.state.household?.currency, name: String(person.name || "").split(" ")[0] });
      if (!email) continue;
      if (!(await deliverAlert(person, "oddChargeAlerts", { subject: email.subject, text: email.text }))) continue;
      const latest = (await loadStoredPlans(person.userId)) || person.plans;
      await saveStoredPlans(person.userId, { ...latest, oddServer: { sent: [...already, ...fresh.map((charge) => charge.id)].slice(-120) } });
      sent += 1;
    } catch (error) {
      console.error("Odd-charge alert failed for one person:", error.message);
    }
  }
  return sent;
}

// Bill reminders, for people who turned them on in Profile. Called daily by Cloud Scheduler: an email and a phone notification two days before a monthly
// bill is due when it is unpaid, and the day after it was due when it still is. What was sent is recorded so a retry never repeats it.
app.post("/api/internal/bill-reminders", requireNotificationSecret, async (req, res, next) => {
  try {
    let sent = 0;
    let skipped = 0;
    for (const person of await peopleWithPlanFlag("billReminders")) {
      try {
        if (!person.householdId) { skipped += 1; continue; }
        const timeZone = await householdTimeZone(person.householdId);
        const todayKey = todayKeyIn(timeZone);
        const loaded = await loadHouseholdStateVersioned(person.householdId);
        if (!loaded) { skipped += 1; continue; }
        const found = billReminders(loaded.state, todayKey);
        const already = new Set(person.plans?.billServer?.sent || []);
        const soon = found.soon.filter((bill) => !already.has(`${bill.id}:soon:${bill.dueDate}`));
        const late = found.late.filter((bill) => !already.has(`${bill.id}:late:${bill.dueDate}`));
        const email = buildBillEmail({ soon, late, currency: loaded.state.household?.currency, name: String(person.name || "").split(" ")[0] });
        if (!email) { skipped += 1; continue; }
        if (!(await deliverAlert(person, "billReminders", { subject: email.subject, text: email.text, push: email.push }))) { skipped += 1; continue; }
        const latest = (await loadStoredPlans(person.userId)) || person.plans;
        const sentKeys = [...already, ...soon.map((bill) => `${bill.id}:soon:${bill.dueDate}`), ...late.map((bill) => `${bill.id}:late:${bill.dueDate}`)].slice(-80);
        await saveStoredPlans(person.userId, { ...latest, billServer: { sent: sentKeys } });
        sent += 1;
      } catch (error) {
        console.error("Bill reminder failed for one person:", error.message);
      }
    }
    // The same daily run also tells people about documents that are expiring.
    const expiring = await sendExpiryReminders();
    // ...and about charges that look unusual.
    const oddCharges = await sendOddChargeAlerts();
    res.json({ ok: true, sent, skipped, ...(expiring ? { expiring } : {}), ...(oddCharges ? { oddCharges } : {}) });
  } catch (error) {
    next(error);
  }
});

// The weekly summary email, for people who turned it on in Profile. Called by Cloud Scheduler on Sunday mornings; never twice within 5 days.
app.post("/api/internal/weekly-digest", requireNotificationSecret, async (req, res, next) => {
  try {
    let sent = 0;
    let skipped = 0;
    for (const person of await peopleWithPlanFlag("weeklyDigest")) {
      try {
        if (!person.householdId) { skipped += 1; continue; }
        const lastAt = Date.parse(person.plans?.weeklyServer?.sentAt || "");
        if (Number.isFinite(lastAt) && Date.now() - lastAt < 5 * 86400000) { skipped += 1; continue; }
        const timeZone = await householdTimeZone(person.householdId);
        const loaded = await loadHouseholdStateVersioned(person.householdId);
        if (!loaded) { skipped += 1; continue; }
        const digest = buildWeeklyDigest({ state: loaded.state, todayKey: todayKeyIn(timeZone), name: String(person.name || "").split(" ")[0] });
        if (digest) {
          const result = await sendTransactionalEmail({ to: person.email, subject: digest.subject, text: digest.text, html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(digest.text)}</pre>` });
          if (result?.error) { skipped += 1; continue; }
          sent += 1;
        } else {
          skipped += 1;
        }
        const latest = (await loadStoredPlans(person.userId)) || person.plans;
        await saveStoredPlans(person.userId, { ...latest, weeklyServer: { sentAt: new Date().toISOString() } });
      } catch (error) {
        console.error("Weekly digest failed for one person:", error.message);
      }
    }
    res.json({ ok: true, sent, skipped });
  } catch (error) {
    next(error);
  }
});

app.post("/api/push-devices", requireSession, async (req, res, next) => {
  try {
    const token = String(req.body?.token || "").trim();
    const platform = String(req.body?.platform || "unknown").trim() || "unknown";
    if (!token) return res.status(400).json({ error: "A push token is required" });

    if (MEMORY_DB) {
      const existing = memoryDb.pushDevices.find((device) => device.token === token);
      if (existing) {
        existing.user_id = req.sessionUser.id;
        existing.platform = platform;
        existing.updated_at = new Date().toISOString();
      } else {
        memoryDb.pushDevices.push({ id: crypto.randomUUID(), user_id: req.sessionUser.id, token, platform, updated_at: new Date().toISOString() });
      }
      return res.json({ ok: true });
    }

    await pool.query(
      `INSERT INTO push_devices (user_id, token, platform, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now()`,
      [req.sessionUser.id, token, platform]
    );
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Documents are private per-household storage - session-gated signed URLs,
// served from a different origin (storage.googleapis.com) than the app
// itself - not public file hosting, so this blocks only the narrow set of
// types a browser could actually execute if a household member opened one
// directly (HTML/script/executable) rather than maintaining an allowlist.
// An allowlist kept failing real "+ Upload folder" picks (webkitdirectory,
// or an OS folder drag-and-drop) one new extension at a time - a design-
// handoff folder alone can carry zips, SVGs, and half a dozen other types
// a household has every reason to expect just work, and the allowlist
// rejected each one with the same opaque "Unsupported file type" until
// added by hand. See docs/consumer-guide.md and this file's earlier
// "application/octet-stream" addition for the same private-storage
// reasoning this generalizes.
const BLOCKED_DOCUMENT_CONTENT_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "application/x-msdownload",
  "application/x-msdos-program",
  "application/x-executable",
  "application/vnd.microsoft.portable-executable",
  "application/x-sh",
  "application/x-bat",
  "application/x-msi"
]);
const MAX_DOCUMENT_SIZE_BYTES = 500 * 1024 * 1024;

// Documents are family-wide (see sharedModulesFromState's comment on
// Decisions for the same reasoning) -- scoped by the household's primary
// owner so they read the same no matter which of the owner's households is
// currently selected, instead of by whichever household_id a file happened
// to be added under.
async function resolveOwnerId(req) {
  return MEMORY_DB
    ? memoryPrimaryOwnerId(req.sessionUser.household_id)
    : await databasePrimaryOwnerId(pool, req.sessionUser.household_id);
}

async function loadOwnerFolders(ownerId) {
  if (MEMORY_DB) {
    return memoryDb.documentFolders.filter((item) => item.owner_user_id === ownerId);
  }
  const result = await pool.query("SELECT * FROM document_folders WHERE owner_user_id = $1", [ownerId]);
  return result.rows;
}

// Documents only store uploaded_by/last_opened_by as user ids; this attaches
// the display names the client needs (e.g. "You opened" / "Priya opened")
// without every route that touches a document having to repeat the lookup.
// Mutates each row in place (rather than returning copies) since the
// MEMORY_DB routes hold onto the exact object references returned here and
// mutate them directly to persist changes (e.g. document.status = "ready") -
// a spread copy would silently break that.
async function attachDocumentNames(rows) {
  if (!rows.length) return rows;
  const ids = [...new Set(rows.flatMap((row) => [row.uploaded_by, row.last_opened_by]).filter(Boolean))];
  if (!ids.length) return rows;
  let byId;
  if (MEMORY_DB) {
    byId = new Map(memoryDb.users.map((user) => [user.id, user.name]));
  } else {
    const result = await pool.query("SELECT id, name FROM users WHERE id = ANY($1)", [ids]);
    byId = new Map(result.rows.map((user) => [user.id, user.name]));
  }
  rows.forEach((row) => {
    row.uploaded_by_name = byId.get(row.uploaded_by) || null;
    row.last_opened_by_name = byId.get(row.last_opened_by) || null;
  });
  return rows;
}

async function loadOwnerDocuments(ownerId) {
  const rows = MEMORY_DB
    ? memoryDb.documents.filter((item) => item.owner_user_id === ownerId)
    : (await pool.query("SELECT * FROM documents WHERE owner_user_id = $1", [ownerId])).rows;
  return attachDocumentNames(rows);
}

function toClientFolder(folder) {
  return {
    id: folder.id,
    householdId: folder.household_id,
    parentId: folder.parent_id,
    name: folder.name,
    wealthItemType: folder.wealth_item_type,
    wealthItemId: folder.wealth_item_id,
    createdAt: folder.created_at
  };
}

function toClientDocument(document) {
  return {
    id: document.id,
    householdId: document.household_id,
    uploadedBy: document.uploaded_by,
    uploadedByName: document.uploaded_by_name || null,
    folderId: document.folder_id,
    noteId: document.note_id,
    wealthItemType: document.wealth_item_type,
    wealthItemId: document.wealth_item_id,
    name: document.name,
    description: document.description,
    contentType: document.content_type,
    sizeBytes: document.size_bytes,
    status: document.status,
    lastOpenedBy: document.last_opened_by || null,
    lastOpenedByName: document.last_opened_by_name || null,
    lastOpenedAt: document.last_opened_at || null,
    expiryDate: document.expiry_date || null,
    createdAt: document.created_at,
    updatedAt: document.updated_at
  };
}

async function loadHouseholdAppState(householdId) {
  if (MEMORY_DB) {
    return memoryDb.households.find((item) => item.id === householdId)?.app_state;
  }
  const result = await pool.query("SELECT app_state FROM households WHERE id = $1", [householdId]);
  return result.rows[0]?.app_state;
}

// The overnight bank sync reads a household (with state_version, which every write moves) the way GET /api/state serves it (the owner's shared modules - notes, meals, calendar,
// decisions - laid over the household's own row) together with the version it read, and writes back only if nobody wrote in between.
// The shared modules are re-read and laid over again at write time, so a note edited from another household while the sync was busy
// is not overwritten by the copy the sync read earlier.
async function loadHouseholdStateVersioned(householdId) {
  if (MEMORY_DB) {
    const household = memoryDb.households.find((item) => item.id === householdId);
    if (!household) return null;
    const shared = memoryDb.sharedModules.find((item) => item.owner_user_id === memoryPrimaryOwnerId(householdId));
    return { state: applySharedModules(household.app_state, shared?.app_state), version: household.state_version || 0 };
  }
  const result = await pool.query("SELECT app_state, state_version FROM households WHERE id = $1", [householdId]);
  if (!result.rows[0]) return null;
  const ownerId = await databasePrimaryOwnerId(pool, householdId);
  const shared = await pool.query("SELECT app_state FROM user_shared_modules WHERE owner_user_id = $1", [ownerId]);
  return { state: applySharedModules(result.rows[0].app_state, shared.rows[0]?.app_state), version: Number(result.rows[0].state_version || 0) };
}

async function saveHouseholdStateIfVersion(householdId, appState, version) {
  if (MEMORY_DB) {
    const household = memoryDb.households.find((item) => item.id === householdId);
    if (!household || (household.state_version || 0) !== version) return false;
    const shared = memoryDb.sharedModules.find((item) => item.owner_user_id === memoryPrimaryOwnerId(householdId));
    writeMemoryHouseholdState(household, applySharedModules(appState, shared?.app_state));
    household.applied_version = (household.applied_version || 0) + 1;
    return true;
  }
  const ownerId = await databasePrimaryOwnerId(pool, householdId);
  const shared = await pool.query("SELECT app_state FROM user_shared_modules WHERE owner_user_id = $1", [ownerId]);
  const next = applySharedModules(appState, shared.rows[0]?.app_state);
  const written = await pool.query("UPDATE households SET app_state = $1, updated_at = now(), state_version = state_version + 1, applied_version = applied_version + 1 WHERE id = $2 AND state_version = $3::bigint", [next, householdId, version]);
  if (written.rowCount === 0) return false;
  await pool.query(
    `INSERT INTO user_shared_modules (owner_user_id, app_state, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (owner_user_id) DO UPDATE SET app_state = EXCLUDED.app_state, updated_at = now()`,
    [ownerId, sharedModulesFromState(next)]
  );
  return true;
}

// The notes as the household's own screens see them: the owner's shared modules laid over the household's row (see applySharedModules).
async function loadHouseholdNotes(householdId) {
  if (MEMORY_DB) {
    const household = memoryDb.households.find((item) => item.id === householdId);
    if (!household) return null;
    const shared = memoryDb.sharedModules.find((item) => item.owner_user_id === memoryPrimaryOwnerId(householdId));
    return cloneJson(shared?.app_state?.notes || household.app_state?.notes || {});
  }
  const ownerId = await databasePrimaryOwnerId(pool, householdId);
  const result = await pool.query(
    `SELECT COALESCE(s.app_state->'notes', h.app_state->'notes') AS notes
       FROM households h LEFT JOIN user_shared_modules s ON s.owner_user_id = $2
      WHERE h.id = $1`,
    [householdId, ownerId]
  );
  return result.rows[0]?.notes || null;
}

function writeMemoryHouseholdState(household, appState) {
  household.app_state = appState;
  household.state_version = (household.state_version || 0) + 1;
  const ownerId = memoryPrimaryOwnerId(household.id);
  const shared = memoryDb.sharedModules.find((item) => item.owner_user_id === ownerId);
  if (shared) shared.app_state = sharedModulesFromState(appState);
  else memoryDb.sharedModules.push({ owner_user_id: ownerId, app_state: sharedModulesFromState(appState) });
}

// Reads a household and writes it back with nobody able to write in between: the row (and the owner's shared modules) stay locked for the
// length of the transaction, so a second change waits and then starts from the first one's result. `work(state, write, appliedVersion)`
// gets the state as the household's screens see it (null if there is no such household). In memory there is one process, and the same holds
// as long as `work` does not await anything before it calls `write`.
async function withLockedHousehold(householdId, work) {
  if (MEMORY_DB) {
    const household = memoryDb.households.find((item) => item.id === householdId);
    const shared = household && memoryDb.sharedModules.find((item) => item.owner_user_id === memoryPrimaryOwnerId(householdId));
    const state = household ? applySharedModules(household.app_state, shared?.app_state) : null;
    return work(state, (next) => writeMemoryHouseholdState(household, next), household?.applied_version || 0);
  }
  const ownerId = await databasePrimaryOwnerId(pool, householdId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = await client.query("SELECT app_state, applied_version FROM households WHERE id = $1 FOR UPDATE", [householdId]);
    const shared = await client.query("SELECT app_state FROM user_shared_modules WHERE owner_user_id = $1 FOR UPDATE", [ownerId]);
    const write = async (next) => {
      await client.query("UPDATE households SET app_state = $1, updated_at = now(), state_version = state_version + 1 WHERE id = $2", [next, householdId]);
      await client.query(
        `INSERT INTO user_shared_modules (owner_user_id, app_state, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (owner_user_id) DO UPDATE SET app_state = EXCLUDED.app_state, updated_at = now()`,
        [ownerId, sharedModulesFromState(next)]
      );
    };
    const state = row.rows[0] ? applySharedModules(row.rows[0].app_state, shared.rows[0]?.app_state) : null;
    const result = await work(state, write, Number(row.rows[0]?.applied_version || 0));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// One change to one shared note. `change(note)` edits it in place and returns {} or { error, status }.
async function changeSharedNote(share, goneMessage, change) {
  return withLockedHousehold(share.household_id, async (state, write) => {
    const note = state?.notes?.entries?.find((item) => item.id === share.note_id);
    if (!note || note.trashed) return { status: 404, error: goneMessage };
    const outcome = change(note);
    if (!outcome.error) await write(state);
    return outcome;
  });
}

async function findHouseholdNoteById(householdId, noteId) {
  if (!noteId) return null;
  const appState = { notes: await loadHouseholdNotes(householdId) };
  return appState?.notes?.entries?.find((item) => item.id === noteId) || null;
}

async function findUserByEmail(email) {
  if (!email) return null;
  if (MEMORY_DB) return memoryDb.users.find((item) => item.email === email) || null;
  const result = await pool.query("SELECT id, email, name FROM users WHERE email = $1", [email]);
  return result.rows[0] || null;
}

async function loadHouseholdName(householdId) {
  if (MEMORY_DB) return memoryDb.households.find((item) => item.id === householdId)?.name || "";
  const result = await pool.query("SELECT name FROM households WHERE id = $1", [householdId]);
  return result.rows[0]?.name || "";
}

async function isHouseholdMember(householdId, userId) {
  if (MEMORY_DB) return memoryDb.memberships.some((item) => item.household_id === householdId && item.user_id === userId);
  const result = await pool.query("SELECT 1 FROM household_memberships WHERE household_id = $1 AND user_id = $2", [householdId, userId]);
  return result.rows.length > 0;
}

// List of {id, userId, email, name} a note has been shared with directly
// (not the public link) - used to render "shared with" on the owner side.
async function listNoteUserShares(householdId, noteId) {
  if (MEMORY_DB) {
    return memoryDb.noteUserShares
      .filter((item) => item.household_id === householdId && item.note_id === noteId)
      .map((row) => {
        const user = memoryDb.users.find((item) => item.id === row.shared_with_user_id);
        return { id: row.id, userId: row.shared_with_user_id, email: user?.email || "", name: user?.name || "" };
      });
  }
  const result = await pool.query(
    `SELECT nus.id, nus.shared_with_user_id AS "userId", u.email, u.name
     FROM note_user_shares nus JOIN users u ON u.id = nus.shared_with_user_id
     WHERE nus.household_id = $1 AND nus.note_id = $2
     ORDER BY nus.created_at ASC`,
    [householdId, noteId]
  );
  return result.rows;
}

// Idempotent - sharing the same note with the same user twice just keeps
// the one row (UNIQUE(household_id, note_id, shared_with_user_id)).
async function createNoteUserShare(householdId, noteId, ownerUserId, sharedWithUserId) {
  if (MEMORY_DB) {
    const existing = memoryDb.noteUserShares.find((item) => item.household_id === householdId && item.note_id === noteId && item.shared_with_user_id === sharedWithUserId);
    if (existing) return existing;
    const row = { id: crypto.randomUUID(), household_id: householdId, note_id: noteId, owner_user_id: ownerUserId, shared_with_user_id: sharedWithUserId, created_at: new Date().toISOString() };
    memoryDb.noteUserShares.push(row);
    return row;
  }
  const result = await pool.query(
    `INSERT INTO note_user_shares (household_id, note_id, owner_user_id, shared_with_user_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (household_id, note_id, shared_with_user_id) DO UPDATE SET household_id = EXCLUDED.household_id
     RETURNING *`,
    [householdId, noteId, ownerUserId, sharedWithUserId]
  );
  return result.rows[0];
}

async function removeNoteUserShare(householdId, noteId, sharedWithUserId) {
  if (MEMORY_DB) {
    memoryDb.noteUserShares = memoryDb.noteUserShares.filter((item) => !(item.household_id === householdId && item.note_id === noteId && item.shared_with_user_id === sharedWithUserId));
    return;
  }
  await pool.query("DELETE FROM note_user_shares WHERE household_id = $1 AND note_id = $2 AND shared_with_user_id = $3", [householdId, noteId, sharedWithUserId]);
}

async function findNoteUserShare(shareId) {
  if (!shareId) return null;
  if (MEMORY_DB) return memoryDb.noteUserShares.find((item) => item.id === shareId) || null;
  const result = await pool.query("SELECT * FROM note_user_shares WHERE id = $1", [shareId]);
  return result.rows[0] || null;
}

// A note shared with a signed-in person. Access is gated on shareId belonging to the requesting user, not knowledge of a token - removing
// the row (see DELETE /api/notes/share-user) revokes access immediately, the same way revoking a public link does.
async function resolveNoteUserShare(shareId, requestingUserId) {
  const share = await findNoteUserShare(shareId);
  if (!share || share.shared_with_user_id !== requestingUserId) return null;
  const note = (await loadHouseholdNotes(share.household_id))?.entries?.find((item) => item.id === share.note_id);
  if (!note || note.trashed) return null;
  return { share, note };
}

// Shared by both the public-link add-item endpoint and the
// shared-with-me add-item endpoint below - always a top-level item
// (parentId ""), since neither surface has a concept of nesting.
function addChecklistItemToNote(note, text) {
  if (!Array.isArray(note.checklist)) note.checklist = [];
  const item = { id: crypto.randomUUID(), text, done: false, parentId: "" };
  note.checklist.push(item);
  return item;
}

async function findNoteShare(token) {
  if (!token) return null;
  if (MEMORY_DB) return memoryDb.noteShares.find((item) => item.token === token) || null;
  const result = await pool.query("SELECT * FROM note_shares WHERE token = $1", [token]);
  return result.rows[0] || null;
}

// A note-share link resolves live against the note's current content every
// time it's opened (not a frozen copy from when the link was made) - the
// token only ever unlocks the current title/body/checklist, so an already
//-shared note that gets edited later shows the edit, and a trashed/deleted
// note (or a revoked token) simply stops resolving instead of leaking a
// stale snapshot.
async function resolveSharedNote(token) {
  const share = await findNoteShare(token);
  if (!share) return null;
  const note = (await loadHouseholdNotes(share.household_id))?.entries?.find((item) => item.id === share.note_id);
  if (!note || note.trashed) return null;
  return { share, note };
}

function escapeHtmlAttr(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

function renderSharedNoteUnavailablePage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Note unavailable - FamilyLoop</title>
<style>
  body { font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; max-width: 480px; margin: 4rem auto; padding: 0 1.25rem; text-align: center; color: #2a2620; background: #fdf8f1; }
  @media (prefers-color-scheme: dark) { body { background: #201c16; color: #f1ece2; } }
</style>
</head>
<body>
  <h1>This note is no longer available</h1>
  <p>The link may have been revoked, or the note was deleted.</p>
</body>
</html>`;
}

function renderSharedNoteChecklistItem(item) {
  return `
      <li class="${item.parentId ? "nested" : ""}" data-item-id="${escapeHtmlAttr(item.id)}">
        <input type="checkbox" aria-label="Done: ${escapeHtmlAttr(item.text)}" data-item-id="${escapeHtmlAttr(item.id)}" ${item.done ? "checked" : ""}>
        <span class="item-text ${item.done ? "done" : ""}" contenteditable="true" role="textbox" aria-label="Item" spellcheck="false">${escapeHtml(item.text)}</span>
        <button type="button" class="delete-item-button" data-delete-item-id="${escapeHtmlAttr(item.id)}" aria-label="Delete item">×</button>
      </li>`;
}

function renderSharedNotePage(token, note) {
  const safeTitle = escapeHtml(note.title || "Untitled note");
  const safeBody = escapeHtml(note.body || "");
  const checklist = Array.isArray(note.checklist) ? note.checklist : [];
  const checklistHtml = checklist.map(renderSharedNoteChecklistItem).join("");
  const safeToken = escapeHtmlAttr(token);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${safeTitle} - Shared note</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; max-width: 560px; margin: 0 auto; padding: 2rem 1.25rem 4rem; background: #fdf8f1; color: #2a2620; }
  h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
  .brand { font-size: 0.72rem; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; color: #6f675c; }
  .body-text { white-space: pre-wrap; line-height: 1.55; margin: 1rem 0; }
  ul.checklist { list-style: none; padding: 0; margin: 1rem 0; }
  ul.checklist li { display: flex; align-items: center; gap: 0.65rem; padding: 0.5rem 0; border-bottom: 1px solid #eee0cf; }
  ul.checklist li.nested { padding-left: 1.75rem; }
  ul.checklist input[type="checkbox"] { width: 18px; height: 18px; flex-shrink: 0; cursor: pointer; }
  .item-text { flex: 1; outline: none; border-radius: 4px; padding: 0.15rem 0.3rem; margin: -0.15rem -0.3rem; }
  .item-text:focus { background: rgba(154, 145, 134, 0.14); }
  .done { text-decoration: line-through; color: #6f675c; }
  .delete-item-button { flex-shrink: 0; width: 22px; height: 22px; line-height: 1; border: none; border-radius: 50%; background: transparent; color: #6f675c; font-size: 1rem; cursor: pointer; }
  .delete-item-button:hover { background: rgba(154, 145, 134, 0.14); color: #e05252; }
  .add-item-row { display: flex; gap: 0.5rem; margin: 0.75rem 0 1.25rem; }
  .add-item-row input { flex: 1; font: inherit; padding: 0.5rem 0.65rem; border: 1px solid #eee0cf; border-radius: 6px; background: transparent; color: inherit; }
  .add-item-row button { font: inherit; padding: 0.5rem 0.9rem; border: none; border-radius: 6px; background: #9c5714; color: #fff; cursor: pointer; }
  .add-item-row button:disabled { opacity: 0.6; cursor: default; }
  .save-status { position: sticky; bottom: 0; margin: 0; padding: 0.6rem 0; background: #fdf8f1; font-size: 0.82rem; font-weight: 600; color: #a34b12; }
  .save-status:empty { padding: 0; }
  .footer { margin-top: 2.5rem; font-size: 0.75rem; color: #6f675c; }
  @media (prefers-color-scheme: dark) {
    .brand, .done, .delete-item-button, .footer { color: #a59d92; }
    .save-status { background: #201c16; color: #f0a868; }
    body { background: #201c16; color: #f1ece2; }
    ul.checklist li { border-color: #3a3428; }
    .add-item-row input { border-color: #3a3428; }
  }
</style>
</head>
<body>
  <main>
  <div class="brand">Shared from FamilyLoop</div>
  <h1>${safeTitle}</h1>
  ${safeBody ? `<p class="body-text">${safeBody.replaceAll("\n", "<br>")}</p>` : ""}
  <ul class="checklist" id="checklist">${checklistHtml}</ul>
  <form class="add-item-row" id="addItemForm">
    <input type="text" id="newItemText" aria-label="New item" placeholder="Add an item" maxlength="500" autocomplete="off">
    <button type="submit">Add</button>
  </form>
  <p class="save-status" id="saveStatus" role="status"></p>
  <p class="footer">What you tick, type and add here is saved to the note as you go, and other people's changes appear within a few seconds - no account needed.</p>
  </main>
  <script>
    var TOKEN = ${JSON.stringify(String(token))};
    var API = '/api/shared-notes/' + TOKEN;
    var list = document.getElementById('checklist');
    var statusLine = document.getElementById('saveStatus');
    var inFlight = 0;
    var writes = 0;
    var gone = false;

    function showStatus(message) { statusLine.textContent = message; }

    function request(method, path, body, keepalive) {
      return fetch(API + path, {
        method: method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        keepalive: Boolean(keepalive)
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (response.ok) return data;
          var error = new Error(data.error || 'Could not save');
          error.status = response.status;
          throw error;
        });
      });
    }

    // Every change goes through here, so a refresh that overlaps one can be thrown away.
    function send(method, path, body, keepalive) {
      inFlight += 1;
      writes += 1;
      return request(method, path, body, keepalive).then(function (data) {
        inFlight -= 1;
        showStatus('');
        return data;
      }, function (error) {
        inFlight -= 1;
        throw error;
      });
    }

    function itemPath(li) { return '/items/' + encodeURIComponent(li.dataset.itemId); }
    function textOf(li) { return li.querySelector('.item-text').textContent.trim(); }
    function isUnsaved(li) { var text = textOf(li); return Boolean(text) && text !== li.dataset.saved; }

    // One save at a time per item, so an older text can never arrive after a newer one.
    function saveText(li, leaving) {
      clearTimeout(li.saveTimer);
      if (!isUnsaved(li)) return;
      var text = textOf(li);
      if (li.sending !== undefined && (!leaving || li.sending === text)) return;
      li.sending = text;
      send('PUT', itemPath(li), { text: text }, leaving).then(function () {
        delete li.sending;
        li.dataset.saved = text;
        if (isUnsaved(li) && document.activeElement !== li.querySelector('.item-text')) saveText(li);
      }).catch(function (error) {
        delete li.sending;
        if (error.status === 404) { li.remove(); showStatus('That item was deleted by someone else.'); return; }
        showStatus('Not saved yet - trying again…');
      });
    }

    function wireItem(li) {
      var checkbox = li.querySelector('input[type="checkbox"]');
      var span = li.querySelector('.item-text');
      li.dataset.saved = span.textContent.trim();

      span.addEventListener('input', function () {
        clearTimeout(li.saveTimer);
        li.saveTimer = setTimeout(function () { saveText(li); }, 700);
      });
      span.addEventListener('blur', function () {
        if (!textOf(li)) { span.textContent = li.dataset.saved; return; }
        saveText(li);
      });
      span.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); span.blur(); }
      });

      checkbox.addEventListener('change', function () {
        var done = checkbox.checked;
        // A name typed just before ticking: a phone does not always take the focus off the text first.
        saveText(li);
        checkbox.disabled = true;
        span.classList.toggle('done', done);
        send('POST', '/toggle', { itemId: li.dataset.itemId, done: done }).then(function () {
          checkbox.disabled = false;
        }).catch(function () {
          checkbox.disabled = false;
          checkbox.checked = !done;
          span.classList.toggle('done', !done);
          showStatus('That tick was not saved - please try again.');
        });
      });

      var deleteButton = li.querySelector('.delete-item-button');
      deleteButton.addEventListener('click', function () {
        deleteButton.disabled = true;
        clearTimeout(li.saveTimer);
        send('DELETE', itemPath(li)).then(function () {
          li.remove();
        }).catch(function (error) {
          if (error.status === 404) { li.remove(); return; }
          deleteButton.disabled = false;
          showStatus('That item was not deleted - please try again.');
        });
      });
    }

    function findItem(id) {
      return Array.prototype.filter.call(list.children, function (li) { return li.dataset.itemId === id; })[0];
    }

    function createItem(item) {
      var li = document.createElement('li');
      var checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.itemId = item.id;
      var span = document.createElement('span');
      span.className = 'item-text';
      span.contentEditable = 'true';
      span.setAttribute('role', 'textbox');
      span.setAttribute('aria-label', 'Item');
      span.spellcheck = false;
      span.textContent = item.text;
      var deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'delete-item-button';
      deleteButton.setAttribute('aria-label', 'Delete item');
      deleteButton.textContent = '×';
      li.dataset.itemId = item.id;
      li.appendChild(checkbox);
      li.appendChild(span);
      li.appendChild(deleteButton);
      list.appendChild(li);
      wireItem(li);
      showItem(li, item);
      return li;
    }

    // What the server says about one item, without touching text someone is in the middle of typing here.
    function showItem(li, item) {
      var checkbox = li.querySelector('input[type="checkbox"]');
      var span = li.querySelector('.item-text');
      li.classList.toggle('nested', Boolean(item.nested));
      checkbox.setAttribute('aria-label', 'Done: ' + item.text);
      if (!checkbox.disabled) {
        checkbox.checked = Boolean(item.done);
        span.classList.toggle('done', Boolean(item.done));
      }
      if (document.activeElement !== span && li.sending === undefined && !isUnsaved(li)) {
        if (span.textContent !== item.text) span.textContent = item.text;
        li.dataset.saved = String(item.text).trim();
      }
    }

    function showList(items) {
      var ids = {};
      items.forEach(function (item) {
        ids[item.id] = true;
        var li = findItem(item.id);
        if (li) showItem(li, item); else createItem(item);
      });
      Array.prototype.slice.call(list.children).forEach(function (li) {
        if (!ids[li.dataset.itemId] && !li.contains(document.activeElement)) li.remove();
      });
      // Moving a focused row would drop the cursor, so the order is only tidied when nobody is typing in the list.
      if (list.contains(document.activeElement)) return;
      items.forEach(function (item, index) {
        var li = findItem(item.id);
        if (li && list.children[index] !== li) list.insertBefore(li, list.children[index] || null);
      });
    }

    function refresh() {
      if (gone || document.hidden) return;
      Array.prototype.forEach.call(list.children, function (li) {
        if (isUnsaved(li) && document.activeElement !== li.querySelector('.item-text')) saveText(li);
      });
      if (inFlight) return;
      var seen = writes;
      request('GET', '').then(function (data) {
        if (seen === writes && data.checklist) showList(data.checklist);
      }).catch(function (error) {
        if (error.status !== 404) return;
        gone = true;
        showStatus('This note is no longer shared.');
      });
    }

    function saveEverything() {
      Array.prototype.forEach.call(list.children, function (li) { saveText(li, true); });
    }

    Array.prototype.forEach.call(list.children, wireItem);
    setInterval(refresh, 5000);
    window.addEventListener('pagehide', saveEverything);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveEverything(); else refresh();
    });

    // The box is emptied at once and each item is sent on its own, so the next one can be typed while the last is still going.
    document.getElementById('addItemForm').addEventListener('submit', function (event) {
      event.preventDefault();
      var input = document.getElementById('newItemText');
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.focus();
      send('POST', '/items', { text: text }).then(function (data) {
        if (!findItem(data.item.id)) createItem(data.item);
      }).catch(function (error) {
        if (!input.value) input.value = text;
        showStatus('"' + text + '" was not added: ' + error.message);
      });
    });
  </script>
</body>
</html>`;
}

async function findHouseholdWealthItemById(householdId, wealthItemType, wealthItemId) {
  if (!wealthItemType || !wealthItemId) return null;
  if (!["asset", "liability"].includes(wealthItemType)) return null;
  const appState = await loadHouseholdAppState(householdId);
  const collection = wealthItemType === "asset" ? appState?.goals?.netWorth?.assets : appState?.goals?.netWorth?.liabilities;
  return collection?.find((item) => item.id === wealthItemId) || null;
}

app.get("/api/documents", requireSession, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const [folders, documents] = await Promise.all([
      loadOwnerFolders(ownerId),
      loadOwnerDocuments(ownerId)
    ]);
    res.json({ folders: folders.map(toClientFolder), documents: documents.map(toClientDocument) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/documents/folders", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    const parentId = req.body?.parentId || null;
    if (!name) return res.status(400).json({ error: "A folder name is required" });

    const ownerId = await resolveOwnerId(req);
    const folders = await loadOwnerFolders(ownerId);
    if (parentId && !folders.some((item) => item.id === parentId)) {
      return res.status(404).json({ error: "Parent folder not found" });
    }

    if (MEMORY_DB) {
      const folder = { id: crypto.randomUUID(), household_id: req.sessionUser.household_id, owner_user_id: ownerId, parent_id: parentId, name, created_at: new Date().toISOString() };
      memoryDb.documentFolders.push(folder);
      return res.json(toClientFolder(folder));
    }

    const result = await pool.query(
      `INSERT INTO document_folders (household_id, owner_user_id, parent_id, name) VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.sessionUser.household_id, ownerId, parentId, name]
    );
    res.json(toClientFolder(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/documents/folders/:id", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const folders = await loadOwnerFolders(ownerId);
    const folder = folders.find((item) => item.id === req.params.id);
    if (!folder) return res.status(404).json({ error: "Folder not found" });

    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : folder.name;
    if (!nextName) return res.status(400).json({ error: "A folder name is required" });
    const nextParentId = req.body?.parentId !== undefined ? req.body.parentId : folder.parent_id;
    if (nextParentId && !folders.some((item) => item.id === nextParentId)) {
      return res.status(404).json({ error: "Parent folder not found" });
    }
    const cycleCandidates = folders.map((item) => ({ id: item.id, parentId: item.parent_id }));
    if (wouldCreateFolderCycle(cycleCandidates, folder.id, nextParentId)) {
      return res.status(400).json({ error: "Cannot move a folder into itself or one of its own subfolders" });
    }
    const nextWealthItemId = req.body?.wealthItemId !== undefined ? req.body.wealthItemId : folder.wealth_item_id;
    const nextWealthItemType = nextWealthItemId
      ? (req.body?.wealthItemId !== undefined ? req.body.wealthItemType : folder.wealth_item_type)
      : null;
    if (nextWealthItemId) {
      const wealthItem = await findHouseholdWealthItemById(req.sessionUser.household_id, nextWealthItemType, nextWealthItemId);
      if (!wealthItem) return res.status(400).json({ error: "Linked wealth item not found" });
    }

    if (MEMORY_DB) {
      folder.name = nextName;
      folder.parent_id = nextParentId;
      folder.wealth_item_type = nextWealthItemType;
      folder.wealth_item_id = nextWealthItemId;
      return res.json(toClientFolder(folder));
    }

    const result = await pool.query(
      `UPDATE document_folders SET name = $1, parent_id = $2, wealth_item_type = $3, wealth_item_id = $4 WHERE id = $5 AND owner_user_id = $6 RETURNING *`,
      [nextName, nextParentId, nextWealthItemType, nextWealthItemId, folder.id, ownerId]
    );
    res.json(toClientFolder(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

// Cascades: deletes the folder, every subfolder nested inside it at any
// depth, and every document filed anywhere in that subtree - the client
// confirms this once up front ("delete this folder and everything inside
// it?") rather than requiring a household to empty a folder by hand first,
// which was the previous behavior (409 "must be empty").
app.delete("/api/documents/folders/:id", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const folders = await loadOwnerFolders(ownerId);
    const folder = folders.find((item) => item.id === req.params.id);
    if (!folder) return res.status(404).json({ error: "Folder not found" });

    const folderIdsToDelete = collectDescendantFolderIds(
      folders.map((item) => ({ id: item.id, parentId: item.parent_id })),
      folder.id
    );
    const documents = await loadOwnerDocuments(ownerId);
    const documentsToDelete = documents.filter((item) => folderIdsToDelete.includes(item.folder_id));

    for (const document of documentsToDelete) {
      await deleteObject(document.storage_object);
    }

    if (MEMORY_DB) {
      const documentIdsToDelete = new Set(documentsToDelete.map((item) => item.id));
      memoryDb.documents = memoryDb.documents.filter((item) => !documentIdsToDelete.has(item.id));
      memoryDb.documentFolders = memoryDb.documentFolders.filter((item) => !folderIdsToDelete.includes(item.id));
      return res.json({ ok: true, deletedFolderIds: folderIdsToDelete, deletedDocumentCount: documentsToDelete.length });
    }

    if (documentsToDelete.length) {
      await pool.query("DELETE FROM documents WHERE id = ANY($1) AND owner_user_id = $2", [documentsToDelete.map((item) => item.id), ownerId]);
    }
    await pool.query("DELETE FROM document_folders WHERE id = ANY($1) AND owner_user_id = $2", [folderIdsToDelete, ownerId]);
    res.json({ ok: true, deletedFolderIds: folderIdsToDelete, deletedDocumentCount: documentsToDelete.length });
  } catch (error) {
    next(error);
  }
});

// Zip-entry path for a document: every ancestor folder name from (but not
// including) the folder being downloaded down to the document's own
// folder, so the zip preserves subfolder structure instead of dumping
// every file flat regardless of how deep it was nested.
function documentZipSubpath(document, folderById, rootFolderId) {
  const parts = [];
  let cursor = document.folder_id ? folderById.get(document.folder_id) : null;
  while (cursor && cursor.id !== rootFolderId) {
    parts.unshift(sanitizeFilename(cursor.name));
    cursor = cursor.parent_id ? folderById.get(cursor.parent_id) : null;
  }
  parts.push(sanitizeFilename(document.name));
  return parts.join("/");
}

// Disambiguates two documents that would otherwise land on the exact same
// zip path (same folder, same chosen file name) - mirrors
// sanitizeSheetName's " (2)", " (3)" suffixing above, just keyed by the
// full path instead of a 31-char sheet name.
function uniqueZipEntryPath(fullPath, usedPaths) {
  if (!usedPaths.has(fullPath)) {
    usedPaths.add(fullPath);
    return fullPath;
  }
  const dotIndex = fullPath.lastIndexOf(".");
  const base = dotIndex > 0 ? fullPath.slice(0, dotIndex) : fullPath;
  const ext = dotIndex > 0 ? fullPath.slice(dotIndex) : "";
  let suffix = 2;
  let candidate = `${base} (${suffix})${ext}`;
  while (usedPaths.has(candidate)) {
    suffix += 1;
    candidate = `${base} (${suffix})${ext}`;
  }
  usedPaths.add(candidate);
  return candidate;
}

app.get("/api/documents/folders/:id/download", requireSession, async (req, res, next) => {
  try {
    // Checked up front, before any header/stream work starts: MEMORY_DB
    // never stores real file bytes behind its fake upload/download URLs, so
    // there's nothing real for getObjectStream to read. Failing here with a
    // clean JSON error is far better than starting a zip response and
    // throwing mid-stream once headers are already committed.
    if (MEMORY_DB) return res.status(501).json({ error: "Folder zip download requires live cloud storage and isn't available in demo/local mode" });
    const ownerId = await resolveOwnerId(req);
    const [folders, documents] = await Promise.all([loadOwnerFolders(ownerId), loadOwnerDocuments(ownerId)]);
    const folder = folders.find((item) => item.id === req.params.id);
    if (!folder) return res.status(404).json({ error: "Folder not found" });

    const folderIds = collectDescendantFolderIds(folders.map((item) => ({ id: item.id, parentId: item.parent_id })), folder.id);
    const folderIdSet = new Set(folderIds);
    const filesToZip = documents.filter((item) => item.folder_id && folderIdSet.has(item.folder_id) && item.status === "ready");
    if (!filesToZip.length) return res.status(400).json({ error: "This folder has no files to download" });

    const folderById = new Map(folders.map((item) => [item.id, item]));
    const usedPaths = new Set();
    const entries = filesToZip.map((document) => ({
      document,
      zipPath: uniqueZipEntryPath(documentZipSubpath(document, folderById, folder.id), usedPaths)
    }));

    const zipFileName = `${sanitizeFilename(folder.name) || "documents"}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipFileName}"`);

    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on("error", (error) => {
      // Headers/some bytes may already be flushed by the time a mid-stream
      // read fails (a file deleted from storage after the DB row was
      // listed, say) - there's no clean HTTP error response left to send at
      // that point, so just end the response rather than calling next().
      res.destroy(error);
    });
    archive.pipe(res);
    for (const { document, zipPath } of entries) {
      archive.append(getObjectStream(document.storage_object), { name: zipPath });
    }
    await archive.finalize();
  } catch (error) {
    next(error);
  }
});

app.post("/api/documents/upload-url", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    const contentType = String(req.body?.contentType || "").trim();
    const sizeBytes = Number(req.body?.sizeBytes) || null;
    const folderId = req.body?.folderId || null;
    const noteId = req.body?.noteId || null;
    if (!name) return res.status(400).json({ error: "A document name is required" });
    if (BLOCKED_DOCUMENT_CONTENT_TYPES.has(contentType)) return res.status(400).json({ error: "Unsupported file type" });
    if (sizeBytes && sizeBytes > MAX_DOCUMENT_SIZE_BYTES) return res.status(400).json({ error: "File exceeds the 500MB limit" });

    const ownerId = await resolveOwnerId(req);
    if (folderId) {
      const folders = await loadOwnerFolders(ownerId);
      if (!folders.some((item) => item.id === folderId)) return res.status(404).json({ error: "Folder not found" });
    }
    if (noteId) {
      const note = await findHouseholdNoteById(req.sessionUser.household_id, noteId);
      if (!note) return res.status(400).json({ error: "Linked note not found" });
    }

    const documentId = crypto.randomUUID();
    const storageObject = buildDocumentObjectPath(req.sessionUser.household_id, documentId, name);
    const { url, expiresAt } = await createSignedUploadUrl(storageObject, contentType);

    if (MEMORY_DB) {
      memoryDb.documents.push({
        id: documentId, household_id: req.sessionUser.household_id, owner_user_id: ownerId, uploaded_by: req.sessionUser.id,
        folder_id: folderId, note_id: noteId, name, description: "", content_type: contentType,
        size_bytes: sizeBytes, storage_object: storageObject, status: "pending",
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      });
      return res.json({ documentId, uploadUrl: url, expiresAt });
    }

    await pool.query(
      `INSERT INTO documents (id, household_id, owner_user_id, uploaded_by, folder_id, note_id, name, content_type, size_bytes, storage_object, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending')`,
      [documentId, req.sessionUser.household_id, ownerId, req.sessionUser.id, folderId, noteId, name, contentType, sizeBytes, storageObject]
    );
    res.json({ documentId, uploadUrl: url, expiresAt });
  } catch (error) {
    next(error);
  }
});

app.post("/api/documents/:id/confirm", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const document = documents.find((item) => item.id === req.params.id);
    if (!document) return res.status(404).json({ error: "Document not found" });

    if (MEMORY_DB) {
      document.status = "ready";
      document.updated_at = new Date().toISOString();
      return res.json(toClientDocument(document));
    }

    const result = await pool.query(
      `UPDATE documents SET status = 'ready', updated_at = now() WHERE id = $1 AND owner_user_id = $2 RETURNING *`,
      [document.id, ownerId]
    );
    res.json(toClientDocument(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.get("/api/documents/:id/download-url", requireSession, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const document = documents.find((item) => item.id === req.params.id);
    if (!document) return res.status(404).json({ error: "Document not found" });

    const { url, expiresAt } = await createSignedDownloadUrl(document.storage_object);
    res.json({ url, expiresAt });
  } catch (error) {
    next(error);
  }
});

// Separate from download-url on purpose: download-url is also fetched in the
// background to rasterize thumbnails, which shouldn't count as the user
// having opened the file. This is only called from an explicit Open/Download
// click, matching Google Drive's "You opened" semantics.
app.post("/api/documents/:id/open", requireSession, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const document = documents.find((item) => item.id === req.params.id);
    if (!document) return res.status(404).json({ error: "Document not found" });

    if (MEMORY_DB) {
      document.last_opened_by = req.sessionUser.id;
      document.last_opened_at = new Date().toISOString();
      document.last_opened_by_name = req.sessionUser.name;
      return res.json(toClientDocument(document));
    }

    const result = await pool.query(
      `UPDATE documents SET last_opened_by = $1, last_opened_at = now() WHERE id = $2 AND owner_user_id = $3 RETURNING *`,
      [req.sessionUser.id, document.id, ownerId]
    );
    const [updated] = await attachDocumentNames(result.rows);
    res.json(toClientDocument(updated));
  } catch (error) {
    next(error);
  }
});

app.post("/api/documents/:id/copy", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const source = documents.find((item) => item.id === req.params.id);
    if (!source) return res.status(404).json({ error: "Document not found" });
    if (source.status !== "ready") return res.status(400).json({ error: "Document is still uploading" });

    const newId = crypto.randomUUID();
    const copyName = `Copy of ${source.name}`;
    const storageObject = buildDocumentObjectPath(req.sessionUser.household_id, newId, copyName);
    await copyObject(source.storage_object, storageObject);

    if (MEMORY_DB) {
      const copy = {
        id: newId, household_id: req.sessionUser.household_id, owner_user_id: ownerId, uploaded_by: req.sessionUser.id,
        folder_id: source.folder_id, note_id: null, wealth_item_type: null, wealth_item_id: null,
        name: copyName, description: source.description || "", content_type: source.content_type,
        size_bytes: source.size_bytes, storage_object: storageObject, status: "ready",
        last_opened_by: null, last_opened_at: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      };
      memoryDb.documents.push(copy);
      const [withNames] = await attachDocumentNames([copy]);
      return res.json(toClientDocument(withNames));
    }

    const result = await pool.query(
      `INSERT INTO documents (id, household_id, owner_user_id, uploaded_by, folder_id, name, content_type, size_bytes, storage_object, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ready') RETURNING *`,
      [newId, req.sessionUser.household_id, ownerId, req.sessionUser.id, source.folder_id, copyName, source.content_type, source.size_bytes, storageObject]
    );
    const [withNames] = await attachDocumentNames(result.rows);
    res.json(toClientDocument(withNames));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/documents/:id", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const document = documents.find((item) => item.id === req.params.id);
    if (!document) return res.status(404).json({ error: "Document not found" });

    await deleteObject(document.storage_object);

    if (MEMORY_DB) {
      memoryDb.documents = memoryDb.documents.filter((item) => item.id !== document.id);
      return res.json({ ok: true });
    }

    await pool.query("DELETE FROM documents WHERE id = $1 AND owner_user_id = $2", [document.id, ownerId]);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// A bank/credit-card statement PDF can't be parsed client-side without a
// heavy browser PDF library, so the file is uploaded here (base64, capped at
// the 15mb json limit above) purely to extract its text server-side with
// pdf-parse; the actual transaction extraction is the same pure, shared,
// unit-tested function the client would otherwise have needed to duplicate.
// parseBankStatementPdfText auto-detects a credit-card monthly statement vs.
// a checking/deposit account's "Account Activity" print export from the
// extracted text itself, so this one endpoint/upload button handles either.
// Nothing is persisted here - the client turns the returned rows into bank
// stream drafts itself, same as a parsed CSV.
const MAX_BANK_STATEMENT_PDF_BYTES = 10 * 1024 * 1024;
app.post("/api/bank-statement/parse-pdf", requireSession, async (req, res, next) => {
  try {
    const fileBase64 = String(req.body?.fileBase64 || "");
    if (!fileBase64) return res.status(400).json({ error: "No file provided" });
    const buffer = Buffer.from(fileBase64, "base64");
    if (!buffer.length) return res.status(400).json({ error: "File could not be read" });
    if (buffer.length > MAX_BANK_STATEMENT_PDF_BYTES) return res.status(400).json({ error: "File exceeds the 10MB limit" });
    let text;
    try {
      const parsed = await pdfParse(buffer);
      text = parsed.text;
    } catch (_parseError) {
      return res.status(400).json({ error: "Could not read this PDF - it may be scanned/image-based rather than text-based" });
    }
    const rows = parseBankStatementPdfText(text);
    // A checking-account "Account Activity" export's own title line names
    // the real account/last-4 digits ("Adv Plus Banking - 6769") - unlike
    // the upload's filename, which this print export always generates the
    // same generic way regardless of which account it's for, so the client
    // can't match an account by filename alone for this format. "" for a
    // credit-card statement, which has no such title line.
    const accountHint = extractAccountActivityLabel(text);
    res.json({ rows, accountHint });
  } catch (error) {
    next(error);
  }
});

// A generic, domain-agnostic "build me this workbook" service - it knows
// nothing about FamilyLoop's budget/transactions/etc, only about arrays of
// rows and PNG images to place on a sheet. All report assembly (which
// months, which sections, planned-vs-actual math, chart rasterization)
// happens client-side; this endpoint's only job is spreadsheet mechanics,
// mirroring how PDF text extraction above stays a pure technical service.
const MAX_REPORT_SHEETS = 40;
const MAX_REPORT_ROWS_PER_SHEET = 50000;
const INVALID_SHEET_NAME_CHARS = /[*?:\\/[\]]/g;

function sanitizeSheetName(rawName, usedNames) {
  let name = String(rawName || "Sheet").replace(INVALID_SHEET_NAME_CHARS, "").trim().slice(0, 31) || "Sheet";
  let finalName = name;
  let suffix = 2;
  while (usedNames.has(finalName)) {
    const suffixText = ` (${suffix})`;
    finalName = `${name.slice(0, 31 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }
  usedNames.add(finalName);
  return finalName;
}

function parseCellReference(cellRef) {
  const match = String(cellRef || "A1").match(/^([A-Z]+)(\d+)$/i);
  if (!match) return { col: 0, row: 0 };
  const [, colLetters, rowNumber] = match;
  let col = 0;
  for (const letter of colLetters.toUpperCase()) col = col * 26 + (letter.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(rowNumber) - 1 };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// exceljs's addImage() happily accepts garbage and only fails much later,
// deep inside its zip writer during writeBuffer() - by then it's too late to
// drop just the one bad image, so the PNG signature is checked up front
// instead of trusting a try/catch around addImage to ever fire.
function decodeValidPng(base64) {
  try {
    const buffer = Buffer.from(String(base64 || "").replace(/^data:image\/png;base64,/, ""), "base64");
    if (buffer.length < PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
    return buffer;
  } catch (_error) {
    return null;
  }
}

app.post("/api/reports/export", requireSession, async (req, res, next) => {
  try {
    const sheets = Array.isArray(req.body?.sheets) ? req.body.sheets : [];
    if (!sheets.length) return res.status(400).json({ error: "No sheets provided" });
    if (sheets.length > MAX_REPORT_SHEETS) return res.status(400).json({ error: `A report can have at most ${MAX_REPORT_SHEETS} sheets` });
    for (const sheet of sheets) {
      if (!Array.isArray(sheet?.rows)) return res.status(400).json({ error: "Each sheet needs a rows array" });
      if (sheet.rows.length > MAX_REPORT_ROWS_PER_SHEET) return res.status(400).json({ error: `A sheet can have at most ${MAX_REPORT_ROWS_PER_SHEET} rows` });
    }

    const workbook = new ExcelJS.Workbook();
    const usedNames = new Set();
    for (const sheet of sheets) {
      const worksheet = workbook.addWorksheet(sanitizeSheetName(sheet.name, usedNames));
      worksheet.addRows(sheet.rows);
      const headerRow = worksheet.getRow(1);
      headerRow.font = { bold: true };
      worksheet.views = [{ state: "frozen", ySplit: 1 }];
      (sheet.columnWidths || []).forEach((width, index) => {
        if (Number.isFinite(width)) worksheet.getColumn(index + 1).width = width;
      });
      for (const image of sheet.images || []) {
        if (!image?.base64) continue;
        try {
          const pngBuffer = decodeValidPng(image.base64);
          if (!pngBuffer) continue;
          const imageId = workbook.addImage({ buffer: pngBuffer, extension: "png" });
          const { col, row } = parseCellReference(image.cell);
          worksheet.addImage(imageId, { tl: { col, row }, ext: { width: Number(image.widthPx) || 400, height: Number(image.heightPx) || 200 } });
        } catch (_imageError) {
          // A single bad/corrupt image shouldn't sink the whole report - the
          // sheet's data rows are already in, just skip the picture.
        }
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = String(req.body?.fileName || "familyloop-report.xlsx").replace(/[^a-zA-Z0-9._-]/g, "-");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/documents/:id", requireSession, requireEditAccess, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId(req);
    const documents = await loadOwnerDocuments(ownerId);
    const document = documents.find((item) => item.id === req.params.id);
    if (!document) return res.status(404).json({ error: "Document not found" });

    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : document.name;
    if (!nextName) return res.status(400).json({ error: "A document name is required" });
    const nextDescription = req.body?.description !== undefined ? String(req.body.description) : document.description;
    const nextFolderId = req.body?.folderId !== undefined ? req.body.folderId : document.folder_id;
    const nextNoteId = req.body?.noteId !== undefined ? req.body.noteId : document.note_id;
    const nextWealthItemId = req.body?.wealthItemId !== undefined ? req.body.wealthItemId : document.wealth_item_id;
    const nextWealthItemType = nextWealthItemId
      ? (req.body?.wealthItemId !== undefined ? req.body.wealthItemType : document.wealth_item_type)
      : null;
    const nextExpiryDate = req.body?.expiryDate !== undefined ? (req.body.expiryDate || null) : (document.expiry_date || null);

    if (nextFolderId) {
      const folders = await loadOwnerFolders(ownerId);
      if (!folders.some((item) => item.id === nextFolderId)) return res.status(404).json({ error: "Folder not found" });
    }
    if (nextNoteId) {
      const note = await findHouseholdNoteById(req.sessionUser.household_id, nextNoteId);
      if (!note) return res.status(400).json({ error: "Linked note not found" });
    }
    if (nextWealthItemId) {
      const wealthItem = await findHouseholdWealthItemById(req.sessionUser.household_id, nextWealthItemType, nextWealthItemId);
      if (!wealthItem) return res.status(400).json({ error: "Linked wealth item not found" });
    }

    if (MEMORY_DB) {
      document.name = nextName;
      document.description = nextDescription;
      document.folder_id = nextFolderId;
      document.note_id = nextNoteId;
      document.wealth_item_type = nextWealthItemType;
      document.wealth_item_id = nextWealthItemId;
      document.expiry_date = nextExpiryDate;
      document.updated_at = new Date().toISOString();
      return res.json(toClientDocument(document));
    }

    const result = await pool.query(
      `UPDATE documents SET name = $1, description = $2, folder_id = $3, note_id = $4, wealth_item_type = $5, wealth_item_id = $6, expiry_date = $7, updated_at = now() WHERE id = $8 AND owner_user_id = $9 RETURNING *`,
      [nextName, nextDescription, nextFolderId, nextNoteId, nextWealthItemType, nextWealthItemId, nextExpiryDate, document.id, ownerId]
    );
    res.json(toClientDocument(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/internal/notifications/process", requireNotificationSecret, async (req, res, next) => {
  try {
    await refreshAllHouseholdNotificationJobs();
    await refreshAllPlanReminderJobs().catch((error) => console.error("Plan reminder refresh failed:", error.message));
    const limit = Math.min(500, Math.max(1, Number(req.body?.limit) || 200));
    const jobs = MEMORY_DB ? claimDueNotificationJobsMemory(limit) : await claimDueNotificationJobsDb(limit);

    const jobsByUser = new Map();
    for (const job of jobs) {
      if (!job.user_id) continue;
      if (!jobsByUser.has(job.user_id)) jobsByUser.set(job.user_id, []);
      jobsByUser.get(job.user_id).push(job);
    }

    const pushTokensByUser = new Map();
    if (jobsByUser.size) {
      const userIds = [...jobsByUser.keys()];
      const devices = MEMORY_DB
        ? memoryDb.pushDevices.filter((device) => userIds.includes(device.user_id))
        : (await pool.query("SELECT user_id, token FROM push_devices WHERE user_id = ANY($1)", [userIds])).rows;
      for (const device of devices) {
        if (!pushTokensByUser.has(device.user_id)) pushTokensByUser.set(device.user_id, []);
        pushTokensByUser.get(device.user_id).push(device.token);
      }
    }

    let pushSent = 0;
    const allInvalidTokens = new Set();
    for (const [userId, userJobs] of jobsByUser) {
      const tokens = pushTokensByUser.get(userId) || [];
      if (!tokens.length) continue;
      const title = userJobs.length === 1 ? userJobs[0].title : `${userJobs.length} FamilyLoop reminders`;
      const { sentCount, invalidTokens } = await sendExpoPush(tokens, title);
      pushSent += sentCount;
      invalidTokens.forEach((token) => allInvalidTokens.add(token));
    }
    if (allInvalidTokens.size) await prunePushDevices([...allInvalidTokens]);

    const phoneByUser = new Map();
    if (jobsByUser.size) {
      const userIds = [...jobsByUser.keys()];
      const rows = MEMORY_DB
        ? memoryDb.users.filter((user) => userIds.includes(user.id))
        : (await pool.query("SELECT id, phone, carrier FROM users WHERE id = ANY($1)", [userIds])).rows;
      for (const row of rows) {
        if (row.phone && row.carrier) phoneByUser.set(row.id, { phone: row.phone, carrier: row.carrier });
      }
    }

    let sent = 0;
    let failed = 0;
    let retried = 0;
    let smsSent = 0;
    for (const job of jobs) {
      try {
        const delivery = await sendReminderEmail({ email: job.recipient_email, title: job.title, dueAt: job.due_at, timeZone: job.time_zone });
        if (delivery.error) throw new Error(delivery.error);
        await markNotificationJobSent(job.id);
        sent += 1;
      } catch (error) {
        if (Number(job.attempts || 1) >= NOTIFICATION_MAX_ATTEMPTS) {
          await markNotificationJobGivenUp(job.id, error.message);
          failed += 1;
        } else {
          await recordNotificationJobError(job.id, error.message);
          retried += 1;
        }
      }
      const phoneInfo = job.user_id ? phoneByUser.get(job.user_id) : null;
      if (phoneInfo) {
        try {
          const smsDelivery = await sendReminderSms({ phone: phoneInfo.phone, carrier: phoneInfo.carrier, title: job.title, dueAt: job.due_at, timeZone: job.time_zone });
          if (!smsDelivery.skipped && !smsDelivery.error) smsSent += 1;
        } catch (_error) {
          // SMS is a best-effort bonus channel; failures here shouldn't affect the job's email retry bookkeeping.
        }
      }
    }

    res.json({ processed: jobs.length, sent, failed, retried, pushSent, pushPruned: allInvalidTokens.size, smsSent });
  } catch (error) {
    next(error);
  }
});

// Reuses the notification worker's Cloud Scheduler auth (same trust
// boundary - both are internal-only, cron-triggered endpoints) rather than
// adding a second secret to manage.
const BACKUP_RETENTION_DAYS = 14;

function runPgDump() {
  return new Promise((resolve, reject) => {
    const args = pgDumpArgs({ cloudSqlConnectionName: CLOUD_SQL_CONNECTION_NAME, dbUser: DB_USER, dbName: DB_NAME, databaseUrl: DATABASE_URL });
    const env = CLOUD_SQL_CONNECTION_NAME ? { ...process.env, PGPASSWORD: DB_PASSWORD } : process.env;
    const child = spawn("pg_dump", args, { stdio: ["ignore", "pipe", "pipe"], env });
    const chunks = [];
    let stderr = "";
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `pg_dump exited with code ${code}`));
      resolve(Buffer.concat(chunks));
    });
  });
}

// Cloud Scheduler hits this nightly (see docs/SOPS.md) so a Neon outage -
// like a compute-time quota suspension, which blocks every connection
// including ours - never means losing more than a day of data: there is
// always a same-day dump in GCS to restore from instead of falling back to
// whatever was last written to the Cloud SQL rollback instance months ago.
app.post("/api/internal/backup-db", requireNotificationSecret, async (req, res, next) => {
  try {
    if (MEMORY_DB) return res.json({ skipped: "MEMORY_DB mode has no database to back up" });
    const dump = await runPgDump();
    const dateKey = new Date().toISOString().slice(0, 10);
    const objectPath = `backups/familyloop-${dateKey}.dump`;
    await uploadBuffer(objectPath, dump, "application/octet-stream");

    const existing = await listObjects("backups/");
    const cutoff = Date.now() - BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const stale = existing.filter((file) => new Date(file.updated).getTime() < cutoff);
    await Promise.all(stale.map((file) => deleteObject(file.name)));

    res.json({ ok: true, object: objectPath, sizeBytes: dump.length, pruned: stale.length });
  } catch (error) {
    next(error);
  }
});

if (TEST_EXPOSE_NOTIFICATIONS) {
  app.get("/api/test/notification-jobs", (_req, res) => {
    res.json(memoryDb.notificationJobs);
  });
  app.get("/api/test/push-devices", (_req, res) => {
    res.json(memoryDb.pushDevices);
  });
}


// Public - no session. The token itself is the access credential (same
// model as any "anyone with the link" share), so intentionally reachable
// with no login: that's the entire point of a link the recipient opens
// without a FamilyLoop account.
app.get("/shared-notes/:token/:slug?", async (req, res, next) => {
  try {
    const resolved = await resolveSharedNote(String(req.params.token || ""));
    if (!resolved) {
      res.status(404).send(renderSharedNoteUnavailablePage());
      return;
    }
    res.send(renderSharedNotePage(req.params.token, resolved.note));
  } catch (error) {
    next(error);
  }
});

const partnerGroups = registerPartnerGroupRoutes({ app, requireSession, sendTransactionalEmail, appBaseUrl: APP_BASE_URL, escapeHtml, MEMORY_DB, memoryDb, pool, suggest: GEMINI_API_KEY ? partnersAiSuggest : null });

registerLinkedAccountRoutes({
  // The overnight bank sync hands the rows it fetched for the Partners-page account to the group this household feeds.
  forwardPartnerRows: async (householdId, working) => forwardHouseholdPartnerRows(partnerGroups.store, {
    groupId: working.partnerGroupId,
    householdOwnerId: MEMORY_DB ? memoryPrimaryOwnerId(householdId) : await databasePrimaryOwnerId(pool, householdId),
    rows: working.partnerTransactions, poolBalance: working.partnerPoolBalance,
    suggest: GEMINI_API_KEY ? partnersAiSuggest : null
  }),
  app, requireSession, requireEditAccess, requireJobSecret: requireNotificationSecret, notifyHousehold: notifyHouseholdMembers, loadHouseholdState: loadHouseholdAppState,
  stateStore: { load: loadHouseholdStateVersioned, saveIfVersion: saveHouseholdStateIfVersion },
  // The AI answers the overnight apply asks for: the same batched categorization the app uses, validated against what was offered.
  suggestBatch: GEMINI_API_KEY ? async (rows, lines, accounts, knownTags, examples) => geminiBatchSuggest({ cleanRows: rows.map((row) => ({ id: String(row.id), payee: String(row.payee || "").trim().slice(0, BATCH_SUGGEST_MAX_PAYEE_CHARS), amount: Number(row.amount) || 0, date: String(row.date || "").slice(0, 10) })).filter((row) => row.id && row.payee), lines, accounts, knownTags, examples }) : null,
  MEMORY_DB, memoryDb, pool
});

app.use((error, _req, res, _next) => {
  // body-parser rejections are the client's problem, not a server fault: an oversized body (the whole household state is
  // one PUT, capped at 1 MB) gets a 413 the apps can explain, and unparseable JSON a 400.
  if (error?.type === "entity.too.large") return res.status(413).json({ error: "That is too much data to save - household data is limited to about 4 MB. Remove some large items and try again." });
  if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid request body" });
  console.error(error);
  res.status(500).json({ error: "Something went wrong" });
});

let httpServer;

async function main() {
  await migrate();
  await loadNewUserTemplate();
  await seedDemoUser();
  await seedAdminUser();
  httpServer = app.listen(PORT, () => {
    console.log(`FamilyLoop listening on ${PORT}`);
  });
}

async function shutdown(signal) {
  console.log(`${signal} received; shutting down`);
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  if (pool) await pool.end();
  process.exit(0);
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
