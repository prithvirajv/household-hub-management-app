const assert = require("node:assert/strict");
const test = require("node:test");
const { forecastSanitize, runForecast, forecastChance } = require("../lib/forecast");
const { cashAddDays, cashEverydaySpending, cashComing, cashOutlook, cardPayments, cardDueDates } = require("../lib/cash-outlook");
const { repeatingCharges } = require("../lib/recurring-charges");

const start = { invested: 100000, cash: 0, property: 0, other: 0, debts: [] };

test("forecast: paycheck contributions go into investments until retirement; a second plan is kept beside the first", () => {
  const settings = forecastSanitize({ returnRate: 0, inflation: 0, years: 5, paycheckSaving: 100, planB: { paycheckSaving: 200, monthlySaving: 5, events: [{ id: "r", kind: "retire", name: "Stop", year: 2029, spend: 0, income: 0 }] } });
  assert.deepEqual([settings.paycheckSaving, settings.planB.paycheckSaving, settings.planB.monthlySaving, settings.planB.events.length], [100, 200, 5, 1]);
  const a = runForecast({ start, settings, monthlySaving: 0, thisYear: 2027 });
  assert.deepEqual(a.points.map((point) => point.invested).slice(0, 3), [100000, 101200, 102400]);
  const b = runForecast({ start, settings, monthlySaving: 0, paycheckSaving: 200, thisYear: 2027, events: settings.planB.events });
  assert.equal(b.points[5].invested, 104800, "two years of contributions, then none once retired");
});

test("forecast: chance of success is repeatable, falls as spending rises, and is certain when nothing is spent", () => {
  const settings = forecastSanitize({ returnRate: 5, inflation: 0, years: 30 });
  const chance = (spend) => forecastChance({ start, settings, monthlySaving: 0, thisYear: 2027, events: [{ id: "r", kind: "retire", name: "R", year: 2027, spend, income: 0 }] });
  assert.equal(forecastChance({ start, settings, monthlySaving: 0, thisYear: 2027, events: [] }).percent, 100);
  const modest = chance(300);
  const heavy = chance(900);
  assert.deepEqual(chance(300), modest);
  assert.ok(modest.percent > heavy.percent && modest.percent > 70 && heavy.percent < 40, `${modest.percent} then ${heavy.percent}`);
  assert.ok(modest.low <= modest.middle && modest.middle <= modest.high);
});

test("cash outlook: paydays, unpaid bills and scheduled payments on their days, with the lowest point and the first day under the floor", () => {
  const events = cashComing({
    today: "2026-12-17", days: 30, accountIds: ["chk"],
    paychecks: [{ name: "Pay", amount: 1000, date: "2026-12-04", recurrence: "biweekly", depositAccountId: "chk" }, { name: "Elsewhere", amount: 9, date: "2026-12-20", recurrence: "once", depositAccountId: "sav" }],
    bills: [
      { id: "rent", name: "Rent", amount: 1500, dueDay: 1, paid: true },
      { id: "power", name: "Power", amount: 100, dueDay: 10, paid: false, left: 70 },
      { id: "phone", name: "Phone", amount: 50, dueDay: 31, paid: false },
      { id: "ins", name: "Insurance", amount: 600, nextDue: "2027-01-05" }
    ],
    scheduled: [{ payee: "Lawn", amount: 40, anchorDate: "2026-12-05", recurrence: "monthly" }, { payee: "Rent twin", amount: 1500, anchorDate: "2026-12-01", recurrence: "monthly", lineId: "rent" }]
  });
  assert.deepEqual(events.map((event) => `${event.date} ${event.label} ${event.amount}${event.late ? " late" : ""}`), [
    "2026-12-18 Pay 1000", "2026-12-18 Power -70 late", "2026-12-31 Phone -50", "2027-01-01 Pay 1000", "2027-01-01 Rent -1500", "2027-01-05 Lawn -40", "2027-01-05 Insurance -600",
    "2027-01-10 Power -100", "2027-01-15 Pay 1000"
  ]);
  const outlook = cashOutlook({ today: "2026-12-17", days: 30, startBalance: 200, events, floor: 100 });
  assert.equal(outlook.lowest.date, "2027-01-10");
  assert.equal(Math.round(outlook.lowest.balance), 200 + 1000 - 70 - 50 + 1000 - 1500 - 40 - 600 - 100);
  assert.equal(outlook.below.date, "2027-01-05");
  assert.equal(cashAddDays("2026-12-31", 1), "2027-01-01");
});

