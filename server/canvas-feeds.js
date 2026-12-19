// Canvas (school) feeds for Plan: a child's assignments from their Canvas calendar feed (an .ics link), and announcements from a course's
// announcement feed (RSS/Atom). The person pastes each link into the app; it is a secret (anyone with it can read that child's Canvas), so it is
//   - only accepted when it points at Canvas itself (a *.instructure.com host, https), so the server can never be aimed at another address
//   - encrypted at rest (AES-256-GCM, the same LINK_ENCRYPTION_KEY the bank links use) and kept inside the user's private Plan data,
//     where the server preserves it and the browser only ever receives { id, kind, child, label, host }
//   - never written to a log or into an error message
// Everything here is pure or takes its dependencies as arguments, so it is tested without a network (see test/canvas-feeds.test.js).

const crypto = require("node:crypto");

const MAX_FEEDS = 30;
const MAX_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const CACHE_MS = 20 * 60 * 1000;

function clientError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// ---- the link -------------------------------------------------------------------------------------------------------------------------------

// A Canvas feed link: https, a host under instructure.com (or one listed in CANVAS_EXTRA_HOSTS for a school with its own Canvas domain), no
// credentials or odd port in it, and a path under /feeds/. Tests may allow a local stub host explicitly (allowLocal), never in production.
function assertCanvasFeedUrl(rawUrl, { extraHosts = [], allowLocal = false } = {}) {
  let url;
  try { url = new URL(String(rawUrl || "").trim()); } catch (_error) { throw clientError("That doesn't look like a link. Copy the whole web address from Canvas."); }
  // A test may let a stub Canvas on this machine through (127.0.0.1 only, any port, http); every other address still has to pass the rules below.
  if (allowLocal && url.hostname === "127.0.0.1") {
    if (!url.pathname.startsWith("/feeds/")) throw clientError("That doesn't look like a Canvas feed link (it should contain /feeds/).");
    return url;
  }
  if (url.protocol !== "https:") throw clientError("That link must start with https://.");
  if (url.username || url.password) throw clientError("That link has a login in it, which Canvas feed links do not.");
  if (url.port && url.port !== "443") throw clientError("That link does not point at Canvas.");
  const host = url.hostname.toLowerCase();
  const trusted = host === "instructure.com" || host.endsWith(".instructure.com") || extraHosts.some((extra) => host === extra || host.endsWith(`.${extra}`));
  if (!trusted) throw clientError("That link does not point at Canvas (an instructure.com address).");
  if (!url.pathname.startsWith("/feeds/")) throw clientError("That doesn't look like a Canvas feed link (it should contain /feeds/).");
  return url;
}

// ---- encryption -----------------------------------------------------------------------------------------------------------------------------

const deriveKey = (secret) => crypto.createHash("sha256").update(String(secret)).digest();

function sealUrl(secret, rawUrl) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(String(rawUrl), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(":");
}

function openUrl(secret, payload) {
  const [version, iv, tag, data] = String(payload || "").split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unreadable stored link");
  const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(secret), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

// What the browser may see of a stored feed: never the link, never the ciphertext.
const publicFeed = (feed) => ({ id: feed.id, kind: feed.kind, child: feed.child || "", label: feed.label || "", host: feed.host || "", addedAt: feed.addedAt || "" });

// ---- ICS (the assignments calendar) ---------------------------------------------------------------------------------------------------------

const unescapeIcs = (text) => String(text || "").replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");

// 20261215T235900Z -> an ISO instant; 20261215 -> a plain date (all-day); a floating or TZID time is returned as a local wall-clock time.
function parseIcsTime(value, params = "") {
  const text = String(value || "").trim();
  let match = text.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (match) {
    const [, y, mo, d, h, mi, se = "00", z] = match;
    if (z) return { iso: `${y}-${mo}-${d}T${h}:${mi}:${se}Z`, allDay: false };
    return { local: `${y}-${mo}-${d}T${h}:${mi}`, allDay: false, tzid: (params.match(/TZID=([^;:]+)/) || [])[1] || "" };
  }
  match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) return { date: `${match[1]}-${match[2]}-${match[3]}`, allDay: true };
  return null;
}

