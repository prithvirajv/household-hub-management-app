const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { oddCharges } = require("../lib/recurring-charges.js");
const { payslipSavingPerMonth } = require("../lib/forecast.js");
const { yearReview, yearReviewDefaultYear } = require("../lib/year-review.js");
const { allowanceOwed, allowanceInUse } = require("../lib/allowance.js");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("app.js");
const row = (date, payee, amount) => ({ date, payee, amount, lineId: "l1" });

test("odd charges: a charge far above a payee's usual is flagged once, a wide-ranging payee is not, and 'That's fine' hides it", () => {
  const history = [row("2026-08-10", "Corner Garage", 40), row("2026-09-10", "Corner Garage", 42), row("2026-10-10", "Corner Garage", 41), row("2026-11-10", "Corner Garage", 43)];
  const big = [...history, row("2026-12-15", "Corner Garage", 400)];
  const found = oddCharges(big, "2026-12-17");
  assert.deepEqual(found.map((item) => [item.kind, item.payee, item.amount]), [["big", "Corner Garage", 400]]);
  assert.ok(Math.abs(found[0].usual - 41.5) < 0.01);
  assert.deepEqual(oddCharges(big, "2026-12-17", [found[0].id]), []);
  assert.deepEqual(oddCharges(big, "2027-02-20"), [], "only the last 14 days count");
  const wide = ["20", "300", "35", "280", "30"].map((amount, index) => row(`2026-0${index + 6}-05`, "Grocer", Number(amount)));
  assert.deepEqual(oddCharges([...wide, row("2026-12-15", "Grocer", 310)], "2026-12-17"), [], "310 is not above what the grocer has charged before");
  assert.deepEqual(oddCharges([...history, row("2026-12-15", "Corner Garage", 70)], "2026-12-17"), [], "under 2.5 times usual is fine");
});

test("odd charges: the third monthly payment marks a new subscription once", () => {
  const rows = [row("2026-10-12", "StreamBox Plus", 12.99), row("2026-11-12", "StreamBox Plus", 12.99), row("2026-12-12", "StreamBox Plus", 12.99)];
  assert.deepEqual(oddCharges(rows, "2026-12-17").map((item) => [item.kind, item.payee]), [["new", "StreamBox Plus"]]);
  assert.deepEqual(oddCharges([...rows, row("2027-01-12", "StreamBox Plus", 12.99)], "2027-01-14"), [], "a fourth payment is no longer new");
  assert.deepEqual(oddCharges([row("2026-12-01", "Card payment thank you", 900)], "2026-12-17"), [], "moving money is not a charge");
});

test("payslip contributions add up per month for repeating paychecks that have not ended, and the forecast uses them", () => {
  const paychecks = [
    { recurrence: "biweekly", contributions: [{ accountId: "k", amount: 400 }, { accountId: "e", amount: 100 }] },
    { recurrence: "monthly", contributions: [{ accountId: "k", amount: 50 }] },
    { recurrence: "weekly", endDate: "2026-06-01", contributions: [{ accountId: "k", amount: 999 }] },
    { recurrence: "bonus", contributions: [{ accountId: "k", amount: 5000 }] },
    { recurrence: "once" }
  ];
  assert.equal(payslipSavingPerMonth(paychecks, "2026-12-17"), Math.round(((500 * 26 + 50 * 12) / 12) * 100) / 100);
  assert.equal(payslipSavingPerMonth([], "2026-12-17"), 0);
  assert.ok(app.includes("paycheckSaving: plan.paycheckSaving || fromPayslips"), "typed figure wins, otherwise the paycheck contributions");
  assert.ok(app.includes("payslipSavingPerMonth(state.paychecks, todayKey)") && app.includes("fromPayslips }"));
});

