const assert = require("node:assert/strict");
const test = require("node:test");
const { moveChecklistItem, moveChecklistItemToNote, stepChecklistItem, toggleChecklistIndent } = require("../lib/shared-logic");

const item = (id, parentId = "", done = false) => ({ id, text: id, done, parentId });
const shape = (list) => list.map((entry) => (entry.parentId ? `${entry.parentId}>${entry.id}` : entry.id));
const trip = () => [item("a"), item("p"), item("p1", "p"), item("p2", "p"), item("z")];
const shop = () => [item("m"), item("v"), item("v1", "v"), item("g")];

test("an item moves to another note with its sub-items, and leaves the first one", () => {
  const { source, destination } = moveChecklistItemToNote(trip(), shop(), "p", "g", true);
  assert.deepEqual(shape(source), ["a", "z"]);
  assert.deepEqual(shape(destination), ["m", "v", "v>v1", "g", "p", "p>p1", "p>p2"]);
});

test("with no target it goes to the end, and a sub-item on its own arrives as a top item", () => {
  assert.deepEqual(shape(moveChecklistItemToNote(trip(), [], "p1").destination), ["p1"]);
  assert.deepEqual(shape(moveChecklistItemToNote(trip(), shop(), "p").destination), ["m", "v", "v>v1", "g", "p", "p>p1", "p>p2"]);
});

test("a family is never put inside another family; a single item joins the one it is dropped into", () => {
  assert.deepEqual(shape(moveChecklistItemToNote(trip(), shop(), "p", "v1", false).destination), ["m", "p", "p>p1", "p>p2", "v", "v>v1", "g"]);
  assert.deepEqual(shape(moveChecklistItemToNote(trip(), shop(), "a", "v1", true).destination), ["m", "v", "v>v1", "v>a", "g"]);
  assert.deepEqual(shape(moveChecklistItemToNote(trip(), shop(), "a", "v", true).destination), ["m", "v", "v>a", "v>v1", "g"]);
});

test("a sub-item dropped among top items stops being one", () => {
  assert.deepEqual(shape(moveChecklistItem(trip(), "p1", "z", true)), ["a", "p", "p>p2", "z", "p1"]);
  assert.deepEqual(shape(moveChecklistItem(trip(), "p1", "a", false)), ["p1", "a", "p", "p>p2", "z"]);
});

test("an unfinished item joining a finished family reopens it, so it is not filed away unseen", () => {
  const done = [item("v", "", true), item("v1", "v", true)];
  const { destination } = moveChecklistItemToNote(trip(), done, "a", "v1", true);
  assert.equal(destination.find((entry) => entry.id === "v").done, false);
});

test("an id already used in the other note is renamed, sub-items still point at their item, and guest marks stay behind", () => {
  const from = [{ ...item("p"), guest: { text: 4 } }, item("p1", "p")];
  let n = 0;
  const { destination } = moveChecklistItemToNote(from, [item("p")], "p", null, false, () => `new${(n += 1)}`);
  assert.deepEqual(shape(destination), ["p", "new1", "new1>p1"]);
  assert.equal(destination[1].guest, undefined);
});

test("move up and down step over whole families without changing who belongs to whom", () => {
  assert.deepEqual(shape(stepChecklistItem(trip(), "a", 1)), ["p", "p>p1", "p>p2", "a", "z"]);
  assert.deepEqual(shape(stepChecklistItem(trip(), "z", -1)), ["a", "z", "p", "p>p1", "p>p2"]);
  assert.deepEqual(shape(stepChecklistItem(trip(), "p2", -1)), ["a", "p", "p>p2", "p>p1", "z"]);
  const list = trip();
  assert.equal(stepChecklistItem(list, "a", -1), list);
  assert.equal(stepChecklistItem(list, "p1", -1), list);
});

test("making a sub-item takes its own sub-items along at the same level; moving one out leaves the others tied", () => {
  assert.deepEqual(shape(toggleChecklistIndent(trip(), "p")), ["a", "a>p", "a>p1", "a>p2", "z"]);
  assert.deepEqual(shape(toggleChecklistIndent(trip(), "p1")), ["a", "p", "p>p2", "p1", "z"]);
  const list = trip();
  assert.equal(toggleChecklistIndent(list, "a"), list);
});