// Canvas titles an assignment "Essay 3 [ELA 7 - Smith]": the part in square brackets at the end is the course.
function splitCourse(summary) {
  const match = String(summary || "").trim().match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
  return match ? { title: match[1].trim() || match[2].trim(), course: match[2].trim() } : { title: String(summary || "").trim(), course: "" };
}

function parseIcs(text) {
  const unfolded = String(text || "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
  const events = [];
  let current = null;
  unfolded.split("\n").forEach((line) => {
    if (line === "BEGIN:VEVENT") { current = {}; return; }
    if (line === "END:VEVENT") { if (current) events.push(current); current = null; return; }
    if (!current) return;
    const colon = line.indexOf(":");
    if (colon < 0) return;
    const head = line.slice(0, colon);
    const name = head.split(";")[0].toUpperCase();
    const params = head.slice(name.length);
    const value = line.slice(colon + 1);
    if (name === "UID") current.uid = value.trim();
    else if (name === "SUMMARY") current.summary = unescapeIcs(value);
    else if (name === "DESCRIPTION") current.description = unescapeIcs(value);
    else if (name === "URL") current.url = value.trim();
    else if (name === "DTSTART") current.start = parseIcsTime(value, params);
    else if (name === "DTEND") current.end = parseIcsTime(value, params);
    else if (name === "LOCATION") current.location = unescapeIcs(value);
  });
  const seen = new Set();
  return events.filter((event) => event.uid && event.summary && event.start).filter((event) => (seen.has(event.uid) ? false : seen.add(event.uid))).map((event) => {
    const { title, course } = splitCourse(decodeEntities(event.summary));
    return {
      uid: event.uid, title, course, start: event.start,
      url: /^https:\/\//i.test(event.url || "") ? event.url : "",
      description: htmlToText(event.description || "").slice(0, 500)
    };
  });
}

// ---- Atom / RSS (announcements) -------------------------------------------------------------------------------------------------------------

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' };
const decodeEntities = (text) => String(text || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
  if (entity[0] === "#") {
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  }
  return ENTITIES[entity.toLowerCase()] ?? match;
});

