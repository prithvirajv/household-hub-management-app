const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { taxTagSummary, taxSheetRows, taxTagOf, TAX_HEADER } = require("../lib/tax-sheet");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const tx = [
  { id: "1", date: "2026-03-10", payee: "Red Cross", amount: 100, tags: ["Charity"], lineId: "gifts" },
  { id: "2", date: "2026-01-05", payee: "Food Bank", amount: 50, tags: ["charity", "#Charity"], lineId: "gifts", memo: "winter drive" },
  { id: "3", date: "2026-06-20", payee: "Clinic", amount: 240.5, tags: ["medical", "charity"], lineId: "health" },
  { id: "4", date: "2026-07-01", payee: "Clinic", amount: -40.5, tags: ["medical"], lineId: "health" },
  { id: "5", date: "2025-12-31", payee: "Last year", amount: 999, tags: ["charity"] },
  { id: "6", date: "2026-08-01", payee: "Untagged", amount: 10, tags: [] },
  { id: "7", date: "2026-09-01", payee: "No tags field", amount: 10 }
];

test("tag summary: the year's tags with counts and totals, tags matched ignoring case and a leading #, refunds taken off", () => {
  assert.equal(taxTagOf(" #Charity "), "charity");
  assert.deepEqual(taxTagSummary(tx, 2026), [{ tag: "charity", count: 3, total: 390.5 }, { tag: "medical", count: 2, total: 200 }]);
  assert.deepEqual(taxTagSummary(tx, 2025), [{ tag: "charity", count: 1, total: 999 }]);
  assert.deepEqual(taxTagSummary(tx, 2030), []);
  assert.deepEqual(taxTagSummary(null, 2026), []);
});

test("tax sheet rows: a header, each tag's transactions oldest first, a subtotal line, optionally one tag only", () => {
  const names = { gifts: "Gifts", health: "Health" };
  const rows = taxSheetRows(tx, 2026, { lineName: (id) => names[id] });
  assert.deepEqual(rows[0], TAX_HEADER);
  assert.deepEqual(rows.slice(1, 5), [
    ["charity", "2026-01-05", "Food Bank", "Gifts", "50.00", "winter drive"],
    ["charity", "2026-03-10", "Red Cross", "Gifts", "100.00", ""],
    ["charity", "2026-06-20", "Clinic", "Health", "240.50", ""],
    ["charity total", "", "3 transactions", "", "390.50", ""]
  ]);
  assert.deepEqual(rows[rows.length - 1], ["medical total", "", "2 transactions", "", "200.00", ""]);
  const medical = taxSheetRows(tx, 2026, { tags: ["Medical"], lineName: (id) => names[id] });
  assert.equal(medical.length, 1 + 2 + 1);
  assert.ok(medical.slice(1, 3).every((row) => row[0] === "medical"));
  assert.deepEqual(taxSheetRows(tx, 2030), [TAX_HEADER]);
});

test("pages wire the tax sheet into Reports for a year", () => {
  const app = read("app.js");
  assert.match(app, /\$\{scope\.type === "year" \? taxSheetCardHtml\(scope\.year\) : ""\}/);
  assert.ok(!app.includes("data-tax-download") && !app.includes("data-tax-print"), "no export buttons inside the card: the top-bar Export and Print carry the tax sheet");
  assert.match(app, /sheets\.push\(\{ name: "Tax sheet", rows: taxRows/);
  assert.match(app, /function taxPrintSection\(scope\)/);
  assert.match(app, /taxSheetRows\(state\.transactions, scope\.year/);
  assert.match(read("index.html"), /lib\/tax-sheet\.js/);
});