test("year in review: totals, savings rate, changes against the year before, top categories and the costliest month", () => {
  assert.equal(yearReviewDefaultYear("2026-12-01"), 2026);
  assert.equal(yearReviewDefaultYear("2027-02-10"), 2026);
  const months = [{ month: "2026-01", income: 5000, expenses: 3000 }, { month: "2026-02", income: 5000, expenses: 4000 }, { month: "2026-03", income: 0, expenses: 0 }];
  const review = yearReview({
    year: 2026, months, priorMonths: [{ month: "2025-01", income: 8000, expenses: 5000 }],
    categories: [{ name: "Food", value: 3000 }, { name: "Fun", value: 500 }, { name: "Housing", value: 3500 }],
    priorCategories: [{ name: "Food", value: 2000 }, { name: "Fun", value: 900 }],
    netWorth: { start: 1000, end: 8000 }, repeating: [{ payee: "Gym", perYear: 600 }, { payee: "Phone", perYear: 900 }]
  });
  assert.deepEqual([review.income, review.spending, review.saved, review.savingsRate], [10000, 7000, 3000, 30]);
  assert.deepEqual([review.incomeChange, review.spendingChange], [25, 40]);
  assert.deepEqual(review.top.map((item) => [item.name, item.share]), [["Housing", 50], ["Food", 43], ["Fun", 7]]);
  assert.equal(review.biggestRise.name, "Food");
  assert.equal(review.biggestDrop.name, "Fun");
  assert.deepEqual([review.priciestMonth.month, review.lightestMonth.month], ["2026-02", "2026-01"]);
  assert.equal(review.netWorth.change, 7000);
  assert.deepEqual(review.repeating, { yearly: 1500, top: [{ payee: "Phone", perYear: 900 }, { payee: "Gym", perYear: 600 }] });
  assert.equal(review.monthsWithData, 2);
  assert.equal(yearReview({ year: 2024, months: [{ month: "2024-01", income: 0, expenses: 0 }] }).empty, true);
});

test("allowance: each assignee earns the chore's amount per completion since they were last paid; removed assignees earn nothing", () => {
  const chores = [
    { id: "c1", title: "Dishes", reward: 2, assignees: [{ key: "kid", name: "Sam" }, { key: "kid2", name: "Alex" }], completedBy: { "2026-12-10": ["kid"], "2026-12-12": ["kid", "kid2"], "2026-12-20": ["kid"] } },
    { id: "c2", title: "Bins", reward: 1.5, assignees: [{ key: "kid", name: "Sam" }], completedBy: { "2026-12-11": ["kid", "gone"] } },
    { id: "c3", title: "Unpaid chore", assignees: [{ key: "kid", name: "Sam" }], completedBy: { "2026-12-11": ["kid"] } }
  ];
  assert.equal(allowanceInUse(chores), true);
  assert.equal(allowanceInUse([chores[2]]), false);
  const owed = allowanceOwed(chores, {}, "2026-12-17");
  assert.deepEqual(owed.map((person) => [person.name, person.earned, person.count]), [["Sam", 5.5, 3], ["Alex", 2, 1]], "the 20th is in the future");
  assert.deepEqual(owed[0].items.map((item) => [item.title, item.count, item.amount]), [["Dishes", 2, 4], ["Bins", 1, 1.5]]);
  const afterPayout = allowanceOwed(chores, { kid: "2026-12-11" }, "2026-12-31");
  assert.deepEqual(afterPayout.map((person) => [person.name, person.earned]), [["Sam", 4], ["Alex", 2]], "completions on or before the paid day are settled");
});

test("the page wires the new cards, buttons and fields, with Undo where something is changed", () => {
  for (const needle of ["function homeOddChargesHtml()", "data-odd-ok", "reviewedCharges", "function yearReviewCardHtml(year)", "data-reports-year-review", "data-bills-not-a-bill", "function allowanceCardHtml()", "data-allowance-paid", 'name="choreReward"', "allowancePaid"]) {
    assert.ok(app.includes(needle), needle);
  }
  assert.ok(app.includes('offerUndo(`${line.name} is no longer listed as a bill.`'));
  assert.ok(app.includes("Paid ${person.name}") && app.includes("Marked ${person.name}'s"));
  assert.ok(/not-a-bill[\s\S]{0,900}recurringBill\.enabled = false/.test(app), "a recurring-bill setting would put the due day back");
  const index = read("index.html");
  for (const file of ["year-review.js", "allowance.js", "recurring-charges.js", "forecast.js"]) assert.ok(index.includes(`/lib/${file}`), file);
});
