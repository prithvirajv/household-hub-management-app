const test = require("node:test");
const assert = require("node:assert/strict");
const { partnersForecast, partnersSanitizeConfig } = require("../lib/partners-logic");

const config = {
  properties: [{ id: "a", name: "Maple" }, { id: "b", name: "Oak" }],
  partners: [{ id: "p1", name: "Pat" }, { id: "p2", name: "Sam" }],
  shares: {}, defaultShares: {}, accountIds: [],
  rules: [
    { id: "r1", match: "tina rent", kind: "rent", propertyId: "a" },
    { id: "r2", match: "omar rent", kind: "rent", propertyId: "b" },
    { id: "r3", match: "loanco 1111", kind: "loan", propertyId: "a" },
    { id: "r4", match: "oak hoa", kind: "hoa", propertyId: "b" },
    { id: "r5", match: "fixit", kind: "repair", propertyId: "a" },
    { id: "r6", match: "county tax", kind: "tax", propertyId: "a" },
    { id: "r7", match: "zelle sam", kind: "contribution", partnerId: "p2" },
    { id: "r8", match: "zelle pat", kind: "contribution", partnerId: "p1" }
  ]
};
// App sign: money out is positive, money in is negative.
const t = (date, payee, amount, extra = {}) => ({ date, payee, amount, ...extra });
const threeMonths = ["2026-10", "2026-11", "2026-12"].flatMap((month) => [
  t(`${month}-01`, "LOANCO 1111", 3000),
  t(`${month}-03`, "OAK HOA", 200),
  t(`${month}-05`, "TINA RENT", -2000),
  t(`${month}-06`, "OMAR RENT", -1000)
]);
const balance = { amount: 1000, date: "2027-01-01" };
const find = (items, label) => items.find((item) => item.label.startsWith(label));

test("the regular rent, loan and HOA are expected this month and next, on the days they usually move", () => {
  const forecast = partnersForecast(config, threeMonths, { today: "2027-01-02", balance });
  assert.equal(forecast.enabled, true);
  assert.deepEqual([forecast.currentMonth, forecast.nextMonth], ["2027-01", "2027-02"]);
  assert.deepEqual(forecast.next.map((item) => [item.date, item.label, item.amount, item.direction]), [
    ["2027-02-01", "Loan payment · Maple", 3000, "out"],
    ["2027-02-03", "HOA / dues · Oak", 200, "out"],
    ["2027-02-05", "Rent · Maple", 2000, "in"],
    ["2027-02-06", "Rent · Oak", 1000, "in"]
  ]);
  assert.equal(forecast.current.length, 4, "none of January has happened yet");
  assert.deepEqual([forecast.nextIn, forecast.nextOut], [3000, 3200]);
});

test("the answer follows the lowest the account gets, not only the month's end, and splits what is short by ownership", () => {
  const forecast = partnersForecast(config, threeMonths, { today: "2027-01-02", balance });
  // 1000 - 3000 - 200 on Jan 3 = -2200, back to 800 once the rent is in, then 800 - 3000 - 200 = -2400 on Feb 3 and 600 at the end.
  assert.equal(forecast.endCurrent, 800);
  assert.equal(forecast.lowest, -2400);
  assert.equal(forecast.endNext, 600, "February ends above zero");
  assert.equal(forecast.needed, 2400, "but the loan leaves before the rent arrives");
  assert.equal(forecast.neededBy, "2027-01-02", "January's loan already cannot be paid from the balance");
  assert.deepEqual(forecast.split.map((row) => [row.name, row.amount]), [["Pat", 1200], ["Sam", 1200]]);
  const rich = partnersForecast(config, threeMonths, { today: "2027-01-02", balance: { amount: 5000, date: "2027-01-01" } });
  assert.deepEqual([rich.needed, rich.split.length, rich.neededBy], [0, 0, ""]);
});

test("what has already happened this month is not expected again", () => {
  const rows = [...threeMonths, t("2027-01-01", "LOANCO 1111", 3000), t("2027-01-02", "TINA RENT", -2000)];
  const forecast = partnersForecast(config, rows, { today: "2027-01-02", balance: { amount: 0, date: "2027-01-02" } });
  assert.equal(find(forecast.current, "Loan payment"), undefined);
  assert.equal(find(forecast.current, "Rent · Maple"), undefined);
  assert.equal(find(forecast.current, "Rent · Oak").amount, 1000);
  assert.equal(find(forecast.next, "Loan payment").amount, 3000);
});

test("rows newer than the bank's balance move it; rows added by hand do not", () => {
  const rows = [...threeMonths, t("2027-01-03", "LOANCO 1111", 3000), t("2027-01-03", "cash to a partner", 50, { source: "manual" })];
  const forecast = partnersForecast(config, rows, { today: "2027-01-04", balance: { amount: 4000, date: "2027-01-02" } });
  assert.equal(forecast.balance.amount, 1000);
});

