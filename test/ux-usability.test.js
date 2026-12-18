const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("app.js");

test("search offers pages, actions and accounts, shows a jump list before anything is typed, and Enter opens the first result", () => {
  assert.ok(app.includes("const SEARCH_COMMANDS = [") && app.includes("function searchJumpResults(query)"));
  assert.ok(app.includes("if (normalized.length < 2) return searchJumpResults(\"\");"), "the box is useful before typing");
  assert.ok(app.includes('if (event.key === "Enter") { event.preventDefault(); $("#globalSearchResults .global-search-result")?.click(); }'));
  assert.ok(app.includes('data-global-search-command="${result.command}"') && app.includes('command === "theme"'));
  for (const id of ["add-transaction", "add-paycheck", "payslip", "cards", "forecast", "invite"]) assert.ok(app.includes(`id: "${id}"`), id);
  // every command that opens a page names a page that exists
  const viewKeys = [...read("app.js").slice(0, read("app.js").indexOf("];")).matchAll(/\["([a-z]+)", "/g)].map((match) => match[1]);
  for (const match of app.matchAll(/\{ id: "[a-z0-9-]+", icon: "[^"]+", title: "[^"]+", words: "[^"]+", view: "([a-z]+)" \}/g)) assert.ok(viewKeys.includes(match[1]), `search command opens a missing page: ${match[1]}`);
});

test("Home shows a Get set up list that ticks itself from the household and can be hidden for good", () => {
  assert.ok(app.includes("function homeSetupSteps()") && app.includes("function homeSetupChecklistHtml()"));
  assert.ok(app.includes("if (state.setupChecklist?.dismissed) return \"\";") && app.includes("if (done === steps.length) return \"\";"));
  assert.ok(app.includes('$("#homeSetupDismiss")?.addEventListener("click", () => { state.setupChecklist = { dismissed: true };'));
  const home = app.slice(app.indexOf("function renderHome() {"), app.indexOf('<div class="side-stack">', app.indexOf("function renderHome() {")));
  assert.ok(home.indexOf("homeSetupChecklistHtml()") < home.indexOf("homeDoNextHtml()"), "setup comes before Do next");
});

test("Wealth offers the accounts a household usually has as one-tap chips, and Paychecks suggests feeding a 401(k) or ESPP", () => {
  assert.ok(app.includes("function wealthSuggestionsHtml()") && app.includes("${wealthSuggestionsHtml()}<div class=\"net-worth-strip\">"));
  assert.ok(app.includes("const addWealthAccount = (type, presetName = \"\") =>"));
  assert.ok(app.includes("function payslipSuggestionHtml()") && app.includes("${payslipSuggestionHtml()}"));
  assert.ok(app.includes('document.querySelectorAll("[data-suggest-contribution]")'));
});

test("deleting a ledger transaction, a single pay date or a payslip contribution can be undone from the toast", () => {
  assert.ok(app.includes("Deleted ${String(removed.payee || \"the transaction\").slice(0, 40)}.") && app.includes("state.removedRowSignatures = signaturesBefore;"));
  assert.ok(app.includes("Skipped the ${formatShortDate(removedOccurrence.date)} pay date."));
  assert.ok(app.includes('offerUndo("Removed the payslip contribution."'));
});

test("an empty month points at the latest month that has transactions, and a goal's figures never squeeze to a letter wide", () => {
  assert.ok(app.includes('data-jump-month="${latest}"') && app.includes('event.target.closest("[data-jump-month]")'));
  const css = read("styles.css");
  assert.ok(css.includes("grid-template-columns: repeat(auto-fit, minmax(5.6rem, 1fr));"), "goal figures wrap by the room they have");
});

test("Paychecks lists the paychecks first, with assigning a bill to one below them and a hint when there are none", () => {
  const page = app.slice(app.indexOf("function renderPaychecks() {"), app.indexOf('<div class="side-stack">', app.indexOf("function renderPaychecks() {")));
  assert.ok(page.indexOf('class="paycheck-grid"') < page.indexOf('class="paycheck-builder"'), "the builder is no longer above the paychecks");
  assert.ok(page.includes("Assign a bill to a paycheck") && page.includes("No paychecks yet."));
  for (const id of ["paycheckSelect", "paycheckLineSelect", "paycheckAmountSelect", "assignBillButton"]) assert.ok(page.includes(`id="${id}"`), id);
});
