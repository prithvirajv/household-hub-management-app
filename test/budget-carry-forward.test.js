const test = require("node:test");
const assert = require("node:assert/strict");
const { plannedCarryByLine, linesMissingPlan } = require("../lib/shared-logic");

const snap = (month, planned) => ({ month, income: 0, categories: [{ name: "Home", lines: Object.entries(planned).map(([id, amount]) => ({ id, name: id, planned: amount })) }] });

test("a line carries from the newest earlier month that lists it, not only the month right before", () => {
  const history = [snap("2026-09", { mortgage: 2000, power: 120 }), snap("2026-10", { power: 140 }), snap("2026-11", { power: 150, water: 40 })];
  const carry = plannedCarryByLine(history, "2026-12");
  assert.equal(carry.get("power").planned, 150);
  assert.equal(carry.get("power").month, "2026-11");
  assert.equal(carry.get("water").planned, 40);
  assert.equal(carry.get("mortgage").planned, 2000, "missing from Oct and Nov, so September's amount carries");
  assert.equal(carry.get("mortgage").month, "2026-09");
});

test("a line deliberately set to 0 last month stays 0, and later months are never used", () => {
  const history = [snap("2026-10", { gym: 30 }), snap("2026-11", { gym: 0 }), snap("2027-01", { gym: 99 })];
  const carry = plannedCarryByLine(history, "2026-12");
  assert.equal(carry.get("gym").planned, 0);
});

test("lines at 0 this month that an earlier month planned are reported, biggest first, within six months", () => {
  const history = [snap("2026-03", { old: 500 }), snap("2026-10", { mortgage: 1900 }), snap("2026-11", { mortgage: 2000, power: 150 })];
  const categories = [{ name: "Home", lines: [{ id: "mortgage", name: "Mortgage", planned: 0 }, { id: "power", name: "Power", planned: 0 }, { id: "old", name: "Old", planned: 0 }, { id: "food", name: "Food", planned: 300 }] }];
  const rows = linesMissingPlan(categories, history, "2026-12");
  assert.deepEqual(rows.map((row) => [row.id, row.planned, row.month]), [["mortgage", 2000, "2026-11"], ["power", 150, "2026-11"]]);
  categories[0].lines[0].planned = 2000;
  assert.deepEqual(linesMissingPlan(categories, history, "2026-12").map((row) => row.id), ["power"], "a line with a plan is no longer reported");
  assert.deepEqual(linesMissingPlan(categories, [], "2026-12"), []);
});
