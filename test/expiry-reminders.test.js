const assert = require("node:assert/strict");
const test = require("node:test");
const { expiringDocuments, expiryStage, expiryWhen } = require("../lib/expiry");
const { startTestServer } = require("./helpers");

test("expiring documents: within 30 days either side, soonest first, unfinished uploads left out", () => {
  const doc = (id, expiryDate, status = "ready") => ({ id, name: id, expiryDate, status });
  const found = expiringDocuments([doc("far", "2027-03-01"), doc("licence", "2027-01-16"), doc("policy", "2026-12-20"), doc("lapsed", "2026-12-10"), doc("old", "2026-09-01"), doc("half", "2026-12-20", "pending"), doc("none", null)], "2026-12-17");
  assert.deepEqual(found.map((item) => [item.id, item.days]), [["lapsed", -7], ["policy", 3], ["licence", 30]]);
  assert.deepEqual([30, 8, 7, 1, 0, -3].map(expiryStage), ["month", "month", "week", "week", "out", "out"]);
  assert.deepEqual([30, 1, 0, -1].map(expiryWhen), ["expires in 30 days", "expires in 1 day", "expires today", "expired 1 day ago"]);
});

test("expiry reminders: off until asked for, emailed once per stage, and a new date starts over", async () => {
  const secret = "expiry-test-secret-with-enough-length-123456";
  const app = await startTestServer({ NOTIFICATION_SECRET: secret });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "expiry-parent@example.test", password: "Expiry-Parent-Password-123!", name: "Expiry Parent" }) });
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const run = async () => (await app.request("/api/internal/bill-reminders", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" })).body;
    const upload = await call("/api/documents/upload-url", { method: "POST", body: JSON.stringify({ name: "policy.pdf", contentType: "application/pdf" }) });
    assert.equal(upload.status, 200);
    assert.equal((await call(`/api/documents/${upload.body.documentId}/confirm`, { method: "POST" })).status, 200);
    const inDays = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const setExpiry = (date) => call(`/api/documents/${upload.body.documentId}`, { method: "PATCH", body: JSON.stringify({ expiryDate: date }) });
    assert.equal((await setExpiry(inDays(20))).status, 200);
    assert.equal((await run()).expiring, undefined, "off by default");
    const plans = (await call("/api/private-data")).body.plans;
    await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, expiryReminders: true }) });
    assert.equal((await run()).expiring, 1);
    assert.equal((await run()).expiring, undefined, "told once");
    // A save from the browser must not forget what was already sent.
    await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ ...plans, expiryReminders: true }) });
    assert.equal((await run()).expiring, undefined);
    await setExpiry(inDays(3));
    assert.equal((await run()).expiring, 1, "a new date is told again");
    assert.equal((await call("/api/private-data")).body.plans.expiryServer, undefined);
  } finally { await app.stop(); }
});
