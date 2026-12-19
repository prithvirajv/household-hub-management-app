const assert = require("node:assert/strict");
const test = require("node:test");
const { buildMonthlyDigest, lastMonthKey, journalMonthStats } = require("../server/monthly-digest");
const { plansForBrowser, plansWithStoredFeeds } = require("../server/canvas-feeds");
const { startTestServer } = require("./helpers");

const state = {
  household: { currency: "USD", timeZone: "America/New_York" },
  budget: { categories: [{ name: "Food", lines: [{ id: "groc" }, { id: "rest" }] }, { name: "Home", lines: [{ id: "rent" }] }] },
  transactions: [
    { date: "2026-11-02", lineId: "rent", amount: 1800 }, { date: "2026-11-05", lineId: "groc", amount: 300 }, { date: "2026-11-20", lineId: "rest", amount: 100 },
    { date: "2026-11-21", lineId: "", amount: -50 }, { date: "2026-10-03", lineId: "rent", amount: 1800 }, { date: "2026-10-09", lineId: "groc", amount: 200 }
  ],
  goals: { netWorth: { assets: [{ id: "a1", name: "Savings", value: 5000, assetClass: "cash" }], liabilities: [] } }
};

test("the month that just ended is read in the household's timezone", () => {
  assert.equal(lastMonthKey(new Date("2026-12-01T03:00:00Z"), "America/New_York"), "2026-10", "still Nov 30 in New York");
  assert.equal(lastMonthKey(new Date("2026-12-01T12:00:00Z"), "America/New_York"), "2026-11");
  assert.equal(lastMonthKey(new Date("2027-01-02T12:00:00Z"), "UTC"), "2026-12");
});

test("the monthly summary: spending against the month before, the biggest categories, net worth, and journal COUNTS only", () => {
  const entries = [{ entryDate: "2026-11-03", body: "A SECRET THING" }, { entryDate: "2026-11-03", body: "more private words" }, { entryDate: "2026-11-20", title: "Private title" }, { entryDate: "2026-10-30", body: "old" }];
  assert.deepEqual(journalMonthStats(entries, "2026-11"), { entries: 3, days: 2 });
  const digest = buildMonthlyDigest({ state, journalEntries: entries, monthKey: "2026-11", name: "Sam" });
  assert.equal(digest.subject, "Your November 2026 in FamilyLoop");
  assert.match(digest.text, /^Hi Sam, here is your November 2026/);
  assert.match(digest.text, /You spent \$2,200, 10% more than the month before \(\$2,000\)/);
  assert.match(digest.text, /- Home: \$1,800\n  - Food: \$400/);
  assert.match(digest.text, /NET WORTH\n\$5,000 at the end of November 2026/);
  assert.match(digest.text, /You wrote 3 entries on 2 days/);
  for (const secret of ["SECRET", "private words", "Private title"]) assert.ok(!digest.text.includes(secret), `${secret} must not be in the email`);
  assert.equal(buildMonthlyDigest({ state: { household: {}, transactions: [], budget: { categories: [] }, goals: {} }, journalEntries: [], monthKey: "2026-11" }), null, "nothing to say");
});

test("the server-owned marker is kept across a Plan save and never reaches the browser", () => {
  const stored = { tasks: [], monthlyServer: { monthKey: "2026-11" } };
  assert.equal(plansWithStoredFeeds({ tasks: [], monthlyServer: { monthKey: "forged" } }, stored).monthlyServer.monthKey, "2026-11");
  assert.equal(plansForBrowser(stored).monthlyServer, undefined);
});

test("the monthly email endpoint: needs the secret, sends only to people who turned it on, once per month", async () => {
  const secret = "test-notification-secret-value";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "monthly-parent@example.test", password: "Monthly-Parent-Password-123!", name: "Monthly Parent" }) });
    assert.equal(signup.status, 201);
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const run = () => app.request("/api/internal/monthly-digest", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    assert.equal((await app.request("/api/internal/monthly-digest", { method: "POST", body: "{}" })).status, 401);
    assert.deepEqual((await run()).body, { ok: true, sent: 0, skipped: 0, backups: 0 }, "off by default");
    const household = (await call("/api/state")).body;
    household.goals.netWorth.assets = [{ id: "a1", name: "Savings", value: 5000, assetClass: "cash" }];
    assert.equal((await call("/api/state", { method: "PUT", body: JSON.stringify(household) })).status, 200);
    const plans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, monthlyDigest: true }) })).status, 200);
    assert.deepEqual((await run()).body, { ok: true, sent: 1, skipped: 0, backups: 0 });
    assert.deepEqual((await run()).body, { ok: true, sent: 0, skipped: 1, backups: 0 }, "once per month");
    const after = (await call("/api/private-data")).body.plans;
    assert.equal(after.monthlyServer, undefined, "the bookkeeping stays on the server");
    assert.equal(after.monthlyDigest, true);
  } finally { await app.stop(); }
});

test("the monthly backup email: off by default, sent once a month to the person's own address, and Send now needs sign-in", async () => {
  const secret = "test-notification-secret-value";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret });
  try {
    assert.equal((await app.request("/api/backup-email/send", { method: "POST", body: "{}" })).status, 401);
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "backup-parent@example.test", password: "Backup-Parent-Password-123!", name: "Backup Parent" }) });
    assert.equal(signup.status, 201);
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie: signup.cookie, ...(options.headers || {}) } });
    const run = () => app.request("/api/internal/monthly-digest", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    assert.equal((await run()).body.backups, 0, "off by default");
    const now = await call("/api/backup-email/send", { method: "POST", body: "{}" });
    assert.equal(now.status, 200);
    assert.match(now.body.message, /backup-parent@example\.test/);
    const plans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, monthlyBackup: true }) })).status, 200);
    assert.equal((await run()).body.backups, 1);
    assert.equal((await run()).body.backups, 0, "once per month");
    const after = (await call("/api/private-data")).body.plans;
    assert.equal(after.backupServer, undefined, "the bookkeeping stays on the server");
    assert.equal(after.monthlyBackup, true);
  } finally { await app.stop(); }
});
