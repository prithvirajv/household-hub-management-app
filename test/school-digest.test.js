const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { buildSchoolDigest, plansForBrowser, plansWithStoredFeeds } = require("../server/canvas-feeds");
const { startTestServer } = require("./helpers");

// Made-up child and school only.
const NOW = new Date("2026-12-10T13:00:00Z"); // 8:00 in New York

test("the school email lists what is due today and tomorrow and last day's announcements per child, and is empty when there is nothing", () => {
  const digest = buildSchoolDigest({
    now: NOW, timeZone: "America/New_York",
    assignments: [
      { child: "Ana", title: "Essay 3", course: "ELA 7", start: { iso: "2026-12-11T04:59:00Z" } },        // Dec 10 23:59 in New York = today
      { child: "Ana", title: "Quiz 5", course: "Math 7", start: { allDay: true, date: "2026-12-11" } },   // tomorrow
      { child: "Ana", title: "Later", course: "Art", start: { allDay: true, date: "2026-12-20" } },
      { child: "Ana", title: "Quiz 5", course: "Math 7", start: { allDay: true, date: "2026-12-11" } }    // listed twice
    ],
    announcements: [{ child: "Ana", course: "ELA 7", title: "Field trip forms", at: "2026-12-10T08:00:00Z" }, { child: "Ana", course: "ELA 7", title: "Old news", at: "2026-12-01T08:00:00Z" }]
  });
  assert.equal(digest.subject, "School today and tomorrow");
  assert.match(digest.text, /^Ana\n/);
  assert.match(digest.text, /Due today at 11:59 PM: Essay 3 \(ELA 7\)/);
  assert.match(digest.text, /Due tomorrow: Quiz 5 \(Math 7\)/);
  assert.equal(digest.text.match(/Quiz 5/g).length, 1, "the same assignment is listed once");
  assert.ok(!digest.text.includes("Later") && !digest.text.includes("Old news"));
  assert.match(digest.text, /New announcement in ELA 7: Field trip forms/);
  assert.equal(buildSchoolDigest({ now: NOW, timeZone: "UTC", assignments: [], announcements: [] }), null);
});

test("the server-owned digest time is kept across a Plan save and never reaches the browser", () => {
  const stored = { tasks: [], canvasFeeds: [{ id: "f", enc: "x" }], canvasServer: { digestAt: "2026-12-10T12:00:00Z" } };
  assert.equal(plansWithStoredFeeds({ tasks: [], canvasServer: { digestAt: "forged" } }, stored).canvasServer.digestAt, "2026-12-10T12:00:00Z");
  assert.equal(plansForBrowser(stored).canvasServer, undefined);
});

test("the school email endpoint: needs the secret, sends only to people who turned it on, once a day, and nothing when nothing is due", async () => {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:event-assignment-1", `DTSTART;VALUE=DATE:${tomorrow}`, "SUMMARY:Reading log [ELA 7 - Smith]", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const canvas = await new Promise((resolve) => { const s = http.createServer((req, res) => { res.writeHead(200); res.end(ics); }); s.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${canvas.address().port}`;
  const secret = "test-notification-secret-value";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret, LINK_ENCRYPTION_KEY: "test-link-encryption-key-with-enough-entropy", CANVAS_ALLOW_LOCAL_HOSTS: "true" });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "digest-parent@example.test", password: "Digest-Parent-Password-123!", name: "Digest Parent", householdName: "Digest household", country: "US" }) });
    assert.equal(signup.status, 201);
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const digest = () => app.request("/api/internal/school/digest", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });

    assert.equal((await app.request("/api/internal/school/digest", { method: "POST", body: "{}" })).status, 401);
    assert.equal((await call("/api/canvas/feeds", { method: "POST", body: JSON.stringify({ kind: "calendar", child: "Ana", url: `${base}/feeds/calendars/user_ok.ics` }) })).status, 200);
    assert.deepEqual((await digest()).body, { ok: true, sent: 0, skipped: 0 }, "off by default");

    const plans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, canvasDigest: true }) })).status, 200);
    assert.deepEqual((await digest()).body, { ok: true, sent: 1, skipped: 0 });
    assert.deepEqual((await digest()).body, { ok: true, sent: 0, skipped: 1 }, "once a day");
    assert.equal((await call("/api/private-data")).body.plans.canvasServer, undefined, "the bookkeeping stays on the server");
    assert.equal((await call("/api/private-data")).body.plans.canvasDigest, true);
  } finally { await app.stop(); canvas.close(); }
});
