const test = require("node:test");
const assert = require("node:assert/strict");
const { accountBalance } = require("../lib/shared-logic.js");

const accounts = [
  { id: "bank", name: "Checking", type: "checking", openingBalance: 1000 },
  { id: "k401", name: "Retirement", type: "investment", openingBalance: 50000 },
  { id: "espp", name: "Stock plan", type: "investment", openingBalance: 0 }
];
const occurrences = ["2026-12-04", "2026-12-18", "2026-11-20"].map((date, i) => ({ id: `o${i}`, seriesId: "pay", date, amount: 2000, depositAccountId: "bank" }));
const paychecks = [{
  id: "pay", name: "Salary", date: "2026-11-20", amount: 2000, recurrence: "biweekly", depositAccountId: "bank",
  contributions: [{ id: "c1", accountId: "k401", amount: 500, since: "2026-12-01" }, { id: "c2", accountId: "espp", amount: 150, since: "2026-11-01" }]
}];
const context = { accounts, transactions: [], paychecks, paycheckOccurrences: occurrences, transfers: [], ious: [], assets: [] };

test("a payslip contribution adds to its account on each pay date from the start date, and the bank gets only the take-home", () => {
  assert.equal(accountBalance("bank", context, "2026-12-31"), 1000 + 6000);
  assert.equal(accountBalance("k401", context, "2026-12-31"), 50000 + 2 * 500, "the 20 Nov pay date is before the start date");
  assert.equal(accountBalance("espp", context, "2026-12-31"), 3 * 150);
  assert.equal(accountBalance("espp", context, "2026-12-10"), 2 * 150, "only pay dates up to the date asked about");
});

test("a deleted pay date adds nothing, and a one-time paycheck counts once", () => {
  const skipped = { ...context, paycheckOccurrences: occurrences.filter((item) => item.date !== "2026-12-18") };
  assert.equal(accountBalance("k401", skipped, "2026-12-31"), 50000 + 500);
  const bonus = { ...context, paychecks: [{ id: "b", date: "2026-12-05", amount: 900, recurrence: "bonus", contributions: [{ id: "x", accountId: "k401", amount: 300, since: "" }] }], paycheckOccurrences: [] };
  assert.equal(accountBalance("k401", bonus, "2026-12-31"), 50300);
  assert.equal(accountBalance("k401", bonus, "2026-12-01"), 50000);
});

test("the Paychecks page lets you add, change and remove a payslip contribution", () => {
  const app = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "app.js"), "utf8");
  for (const hook of ["data-add-contribution", "data-contribution-account", "data-contribution-amount", "data-contribution-since", "data-remove-contribution"]) assert.ok(app.includes(hook), hook);
});
