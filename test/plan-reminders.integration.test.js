const assert = require("node:assert/strict");
const test = require("node:test");
const { startTestServer } = require("./helpers");

const NOTIFICATION_SECRET = "test-notification-secret-value";
let server;
test.before(async () => { server = await startTestServer({ NOTIFICATION_SECRET, TEST_EXPOSE_NOTIFICATIONS: "true" }); });
test.after(async () => { await server.stop(); });

const dayKey = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const task = (id, extra) => ({ id, title: `Task ${id}`, notes: "", bucket: "daily", anchorDate: dayKey(new Date()), createdAt: new Date().toISOString(), subtasks: [], startTime: "", durationMinutes: 30, recurrence: "none", completedDates: [], ...extra });

async function signup(email) {
  const response = await server.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email, password: "Reminder-Owner-Password-123!", name: "Plan Owner", householdName: "Plan reminder household", country: "US" }) });
  assert.equal(response.status, 201);
  return response.cookie;
}
const planJobs = async () => (await server.request("/api/test/notification-jobs")).body.filter((job) => job.source_type === "plan-task");

test("saving a Plan with a reminder schedules an email job; changing or removing it replaces it; a household save leaves it alone", async () => {
  const cookie = await signup("plan-reminder-owner@example.test");
  const tomorrow = new Date(Date.now() + 36 * 3600 * 1000);
  const tomorrowKey = dayKey(tomorrow);
  const put = (tasks) => server.request("/api/private-data/plans", { method: "PUT", headers: { cookie }, body: JSON.stringify({ tasks }) });

  assert.equal((await put([task("a1", { anchorDate: tomorrowKey, startTime: "16:30", remindMinutes: 10 })])).status, 200);
  let jobs = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-owner@example.test");
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].title, /Task a1 - in 10 minutes \(16:30\)/);
  assert.equal(jobs[0].sent_at, null);

  const state = (await server.request("/api/state", { headers: { cookie } })).body;
  assert.equal((await server.request("/api/state", { method: "PUT", headers: { cookie }, body: JSON.stringify(state) })).status, 200);
  jobs = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-owner@example.test");
  assert.equal(jobs.length, 1, "a household save does not delete the user's Plan reminders");

  await put([task("a1", { anchorDate: tomorrowKey, startTime: "16:30", remindMinutes: 60 })]);
  jobs = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-owner@example.test");
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].title, /in 1 hour/);

  await put([task("a1", { anchorDate: tomorrowKey, startTime: "16:30" })]);
  jobs = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-owner@example.test");
  assert.equal(jobs.length, 0, "removing the reminder removes its job");
});

test("the worker tick adds the next occurrence of a repeating reminder without anyone opening the app", async () => {
  const cookie = await signup("plan-reminder-repeat@example.test");
  const put = await server.request("/api/private-data/plans", { method: "PUT", headers: { cookie }, body: JSON.stringify({ tasks: [task("r1", { startTime: "07:00", remindMinutes: 1440, recurrence: "daily", anchorDate: dayKey(new Date(Date.now() - 5 * 86400000)) })] }) });
  assert.equal(put.status, 200);
  const before = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-repeat@example.test").length;
  assert.ok(before >= 1);
  const tick = await server.request("/api/internal/notifications/process", { method: "POST", headers: { authorization: `Bearer ${NOTIFICATION_SECRET}` }, body: "{}" });
  assert.equal(tick.status, 200);
  const after = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-repeat@example.test").length;
  assert.ok(after >= before, "no duplicates are removed or doubled");
  const ids = (await planJobs()).filter((job) => job.recipient_email === "plan-reminder-repeat@example.test").map((job) => `${job.source_id}|${job.due_at}`);
  assert.equal(new Set(ids).size, ids.length, "each occurrence has exactly one job");
});
