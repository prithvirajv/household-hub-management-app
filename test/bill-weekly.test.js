const assert = require("node:assert/strict");
const test = require("node:test");
const { billReminders, buildBillEmail, addDays, todayKeyIn } = require("../server/bill-reminders");
const { buildWeeklyDigest } = require("../server/weekly-digest");
const { plansForBrowser, plansWithStoredFeeds } = require("../server/canvas-feeds");
const { startTestServer } = require("./helpers");

const state = {
  household: { currency: "USD" },
  budget: { dismissedReminders: { "2026-12": ["bill:dismissed"] }, categories: [{ name: "Home", lines: [
    { id: "rent", name: "Rent", planned: 1800, dueDay: 18 }, { id: "power", name: "Power", planned: 120, dueDay: 15 }, { id: "paid", name: "Internet", planned: 80, dueDay: 18 },
    { id: "dismissed", name: "Water", planned: 60, dueDay: 18 }, { id: "yearly", name: "Insurance", planned: 900, dueDay: 18, recurringBill: { enabled: true, frequency: "yearly" } }, { id: "free", name: "Free", planned: 0, dueDay: 18 }
  ] }, { name: "Food", lines: [{ id: "groc", name: "Groceries", planned: 500 }] }] },
  transactions: [{ date: "2026-12-03", lineId: "paid", amount: 80 }, { date: "2026-12-12", lineId: "groc", amount: 150 }, { date: "2026-12-14", lineId: "groc", amount: 50 }, { date: "2026-12-01", lineId: "groc", amount: 99 }],
  calendar: { events: [{ id: "e1", title: "Parent meeting", date: "2026-12-19" }, { id: "e2", title: "Far away", date: "2026-12-30" }] }
};

test("dates are read in the household's timezone and days can be added across a month end", () => {
  assert.equal(todayKeyIn("America/New_York", new Date("2026-12-16T03:00:00Z")), "2026-12-15");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2026-12-01", -1), "2026-11-30");
});

test("bill reminders: unpaid monthly bills two days ahead and the day after; paid, dismissed, unplanned and yearly ones are left out", () => {
  const found = billReminders(state, "2026-12-16");
  assert.deepEqual(found.soon.map((bill) => [bill.id, bill.dueDate, bill.planned, bill.category]), [["rent", "2026-12-18", 1800, "Home"]],
    "due the 18th: rent is unpaid; internet is paid, water was dismissed, insurance is yearly, free has nothing planned");
  assert.deepEqual(found.late.map((bill) => [bill.id, bill.dueDate]), [["power", "2026-12-15"]], "power was due yesterday and has not been paid");
  assert.deepEqual(billReminders(state, "2026-12-19").late.map((bill) => bill.id), ["rent"], "rent was due the 18th and is still unpaid on the 19th");
  const email = buildBillEmail({ soon: found.soon, late: [], name: "Sam" });
  assert.equal(email.subject, "Due in 2 days: Rent");
  assert.match(email.text, /Hi Sam, a reminder about your bills:\n\nDue in 2 days:\n {2}- Rent: \$1,800/);
  assert.equal(email.push, "Due in 2 days: Rent");
  const both = buildBillEmail({ soon: found.soon, late: found.late });
  assert.equal(both.subject, "Unpaid: Power", "an unpaid bill leads the subject");
  assert.equal(buildBillEmail({ soon: [], late: [] }), null);
});

test("weekly summary: last 7 days of spending by category, month progress, bills due in the week and calendar events", () => {
  const digest = buildWeeklyDigest({ state, todayKey: "2026-12-16", name: "Sam" });
  assert.match(digest.subject, /^Your week in FamilyLoop \(Wed, Dec 16\)/);
  assert.match(digest.text, /The household spent \$200\.\n {2}- Food: \$200\n/, "the 80 paid on Dec 3 and the 99 on Dec 1 are outside the 7 days");
  assert.match(digest.text, /This month so far: \$379 of \$3,460 planned \(11%\)/);
  assert.match(digest.text, /BILLS DUE THIS WEEK\n {2}- Fri, Dec 18: Rent, \$1,800\n\n/);
  assert.ok(!digest.text.includes("Internet"), "a bill already paid this month is not listed as due");
  assert.match(digest.text, /ON THE CALENDAR\n {2}- Sat, Dec 19: Parent meeting/);
  assert.ok(!digest.text.includes("Far away"));
  assert.equal(buildWeeklyDigest({ state: { household: {}, budget: { categories: [] }, transactions: [], calendar: { events: [] } }, todayKey: "2026-12-16" }), null);
});

