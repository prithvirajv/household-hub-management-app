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
  assert.deepEqual(task.source, { kind: "calendar", sourceKind: "event", sourceId: "e9", date: "2026-12-14", label: "event" });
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
