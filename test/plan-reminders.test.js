const test = require("node:test");
const assert = require("node:assert/strict");
const { localDateTimeToUtcIso, planReminderCandidates } = require("../lib/shared-logic");

const task = (extra = {}) => ({ id: "t1", title: "Soccer practice", bucket: "daily", anchorDate: "2026-12-15", startTime: "16:30", recurrence: "none", completedDates: [], remindMinutes: 10, ...extra });
const NOW = new Date("2026-12-15T12:00:00Z"); // 07:00 in New York

test("a local date and time becomes the exact instant, across zones and daylight saving", () => {
  assert.equal(localDateTimeToUtcIso("2026-12-15", "16:30", "America/New_York"), "2026-12-15T21:30:00.000Z", "winter: UTC-5");
  assert.equal(localDateTimeToUtcIso("2026-07-15", "16:30", "America/New_York"), "2026-07-15T20:30:00.000Z", "summer: UTC-4");
  assert.equal(localDateTimeToUtcIso("2026-12-15", "09:00", "UTC"), "2026-12-15T09:00:00.000Z");
  assert.equal(localDateTimeToUtcIso("2026-12-15", "09:00", "Asia/Kolkata"), "2026-12-15T03:30:00.000Z", "a half-hour offset");
  assert.equal(localDateTimeToUtcIso("2026-12-15", "09:00", "Not/AZone"), "2026-12-15T09:00:00.000Z", "an unknown zone falls back to UTC rather than throwing");
  assert.equal(localDateTimeToUtcIso("2026-03-08", "03:30", "America/New_York"), "2026-03-08T07:30:00.000Z", "just after the spring-forward gap");
  assert.equal(localDateTimeToUtcIso("2026-11-01", "12:00", "America/New_York"), "2026-11-01T17:00:00.000Z", "after the fall-back change");
  assert.equal(localDateTimeToUtcIso("garbage", "x", "UTC"), "");
});

test("a task with a start time and a reminder gives one email at (start - minutes), in the person's own zone", () => {
  const found = planReminderCandidates({ tasks: [task()] }, { now: NOW, timeZone: "America/New_York", email: "a@x.com" });
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].sourceType, found[0].sourceId, found[0].email, found[0].dueAt, found[0].timeZone], ["plan-task", "t1@2026-12-15", "a@x.com", "2026-12-15T21:20:00.000Z", "America/New_York"]);
  assert.equal(found[0].title, "Soccer practice - in 10 minutes (16:30)");
});

test("the four reminder choices read naturally and compute the right moment", () => {
  const at = (remindMinutes) => planReminderCandidates({ tasks: [task({ remindMinutes })] }, { now: NOW, timeZone: "UTC", email: "a@x.com" })[0];
  assert.equal(at(0).dueAt, "2026-12-15T16:30:00.000Z");
  assert.equal(at(0).title, "Soccer practice - starting now (16:30)");
  assert.equal(at(60).title, "Soccer practice - in 1 hour (16:30)");
  assert.equal(planReminderCandidates({ tasks: [task({ remindMinutes: 1440, anchorDate: "2026-12-16" })] }, { now: NOW, timeZone: "UTC", email: "a@x.com" })[0].dueAt, "2026-12-15T16:30:00.000Z", "the day before");
  assert.equal(planReminderCandidates({ tasks: [task({ remindMinutes: 1440, anchorDate: "2026-12-16" })] }, { now: NOW, timeZone: "UTC", email: "a@x.com" })[0].title, "Soccer practice - tomorrow at 16:30");
  assert.equal(at(1440), undefined, "today's own task: a day-before reminder would already be past");
});

test("nothing is offered for a task with no reminder, no start time, an unknown choice, an undated bucket, or an occurrence already past or finished", () => {
  const run = (t, opts = {}) => planReminderCandidates({ tasks: [t] }, { now: NOW, timeZone: "UTC", email: "a@x.com", ...opts });
  assert.equal(run(task({ remindMinutes: undefined })).length, 0);
  assert.equal(run(task({ startTime: "" })).length, 0);
  assert.equal(run(task({ remindMinutes: 15 })).length, 0, "only the offered choices");
  assert.equal(run(task({ bucket: "weekly" })).length, 0);
  assert.equal(run(task({ anchorDate: "2026-12-14" })).length, 0, "yesterday's one-off task");
  assert.equal(run(task({ completedDates: ["2026-12-15"] })).length, 0, "already done today");
  assert.equal(run(task({ startTime: "11:00", remindMinutes: 0 })).length, 0, "its moment (11:00) is already past at 12:00");
  assert.equal(planReminderCandidates({ tasks: [] }, { now: NOW }).length, 0);
  assert.equal(planReminderCandidates(undefined, { now: NOW }).length, 0);
});

test("a repeating task gets one reminder per upcoming occurrence in the next two weeks, skipping the ones already done", () => {
  const weekly = task({ recurrence: "weekly", anchorDate: "2026-12-08", completedDates: ["2026-12-15"] });
  const found = planReminderCandidates({ tasks: [weekly] }, { now: NOW, timeZone: "UTC", email: "a@x.com" });
  assert.deepEqual(found.map((item) => item.sourceId), ["t1@2026-12-22"], "Dec 15 is done; Dec 22 is the only other one in the 14 days Dec 15-28");
  const daily = task({ recurrence: "daily", anchorDate: "2026-12-01" });
  assert.equal(planReminderCandidates({ tasks: [daily] }, { now: NOW, timeZone: "UTC", email: "a@x.com" }).length, 14);
  const weekdays = task({ recurrence: "weekdays", anchorDate: "2026-12-01" });
  assert.equal(planReminderCandidates({ tasks: [weekdays] }, { now: NOW, timeZone: "UTC", email: "a@x.com" }).length, 10, "no Saturdays or Sundays");
});

test("'today' is the person's today, not the server's (just after midnight UTC it is still yesterday evening in New York)", () => {
  const lateNy = new Date("2026-12-16T03:00:00Z"); // 22:00 on Dec 15 in New York
  const found = planReminderCandidates({ tasks: [task({ startTime: "23:00", remindMinutes: 10, anchorDate: "2026-12-15" })] }, { now: lateNy, timeZone: "America/New_York", email: "a@x.com" });
  assert.equal(found.length, 1);
  assert.equal(found[0].dueAt, "2026-12-16T03:50:00.000Z");
});
