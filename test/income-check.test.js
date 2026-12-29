// A paycheck deposit that is skipped in review or deleted waits on the Income page until someone says what it was.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { depositLooksLikePay, addIncomeCheck, dropIncomeCheck, forgetPayer, depositPayerKey } = require("../lib/shared-logic");
const { doNextList } = require("../lib/do-next");

const paychecks = () => [{ id: "acme", name: "Acme", date: "2026-03-06", amount: 2600, recurrence: "biweekly", depositAccountId: "chk", depositPayeeKeys: [] }];
const deposit = (payee, amount, extra = {}) => ({ id: "d", date: "2026-03-06", payee, amount: -amount, accountId: "chk", ...extra });

test("pay is a matching paycheck, pay wording or a paycheck's name - not transfers or small credits", () => {
  assert.equal(depositLooksLikePay(deposit("ACME PAYROLL", 2600), paychecks()), true);
  assert.equal(depositLooksLikePay(deposit("BRIGHT CO DIRECT DEP", 1800), paychecks()), true);
  assert.equal(depositLooksLikePay(deposit("Acme Inc", 900), paychecks()), true);
  assert.equal(depositLooksLikePay(deposit("Zelle from a friend", 2600), paychecks()), false);
  assert.equal(depositLooksLikePay(deposit("ACME PAYROLL", 40), paychecks()), false);
  assert.equal(depositLooksLikePay(deposit("ACME PAYROLL", -2600), paychecks()), false, "money going out is not pay");
});

test("it is listed once, with a paycheck filled in only when the name or amount agrees", () => {
  const state = { paychecks: paychecks() };
  assert.equal(addIncomeCheck(state, deposit("ACME PAYROLL", 2600), "c1").paycheckId, "acme");
  assert.equal(addIncomeCheck(state, deposit("ACME PAYROLL", 2600), "c2").id, "c1");
  assert.equal(addIncomeCheck(state, deposit("BRIGHT CO PAYROLL", 1800), "c3").paycheckId, "");
  assert.equal(addIncomeCheck(state, deposit("Corner store", 40), "c4"), null);
  assert.deepEqual(state.incomeChecks.map((check) => check.id), ["c3", "c1"]);
  dropIncomeCheck(state, deposit("ACME PAYROLL", 2600));
  assert.deepEqual(state.incomeChecks.map((check) => check.id), ["c3"]);
  dropIncomeCheck(state, state.incomeChecks[0]);
  assert.deepEqual(state.incomeChecks, []);
});

test("Not a paycheck forgets the payer", () => {
  const state = { paychecks: paychecks() };
  state.paychecks[0].depositPayeeKeys = [depositPayerKey("ACME PAYROLL"), "other"];
  forgetPayer(state, "ACME PAYROLL");
  assert.deepEqual(state.paychecks[0].depositPayeeKeys, ["other"]);
});

test("Home's Do next and the Income page both show what is waiting", () => {
  assert.match(doNextList({ incomeChecks: 2 })[0].title, /^2 deposits to verify/);
  assert.equal(doNextList({ incomeChecks: 1 })[0].action.view, "paychecks");
  assert.deepEqual(doNextList({ incomeChecks: 0 }), []);
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /\$\{renderIncomeChecksCard\(\)\}/);
  assert.match(app, /addIncomeCheck\(state, row, uniqueId\("income-check"\)\)/);
});