test("a changed loan payment is taken from the latest month, and a doubled month is not", () => {
  const raised = threeMonths.map((row) => (row.date === "2026-12-01" ? { ...row, amount: 3100 } : row));
  assert.equal(find(partnersForecast(config, raised, { today: "2027-01-02" }).next, "Loan payment").amount, 3100);
  const doubled = [...threeMonths, t("2026-12-31", "LOANCO 1111", 3000)];
  assert.equal(find(partnersForecast(config, doubled, { today: "2027-01-02" }).next, "Loan payment").amount, 3000);
});

test("repairs are allowed for at their usual monthly amount, and yearly and quarterly bills come back in turn", () => {
  const rows = [...threeMonths, t("2026-10-20", "FIXIT", 900), t("2026-02-10", "COUNTY TAX", 1800)];
  const forecast = partnersForecast(config, rows, { today: "2027-01-02", balance });
  const other = find(forecast.next, "Repairs and other");
  assert.equal(other.amount, 225, "900 over the four months that have rows in the last year");
  const tax = find(forecast.next, "Property tax");
  assert.deepEqual([tax.amount, tax.date, tax.basis], [1800, "2027-02-10", "paid this time last year"]);
  assert.equal(find(forecast.current, "Property tax"), undefined);
  const quarterly = ["2026-05", "2026-08", "2026-11"].map((month) => t(`${month}-12`, "OAK HOA", 450));
  const other2 = partnersForecast({ ...config, rules: [{ id: "q", match: "oak hoa", kind: "hoa", propertyId: "a" }] }, quarterly, { today: "2027-01-02" });
  assert.deepEqual(other2.next.map((item) => [item.date, item.amount, item.basis]), [["2027-02-12", 450, "every 3 months"]]);
});

test("the agreed monthly contribution is counted as coming in, less anything sent ahead", () => {
  const withPlan = { ...config, monthlyContribution: { amount: 500, startMonth: "2027-01" } };
  const rows = [...threeMonths, t("2027-01-01", "ZELLE SAM", -800)];
  const forecast = partnersForecast(withPlan, rows, { today: "2027-01-02", balance });
  assert.equal(forecast.agreedAmount, 500);
  assert.equal(find(forecast.current, "Pat's contribution").amount, 500);
  assert.equal(find(forecast.current, "Sam's contribution"), undefined);
  assert.equal(find(forecast.next, "Sam's contribution").amount, 200, "300 was sent ahead");
  assert.equal(find(forecast.next, "Pat's contribution").amount, 500);
});

test("a lease ending in time brings its deposit back out, and planned items are included", () => {
  const withLease = {
    ...config,
    properties: [{ id: "a", name: "Maple", leaseEnd: "2027-02-15" }, { id: "b", name: "Oak" }],
    rules: [...config.rules, { id: "d", match: "tina deposit", kind: "deposit_in", propertyId: "a" }],
    forecastItems: [{ id: "x", month: "2027-02", label: "New water heater", amount: 1500, direction: "out" }, { id: "old", month: "2026-11", label: "Gone", amount: 9, direction: "out" }]
  };
  const forecast = partnersForecast(withLease, [...threeMonths, t("2026-10-02", "TINA DEPOSIT", -2500)], { today: "2027-01-02", balance });
  assert.deepEqual([find(forecast.next, "Return the deposit").amount, find(forecast.next, "Return the deposit").date], [2500, "2027-02-15"]);
  assert.equal(find(forecast.next, "New water heater").plannedId, "x");
  assert.equal(find(forecast.next, "Gone"), undefined);
  assert.deepEqual(forecast.notes, [{ kind: "lease", property: "Maple", date: "2027-02-15" }]);
  assert.equal(forecast.depositsHeld, 0, "the deposit being returned is no longer held");
});

test("without a bank balance only next month is compared, and with no past months there is no forecast", () => {
  const forecast = partnersForecast(config, threeMonths, { today: "2027-01-02" });
  assert.deepEqual([forecast.balance, forecast.endNext, forecast.needed], [null, null, 200]);
  assert.equal(partnersForecast(config, [], { today: "2027-01-02" }).enabled, false);
  assert.equal(partnersForecast(config, [t("2027-01-01", "TINA RENT", -2000)], { today: "2027-01-02" }).enabled, false);
});

test("planned items survive saving the setup, and junk is dropped", () => {
  const clean = partnersSanitizeConfig({ forecastItems: [
    { id: "x", month: "2027-02", label: "  Roof  ", amount: "250.555", direction: "sideways" },
    { month: "2027-13", label: "bad month", amount: 5 }, { month: "2027-02", label: "", amount: 5 }, { month: "2027-02", label: "free", amount: 0 }
  ] });
  assert.deepEqual(clean.forecastItems, [{ id: "x", month: "2027-02", label: "Roof", amount: 250.56, direction: "out" }]);
  assert.equal("forecastItems" in partnersSanitizeConfig({}), false);
});