// HTML (an announcement body) to plain text: tags dropped, paragraph/line breaks kept, entities decoded, whitespace tidied.
function htmlToText(html) {
  return decodeEntities(String(html || "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    // A link keeps its address when its words are not the address itself ("sign up here (https://...)"), so nothing useful is lost in plain text.
    .replace(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (match, href, label) => { const words = label.replace(/<[^>]*>/g, "").trim(); return words && words !== href ? `${words} (${href})` : href; })
    .replace(/<\s*br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const tagText = (block, tag) => {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  if (!match) return "";
  const inner = match[1].trim();
  const cdata = inner.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return cdata ? cdata[1] : decodeEntities(inner);
};

function parseAnnouncementFeed(xml) {
  const text = String(xml || "");
  const blocks = [...text.matchAll(/<entry[\s>][\s\S]*?<\/entry>|<item[\s>][\s\S]*?<\/item>/gi)].map((match) => match[0]);
  return blocks.map((block) => {
    const linkTag = block.match(/<link\b[^>]*\bhref="([^"]+)"/i);
    const link = linkTag ? decodeEntities(linkTag[1]) : tagText(block, "link");
    const when = tagText(block, "updated") || tagText(block, "published") || tagText(block, "pubDate") || tagText(block, "dc:date");
    const parsed = Date.parse(when);
    const author = tagText(block.match(/<author[\s\S]*?<\/author>/i)?.[0] || "", "name") || tagText(block, "dc:creator");
    return {
      id: tagText(block, "id") || tagText(block, "guid") || link,
      title: htmlToText(tagText(block, "title")),
      at: Number.isFinite(parsed) ? new Date(parsed).toISOString() : "",
      author: htmlToText(author),
      link: /^https:\/\//i.test(link) ? link : "",
      body: htmlToText(tagText(block, "content") || tagText(block, "summary") || tagText(block, "description")).slice(0, 1500)
    };
  }).filter((item) => item.title);
}

// ---- fetching -------------------------------------------------------------------------------------------------------------------------------

// Reads a feed. A redirect is refused (a Canvas feed link answers directly), the body is capped, and a failure says what went wrong WITHOUT the link.
async function fetchFeedText(url, { fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  let response;
  try {
    response = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { Accept: "text/calendar, application/atom+xml, application/rss+xml, application/xml, text/xml, */*", "User-Agent": "FamilyLoop/1.0 (+family planner)" } });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") throw clientError("Canvas took too long to answer. Try again in a minute.", 504);
    throw clientError("Could not reach Canvas. Try again in a minute.", 502);
  }
  if (response.status >= 300 && response.status < 400) throw clientError("Canvas sent that link somewhere else. Copy the link again from Canvas.", 502);
  if (response.status === 401 || response.status === 403 || response.status === 404) throw clientError("Canvas does not accept that link any more (Canvas resets these links, for example when the password changes). Copy a fresh one from Canvas.", 422);
  if (!response.ok) throw clientError(`Canvas answered with an error (${response.status}). Try again later.`, 502);
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) throw clientError("That feed is too large to read.", 413);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw clientError("That feed is too large to read.", 413);
  return text;
}

async function readFeed(kind, url, options) {
  const text = await fetchFeedText(url, options);
  if (kind === "calendar") {
    if (!/BEGIN:VCALENDAR/i.test(text)) throw clientError("That link did not give a calendar. For assignments use the Calendar Feed link from Canvas's Calendar page.", 422);
    return parseIcs(text);
  }
  if (!/<(feed|rss|channel)[\s>]/i.test(text)) throw clientError("That link did not give an announcement feed. Use the RSS feed link from the course's Announcements page.", 422);
  return parseAnnouncementFeed(text);
}

// ---- routes ---------------------------------------------------------------------------------------------------------------------------------

// Registers /api/canvas/*. loadPlans(userId) / savePlans(userId, plans) read and write the user's private Plan data (where feeds are kept);
// limiter.take(key) says whether this person may make another request; encryptionKey is LINK_ENCRYPTION_KEY.
function registerCanvasRoutes({ app, requireSession, loadPlans, savePlans, limiter, encryptionKey, extraHosts = [], allowLocal = false, fetchImpl = fetch, now = () => Date.now() }) {
  const cache = new Map(); // feed id + sealed link -> { at, events }
  const options = { extraHosts, allowLocal };
  const configured = () => Boolean(String(encryptionKey || "").trim());
  const guard = (req, res) => {
    if (!configured()) { res.status(503).json({ error: "Canvas feeds are not set up on this server (an encryption key is missing)." }); return false; }
    if (!limiter.take(req.sessionUser.id)) { res.status(429).json({ error: "That was a lot of Canvas requests in the last hour. Try again a little later." }); return false; }
    return true;
  };
  const feedsOf = (plans) => (Array.isArray(plans?.canvasFeeds) ? plans.canvasFeeds : []);

  app.get("/api/canvas/feeds", requireSession, async (req, res, next) => {
    try { res.json({ configured: configured(), feeds: feedsOf(await loadPlans(req.sessionUser.id)).map(publicFeed) }); } catch (error) { next(error); }
  });

  app.post("/api/canvas/feeds", requireSession, async (req, res, next) => {
    try {
      if (!guard(req, res)) return;
      const kind = req.body?.kind === "announcements" ? "announcements" : "calendar";
      const child = String(req.body?.child || "").trim().slice(0, 40);
      const label = String(req.body?.label || "").trim().slice(0, 60);
      if (!child) return res.status(400).json({ error: "Add the child's name so you can tell the feeds apart." });
      if (kind === "announcements" && !label) return res.status(400).json({ error: "Add the course name for this announcements link." });
      const url = assertCanvasFeedUrl(req.body?.url, options);
      // Read it once now: a wrong or expired link is reported immediately, not days later.
      const found = await readFeed(kind, url.toString(), { fetchImpl });
      const plans = (await loadPlans(req.sessionUser.id)) || { tasks: [] };
      const feeds = feedsOf(plans);
      if (feeds.length >= MAX_FEEDS) return res.status(400).json({ error: `You can connect up to ${MAX_FEEDS} Canvas links.` });
      const feed = { id: crypto.randomBytes(9).toString("base64url"), kind, child, label: kind === "calendar" ? child : label, enc: sealUrl(encryptionKey, url.toString()), host: url.hostname, addedAt: new Date(now()).toISOString() };
      await savePlans(req.sessionUser.id, { ...plans, canvasFeeds: [...feeds, feed] });
      res.json({ ok: true, found: found.length, feeds: [...feeds, feed].map(publicFeed) });
    } catch (error) {
      if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  });

  app.delete("/api/canvas/feeds/:id", requireSession, async (req, res, next) => {
    try {
      const plans = (await loadPlans(req.sessionUser.id)) || { tasks: [] };
      const feeds = feedsOf(plans);
      if (!feeds.some((feed) => feed.id === req.params.id)) return res.status(404).json({ error: "That Canvas link is not connected." });
      const kept = feeds.filter((feed) => feed.id !== req.params.id);
      await savePlans(req.sessionUser.id, { ...plans, canvasFeeds: kept });
      res.json({ ok: true, feeds: kept.map(publicFeed) });
    } catch (error) { next(error); }
  });

  // The assignments and announcements of every connected feed. Each feed is read at most once per 20 minutes (kept in memory).
  async function readItems(feeds, force) {
    const assignments = [];
    const announcements = [];
    const errors = [];
    const status = []; // one line per connected link: when it was read, how many items, or why it failed
    await Promise.all(feeds.map(async (feed) => {
      const key = `${feed.id}|${feed.enc}`;
      let entry = cache.get(key);
      if (!entry || force || now() - entry.at > CACHE_MS) {
        try {
          const url = openUrl(encryptionKey, feed.enc);
          entry = { at: now(), events: await readFeed(feed.kind, url, { fetchImpl }) };
          cache.set(key, entry);
        } catch (error) {
          const message = error?.statusCode ? error.message : "Could not read this Canvas link.";
          errors.push({ feedId: feed.id, child: feed.child, label: feed.label, message });
          status.push({ feedId: feed.id, kind: feed.kind, ok: false, message, readAt: entry ? new Date(entry.at).toISOString() : "" });
          return;
        }
      }
      status.push({ feedId: feed.id, kind: feed.kind, ok: true, count: entry.events.length, readAt: new Date(entry.at).toISOString() });
      if (feed.kind === "calendar") entry.events.forEach((event) => assignments.push({ ...event, feedId: feed.id, child: feed.child }));
      else entry.events.forEach((item) => announcements.push({ ...item, feedId: feed.id, child: feed.child, course: feed.label }));
    }));
    announcements.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return { assignments, announcements, errors, status };
  }

  app.get("/api/canvas/items", requireSession, async (req, res, next) => {
    try {
      if (!configured()) return res.json({ configured: false, assignments: [], announcements: [], errors: [] });
      const feeds = feedsOf(await loadPlans(req.sessionUser.id));
      if (!feeds.length) return res.json({ configured: true, assignments: [], announcements: [], errors: [], status: [] });
      const force = req.query.refresh === "1";
      if (force && !limiter.take(req.sessionUser.id)) return res.status(429).json({ error: "That was a lot of Canvas requests in the last hour. Try again a little later." });
      const found = await readItems(feeds, force);
      res.json({ configured: true, assignments: found.assignments, announcements: found.announcements.slice(0, 60), errors: found.errors, status: found.status });
    } catch (error) { next(error); }
  });

  // For the daily school email (see buildSchoolDigest): the same reading, for a user's stored Plan.
  return { configured, readItems: (plans) => readItems(feedsOf(plans), false) };
}

// The browser's copy of the private Plan data: the feeds with their links stripped.
function plansForBrowser(plans) {
  if (!plans || typeof plans !== "object") return plans;
  const next = { ...plans };
  delete next.canvasServer; // server-owned bookkeeping (when the school email last went out)
  delete next.monthlyServer; // likewise for the monthly summary
  delete next.backupServer; // and the monthly backup email
  delete next.alertServer; // and the overspend alerts
  delete next.billServer; // bill reminders
  delete next.weeklyServer; // and the weekly summary
  delete next.expiryServer; // and expiring documents
  delete next.oddServer; // and unusual-charge alerts
  if (Array.isArray(next.canvasFeeds)) next.canvasFeeds = next.canvasFeeds.map(publicFeed);
  return next;
}

// A save of the Plan from the browser must not change the connected feeds (it never held their links): keep the stored ones.
function plansWithStoredFeeds(incoming, stored) {
  const next = { ...(incoming || {}) };
  delete next.canvasFeeds;
  delete next.canvasServer;
  delete next.monthlyServer;
  delete next.backupServer;
  delete next.alertServer;
  delete next.billServer;
  delete next.weeklyServer;
  delete next.expiryServer;
  delete next.oddServer;
  if (stored && Array.isArray(stored.canvasFeeds) && stored.canvasFeeds.length) next.canvasFeeds = stored.canvasFeeds;
  if (stored && stored.canvasServer) next.canvasServer = stored.canvasServer;
  if (stored && stored.alertServer) next.alertServer = stored.alertServer;
  if (stored && stored.billServer) next.billServer = stored.billServer;
  if (stored && stored.weeklyServer) next.weeklyServer = stored.weeklyServer;
  if (stored && stored.expiryServer) next.expiryServer = stored.expiryServer;
  if (stored && stored.oddServer) next.oddServer = stored.oddServer;
  if (stored && stored.backupServer) next.backupServer = stored.backupServer; // when the monthly backup email was last sent
  if (stored && stored.monthlyServer) next.monthlyServer = stored.monthlyServer; // when the monthly summary was last sent (the browser never writes it)
  return next;
}

// The daily school email: what is due today and tomorrow, and the announcements from the last day, per child. Null when there is nothing to say.
function buildSchoolDigest({ assignments = [], announcements = [], now = new Date(), timeZone = "UTC" }) {
  const dayOf = (date) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  };
  const shift = (key, days) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
  const today = dayOf(now);
  const tomorrow = shift(today, 1);
  const label = (key) => (key === today ? "today" : "tomorrow");
  const timeOf = (iso) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const seen = new Set();
  const perChild = new Map();
  const add = (child, line) => perChild.set(child, [...(perChild.get(child) || []), line]);
  assignments.forEach((item) => {
    const start = item.start || {};
    const date = start.allDay ? start.date : start.iso ? dayOf(new Date(start.iso)) : String(start.local || "").slice(0, 10);
    if (date !== today && date !== tomorrow) return;
    const time = start.iso && !start.allDay ? ` at ${timeOf(start.iso)}` : "";
    const line = `Due ${label(date)}${time}: ${item.title}${item.course ? ` (${item.course})` : ""}`;
    const key = `${item.child}|${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    add(item.child, line);
  });
  const since = now.getTime() - 24 * 3600 * 1000;
  announcements.filter((item) => Date.parse(item.at) >= since).forEach((item) => add(item.child, `New announcement${item.course ? ` in ${item.course}` : ""}: ${item.title}`));
  if (!perChild.size) return null;
  const body = [...perChild.entries()].map(([child, lines]) => `${child}\n${lines.map((line) => `- ${line}`).join("\n")}`).join("\n\n");
  return { subject: "School today and tomorrow", text: `${body}\n\nThis comes from the Canvas links you connected in FamilyLoop (Plan, School). Turn it off there any time.` };
}

module.exports = {
  buildSchoolDigest,
  assertCanvasFeedUrl, sealUrl, openUrl, publicFeed, parseIcs, parseIcsTime, splitCourse, parseAnnouncementFeed, htmlToText, decodeEntities,
  fetchFeedText, readFeed, registerCanvasRoutes, plansForBrowser, plansWithStoredFeeds, MAX_FEEDS, CACHE_MS
};