test("cash outlook: everyday spending is what is not a bill, and needs a month to go on", () => {
  const rows = [
    { accountId: "chk", date: "2026-10-19", amount: 300, lineId: "food" },
    { accountId: "chk", date: "2026-12-01", amount: 300, lineId: "" },
    { accountId: "chk", date: "2026-12-02", amount: 999, lineId: "rent" },
    { accountId: "card", date: "2026-12-02", amount: 999, lineId: "food" },
    { accountId: "chk", date: "2026-12-03", amount: -500, lineId: "" }
  ];
  assert.equal(cashEverydaySpending(rows, ["chk"], ["rent"], "2026-12-17"), 10);
  assert.equal(cashEverydaySpending(rows.slice(1, 2), ["chk"], ["rent"], "2026-12-17"), 0);
  const more = [...rows,
    { accountId: "chk", date: "2026-12-04", amount: 90000, payee: "To brokerage" },
    { accountId: "chk", date: "2026-12-05", amount: 700, payee: "Online transfer to savings" },
    { accountId: "chk", date: "2026-12-06", amount: 40, payee: "Lawn " },
    { accountId: "chk", date: "2026-12-07", amount: 3600, payee: "Chase Credit Card payment" }];
  assert.equal(cashEverydaySpending(more, ["chk"], ["rent"], "2026-12-17", ["lawn"]), 70, "one-off moves and scheduled payees are left out; a large card payment is not");
});

test("repeating charges: monthly and yearly ones with price rises; shops visited at odd times, people and stopped ones are left out", () => {
  const charge = (payee, date, amount) => ({ payee, date, amount });
  const rows = [
    charge("NETFLIX.COM", "2026-08-03", 15.49), charge("NETFLIX.COM", "2026-09-03", 15.49), charge("NETFLIX.COM", "2026-10-03", 15.49), charge("NETFLIX.COM", "2026-11-03", 17.99), charge("NETFLIX.COM", "2026-12-03", 17.99),
    charge("City Power", "2026-09-10", 80), charge("City Power", "2026-10-10", 160), charge("City Power", "2026-11-10", 95), charge("City Power", "2026-12-10", 120),
    charge("Costco Membership", "2025-11-20", 65), charge("Costco Membership", "2026-11-21", 65),
    charge("Corner Market", "2026-11-01", 20), charge("Corner Market", "2026-11-04", 31), charge("Corner Market", "2026-11-19", 12), charge("Corner Market", "2026-12-01", 44),
    charge("Old Gym", "2026-02-01", 30), charge("Old Gym", "2026-03-01", 30), charge("Old Gym", "2026-04-01", 30),
    charge("Zelle payment to a friend", "2026-10-01", 50), charge("Zelle payment to a friend", "2026-11-01", 50), charge("Zelle payment to a friend", "2026-12-01", 50)
  ];
  const found = repeatingCharges(rows, "2026-12-17");
  assert.deepEqual(found.map((item) => [item.payee, item.cadence, item.varies]), [["City Power", "monthly", true], ["NETFLIX.COM", "monthly", false], ["Costco Membership", "yearly", false]]);
  assert.deepEqual(found[1].rise, { from: 15.49, to: 17.99, since: "2026-11-03" });
  assert.equal(Math.round(found[1].perYear * 100), 21588);
  assert.equal(found[0].rise, null, "a bill that varies is not a price rise");
});

test("card payments: the statement amount goes out on the next due date, payments count against it and later dates take what is left", () => {
  const card = { dueDay: 5, owed: 1500, statement: { amount: 1200, dueDate: "2027-01-05" }, monthlySpend: 800, payments: [] };
  const plan = cardPayments(card, "2026-12-17");
  assert.deepEqual([plan.nextDue, plan.next, plan.payments], ["2027-01-05", 1200, [{ date: "2027-01-05", amount: 1200 }]]);
  assert.deepEqual(cardPayments({ ...card, dueDay: 20 }, "2026-12-17").payments, [{ date: "2026-12-20", amount: 1500 }, { date: "2027-01-20", amount: 800 }], "a statement typed for another date is not used");
  assert.equal(cardPayments({ ...card, payments: [{ date: "2026-12-15", amount: 1000 }] }, "2026-12-17").next, 200);
  const paid = cardPayments({ dueDay: 20, owed: 300, statement: null, monthlySpend: 800, payments: [{ date: "2026-12-10", amount: 1200 }] }, "2026-12-17");
  assert.deepEqual(paid.payments, [{ date: "2026-12-20", amount: 0 }, { date: "2027-01-20", amount: 800 }], "already paid this time round");
  assert.equal(cardPayments({ ...card, statement: { amount: 0, dueDate: "2027-01-05" } }, "2026-12-17").next, 0);
  assert.deepEqual(cardDueDates(31, "2027-02-01", "2027-04-01"), ["2027-02-28", "2027-03-31"]);
});
