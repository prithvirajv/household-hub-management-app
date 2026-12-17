const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { forecastSanitize, forecastNewEvent, forecastStart, forecastSavingFromHistory, forecastLoanPayment, runForecast } = require("../lib/forecast");

const flat = (extra = {}) => forecastSanitize({ returnRate: 0, inflation: 0, years: 5, ...extra });
const nothing = () => ({ invested: 0, cash: 0, property: 0, other: 0, debts: [] });
const run = (start, settings, monthlySaving = 0) => runForecast({ start: { ...nothing(), ...start }, settings, monthlySaving, thisYear: 2027 });

test("forecast: with no growth or inflation, net worth is what you have plus what you save", () => {
  const { points, firstShortYear } = run({ invested: 1000 }, flat(), 100);
  assert.deepEqual(points.map((point) => point.netWorth), [1000, 2200, 3400, 4600, 5800, 7000]);
  assert.deepEqual([points[0].today, points[1].year, points[5].year, firstShortYear], [true, 2027, 2031, null]);
});

test("forecast: investments grow, and today's money takes inflation out", () => {
  const { points } = run({ invested: 1000 }, forecastSanitize({ returnRate: 10, inflation: 10, years: 5 }));
  assert.equal(Math.round(points[2].netWorth), 1210);
  assert.equal(Math.round(points[2].netWorthToday), 1000);
});

test("forecast: a loan is paid down, and once cleared its payment is saved", () => {
  const { points } = run({ cash: 0, debts: [{ balance: 1200, apr: 0, payment: 100 }] }, flat());
  assert.equal(points[0].netWorth, -1200);
  assert.equal(points[1].netWorth, 0, "paid off in the first year, from money already counted in spending");
  assert.equal(Math.round(points[2].netWorth), 1200, "the second year saves the payment");
  const stuck = run({ debts: [{ balance: 500, apr: 20, payment: 0 }] }, flat()).points;
  assert.equal(stuck[5].netWorth, -500, "with no payment on file a debt stays as it is");
});

test("forecast: college, a car every few years and a one-time cost come out in their own years", () => {
  const events = [
    { id: "a", kind: "college", name: "College", year: 2028, amount: 100, length: 2 },
    { id: "b", kind: "car", name: "Car", year: 2027, amount: 10, every: 2 },
    { id: "c", kind: "income", name: "Gift", year: 2029, amount: 50 }
  ];
  const { points } = run({ cash: 1000 }, flat({ events }));
  assert.deepEqual(points.slice(1).map((point) => point.events), [["Car"], ["College"], ["College", "Car", "Gift"], [], ["Car"]]);
  assert.deepEqual(points.slice(1).map((point) => point.saved), [-10, -100, -60, 0, -10]);
});

test("forecast: retirement stops the saving, spends, and says when the money runs short", () => {
  const events = [{ id: "r", kind: "retire", name: "Retire", year: 2029, spend: 300, income: 100 }];
  const { points, firstShortYear } = run({ invested: 1000, property: 5000 }, flat({ events }), 50);
  assert.deepEqual(points.slice(1, 3).map((point) => point.invested), [1600, 2200]);
  assert.equal(points[3].saved, -2400);
  assert.equal(firstShortYear, 2029, "the house is not spent: the money for living ran out");
  assert.equal(points[3].netWorth, 5000 - 200);
});

test("forecast: buying a home moves the down payment into the house and takes on a loan", () => {
  const events = [{ id: "h", kind: "home", name: "Home", year: 2027, price: 1000, downPayment: 400, rate: 0, rent: 0, owning: 0 }];
  const { points } = run({ cash: 500 }, flat({ events }), 0);
  assert.equal(forecastLoanPayment(600, 0, 30), 600 / 360);
  assert.equal(Math.round(points[1].netWorth), 505, "the down payment and the payments move into the house; only the 1% on bank money adds");
});

test("forecast: today's figures come from the net worth list, and saving from recent months", () => {
  const start = forecastStart(
    [{ assetClass: "stock", value: 10 }, { assetClass: "retirement", value: 20 }, { assetClass: "cash", value: 30 }, { assetClass: "property", value: 40 }, { assetClass: "other", value: 5 }],
    [{ id: "loan", value: 100 }, { id: "card", value: 7 }, { id: "zero", value: 0 }],
    [{ id: "loan", rate: 6, minimum: 12 }],
    (asset) => asset.value
  );
  assert.deepEqual([start.invested, start.cash, start.property, start.other], [30, 30, 40, 5]);
  assert.deepEqual(start.debts, [{ balance: 100, apr: 6, payment: 12 }, { balance: 7, apr: 0, payment: 0 }]);
  assert.deepEqual(forecastSavingFromHistory([{ income: 100, expenses: 60 }, { income: 100, expenses: 80 }, { income: 0, expenses: 9 }]), { amount: null, months: 2 });
  assert.deepEqual(forecastSavingFromHistory([{ income: 100, expenses: 60 }, { income: 100, expenses: 80 }, { income: 100, expenses: 100 }]), { amount: 20, months: 3 });
});

test("forecast: saved choices are put right, and a new event starts a few years out", () => {
  const settings = forecastSanitize({ returnRate: 99, inflation: -1, years: 1000, monthlySaving: "", events: [{ id: "x", kind: "nope" }, { id: "y", kind: "once", name: "", year: "2030", amount: "-5" }] });
  assert.deepEqual([settings.returnRate, settings.inflation, settings.years, settings.monthlySaving, settings.todayMoney], [20, 0, 60, null, true]);
  assert.deepEqual(settings.events, [{ id: "y", kind: "once", name: "One-time cost", year: 2030, amount: 0 }]);
  assert.deepEqual(forecastNewEvent("college", 2027, "c1"), { id: "c1", kind: "college", name: "College", amount: 30000, length: 4, year: 2037 });
});

test("the Forecast page is a Wealth tab, loaded after the shared logic and before the app", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const html = read("index.html");
  const app = read("app.js");
  assert.ok(html.indexOf("/lib/forecast.js") > html.indexOf("/lib/shared-logic.js") && html.indexOf("/lib/forecast.js") < html.indexOf("/app.js?v="));
  assert.ok(app.includes('["forecast", "Forecast"]') && app.includes("forecast: renderForecast,") && app.includes("state.goals.forecast"));
});