test("the markers stay on the server; both endpoints need the secret, are opt-in and do not repeat", async () => {
  assert.equal(plansWithStoredFeeds({ billServer: { forged: 1 }, weeklyServer: { forged: 1 } }, { billServer: { sent: ["a"] }, weeklyServer: { sentAt: "x" } }).billServer.sent[0], "a");
  assert.equal(plansForBrowser({ billServer: {}, weeklyServer: {} }).weeklyServer, undefined);
  assert.equal(plansForBrowser({ oddServer: { sent: ["x"] } }).oddServer, undefined, "the unusual-charge markers never reach the browser");
  assert.deepEqual(plansWithStoredFeeds({ oddServer: { sent: ["forged"] } }, { oddServer: { sent: ["real"] } }).oddServer, { sent: ["real"] }, "and the browser cannot rewrite them");
  const secret = "test-notification-secret-value";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "bills-parent@example.test", password: "Bills-Parent-Password-123!", name: "Bills Parent" }) });
    assert.equal(signup.status, 201);
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const run = (route) => app.request(`/api/internal/${route}`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    for (const route of ["bill-reminders", "weekly-digest"]) {
      assert.equal((await app.request(`/api/internal/${route}`, { method: "POST", body: "{}" })).status, 401);
      assert.deepEqual((await run(route)).body, { ok: true, sent: 0, skipped: 0 }, `${route}: off by default`);
    }
    const household = (await call("/api/state")).body;
    const today = new Date();
    const inTwo = new Date(today.getTime() + 2 * 86400000);
    household.budget.categories = [{ id: "c1", name: "Home", lines: [{ id: "rent", name: "Rent", planned: 1000, dueDay: inTwo.getUTCDate() }] }];
    household.transactions = [{ id: "t1", date: today.toISOString().slice(0, 10), lineId: "rent", amount: 10, payee: "x" }];
    household.goals.netWorth.assets = [{ id: "a1", name: "Savings", value: 5000, assetClass: "cash" }];
    household.household.timeZone = "UTC";
    assert.equal((await call("/api/state", { method: "PUT", body: JSON.stringify(household) })).status, 200);
    const plans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, billReminders: true, weeklyDigest: true }) })).status, 200);
    assert.deepEqual((await run("bill-reminders")).body, { ok: true, sent: 1, skipped: 0 });
    assert.deepEqual((await run("bill-reminders")).body, { ok: true, sent: 0, skipped: 1 }, "told once");
    assert.deepEqual((await run("weekly-digest")).body, { ok: true, sent: 1, skipped: 0 });
    assert.deepEqual((await run("weekly-digest")).body, { ok: true, sent: 0, skipped: 1 }, "not twice in a week");
    // Unusual-charge alerts: opt-in, ride along on the daily bill-reminders call, and tell each charge once.
    const day = (offset) => new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10);
    const current = (await call("/api/state")).body;
    current.transactions = [...(current.transactions || []), ...[150, 120, 90, 60, 30].map((offset, index) => ({ id: `u${index}`, date: day(offset), lineId: "rent", amount: 100, payee: "Power Co", accountId: "acct" })), { id: "spike", date: day(1), lineId: "rent", amount: 520, payee: "Power Co", accountId: "acct" }];
    assert.equal((await call("/api/state", { method: "PUT", body: JSON.stringify(current) })).status, 200);
    assert.equal((await run("bill-reminders")).body.oddCharges, undefined, "off by default");
    const withPlans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...withPlans, oddChargeAlerts: true }) })).status, 200);
    assert.equal((await run("bill-reminders")).body.oddCharges, 1, "one person was told about the spike");
    assert.equal((await run("bill-reminders")).body.oddCharges, undefined, "and it is not told again");
    assert.equal((await call("/api/private-data")).body.plans.oddServer, undefined);
    const after = (await call("/api/private-data")).body.plans;
    assert.equal(after.billServer, undefined);
    assert.equal(after.weeklyServer, undefined);
  } finally { await app.stop(); }
});
