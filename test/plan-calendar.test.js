const test = require("node:test");
const assert = require("node:assert/strict");
const { planCalendarTaskKey, planCalendarItemsNotAdded, planTaskFromCalendarItem } = require("../lib/shared-logic");

const item = (extra = {}) => ({ sourceKind: "chore", sourceId: "c1", date: "2026-12-14", title: "Take out trash", label: "Weekly chore", startTime: "", ...extra });

test("a calendar item copied into Plan is a one-time task on its own day, keeping its time and where it came from", () => {
  const task = planTaskFromCalendarItem(item({ sourceKind: "event", sourceId: "e9", title: "Soccer practice", startTime: "16:30", label: "event" }), "plan-1", "2026-12-12T10:00:00.000Z");
  assert.equal(task.id, "plan-1");
  assert.equal(task.title, "Soccer practice");
  assert.equal(task.bucket, "daily");
  assert.equal(task.anchorDate, "2026-12-14");
  assert.equal(task.startTime, "16:30");
  assert.equal(task.recurrence, "none");
  assert.deepEqual(task.completedDates, []);
  assert.deepEqual(task.source, { kind: "calendar", sourceKind: "event", sourceId: "e9", date: "2026-12-14", label: "event", syncDone: false });
});

test("an item already copied is not offered again; a copy the person deleted is offered again", () => {
  const items = [item(), item({ sourceId: "c2", title: "Dishes" }), item({ date: "2026-12-21" })];
  const tasks = [planTaskFromCalendarItem(items[0], "p1", "now"), { id: "x", title: "My own task", source: null }, { id: "y", title: "from a note", source: { kind: "note" } }];
  assert.deepEqual(planCalendarItemsNotAdded(items, tasks).map((entry) => `${entry.sourceId}@${entry.date}`), ["c2@2026-12-14", "c1@2026-12-21"], "the same chore on another week is a different item");
  assert.equal(planCalendarItemsNotAdded(items, []).length, 3, "the copy was deleted");
  assert.deepEqual(planCalendarItemsNotAdded(undefined, undefined), []);
});

test("the key tells apart kind, id and day", () => {
  assert.equal(planCalendarTaskKey(item()), "chore:c1:2026-12-14");
  assert.notEqual(planCalendarTaskKey(item()), planCalendarTaskKey(item({ sourceKind: "event" })));
});

const { calendarItemCanSyncDone, applyPlanDoneToCalendar } = require("../lib/shared-logic");

test("only chores and one-time reminders can follow a Plan tick (repeating reminders and birthdays keep their own tracking)", () => {
  assert.equal(calendarItemCanSyncDone({ sourceKind: "chore" }, null), true);
  assert.equal(calendarItemCanSyncDone({ sourceKind: "event" }, { type: "reminder" }), true);
  assert.equal(calendarItemCanSyncDone({ sourceKind: "event" }, { type: "reminder", recurrence: "once" }), true);
  assert.equal(calendarItemCanSyncDone({ sourceKind: "event" }, { type: "reminder", recurrence: "weekly" }), false);
  assert.equal(calendarItemCanSyncDone({ sourceKind: "event" }, { type: "birthday" }), false);
  assert.equal(calendarItemCanSyncDone({ sourceKind: "event" }, null), false);
});

test("an item copied with sync off never touches the Calendar", () => {
  const calendar = { chores: [{ id: "c1", assignees: [] }], events: [] };
  const task = planTaskFromCalendarItem(item({ syncable: true }), "p", "now", { syncDone: false });
  assert.equal(task.source.syncDone, false);
  assert.equal(applyPlanDoneToCalendar(calendar, task.source, true, "a@x.com"), false);
  assert.equal(calendar.chores[0].completedBy, undefined);
  assert.equal(planTaskFromCalendarItem(item({ syncable: false }), "p", "now", { syncDone: true }).source.syncDone, false, "an item that cannot sync is never marked as syncing");
});

test("ticking a synced chore sets that day's occurrence done for the person, and unticking undoes only theirs", () => {
  const calendar = { chores: [{ id: "c1", assignees: [{ key: "a@x.com" }, { key: "b@x.com" }], completedBy: { "2026-12-14": ["b@x.com"] } }], events: [] };
  const source = planTaskFromCalendarItem(item({ syncable: true }), "p", "now", { syncDone: true }).source;
  assert.equal(applyPlanDoneToCalendar(calendar, source, true, "a@x.com"), true);
  assert.deepEqual(calendar.chores[0].completedBy["2026-12-14"], ["b@x.com", "a@x.com"]);
  applyPlanDoneToCalendar(calendar, source, true, "a@x.com");
  assert.deepEqual(calendar.chores[0].completedBy["2026-12-14"], ["b@x.com", "a@x.com"], "ticking twice adds nothing");
  applyPlanDoneToCalendar(calendar, source, false, "a@x.com");
  assert.deepEqual(calendar.chores[0].completedBy["2026-12-14"], ["b@x.com"]);
});

test("a chore with nobody assigned uses the shared 'household' tick, as the Calendar's own button does", () => {
  const calendar = { chores: [{ id: "c1", assignees: [] }], events: [] };
  const source = planTaskFromCalendarItem(item({ syncable: true }), "p", "now", { syncDone: true }).source;
  applyPlanDoneToCalendar(calendar, source, true, "a@x.com");
  assert.deepEqual(calendar.chores[0].completedBy["2026-12-14"], ["household"]);
});

test("ticking a synced one-time reminder marks it done for the person; a repeating one is left alone", () => {
  const calendar = { chores: [], events: [{ id: "e1", type: "reminder" }, { id: "e2", type: "reminder", recurrence: "monthly" }] };
  const source = (id) => planTaskFromCalendarItem(item({ sourceKind: "event", sourceId: id, syncable: true }), "p", "now", { syncDone: true }).source;
  assert.equal(applyPlanDoneToCalendar(calendar, source("e1"), true, "a@x.com"), true);
  assert.deepEqual(calendar.events[0].completedBy, ["a@x.com"]);
  assert.equal(applyPlanDoneToCalendar(calendar, source("e2"), true, "a@x.com"), false);
  assert.equal(calendar.events[1].completedBy, undefined);
  applyPlanDoneToCalendar(calendar, source("e1"), false, "a@x.com");
  assert.deepEqual(calendar.events[0].completedBy, []);
});

test("a source whose Calendar item was deleted is ignored quietly", () => {
  const source = planTaskFromCalendarItem(item({ syncable: true }), "p", "now", { syncDone: true }).source;
  assert.equal(applyPlanDoneToCalendar({ chores: [], events: [] }, source, true, "a@x.com"), false);
  assert.equal(applyPlanDoneToCalendar(null, source, true, "a@x.com"), false);
});

test("a birthday or anniversary copied into Plan takes 10 minutes (a quick wish); other calendar items keep the 30-minute default", () => {
  const base = { sourceKind: "event", sourceId: "e1", date: "2026-12-12", title: "Mimi birthday", label: "Birthday", startTime: "", syncable: false };
  assert.equal(planTaskFromCalendarItem({ ...base, durationMinutes: 10 }, "t1", "2026-12-11T00:00:00Z").durationMinutes, 10);
  assert.equal(planTaskFromCalendarItem(base, "t2", "2026-12-11T00:00:00Z").durationMinutes, 30);
  assert.equal(planTaskFromCalendarItem({ ...base, durationMinutes: 0 }, "t3", "2026-12-11T00:00:00Z").durationMinutes, 30);
});
