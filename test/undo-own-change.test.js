// Undo reverses only its own change: whatever was done between the action and pressing Undo stays.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const logic = require("../lib/shared-logic");
const { taxUnmergeTags } = require("../lib/tax-sheet");

const { restoreChecklistItems, findLedgerRow, revertPlannedLines, restorableLists, addedSince, removeAdded } = logic;
const item = (id, extra = {}) => ({ id, text: id, done: false, parentId: "", ...extra });
const shape = (list) => list.map((entry) => `${entry.parentId ? `${entry.parentId}>` : ""}${entry.id}${entry.done ? "*" : ""}`);

test("a deleted checklist item comes back in its place, and a tick made since stays", () => {
  const before = [item("a"), item("b"), item("c")];
  const now = [item("b", { done: true }), item("c"), item("d")];
  assert.deepEqual(shape(restoreChecklistItems(now, before, ["a"])), ["a", "b*", "c", "d"]);
});

test("its sub-items go back under it, unless one was moved under something else since", () => {
  const before = [item("a"), item("p"), item("s1", { parentId: "p" }), item("s2", { parentId: "p" }), item("z")];
  const now = [item("a"), item("s1"), item("s2", { parentId: "a" }), item("z")];
  assert.deepEqual(shape(restoreChecklistItems(now, before, ["p"])), ["a", "p", "p>s1", "a>s2", "z"]);
});

test("a restored sub-item whose item has gone stands on its own; restoring twice adds nothing", () => {
  const before = [item("p"), item("s", { parentId: "p" })];
  const once = restoreChecklistItems([item("other")], before, ["s"]);
  assert.deepEqual(shape(once), ["s", "other"]);
  assert.deepEqual(restoreChecklistItems(once, before, ["s"]), once);
});

test("items moved away return with what happened to them meanwhile, not between another item and its sub-items", () => {
  const before = [item("a"), item("m"), item("b")];
  const now = [item("a"), item("x", { parentId: "a" }), item("b")];
  const back = restoreChecklistItems(now, before, ["m"], new Map([["m", { done: true, text: "m" }]]));
  assert.deepEqual(shape(back), ["a", "a>x", "m*", "b"]);
});

test("a ledger row is found again as itself or, after a reload, only when one row reads the same", () => {
  const row = { date: "2026-03-01", payee: "Pharmacy", amount: 12.5 };
  assert.equal(findLedgerRow([row], row), row);
  const reloaded = [{ ...row }, { date: "2026-03-02", payee: "Pharmacy", amount: 12.5 }];
  assert.equal(findLedgerRow(reloaded, row), reloaded[0]);
  assert.equal(findLedgerRow([{ ...row }, { ...row }], row), null);
});

test("planned figures are taken back only where nobody has changed them since", () => {
  const categories = [{ lines: [{ id: "rent", planned: 900 }, { id: "food", planned: 450 }] }];
  revertPlannedLines(categories, [{ id: "rent", set: 900, before: 0 }, { id: "food", set: 300, before: 0 }]);
  assert.deepEqual(categories[0].lines.map((line) => line.planned), [0, 450]);
});

test("undoing a restore from backup takes out what it added and keeps what was done since", () => {
  const state = {
    budget: { categories: [{ name: "Home", lines: [{ id: "rent", name: "Rent" }] }] },
    transactions: [{ date: "2026-01-01", payee: "Old", amount: 1 }], ious: [], notes: { entries: [{ id: "n1" }] }, meals: { recipes: [] },
    goals: { netWorth: { assets: [], liabilities: [] } }
  };
  const had = new Set(Object.values(restorableLists(state)).flat());
  // what a restore adds
  state.budget.categories[0].lines.push({ id: "water", name: "Water" });
  state.budget.categories.push({ name: "Restored", lines: [{ id: "gym", name: "Gym" }] }, { name: "Kept", lines: [{ id: "old", name: "Old" }] });
  state.transactions.push({ date: "2026-02-01", payee: "From backup", amount: 2 });
  state.notes.entries.push({ id: "n2" });
  const added = addedSince(had, state);
  // what the person does before pressing Undo
  state.transactions.unshift({ date: "2026-03-01", payee: "Typed since", amount: 3 });
  state.notes.entries.unshift({ id: "n3" });
  state.budget.categories[2].lines.push({ id: "mine", name: "Added since" });
  removeAdded(state, added);
  assert.deepEqual(state.budget.categories.map((category) => [category.name, category.lines.map((line) => line.id)]), [["Home", ["rent"]], ["Kept", ["mine"]]]);
  assert.deepEqual(state.transactions.map((row) => row.payee), ["Typed since", "Old"]);
  assert.deepEqual(state.notes.entries.map((note) => note.id), ["n3", "n1"]);
});

test("undoing a tag merge brings the old tag back and keeps tags added since", () => {
  assert.deepEqual(taxUnmergeTags(["medical", "gift"], ["health"], "health", "medical"), ["gift", "health"]);
  assert.deepEqual(taxUnmergeTags(["medical"], ["health", "medical"], "health", "medical"), ["medical", "health"]);
});

test("the page shows when a save has not reached the server, keeps it from being overwritten, and caps messages at two", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const app = read("app.js");
  assert.match(read("index.html"), /id="saveStatus"[^>]*role="alert"[^>]*hidden/);
  assert.match(app, /stateSavesInFlight \|\| unsavedSaves\.has\("household"\)\) return;/);
  assert.match(app, /putPrivate\("journal"\)/);
  assert.match(app, /putPrivate\("plans"\)/);
  assert.match(app, /addEventListener\("beforeunload"/);
  assert.match(app, /while \(showing\.length >= 2\)/);
});
