const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { backupRestorePlan, applyBackupRestore } = require("../lib/backup-restore");
const { defaultState } = require("../server/default-state");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const fresh = () => JSON.parse(JSON.stringify(defaultState));
const FILES = {
  "budget.csv": "\uFEFFCategory,Line,Planned,Due day\r\nGiving,Church and charity,520,12\r\nGiving,New line,40,\r\nBrand New,\"Thing, big\",10,5\r\n",
  "transactions.csv": "\uFEFFDate,Payee,Amount,Budget line,Memo\r\n2026-03-01,Shop A,12.50,Giving / New line,hello\r\n2026-03-02,Shop B,3,,\r\n2026-03-01,Shop A,12.50,Giving / New line,hello\r\n2026-03-03,Shop C,7,Nowhere / Missing,x\r\nbad,row\r\n",
  "shared-expenses.csv": "\uFEFFDate,Person,Direction,Amount,Reason,Settled\r\n2026-07-10,Sam,I owe them,20,Gas money,no\r\n2026-08-01,Lee,They owe me,15,Lunch,yes\r\n"
};

test("the plan lists only what is missing, counts duplicate rows once each, and reads quoted cells", () => {
  const state = fresh();
  const plan = backupRestorePlan(state, FILES);
  assert.deepEqual(plan.budgetLines.map((line) => `${line.category}/${line.line}`), ["Giving/New line", "Brand New/Thing, big"]);
  assert.equal(plan.transactions.length, 4, "three real rows plus the second copy of Shop A (two copies in the backup, none here)");
  assert.equal(plan.transactions.filter((row) => row.place).length, 2, "Giving / New line is placed once its line is in the plan; Nowhere / Missing is not");
  assert.equal(plan.unplaced, 2);
  assert.deepEqual(plan.ious.map((iou) => [iou.person, iou.direction, iou.settled]), [["Lee", "owed_to_me", true]], "Sam's gas money is already here");
  assert.equal(plan.total, 2 + 4 + 1);
});

test("applying adds lines, categories, transactions and shared expenses, and a second restore finds nothing left", () => {
  const state = fresh();
  const beforeLines = state.budget.categories.reduce((sum, category) => sum + category.lines.length, 0);
  const added = applyBackupRestore(state, backupRestorePlan(state, FILES), (seed) => `${seed}-id`);
  assert.deepEqual(added, { budgetLines: 2, transactions: 4, ious: 1 });
  assert.equal(state.budget.categories.reduce((sum, category) => sum + category.lines.length, 0), beforeLines + 2);
  assert.ok(state.budget.categories.some((category) => category.name === "Brand New"));
  const shopA = state.transactions.filter((row) => row.payee === "Shop A");
  assert.equal(shopA.length, 2);
  assert.equal(shopA[0].lineId, "New line-id");
  assert.equal(shopA[0].categoryName, "Giving");
  assert.equal(state.transactions.find((row) => row.payee === "Shop B").memo, "Needs a category");
  assert.equal(backupRestorePlan(state, FILES).total, 0, "restoring again adds nothing");
});

test("nothing is replaced or removed, and a backup made by the app's own export restores into an empty ledger", () => {
  const state = fresh();
  state.transactions = [{ date: "2026-03-02", payee: "Shop B", amount: 3, lineId: "", memo: "mine" }];
  const plan = backupRestorePlan(state, FILES);
  assert.ok(!plan.transactions.some((row) => row.payee === "Shop B"), "already here, kept as it is");
  applyBackupRestore(state, plan, (seed) => seed);
  assert.equal(state.transactions.find((row) => row.payee === "Shop B").memo, "mine");
  assert.deepEqual(backupRestorePlan(fresh(), {}), { budgetLines: [], transactions: [], ious: [], unplaced: 0, total: 0 });
});

test("the Profile card offers the restore, and the page wires the file, the counts, the confirmation and Undo", () => {
  const app = read("app.js");
  assert.match(app, /data-restore-backup/);
  assert.match(app, /id="restoreBackupInput" accept="\.zip,application\/zip" hidden/);
  assert.match(app, /\["budget\.csv", "transactions\.csv", "shared-expenses\.csv"\]/);
  assert.match(app, /showConfirm\(`This backup has \$\{parts\.join\(", "\)\}/);
  assert.match(app, /confirmLabel: "Add them", danger: false/);
  assert.match(app, /offerUndo\(`Added \$\{added\.transactions\}/);
  assert.match(read("index.html"), /lib\/backup-restore\.js/);
  assert.ok(read("docs/SOPS.md").includes("backup-restore"), "documented");
});
