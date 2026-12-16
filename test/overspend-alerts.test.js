const assert = require("node:assert/strict");
const test = require("node:test");
const { overspendLines, newOverspend, buildOverspendEmail } = require("../server/overspend-alerts");
const { plansForBrowser, plansWithStoredFeeds } = require("../server/canvas-feeds");
const { startTestServer } = require("./helpers");

const state = {
  household: { currency: "USD" },
  budget: { categories: [{ name: "Food", lines: [{ id: "groc", name: "Groceries", planned: 500 }, { id: "rest", name: "Restaurants", planned: 200 }, { id: "fun", name: "Fun", planned: 0 }] }] },
  transactions: [
    { date: "2026-12-02", lineId: "groc", amount: 450 }, { date: "2026-12-10", lineId: "rest", amount: 120 }, { date: "2026-12-11", lineId: "fun", amount: 90 },
    { date: "2026-11-30", lineId: "rest", amount: 500 }
  ]
};

test("overspend: lines at 80% and 100% of plan this month only, never a line with nothing planned or another month's spending", () => {
  const lines = overspendLines(state, "2026-12");
  assert.deepEqual(lines.map((line) => [line.id, line.level, line.percent]), [["groc", 80, 90]]);
  state.transactions.push({ date: "2026-12-15", lineId: "groc", amount: 100 }, { date: "2026-12-16", lineId: "rest", amount: 100 });
  const later = overspendLines(state, "2026-12");
  assert.deepEqual(later.map((line) => [line.id, line.level]), [["groc", 100], ["rest", 100]]);
});

test("overspend: each line and level is told once; 80% then 100% both tell, 100% never goes back to 80%", () => {
  const lines = [{ id: "a", level: 80 }, { id: "b", level: 100 }, { id: "c", level: 80 }];
  assert.deepEqual(newOverspend(lines, []).map((line) => line.id), ["a", "b", "c"]);
  assert.deepEqual(newOverspend(lines, ["a:80", "b:100"]).map((line) => line.id), ["c"]);
  assert.deepEqual(newOverspend([{ id: "a", level: 100 }], ["a:80"]).map((line) => line.id), ["a"], "passing 100% after an 80% note tells again");
  assert.deepEqual(newOverspend([{ id: "a", level: 80 }], ["a:100"]), []);
  const email = buildOverspendEmail({ lines: overspendLines(state, "2026-12"), monthKey: "2026-12", name: "Sam" });
  assert.match(email.subject, /^Over budget: Groceries/);
  assert.match(email.text, /OVER what you planned:\n {2}- Food \/ Groceries: \$550 of \$500 \(110%\)/);
  assert.equal(buildOverspendEmail({ lines: [], monthKey: "2026-12" }), null);
});

test("the alert marker stays on the server; the endpoints and the sample email", async () => {
  assert.equal(plansWithStoredFeeds({ alertServer: { forged: true } }, { alertServer: { monthKey: "2026-12", sent: ["a:80"] } }).alertServer.monthKey, "2026-12");
  assert.equal(plansForBrowser({ alertServer: { monthKey: "x" } }).alertServer, undefined);
  const secret = "test-notification-secret-value";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "alert-parent@example.test", password: "Alert-Parent-Password-123!", name: "Alert Parent" }) });
    assert.equal(signup.status, 201);
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const run = () => app.request("/api/internal/overspend-alerts", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    assert.equal((await app.request("/api/internal/overspend-alerts", { method: "POST", body: "{}" })).status, 401);
    assert.equal((await app.request("/api/monthly-digest/sample", { method: "POST", body: "{}" })).status, 401, "the sample needs a signed-in person");
    assert.deepEqual((await run()).body, { ok: true, sent: 0, skipped: 0 }, "off by default");

    const household = (await call("/api/state")).body;
    const month = new Date().toISOString().slice(0, 7);
    household.budget.categories = [{ id: "c1", name: "Food", lines: [{ id: "groc", name: "Groceries", planned: 100 }] }];
    household.transactions = [{ id: "t1", date: `${month}-02`, lineId: "groc", amount: 150, payee: "Shop" }];
    household.goals.netWorth.assets = [{ id: "a1", name: "Savings", value: 5000, assetClass: "cash" }];
    assert.equal((await call("/api/state", { method: "PUT", body: JSON.stringify(household) })).status, 200);
    const plans = (await call("/api/private-data")).body.plans;
    assert.equal((await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, overspendAlert: true }) })).status, 200);
    assert.deepEqual((await run()).body, { ok: true, sent: 1, skipped: 0 });
    assert.deepEqual((await run()).body, { ok: true, sent: 0, skipped: 1 }, "told once");
    assert.equal((await call("/api/private-data")).body.plans.alertServer, undefined);

    const sample = await call("/api/monthly-digest/sample", { method: "POST", body: "{}" });
    assert.equal(sample.status, 200);
    assert.equal(sample.body.ok, true);
  } finally { await app.stop(); }
});
