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

test("taxKeywordTags names the tags a shop very likely carries", () => {
  const { taxKeywordTags } = require("../lib/tax-sheet");
  assert.deepEqual(taxKeywordTags("Walgreens Pharmacy #123"), ["medical"]);
  assert.deepEqual(taxKeywordTags("Red Cross donation"), ["charity"]);
  assert.deepEqual(taxKeywordTags("Whole Foods"), []);
  assert.deepEqual(taxKeywordTags(""), []);
  assert.deepEqual(taxKeywordTags(null), []);
});

test("a receipt that is linked to its charge tags a pharmacy or charity for the Tax sheet, with Undo, and respects a No", () => {
  const app = read("app.js");
  const body = app.slice(app.indexOf("function receiptsAutoTax(linked)"), app.indexOf("// Reloads the list of receipts, then links the certain ones."));
  assert.match(body, /taxKeywordTags\(name\)\.concat\(taxKeywordTags\(transaction\.payee\)\)/);
  assert.match(body, /dismissed\.has\(`\$\{key\}\|\$\{tag\}`\)/);
  assert.match(body, /const taxTagged = receiptsAutoTax\(linked\);/);
  assert.match(body, /offerUndo\(/);
  assert.match(body, /filter\(\(item\) => taxTagOf\(item\) !== tag\)/);
});

test("the whole-year Reports export can be a tax pack zip, inside the one top-bar Export dialog", () => {
  const app = read("app.js"), html = read("index.html");
  assert.match(html, /id="exportReportPackField" hidden/);
  assert.match(html, /<option value="zip">Tax pack for your tax preparer \(\.zip\)<\/option>/);
  assert.match(app, /const packAvailable = section === "reports" && scopeType === "year";/);
  assert.match(app, /async function taxPackFiles\(year\)/);
  for (const name of ["README.txt", "tax-sheet-${year}.csv", "tax-summary-${year}.html", "receipts-${year}.csv"]) assert.ok(app.includes(name), name);
  assert.match(app, /const files = await taxPackFiles\(year\);/);
  assert.match(app, /fetch\("\/api\/receipts\/pack"/, "the server adds the receipt photos");
  assert.match(app, /if \(!withPhotos\) downloadZipFile\(`tax-pack-\$\{year\}\.zip`, files\);/, "the demo falls back to a local zip");
});

test("taxAutoTags: keyword tags and a payee tagged twice before, spending only, never past a No or a tag already there", () => {
  const { taxAutoTags } = require("../lib/tax-sheet");
  const ledger = [
    { payee: "Dr Lee Physio", amount: 90, tags: ["work"] }, { payee: "Dr Lee Physio", amount: 80, tags: ["work"] },
    { payee: "Kiosk Cafe", amount: 5, tags: ["work"] }, { payee: "Kiosk Cafe", amount: 6, tags: [] }
  ];
  assert.deepEqual(taxAutoTags([], "Walgreens Pharmacy", 12), ["medical"]);
  assert.deepEqual(taxAutoTags(ledger, "Dr Lee Physio", 90).sort(), ["medical", "work"], "keyword plus learned twice");
  assert.deepEqual(taxAutoTags(ledger, "Kiosk Cafe", 5), [], "tagged once is not enough");
  assert.deepEqual(taxAutoTags([], "Walgreens Pharmacy", -12), [], "a refund is not spending");
  assert.deepEqual(taxAutoTags([], "Walgreens Pharmacy", 12, [], ["Medical"]), [], "already tagged");
  const { payeeLearnKey } = require("../lib/shared-logic");
  assert.deepEqual(taxAutoTags([], "Walgreens Pharmacy", 12, [`${payeeLearnKey("Walgreens Pharmacy")}|medical`]), [], "a No is respected");
  assert.deepEqual(taxAutoTags([], "", 12), []);
});

test("a charge posted from the bank gets its tax tags, on the phone-less server path and in the app", () => {
  const { postDraftToLedger } = require("../lib/linked-apply");
  const state = { budget: { categories: [] }, transactions: [], accounts: [], household: { activity: [] }, goals: {}, transactionInboxDrafts: [], transactionInboxDone: [] };
  postDraftToLedger(state, { id: "d1", date: "2026-03-03", payee: "CVS Pharmacy", amount: 14.5, lineId: "", tags: [] }, "2026-12-18");
  assert.deepEqual(state.transactions[0].tags, ["medical"]);
  postDraftToLedger(state, { id: "d2", date: "2026-03-04", payee: "Whole Foods", amount: 30, lineId: "", tags: [] }, "2026-12-18");
  assert.deepEqual(state.transactions[0].tags, []);
  assert.match(read("app.js"), /const autoTags = taxAutoTags\(state\.transactions, posted\.payee, posted\.amount, state\.goals\?\.dismissedTaxTags, posted\.tags\);/);
});
