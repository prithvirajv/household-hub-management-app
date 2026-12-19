const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { planFromLastMonth } = require("../lib/shared-logic");

const state = () => ({
  budget: { month: "2026-03", categories: [
    { name: "Food", lines: [{ id: "g", name: "Groceries", planned: 0 }, { id: "r", name: "Restaurants", planned: 80 }, { id: "c", name: "Coffee", planned: 0 }] },
    { name: "Home", lines: [{ id: "m", name: "Mortgage", planned: 0, recurringBill: { enabled: true } }, { id: "s", name: "Split", planned: 0 }] }
  ] },
  transactions: [
    { date: "2026-02-03", amount: 120.2, lineId: "g" }, { date: "2026-02-20", amount: 30, lineId: "g" },
    { date: "2026-02-05", amount: 40, lineId: "r" }, { date: "2026-02-06", amount: 900, lineId: "m" },
    { date: "2026-02-07", amount: 25.5, splits: [{ lineId: "s", amount: 25.5 }] }, { date: "2026-03-02", amount: 9, lineId: "c" }
  ]
});

test("empty lines take last month's spending (rounded up to a dollar); planned, recurring and unused lines are left alone", () => {
  const rows = planFromLastMonth(state());
  assert.deepEqual(rows.map((row) => [row.lineId, row.planned, row.before]), [["g", 151, 0], ["s", 26, 0]]);
  assert.equal(rows[0].category, "Food");
});

test("it does not change the state, and a month with nothing to fill returns nothing", () => {
  const s = state();
  planFromLastMonth(s);
  assert.equal(s.budget.categories[0].lines[0].planned, 0);
  assert.deepEqual(planFromLastMonth({ budget: { month: "2026-03", categories: [] }, transactions: [] }), []);
  assert.deepEqual(planFromLastMonth({}), []);
});

test("the Budget button applies it with Undo", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /data-budget-fill-from-last/);
  assert.match(app, /const rows = planFromLastMonth\(state\);/);
  assert.match(app, /offerUndo\(`Filled \$\{rows\.length\} empty line/);
});
