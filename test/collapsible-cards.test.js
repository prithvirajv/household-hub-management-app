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

test("one Export per page: the top-bar Export is the one export, and the page's own button shows only where the top bar hides it", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.ok(!app.includes("exportMenuHtml") && !css.includes("export-menu"), "no export menus");
  const hidden = app.match(/\$\("#downloadCsvButton"\)\.hidden = ([^;]*);/)[1];
  for (const view of ["partners", "investments", "prices", "isIousView", "isJournalView"]) assert.ok(!hidden.includes(view), `${view} shows the top-bar Export`);
  const map = app.match(/const PAGE_EXPORTS = \{([\s\S]*?)\n\};/)[1];
  for (const key of ["investments", "prices", "ious", "partners", "journal"]) assert.ok(map.includes(`${key}: {`), key);
  for (const attr of ["data-export-investments", "data-export-prices", "data-export-ious", "data-export-partners-statement", "data-journal-export"]) {
    assert.match(app, new RegExp(`class="[^"]*page-export-source[^"]*" ${attr}`), `${attr} is only a hidden target`);
  }
  assert.match(css, /\.page-export-source \{ display: none !important; \}/);
  const page = read("index.html");
  assert.ok(page.includes('data-topbar-proxy="downloadCsvButton">⇩ Export'), "on a narrow screen Export is in the ⋯ menu");
  assert.ok(page.includes('data-topbar-proxy="printPageButton">🖨 Print'));
  const statementPage = app.slice(app.indexOf("function renderPartnersGroupPage()"));
  const partners = statementPage.slice(statementPage.indexOf('<div class="partners-toolbar">'), statementPage.indexOf('<div class="partners-tiles">'));
  assert.equal((partners.match(/data-export-/g) || []).length, 1, "one Export button on Partners");
  assert.match(app, /partners-setup\.json/, "the setup file travels in the Partners zip");
  assert.ok(!app.includes("partnersExportButton"));
});

test("long pages: secondary cards on Budget, Calendar and Bills fold, and a page with two or more has Collapse all / Expand all", () => {
  const app = read("app.js");
  for (const key of ["budget.duesoon", "calendar.upcoming", "bills.cover", "bills.afford", "bills.monthly"]) assert.ok(app.includes(`key: "${key}"`), key);
  assert.match(app, /if \(controls\.length >= 2 && !singleReport\)/);
  assert.match(app, /\["Collapse all", true\], \["Expand all", false\]/);
  assert.match(read("styles.css"), /\.collapse-all-row \{ grid-column: 1 \/ -1;/);
});

test("the Export window remembers the last section, range type and formats per page", () => {
  const app = read("app.js");
  assert.match(app, /const EXPORT_PREFS_KEY = "familyloop\.exportPrefs";/);
  assert.match(app, /saveExportPrefs\(currentView, \{ section, scopeType: data\.scopeType, calendarFormat: data\.calendarFormat, reportFormat: data\.reportFormat \}\);/);
  assert.match(app, /const remembered = readExportPrefs\(\)\[currentView\];/);
  assert.match(app, /if \(defaultSection !== "reports" && \["month", "range", "year"\]\.includes\(remembered\.scopeType\)\)/, "Reports keeps following the range on screen");
});

test("each budget category folds to its header, remembered per browser, with Collapse all / Expand all", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /const BUDGET_FOLD_KEY = "familyloop\.budgetFolded";/);
  assert.match(app, /data-category-fold="\$\{escapeHtml\(category\.name\)\}"/);
  assert.match(app, /<div class="category-lines" \$\{categoryFolded \? "hidden" : ""\}>/);
  assert.match(app, /data-budget-collapse-all="1"/);
  assert.match(css, /\.category-lines\[hidden\] \{ display: none; \}/);
});

test("every page's headed cards are in the foldable list, open by default", () => {
  const app = read("app.js");
  for (const key of ["home.pastdue", "budget.categories", "transactions.ledger", "paychecks.plan", "meals.plan", "wealth.assets", "forecast.main", "sharing.main", "reports.cashflow", "goals.main"]) {
    assert.match(app, new RegExp(`key: "${key.replace(".", "\\.")}", collapsed: false`), key);
  }
});

