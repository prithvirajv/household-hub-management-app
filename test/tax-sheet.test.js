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

test("tagged-for-you review: unconfirmed automatic tags for 30 days, and Undo takes them off and says No to that payee", () => {
  const { taxAutoReviewRows, taxAutoUndo } = require("../lib/tax-sheet");
  const { payeeLearnKey } = require("../lib/shared-logic");
  const rows = [
    { date: "2026-12-10", payee: "CVS Pharmacy", amount: 14, tags: ["medical", "family"], autoTax: { tags: ["medical"], at: "2026-12-10" } },
    { date: "2026-12-11", payee: "Red Cross", amount: 20, tags: ["charity"], autoTax: { tags: ["charity"], at: "2026-12-11", confirmed: true } },
    { date: "2026-10-01", payee: "Old Clinic", amount: 50, tags: ["medical"], autoTax: { tags: ["medical"], at: "2026-10-01" } },
    { date: "2026-12-12", payee: "Whole Foods", amount: 9, tags: [] }
  ];
  const review = taxAutoReviewRows(rows, "2026-12-18");
  assert.deepEqual(review.map((entry) => [entry.index, entry.transaction.payee]), [[0, "CVS Pharmacy"]], "only the recent, unconfirmed one");
  const result = taxAutoUndo(rows[0]);
  assert.deepEqual(rows[0].tags, ["family"], "only the automatic tag is removed");
  assert.equal(rows[0].autoTax, undefined);
  assert.deepEqual(result.removed, ["medical"]);
  assert.deepEqual(result.dismissKeys, [`${payeeLearnKey("CVS Pharmacy")}|medical`]);
  assert.deepEqual(require("../lib/tax-sheet").taxAutoTags([], "CVS Pharmacy", 14, result.dismissKeys), [], "and it is not tagged again");
});

test("the Home 'Tagged for you' card and the places that tag a charge wire up the same marker", () => {
  const app = read("app.js"), apply = read("lib/linked-apply.js");
  assert.match(app, /function homeTaxAutoReviewHtml\(\)/);
  assert.match(app, /\$\{homeAiReviewHtml\(\)\}\s*\$\{homeTaxAutoReviewHtml\(\)\}/);
  for (const attr of ["data-tax-auto-ok", "data-tax-auto-undo", "data-tax-auto-ok-all", "data-tax-auto-undo-all"]) assert.ok(app.includes(attr), attr);
  assert.match(app, /posted\.autoTax = \{ tags: autoTags, at: dateKey\(new Date\(\)\) \}/);
  assert.match(apply, /posted\.autoTax = \{ tags: autoTags, at: todayKey \}/);
  assert.match(app, /transaction\.autoTax = \{ tags: \[\.\.\.\(\(transaction\.autoTax && transaction\.autoTax\.tags\) \|\| \[\]\), tag\], at: dateKey\(new Date\(\)\) \}/);
  assert.match(app, /state\.goals\.dismissedTaxTags = \[\.\.\.new Set/);
});

test("taxTagComparison sets last year's figure beside each tag", () => {
  const { taxTagComparison } = require("../lib/tax-sheet");
  const rows = [
    { date: "2026-02-01", payee: "A", amount: 150, tags: ["medical"] }, { date: "2025-02-01", payee: "A", amount: 100, tags: ["medical"] },
    { date: "2026-03-01", payee: "B", amount: 40, tags: ["charity"] }
  ];
  assert.deepEqual(taxTagComparison(rows, 2026).map((entry) => [entry.tag, entry.total, entry.prevTotal, entry.change]), [["medical", 150, 100, 50], ["charity", 40, 0, null]]);
});

test("taxMergeTags moves one tag into another, keeps one when a charge has both, and hands back what it changed for Undo", () => {
  const { taxMergeTags } = require("../lib/tax-sheet");
  const rows = [
    { date: "2026-01-01", payee: "A", amount: 1, tags: ["Health", "family"] },
    { date: "2026-01-02", payee: "B", amount: 2, tags: ["health", "medical"], autoTax: { tags: ["health"], at: "2026-01-02" } },
    { date: "2026-01-03", payee: "C", amount: 3, tags: ["charity"] }
  ];
  const changed = taxMergeTags(rows, "health", "medical");
  assert.deepEqual(rows.map((row) => row.tags), [["medical", "family"], ["medical"], ["charity"]]);
  assert.deepEqual(rows[1].autoTax.tags, ["medical"]);
  assert.deepEqual(changed.map((entry) => entry.index), [0, 1]);
  assert.deepEqual(changed[0].tags, ["Health", "family"]);
  assert.deepEqual(taxMergeTags(rows, "medical", "medical"), []);
  assert.deepEqual(taxMergeTags(rows, "", "medical"), []);
});

test("the Tax sheet card shows last year beside each tag and a Merge tags box", () => {
  const app = read("app.js");
  assert.match(app, /taxTagComparison\(state\.transactions, year\)\.map/);
  assert.match(app, /<details class="tax-merge" data-keep-open><summary>Merge tags<\/summary>/);
  assert.match(app, /taxMergeTags\(state\.transactions, from, to\)/);
});

test("taxReadiness lists what usually goes wrong, and says ready when nothing is left", () => {
  const { taxReadiness } = require("../lib/tax-sheet");
  const rows = [
    { date: "2026-03-01", payee: "Dr Smith", amount: 300, tags: ["medical"] },
    { date: "2026-03-02", payee: "Red Cross", amount: 200, tags: ["charity"], receiptIds: ["r1"] },
    { date: "2026-05-02", payee: "Red Cross", amount: 100, tags: ["charity"], receiptIds: ["r2"] },
    { date: "2026-06-01", payee: "Odd Shop", amount: 10, tags: ["medicl"] },
    { date: "2026-06-05", payee: "CVS Pharmacy", amount: 14, tags: [] },
    { date: "2026-07-01", payee: "Walgreens Pharmacy", amount: 20, tags: ["medical"], receiptIds: ["r3"], autoTax: { tags: ["medical"], at: "2026-07-01" } },
    { date: "2025-07-01", payee: "Last year", amount: 999, tags: ["medical"] }
  ];
  const result = taxReadiness(rows, 2026);
  assert.equal(result.ready, false);
  assert.deepEqual(result.items.map((item) => item.key), ["noReceipt", "charityProof", "oneOff", "untagged", "unconfirmed"]);
  assert.deepEqual(result.items[0].rows.map((row) => row.payee), ["Dr Smith"], "only the 75+ charge with no receipt; last year's is not counted");
  assert.equal(result.items[1].rows[0].amount, 300, "Red Cross: two gifts that add up past 250");
  assert.equal(result.items[2].rows[0].tag, "medicl");
  assert.equal(result.items[3].rows[0].payee, "CVS Pharmacy");
  const clean = [{ date: "2026-03-01", payee: "Dr Smith", amount: 300, tags: ["medical"], receiptIds: ["r1"] }, { date: "2026-03-05", payee: "Dr Jones", amount: 80, tags: ["medical"], receiptIds: ["r2"] }];
  assert.deepEqual(taxReadiness(clean, 2026), { ready: true, tagged: 2, items: [] });
  assert.deepEqual(taxReadiness([], 2026), { ready: false, tagged: 0, items: [] }, "nothing tagged is not 'ready'");
});
