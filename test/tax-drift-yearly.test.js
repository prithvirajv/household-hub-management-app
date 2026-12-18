const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { taxTagSuggestions, taxSummaryHtml } = require("../lib/tax-sheet");
const { billDrift, yearlyAhead } = require("../lib/recurring-charges");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

const ledger = [
  { date: "2026-02-01", payee: "City Pharmacy #4", amount: 30, lineId: "h" },
  { date: "2026-03-01", payee: "City Pharmacy #4", amount: 20, lineId: "h" },
  { date: "2026-04-01", payee: "Red Cross", amount: 50, tags: ["Charity"], lineId: "g" },
  { date: "2026-05-01", payee: "Red Cross", amount: 25, lineId: "g" },
  { date: "2026-05-02", payee: "Cafe Nero", amount: 5 },
  { date: "2025-05-02", payee: "Corner Clinic", amount: 80 },
  { date: "2026-06-01", payee: "Gym Club", amount: 40, tags: ["fitness"] },
  { date: "2026-07-01", payee: "Gym Club", amount: 40 },
  { date: "2026-08-01", payee: "City Pharmacy #4", amount: -12, lineId: "h" }
];

test("tax suggestions: payees that look medical or charitable, and payees tagged before, grouped with the rows to tag", () => {
  const found = taxTagSuggestions(ledger, 2026);
  assert.deepEqual(found.map((item) => [item.payee, item.tag, item.why, item.count, item.total, item.indexes]), [
    ["City Pharmacy #4", "medical", "looks like", 2, 50, [0, 1]],
    ["Red Cross", "charity", "learned", 1, 25, [3]]
  ], "last year's clinic, a refund, a cafe and a non-tax tag (fitness) are left out");
  assert.deepEqual(taxTagSuggestions(ledger, 2026, ["citypharmacy|medical"]).map((item) => item.tag), ["charity"], "a dismissed suggestion stays dismissed");
  const tagged = ledger.map((row, index) => (index === 0 || index === 1 ? { ...row, tags: ["medical"] } : row));
  assert.deepEqual(taxTagSuggestions(tagged, 2026).map((item) => item.tag), ["charity"], "already-tagged rows are not suggested again");
});

test("tax summary page: a section per tag with totals, escaped, optionally one tag", () => {
  const rows = [{ date: "2026-02-01", payee: "A <b>&</b> Clinic", amount: 1234.5, tags: ["medical"], lineId: "h" }, { date: "2026-03-01", payee: "Red Cross", amount: 10, tags: ["charity"], lineId: "g" }];
  const html = taxSummaryHtml(rows, 2026, { lineName: () => "Health", currency: "USD", householdName: "Smith & Co" });
  assert.match(html, /<h1>Tax summary 2026<\/h1>/);
  assert.match(html, /Smith &amp; Co/);
  assert.match(html, /<h2>medical: \$1,234\.50 \(1 transaction\)<\/h2>/);
  assert.match(html, /A &lt;b&gt;&amp;&lt;\/b&gt; Clinic/);
  assert.ok(!html.includes("<b>&</b>"));
  assert.ok(!taxSummaryHtml(rows, 2026, { tags: ["charity"] }).includes("medical"));
  assert.match(taxSummaryHtml(rows, 2030), /No tagged transactions in 2030/);
});

const lines = [
  { id: "u", name: "Utilities", planned: 100, dueDay: 5 }, { id: "r", name: "Rent", planned: 1000, dueDay: 1 }, { id: "n", name: "Fun", planned: 50 },
  { id: "x", name: "Gym", planned: 40, dueDay: 9, notABill: true }, { id: "s", name: "Split", planned: 100, dueDay: 3 }
];
const monthRows = (lineId, amounts, day = "05") => ["2026-09", "2026-10", "2026-11"].map((month, index) => ({ date: `${month}-${day}`, payee: "P", amount: amounts[index], lineId }));

test("plan check: a bill that cost clearly more than planned in each of the last three full months", () => {
  const transactions = [...monthRows("u", [120, 130, 125]), ...monthRows("r", [1000, 1004, 1000]), ...monthRows("n", [90, 90, 90]), ...monthRows("x", [90, 90, 90]),
    { date: "2026-12-02", payee: "P", amount: 500, lineId: "u" }];
  const found = billDrift(transactions, lines, "2026-12-10");
  assert.deepEqual(found.map((item) => [item.name, item.planned, item.suggested, item.months]), [["Utilities", 100, 125, [125, 130, 120]]], "Rent is within 5%, Fun is not a bill, Gym is marked not a bill, this month is not counted");
  assert.deepEqual(billDrift(transactions, lines, "2026-12-10", ["u:125"]), []);
  assert.deepEqual(billDrift(monthRows("u", [120, 0, 125]), lines, "2026-12-10"), [], "a month with nothing charged breaks the pattern");
  const split = ["2026-09", "2026-10", "2026-11"].map((month) => ({ date: `${month}-03`, payee: "P", amount: 300, lineId: "other", splits: [{ lineId: "s", amount: 150 }, { lineId: "other", amount: 150 }] }));
  assert.deepEqual(billDrift(split, lines, "2026-12-10").map((item) => item.suggested), [150], "split charges count only their share");
  assert.deepEqual(billDrift(monthRows("u", [120, 130, 125]), lines, "2027-01-10"), [], "the three months are those just before today");
});

test("yearly charges ahead: only yearly payees due in the next 90 days, soonest first", () => {
  const rows = [
    { date: "2024-03-10", payee: "Car Insurance", amount: 500 }, { date: "2025-03-10", payee: "Car Insurance", amount: 500 },
    { date: "2024-02-20", payee: "Domain Name", amount: 20 }, { date: "2025-02-20", payee: "Domain Name", amount: 20 },
    { date: "2024-11-01", payee: "Club Fees", amount: 90 }, { date: "2025-11-01", payee: "Club Fees", amount: 90 }
  ];
  const found = yearlyAhead(rows, "2026-02-01");
  assert.deepEqual(found.map((item) => [item.payee, item.nextDate, item.daysAway]), [["Domain Name", "2026-02-20", 19], ["Car Insurance", "2026-03-10", 37]]);
  assert.deepEqual(yearlyAhead(rows, "2026-02-01", ["domainname"]).map((item) => item.payee), ["Car Insurance"]);
  assert.deepEqual(yearlyAhead(rows, "2026-02-01", [], 30).map((item) => item.payee), ["Domain Name"]);
});

test("pages wire the tax suggestions, print, plan check and yearly cards", () => {
  const app = read("app.js");
  assert.match(app, /data-tax-suggest-add=/);
  assert.match(app, /state\.goals\.dismissedTaxTags = /);
  assert.match(app, /taxSummaryHtml\(state\.transactions, scope\.year/); // printed as part of the Reports print
  assert.match(app, /\$\{billDriftCardHtml\(\)\}/);
  assert.match(app, /\$\{yearlyAheadCardHtml\(\)\}/);
  assert.match(app, /state\.goals\.dismissedBillDrift = /);
});
