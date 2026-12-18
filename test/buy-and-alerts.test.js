const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { purchaseCheck, buySafeDate } = require("../lib/can-we-afford");
const { repeatingNextDate, repeatingCharges } = require("../lib/recurring-charges");
const { newOddCharges, buildOddChargeEmail } = require("../server/odd-charge-alerts");

const money = (value) => "$" + Math.round(value);
const days = (balances) => balances.map((balance, index) => ({ date: "2026-12-" + String(index + 1).padStart(2, "0"), balance }));

test("purchaseCheck: a price well inside every limit is a plain yes", () => {
  const result = purchaseCheck({ price: 100, days: days([2000, 1900, 1800, 1700]), floor: 500, line: { name: "Fun", planned: 300, spent: 50 }, monthLeft: 900, money });
  assert.equal(result.verdict, "ok");
  assert.equal(result.headline, "Yes, you can afford it.");
  assert.deepEqual(result.checks.map((check) => check.status), ["ok", "ok", "ok"]);
});

test("purchaseCheck: dipping under the floor is tight, going negative is no, and the safe date is the first day it stops mattering", () => {
  const rows = days([1000, 900, 400, 400, 2500, 2500]);
  const tight = purchaseCheck({ price: 350, days: rows, floor: 100, money });
  assert.equal(tight.verdict, "tight");
  assert.equal(tight.checks[0].key, "cash");
  const none = purchaseCheck({ price: 600, days: rows, floor: 100, money });
  assert.equal(none.verdict, "no");
  assert.equal(none.safeDate.date, "2026-12-05", "after the payday on the 5th, every later balance covers it");
  assert.equal(buySafeDate(rows, 100, 0).today, true);
  assert.equal(buySafeDate(rows, 99999, 0), null);
});

test("purchaseCheck: an over-spent line says no, a short one is tight, and the most you could spend today is the smaller limit", () => {
  const rows = days([3000, 3000, 3000]);
  assert.equal(purchaseCheck({ price: 50, days: rows, line: { name: "Fun", planned: 100, spent: 100 }, money }).checks[0].status, "no");
  const short = purchaseCheck({ price: 80, days: rows, line: { name: "Fun", planned: 100, spent: 50 }, money });
  assert.equal(short.checks[0].status, "tight");
  assert.equal(short.mostToday, 50);
  assert.equal(purchaseCheck({ price: 0, days: rows, money }), null);
  assert.equal(purchaseCheck({ price: "abc", days: rows, money }), null);
});

test("purchaseCheck: goals due within 90 days are named and far ones ignored", () => {
  const result = purchaseCheck({ price: 10, days: days([1000, 1000]), floor: 0, goals: [{ name: "Trip", left: 800, dateLabel: "Feb 1", daysAway: 40 }, { name: "Car", left: 5000, dateLabel: "Dec 2027", daysAway: 400 }], money });
  const goals = result.checks.find((check) => check.key === "goals");
  assert.match(goals.detail, /Trip still needs \$800 by Feb 1/);
  assert.doesNotMatch(goals.detail, /Car/);
});

test("repeatingNextDate: a month or a year after the last charge, clamped to the month's length and moved past today", () => {
  assert.equal(repeatingNextDate("2026-11-15", "monthly", "2026-12-01"), "2026-12-15");
  assert.equal(repeatingNextDate("2026-01-31", "monthly", "2026-01-31"), "2026-02-28");
  assert.equal(repeatingNextDate("2026-03-10", "yearly", "2026-12-01"), "2027-03-10");
  assert.equal(repeatingNextDate("2026-06-05", "monthly", "2026-12-01"), "2026-12-05", "an old last charge is rolled forward to the next future date");
  const rows = [["2026-09-12", 9.99], ["2026-10-12", 9.99], ["2026-11-12", 9.99]].map(([date, amount], index) => ({ id: "t" + index, payee: "Streamly", date, amount, accountId: "a" }));
  assert.equal(repeatingCharges(rows, "2026-12-01")[0].nextDate, "2026-12-12");
});

test("odd-charge email: names each charge, tells it once, and respects what the person already marked fine", () => {
  const rows = [];
  ["2026-06-03", "2026-07-03", "2026-08-03", "2026-09-03", "2026-10-03"].forEach((date, index) => rows.push({ id: "u" + index, payee: "Power Co", date, amount: 100, accountId: "a" }));
  rows.push({ id: "big", payee: "Power Co", date: "2026-12-16", amount: 480, accountId: "a" });
  const state = { transactions: rows, goals: {} };
  const found = newOddCharges(state, "2026-12-17", []);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "big");
  const email = buildOddChargeEmail({ charges: found, name: "Sam" });
  assert.match(email.subject, /Unusual charge: Power Co \$480\.00/);
  assert.match(email.text, /Hi Sam, a charge may be worth a look/);
  assert.match(email.text, /usually about \$100\.00/);
  assert.deepEqual(newOddCharges(state, "2026-12-17", [found[0].id]), [], "told once");
  assert.deepEqual(newOddCharges({ ...state, goals: { reviewedCharges: [found[0].id] } }, "2026-12-17", []), [], "marked fine in the app");
  assert.deepEqual(newOddCharges(state, "2026-12-25", []), [], "older than two days is left to the Home card");
  assert.equal(buildOddChargeEmail({ charges: [] }), null);
});

test("pages wire the new features: Profile switch, daily job, afford card, reminder button", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const app = read("app.js"), server = read("server/index.js"), html = read("index.html");
  assert.match(app, /box: "oddChargeAlertsBox"/);
  assert.match(app, /privateData\.plans\.oddChargeAlerts = event\.target\.checked/);
  assert.match(server, /peopleWithPlanFlag\("oddChargeAlerts"\)/);
  assert.match(server, /const oddCharges = await sendOddChargeAlerts\(\)/);
  assert.match(app, /\$\{affordCardHtml\(\)\}/);
  assert.match(app, /data-repeat-remind/);
  assert.match(html, /lib\/can-we-afford\.js/);
});
