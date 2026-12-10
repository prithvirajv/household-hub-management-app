const assert = require("node:assert/strict");
const test = require("node:test");
const { planNoteItems, planTaskFromNoteItem, applyPlanDoneToNote } = require("../lib/shared-logic");

const notes = () => [
  { id: "n1", title: "Weekend jobs", checklist: [{ id: "a", text: "Mow the lawn", done: false }, { id: "b", text: "Wash the car", done: true }, { id: "c", text: "  ", done: false }, { id: "d", text: "Fix the gate", done: false, parentId: "a" }] },
  { id: "n2", title: "", checklist: [{ id: "e", text: "Call the plumber", done: false }] },
  { id: "n3", title: "Old", trashed: true, checklist: [{ id: "f", text: "Never offered", done: false }] },
  { id: "n4", title: "Filed", archived: true, checklist: [{ id: "g", text: "Not this either", done: false }] },
  { id: "n5", title: "Text only", checklist: [] }
];

test("the open items of to-do notes are offered, not the done, empty, trashed or archived ones", () => {
  const items = planNoteItems(notes(), []);
  assert.deepEqual(items.map((item) => item.text), ["Mow the lawn", "Fix the gate", "Call the plumber"]);
  assert.equal(items[2].noteTitle, "Untitled note");
  assert.equal(items[0].key, "n1:a");
});

test("an item already copied into Plan is not offered again, and is offered again once the copy is deleted", () => {
  const item = planNoteItems(notes(), [])[0];
  const task = planTaskFromNoteItem(item, "t1", "2026-12-10", "2026-12-10T08:00:00Z", { syncDone: true });
  assert.deepEqual(planNoteItems(notes(), [task]).map((entry) => entry.text), ["Fix the gate", "Call the plumber"]);
  assert.equal(planNoteItems(notes(), []).length, 3);
  assert.equal(task.bucket, "daily");
  assert.equal(task.anchorDate, "2026-12-10");
  assert.equal(task.title, "Mow the lawn");
  assert.deepEqual(task.source, { kind: "note", noteId: "n1", itemId: "a", label: "Weekend jobs", syncDone: true });
});

test("ticking the Plan task ticks the note item when asked to, and only then", () => {
  const list = notes();
  const item = planNoteItems(list, [])[0];
  const synced = planTaskFromNoteItem(item, "t1", "2026-12-10", "now", { syncDone: true });
  const plain = planTaskFromNoteItem(item, "t2", "2026-12-10", "now", { syncDone: false });
  assert.equal(applyPlanDoneToNote(list, plain.source, true), false);
  assert.equal(list[0].checklist[0].done, false);
  assert.equal(applyPlanDoneToNote(list, synced.source, true), true);
  assert.equal(list[0].checklist[0].done, true);
  assert.equal(list[0].checklist[3].done, true, "a sub-item follows its parent, like the note's own checkbox");
  assert.equal(applyPlanDoneToNote(list, synced.source, false), true);
  assert.equal(list[0].checklist[0].done, false);
  assert.equal(applyPlanDoneToNote(list, { kind: "note", noteId: "gone", itemId: "a", syncDone: true }, true), false, "a deleted note is ignored");
  assert.equal(applyPlanDoneToNote(list, { kind: "calendar", syncDone: true }, true), false);
});