test("folds, Simple view and Export choices are saved with the person's account and read back at sign-in", () => {
  const app = read("app.js");
  assert.match(app, /const UI_PREF_KEYS = \(\) => \(\{ cardCollapse: CARD_COLLAPSE_STORAGE_KEY, budgetFolded: BUDGET_FOLD_KEY, exportPrefs: EXPORT_PREFS_KEY, pageMode: PAGE_MODE_KEY, notesFolded: NOTES_FOLD_KEY, budgetActiveOnly: BUDGET_ACTIVE_ONLY_KEY \}\);/);
  assert.match(app, /privateData\.plans\.uiPrefs = prefs;\s*autosavePlans\(\);/);
  assert.equal((app.match(/\]\);\n  resetNotesBaseline\(\);\n  pullUiPrefs\(\);/g) || []).length, 2, "both sign-in paths read the saved settings");
  assert.equal((app.match(/pushUiPrefs\(\);/g) || []).length >= 6, true, "every place that saves a choice pushes it");
});

test("Simple view opens only each page's main card, Full view is the usual layout", () => {
  const app = read("app.js");
  assert.match(app, /const PAGE_MODE_KEY = "familyloop\.pageMode";/);
  assert.match(app, /simpleView \? !SIMPLE_MAIN_CARDS\.has\(entry\.key\) : Boolean\(entry\.collapsed\)/);
  assert.match(app, /mode\.textContent = simpleNow \? "Full view" : "Simple view";/);
  const keys = [...app.matchAll(/key: "([a-z]+\.[a-z]+)"/g)].map((match) => match[1]);
  const mainList = /const SIMPLE_MAIN_CARDS = new Set\(\[([^\]]+)\]/.exec(app)[1].match(/"[^"]+"/g).map((key) => key.slice(1, -1));
  mainList.forEach((key) => assert.ok(keys.includes(key), `${key} is a real foldable card`));
});

test("search covers transactions (payee, note, category, tags, amount), budget lines, recipes, shared expenses, the calendar, assets, goals and the journal", () => {
  const app = read("app.js");
  for (const type of ["Transaction", "Tag", "Budget line", "Recipe", "Shared expense", "Calendar", "Goal", "Journal"]) assert.ok(app.includes(`type: "${type}"`), type);
  assert.match(app, /const matches = \(\.\.\.parts\) =>.*words\.every/);
  assert.match(app, /data-global-search-ledger=/);
  assert.match(app, /ledgerSearch = button\.dataset\.globalSearchLedger; ledgerAllMonths = true;/);
});

test("each note folds to its title and a one-line summary, remembered and saved with the account, with Fold all / Unfold all", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /const NOTES_FOLD_KEY = "familyloop\.notesFolded";/);
  assert.match(app, /notesFolded: NOTES_FOLD_KEY, budgetActiveOnly: BUDGET_ACTIVE_ONLY_KEY \}\);/, "saved with the account like the other layout choices");
  assert.match(app, /data-note-fold type="button"/);
  assert.match(app, /data-notes-fold-all="1">Fold all notes/);
  assert.match(css, /\.note-card\.note-folded > :not\(\.note-card-head\):not\(\.note-fold-summary\):not\(\.note-labels\) \{ display: none !important; \}/);
  assert.match(css, /@media \(hover: none\) \{\n  \.note-card-head \{ grid-template-columns: minmax\(0, 1fr\) 34px 34px; \}/, "title, pin and fold on a touch screen");
});

test("the layout check also runs touch phone and tablet screens and fails a squeezed title", () => {
  const script = read("scripts/check-layout.js");
  assert.match(script, /name: "phone-touch", width: 375, height: 812, touch: true, themes: \["light"\]/);
  assert.match(script, /hasTouch: true, isMobile: true/);
  assert.match(script, /squeezed title/);
});

test("the Tax sheet card shows a 'Before you hand it over' check, each item opens Activity at that payee, and the tax pack README repeats it", () => {
  const app = read("app.js");
  assert.match(app, /function taxReadinessHtml\(year\)/);
  assert.match(app, /\$\{taxReadinessHtml\(year\)\}/);
  assert.match(app, /data-tax-ready-go="\$\{escapeHtml\(row\.payee\)\}"/);
  assert.match(app, /ledgerSearch = go\.dataset\.taxReadyGo;/);
  assert.match(app, /Before filing, FamilyLoop noticed:/);
});

