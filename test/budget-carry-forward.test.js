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

const { fixedBillLines, fixedBillHistoryGaps, budgetWatchRows } = require("../lib/shared-logic");
const tx = (date, amount, lineId) => ({ date, amount, lineId });

test("a bill paid the same amount in each of the last three months is planned at that amount; uneven spending is not", () => {
  const categories = [{ name: "Home", lines: [{ id: "mortgage", name: "Mortgage", planned: 0 }, { id: "food", name: "Food", planned: 0 }, { id: "power", name: "Power", planned: 0 }] }];
  const transactions = [
    tx("2026-09-17", 2258.9, "mortgage"), tx("2026-10-19", 2258.9, "mortgage"), tx("2026-11-17", 2258.9, "mortgage"),
    tx("2026-09-05", 300, "food"), tx("2026-10-05", 480, "food"), tx("2026-11-05", 350, "food"),
    tx("2026-09-05", 90, "power"), tx("2026-10-05", 92, "power")
  ];
  const rows = fixedBillLines(transactions, categories, "2026-12");
  assert.deepEqual(rows.map((row) => [row.id, row.planned]), [["mortgage", 2258.9]]);
  categories[0].lines[0].planned = 2258.9;
  assert.deepEqual(fixedBillLines(transactions, categories, "2026-12"), [], "a planned line is left alone");
});

test("earlier months saved at $0 for a bill whose amount repeats are found; one-off spending is not", () => {
  const snap = (month, mortgage, gym) => ({ month, categories: [{ name: "Home", lines: [{ id: "mortgage", name: "Mortgage", planned: mortgage }, { id: "gym", name: "Gym", planned: gym }] }] });
  const history = [snap("2026-08", 2258.9, 0), snap("2026-09", 0, 0), snap("2026-10", 0, 0), snap("2026-11", 2258.9, 0)];
  const transactions = [tx("2026-08-17", 2258.9, "mortgage"), tx("2026-09-17", 2258.9, "mortgage"), tx("2026-10-19", 2258.9, "mortgage"), tx("2026-11-17", 2258.9, "mortgage"), tx("2026-10-02", 60, "gym")];
  const rows = fixedBillHistoryGaps(history, transactions, "2026-12");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "mortgage");
  assert.deepEqual(rows[0].months, [{ month: "2026-09", spent: 2258.9 }, { month: "2026-10", spent: 2258.9 }]);
});

test("the budget watch lists lines over plan first, then everyday lines running ahead of the month; a bill paid in full is fine", () => {
  const categories = [{ name: "Everyday", lines: [
    { id: "food", name: "Food", planned: 500 }, { id: "fun", name: "Fun", planned: 100 }, { id: "mortgage", name: "Mortgage", planned: 2000, dueDay: 16 }, { id: "power", name: "Power", planned: 150, dueDay: 20 }, { id: "quiet", name: "Quiet", planned: 100 }
  ] }];
  const transactions = [tx("2026-12-03", 420, "food"), tx("2026-12-04", 130, "fun"), tx("2026-12-16", 2000, "mortgage"), tx("2026-12-09", 190, "power"), tx("2026-12-02", 20, "quiet")];
  const rows = budgetWatchRows(categories, transactions, "2026-12", "2026-12-10");
  assert.deepEqual(rows.map((row) => [row.id, row.kind]), [["power", "over"], ["fun", "over"], ["food", "pace"]]);
  assert.deepEqual(budgetWatchRows(categories, transactions, "2026-12", "2026-12-25").map((row) => row.id), ["power", "fun"], "late in the month, running ahead no longer matters");
  assert.deepEqual(budgetWatchRows(categories, transactions, "2026-12", "2027-01-05"), [], "only for the month that is today's");
});
