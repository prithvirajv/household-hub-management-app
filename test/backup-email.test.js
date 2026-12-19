const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { backupFilesFromState, currentMonthKey } = require("../server/backup-files");
const { backupRestorePlan, applyBackupRestore } = require("../lib/backup-restore");
const { defaultState } = require("../server/default-state");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const fresh = () => JSON.parse(JSON.stringify(defaultState));
const toRestoreInput = (files) => {
  const input = { notes: [], recipes: [] };
  files.forEach((file) => {
    if (file.name.startsWith("notes/")) input.notes.push(file.text);
    else if (file.name.startsWith("recipes/")) input.recipes.push(file.text);
    else input[file.name] = file.text;
  });
  return input;
};
const sampleState = () => {
  const state = fresh();
  const line = state.budget.categories[0].lines[0];
  state.transactions = [
    { date: "2026-03-01", payee: "Shop, with a comma", amount: 12.5, lineId: line.id, memo: "quoted \"memo\"", tags: [] },
    { date: "2026-03-02", payee: "Uncategorised", amount: 3, lineId: "", memo: "", tags: [] }
  ];
  state.ious = [{ id: "i1", person: "Sam", amount: 20, direction: "i_owe", reason: "Gas", date: "2026-07-10", settled: false }];
  state.notes = { entries: [
    { id: "n1", title: "Weekend", body: "Get it done", checklist: [{ id: "c1", text: "Garage", done: false }, { id: "c2", text: "Boxes", done: true, parentId: "c1" }], showChecklist: true },
    { id: "n2", title: "Gone", body: "in the bin", trashed: true, checklist: [] }
  ] };
  return state;
};

test("the emailed backup is the same set of files as Download everything, and the journal is left out", () => {
  const names = backupFilesFromState(sampleState(), "2026-12-19").map((file) => file.name);
  for (const name of ["budget.csv", "transactions.csv", "shared-expenses.csv", "assets-and-debts.csv", "README.txt"]) assert.ok(names.includes(name), name);
  assert.ok(names.some((name) => name.startsWith("notes/01-Weekend")));
  assert.ok(!names.some((name) => /Gone/.test(name)), "a deleted note is not backed up");
  assert.ok(!names.some((name) => /journal/i.test(name)));
});

test("restoring from the server-made backup puts back everything, and into the same household adds nothing", () => {
  const source = sampleState();
  const input = toRestoreInput(backupFilesFromState(source, "2026-12-19"));
  assert.equal(backupRestorePlan(source, input).total, 0, "nothing is missing from the household it was made from");
  const empty = fresh();
  empty.transactions = []; empty.ious = []; empty.notes = { entries: [] };
  empty.budget.categories = empty.budget.categories.map((category) => ({ ...category, lines: [] }));
  const plan = backupRestorePlan(empty, input);
  assert.equal(plan.transactions.length, 2);
  assert.equal(plan.ious.length, 1);
  assert.equal(plan.notes.length, 1);
  const added = applyBackupRestore(empty, plan, (seed) => `${seed}-id`);
  assert.ok(added.budgetLines > 0);
  assert.equal(empty.transactions.find((row) => row.payee === "Shop, with a comma").memo, "quoted \"memo\"");
  assert.equal(backupRestorePlan(empty, input).total, 0, "and a second restore finds nothing left");
});

test("currentMonthKey follows the household's time zone", () => {
  const instant = new Date("2026-12-01T03:30:00Z");
  assert.deepEqual(currentMonthKey(instant, "UTC"), { monthKey: "2026-12", today: "2026-12-01" });
  assert.deepEqual(currentMonthKey(instant, "America/Los_Angeles"), { monthKey: "2026-11", today: "2026-11-30" });
});

test("the server sends the backup on the monthly job and on request, only to people who asked, never storing it from the browser", () => {
  const server = read("server/index.js");
  assert.match(server, /plans\?\.monthlyBackup !== true/);
  assert.match(server, /app\.post\("\/api\/backup-email\/send", requireSession/);
  assert.match(server, /attachments: \[\{ filename: `familyloop-backup-/);
  assert.match(read("server/canvas-feeds.js"), /delete next\.backupServer;/);
  assert.match(read("server/canvas-feeds.js"), /next\.backupServer = stored\.backupServer;/);
});

test("the tax pack says which receipt files it could not add", () => {
  const { receiptsNotIncludedText } = require("../server/receipts");
  const text = receiptsNotIncludedText(["receipts/2026-03-01 Dr Smith.jpg", "receipts/2026-04-02 Pharmacy.pdf"]);
  assert.match(text, /These 2 receipt files were not added/);
  assert.match(text, /- 2026-03-01 Dr Smith\.jpg/);
  assert.doesNotMatch(text, /receipts\//);
  assert.match(receiptsNotIncludedText(["receipts/a.jpg"]), /^This receipt file was not added/);
  assert.match(read("server/index.js"), /receipts\/NOT-INCLUDED\.txt/);
});