test("Budget: 'Only lines with activity' hides empty subcategories, and a folded category shows a spent-against-planned bar", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /const BUDGET_ACTIVE_ONLY_KEY = "familyloop\.budgetActiveOnly";/);
  assert.match(app, /\.filter\(\(\{ line \}\) => !budgetActiveOnly\(\) \|\| Number\(line\.planned\) > 0 \|\| spentByLine\(line\.id\) > 0\)/, "a line with nothing planned and nothing spent is hidden");
  assert.match(app, /data-budget-active-only aria-pressed=/);
  assert.match(app, /class="category-fold-bar" role="img"/);
  assert.match(css, /\.category-row\.is-folded \.category-fold-bar \{ display: block; \}/);
});

test("Home: 'Since you last looked' lists new bank rows, shared expenses and automatic tax tags, and Got it moves the day forward", () => {
  const app = read("app.js");
  assert.match(app, /const HOME_SEEN_KEY = "familyloop\.homeSeenThrough";/);
  assert.match(app, /\$\{homeSinceLastHtml\(\)\}\s*\$\{homeAiReviewHtml\(\)\}/, "above the other Home review cards");
  assert.match(app, /if \(!seen\) \{ localStorage\.setItem\(HOME_SEEN_KEY, today\); return ""; \}/, "the first visit only sets the starting day");
  assert.match(app, /data-home-since-seen/);
});

test("touch screens: the layout check holds every control to 40px and runs the accessibility scan on touch runs too", () => {
  const check = read("scripts/check-layout.js"), css = read("styles.css");
  assert.match(check, /const TOUCH_TARGET = 40;/);
  assert.match(check, /minTarget: viewport\.touch \? TOUCH_TARGET : 24/);
  assert.match(check, /if \(a11y && \(viewport\.width >= 1024 \|\| viewport\.touch\)\)/);
  assert.match(css, /@media \(hover: none\) \{\s*#view button, #view summary, #view \.pill-button \{ min-height: 40px !important; \}/);
});

test("a note folded at load still shows its checklist text after it is unfolded", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /if \(el\.scrollHeight > 0\) el\.style\.height = `\$\{el\.scrollHeight\}px`;/, "a hidden box is not pinned to 0px");
  assert.match(app, /if \(heights\[index\] > 0\) el\.style\.height/);
  assert.match(app, /if \(!folded\) autoGrowNoteCheckTexts\(card\.querySelectorAll\("\[data-note-check-text\]"\)\);/, "unfolding re-fits the text boxes");
  assert.match(css, /\.note-check-text \{[^}]*min-height: 1\.9rem;/, "and they are never thinner than a line");
});

test("checklist text boxes hidden at draw time are fitted when completed items open or a search reveals the rows past 'Show N more'", () => {
  const app = read("app.js");
  assert.match(app, /details\.matches\("details\.note-completed"\) && details\.open\) autoGrowNoteCheckTexts\(details\.querySelectorAll\("\[data-note-check-text\]"\)\)/);
  assert.match(app, /if \(query\) autoGrowNoteCheckTexts\(document\.querySelectorAll\("\.note-item-overflow \[data-note-check-text\]"\)\);/);
});

test("folding works by clicking the panel: a card's title row, a Budget category's bar, a folded note; the controls inside never fold it", () => {
  const app = read("app.js"), css = read("styles.css");
  assert.match(app, /function foldClickIgnored\(event\)/);
  assert.match(app, /event\.detail > 1 \|\| event\.defaultPrevented/, "the second click of a double-click is ignored");
  assert.match(app, /closest\("button, a, input, select, textarea, label, summary, \[role='button'\], \[role='tab'\]/, "anything with its own action is left alone");
  assert.match(app, /getSelection\(\)\)\ \|\| ""\)\.length > 0/, "so is the end of a text selection");
  assert.match(app, /closest\("\.collapsible-card > \.collapse-keep"\)/);
  assert.match(app, /card\.querySelector\(":scope > \.collapse-toggle"\)\?\.click\(\)/, "it presses the real button, so saving and syncing stay in one place");
  assert.match(app, /closest\("#view \.category-row"\)/);
  assert.match(app, /onTitle \? !folded : foldClickIgnored\(event\)/, "a note's title edits when open and opens the note when folded");
  assert.match(css, /\.collapsible-card:has\(> \.collapse-keep:hover\) > \.collapse-toggle/, "the button lights up with the row");
  assert.match(css, /\.note-card\.note-folded \{ cursor: pointer; \}/);
});
