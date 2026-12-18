const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("long pages: the Tax sheet and other secondary cards start collapsed, with a remembered Hide/Show button", () => {
  const app = read("app.js");
  const list = app.slice(app.indexOf("const COLLAPSIBLE_CARDS = ["), app.indexOf("const CARD_COLLAPSE_STORAGE_KEY"));
  assert.match(list, /view: "reports", title: \/\^tax sheet\/i, key: "reports\.tax", collapsed: true/);
  for (const key of ["reports.budgetvsactual", "reports.cashflowbreakdown", "paychecks.flow", "sharing.areas", "calendar.rotation"]) assert.ok(new RegExp(`key: "${key}", collapsed: true`).test(list), key);
  for (const key of ["reports.category", "bills.upcoming", "wealth.debts"]) assert.ok(new RegExp(`key: "${key}", collapsed: false`).test(list), key);
  assert.match(app, /view\.innerHTML = viewTabsHtml\(\) \+ \(renderers\[currentView\] \|\| renderers\.budget\)\(\);\n  enhanceCollapsibleCards\(view\);/, "applied after every page draw");
  assert.match(app, /localStorage\.setItem\(CARD_COLLAPSE_STORAGE_KEY/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /reportsCardFilter !== "all"/, "a report filtered to one card is shown open");
  const css = read("styles.css");
  assert.match(css, /\.collapsible-card\.is-collapsed > :not\(\.collapse-keep\):not\(\.collapse-toggle\) \{ display: none !important; \}/);
  assert.match(css, /\.collapse-toggle \{[^}]*min-height: 32px/);
});

test("the blue 'Investment movement, not spending' note sits on its own line under the row like 'Needs a category'", () => {
  const css = read("styles.css");
  assert.match(read("app.js"), /class="pill pill-info ledger-movement-pill"/);
  assert.match(css, /\.ledger-entry-row \.ledger-movement-pill,/);
  assert.match(css, /\.transactions-grid \.ledger-entry-row \.ledger-movement-pill,/);
});

test("Transactions has an '+ Add subcategory' button that opens the Budget page's Manage subcategories box", () => {
  const app = read("app.js");
  assert.match(app, /id="ledgerAddSubcategoryButton"/);
  const handler = app.slice(app.indexOf('$("#ledgerAddSubcategoryButton")'), app.indexOf('$("#ledgerAddSubcategoryButton")') + 600);
  assert.match(handler, /manageSubcategoriesOpen = true;\s+currentView = "budget";\s+render\(\);/);
  assert.match(handler, /transactionSubcategoryName/);
  assert.match(read("styles.css"), /\.transactions-grid \.ledger-card > \.ledger-subcategory-add \{/);
});

test("one Export per page: the top-bar Export carries the tax sheet, and Partners has a single Export button", () => {
  const app = read("app.js");
  assert.ok(!app.includes("exportMenuHtml") && !read("styles.css").includes("export-menu"), "no export menus");
  const partners = app.slice(app.indexOf('<div class="partners-toolbar">'), app.indexOf('<div class="partners-tiles">'));
  assert.equal((partners.match(/data-export-|Export/g) || []).length, 2, "one Export button (attribute and label)");
  assert.ok(!app.includes("partnersExportButton"));
  // every in-page export button is on a page where the top-bar Export is hidden, so no page shows two
  const hidden = app.match(/\$\("#downloadCsvButton"\)\.hidden = ([^;]*);/)[1];
  for (const view of ["partners", "investments", "prices"]) assert.ok(hidden.includes(view), view);
  assert.ok(hidden.includes("isIousView") && hidden.includes("isJournalView") && hidden.includes("isProfileView"));
});
