const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");

test("Home: Quick add is one row of buttons (same ids), and a long To do list folds after five rows", () => {
  assert.ok(app.includes('<section class="card quick-add-card">') && app.includes('<div class="quick-add-row">'));
  ["homeAddChoreButton", "homeAddReminderButton", "homeAddBirthdayButton", "homeAddAnniversaryButton", "homeAddTransactionButton", "homeAddIncomeButton"].forEach((id) => assert.ok(app.includes(`id="${id}"`), id));
  assert.ok(!app.includes("Jump straight to adding something"));
  assert.ok(app.includes("const HOME_TODO_SHOWN = 5;") && app.includes("rows.slice(0, HOME_TODO_SHOWN)") && app.includes('<details class="home-more" data-keep-open'));
});

test("padded payees are shown with single spaces in the ledger and Bank stream, and stored values are untouched", () => {
  assert.ok(app.includes('value="${escapeHtml(payeeDisplay(transaction.payee))}"'));
  assert.equal((app.match(/payeeDisplay\(transaction\.payee\)/g) || []).length >= 4, true, "ledger and Bank stream rows");
  const fn = app.slice(app.indexOf("function payeeDisplay(payee) {"), app.indexOf("function lazyLineOptionsHtml"));
  assert.match(fn, /replace\(\/\\s\{2,\}\/g, " "\)\.trim\(\)/);
  const display = new Function(`${fn}; return payeeDisplay;`)();
  assert.equal(display("Zelle payment from      PRIYA SAMPLE"), "Zelle payment from PRIYA SAMPLE");
  assert.equal(display("  A   B "), "A B");
  assert.equal(display(null), "");
});

test("small print has a 12px floor, and the tag chips' remove button keeps a real size", () => {
  const floor = css.slice(css.indexOf("A floor of 12px for text that was"));
  ["#view .card-label", "#view .pill", "#view .pill-button", "#view .budget-cell small", "#view .event", "#metrics .metric span", "#view .plan-timeline-hour"].forEach((sel) => assert.ok(floor.includes(sel), sel));
  assert.match(css, /\.tag-chip-remove \{ min-width: 24px; width: 24px; height: 24px; min-height: 24px; \}/);
  assert.match(css, /\.tag-chip-remove \{ flex: 0 0 auto;/, "the one-line tag cell can no longer squeeze it to 7px");
});

test("the ledger card can never be wider than the screen (a long account name in the filter pushed rows to 1,000px on a phone)", () => {
  assert.match(css, /\.transactions-grid \.ledger-card > \* \{ min-width: 0; max-width: 100%; \}/);
  assert.match(css, /\.transactions-grid \.ledger-card > \.ledger-filter-row \{ flex: 1 1 auto; \}/);
  assert.match(css, /\.transactions-grid \.ledger-entry-scroll, \.transactions-grid \.ledger-entry-list \{ min-width: 0; max-width: 100%; \}/);
});

test("dark mode: green text on green tints uses the lighter green, scoped so buttons keep their white text on the darker green", () => {
  assert.match(css, /html\[data-theme="dark"\] :is\(\.pill, \.pill-button, \.stock-chip, \.event,[^)]*\.stock-market-value, \.gain-loss\) \{ --green: #6ee5be; \}/);
  assert.ok(!/html\[data-theme="dark"\] \{[^}]*--green: #6ee5be/.test(css), "--green itself is not changed for the whole page");
});

test("Budget's 'N unassigned transactions' Assign opens Transactions showing only the rows that need a category, from every month, in the ledger and Bank stream", () => {
  assert.ok(app.includes('data-assign-unassigned type="button" title="Open Transactions showing only these">Assign</button>'));
  assert.ok(!app.includes('<button class="pill-button" data-goto-view="transactions" type="button">Assign</button>'), "it no longer just opens the page");
  assert.match(app, /const ledgerMonthMatches = \(row\) => ledgerNeedsCategoryOnly \|\| /, "every month while the filter is on");
  assert.ok(app.includes("const needsCategory = (row) => !row.lineId && !row.notSpending && !(row.splits || []).length && !(row.friendShare && !Number(row.amount));"));
  assert.ok(app.includes("(!ledgerNeedsCategoryOnly || needsCategory(transaction))"), "both the ledger and Bank stream are filtered");
  assert.ok(app.includes('id="ledgerNeedsCategoryButton"') && app.includes('id="ledgerNeedsCategoryClear"') && app.includes("Needs a category (${waiting})"));
  assert.match(app, /if \(currentView !== "transactions"\) ledgerNeedsCategoryOnly = false;/, "it lasts only while the person is on Transactions");
  assert.match(css, /\.transactions-grid \.ledger-card > \.ledger-needs-filter \{ flex: 0 0 auto; order: 4; \}/);
});

test("Notes grow their checklist boxes in one batch, and the ledger shows half a page on a phone", () => {
  assert.ok(app.includes("function autoGrowNoteCheckTexts(elements)"));
  assert.ok(app.includes('autoGrowNoteCheckTexts(document.querySelectorAll("[data-note-check-text]"))') || app.includes("autoGrowNoteCheckTexts("), "both lists call the batch version");
  assert.match(app, /const ledgerPageSize = \(\) => \(window\.innerWidth <= 760 \? LEDGER_PAGE_SIZE \/ 2 : LEDGER_PAGE_SIZE\);/);
});

test("the Bank stream spans the full width, and Connected accounts is a live card under the ledger layout", () => {
  assert.match(css, /\.transactions-grid > \.side-stack > #bankStreamCard \{[^}]*grid-column: 1 \/ -1;[^}]*order: -1;/);
  assert.ok(app.includes("function connectedAccountsCardHtml()"));
  assert.ok(app.includes("${connectedAccountsCardHtml()}"), "drawn in the Transactions side-stack");
});

test("Wealth accounts fold into a summary row with an Edit toggle; a new account opens already editing", () => {
  assert.ok(app.includes('class="ghost account-edit-toggle" data-toggle-account-edit="${account.id}"'));
  assert.ok(app.includes("wealthEditingAccounts.has(account.id)") && app.includes("account-edit-panel"));
  assert.ok(app.includes("wealthEditingAccounts.add(newAccountId)"));
  assert.match(css, /\.account-summary-head/);
});

test("Budget owner pills appear only once a line has an owner (or a filter is active)", () => {
  assert.ok(app.includes('budgetMemberFilter !== "all" || state.budget.categories.some((category) => category.lines.some((line) => line.ownerId))'));
});

test("the Calendar add/edit form folds away, and its +Add buttons are exempt from the click-outside close", () => {
  assert.ok(app.includes('<details id="calendarAddPanel" class="calendar-add-panel" data-keep-open'));
  assert.ok(app.includes("function openCalendarForm()") && app.includes("data-calendar-hide-form"));
  assert.match(css, /\.calendar-add-panel > summary \{ display: none; \}/);
});

test("Reports' Sankey has phone rules, and the table-to-stack breakpoint is 1080px", () => {
  assert.ok(css.includes("@media (max-width: 1080px)"));
  assert.ok(!/@media \(max-width: 1000px\) \{\s*\.transactions-grid/.test(css), "the ledger's old 1000px breakpoint is gone (the tablet fixes for Wealth and Investments use 1000px for their own reasons)");
  assert.match(css, /sankey/i);
});

test("Transactions side cards: an even grid, housekeeping folded into a full-width bar that remembers it was open, and the learned-rules note is a card", () => {
  assert.ok(app.includes('<details class="card cleanup-card" id="cleanupPanel" data-keep-open ${cleanupPanelOpen ? "open" : ""}>'));
  assert.ok(app.includes('$("#cleanupPanel")?.addEventListener("toggle"'));
  assert.ok(!app.includes('learned-rules-pointer'), "the Learning pointer card is gone (the rules live in Profile)");
  assert.match(css, /\.transactions-grid > \.side-stack \{ align-items: stretch; \}/);
  assert.match(css, /\.transactions-grid > \.side-stack > \.cleanup-card \{ grid-column: 1 \/ -1; order: 99; \}/);
  assert.match(css, /\.transactions-grid > \.side-stack > details\.card \{ align-self: start; \}/);
});

test("the Bank stream no longer carries a second '+ Add transaction' (the ledger's '+ New transaction' is the one place to type one); Re-date is the quieter button", () => {
  assert.ok(!app.includes('<button id="addTransactionButton" type="button">+ Add transaction</button>'));
  assert.ok(app.includes('class="documents-upload-button secondary-upload"'));
  assert.match(css, /\.documents-upload-button\.secondary-upload \{ background: transparent;/);
});

test("Transactions: subcategory tools sit with the housekeeping bars, an empty Bank stream is a slim card, and Check against the bank says what it found", () => {
  assert.ok(app.includes('id="manageSubcategories" data-keep-open ${manageSubcategoriesOpen ? "open" : ""}') && app.includes('$("#manageSubcategories")?.addEventListener("toggle"'));
  assert.match(css, /\.transactions-grid > \.side-stack > \.manage-subcategories \{ grid-column: 1 \/ -1; order: 98; \}/);
  assert.ok(app.includes('${allImported.length || bankImportFeedback ? "" : "bank-stream-idle"}'));
  assert.ok(app.includes("accounted for` : `${missing.length} missing"), "the collapsed summary reports the result");
  assert.ok(app.includes("Let AI categorize and file imports"));
});

test("Wealth debts fold into a summary row (balance, APR, EMI) with an Edit toggle; a new debt opens already editing", () => {
  assert.ok(app.includes('const debtEditKey = `debt:${debt.id || index}`;'));
  assert.ok(app.includes("${debtEditing ? `<div class=\"debt-edit-grid\">"));
  assert.ok(app.includes("wealthEditingAccounts.add(`debt:${id}`)"));
  assert.match(css, /\.debt-summary-head \{ padding-right: 0;/);
});

test("test servers get a free port from the OS, never a guessed one another server could share", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const helpers = read("test/helpers.js");
  assert.ok(helpers.includes("probe.listen(0") && !helpers.includes("Math.random"));
  assert.ok(helpers.includes("Test server exited early") && helpers.includes('server.kill("SIGKILL")'));
  assert.ok(helpers.includes("portTaken") && helpers.includes("EADDRINUSE") && helpers.includes("--- server output ---"), "a port taken in between is retried and any other early exit shows what the server printed");
  assert.ok(!read("test/auth.integration.test.js").includes("Math.random"));
});

test("a typed or pasted #page in the address bar switches the page (Back/Forward still use the history entry's view)", () => {
  assert.ok(app.includes("const view = event.state?.view || location.hash.slice(1);"));
});

test("Plan leads with the to-do list: quick add, the day's tasks (timed first), Time/length/repeat and the log folded away", () => {
  assert.ok(app.includes('class="card plan-todo-card"') && app.includes("renderPlanTaskGroups(planTodoRows)"), "the list is grouped: timed first, then any-time, then a folded Done group");
  assert.ok(app.includes('data-plan-tab="list"') && app.includes('data-plan-tab="timeline"') && app.includes("$(\"#planDoneGroup\")"), "list and timeline are tabs");
  assert.ok(app.includes("const planTodoRows = [...scheduled, ...unscheduled];"));
  assert.ok(app.includes('<details class="plan-more-options" ${editingTask ? "open" : ""}>'));
  assert.ok(app.includes('<details class="card plan-log-panel" id="planLogPanel" data-keep-open ${editingLog || planLogOpen ? "open" : ""}>'));
  assert.ok(app.includes('$("#planLogPanel")?.addEventListener("toggle"'));
  const renderDaily = app.slice(app.indexOf("function renderDailyPlan()"));
  assert.ok(renderDaily.indexOf('class="card plan-todo-card"') < renderDaily.indexOf("renderPlanLogPanel(") && renderDaily.lastIndexOf("renderPlanLogPanel(") < renderDaily.indexOf('<div class="plan-timeline" style='), "to-do, then the log (on the List tab too), then the timeline");
  assert.equal((renderDaily.match(/renderPlanLogPanel\(/g) || []).length, 2, "the log is on both tabs");
  assert.ok(!app.includes('<div class="plan-unscheduled">'), "unscheduled tasks are part of the one list now");
  assert.ok(app.includes('class="plan-time-chip ') && app.includes('plan-time-end'), "a task shows its time as a button that edits it");
  assert.ok(app.includes('class="plan-day-head"') && !app.includes('class="plan-day-nav"') && app.includes('class="time24-input plan-quick-time"'), "one heading row; the time box is in the quick add");
});

test("Notes: filters are a row of pills, the board is a masonry, row actions show on hover/focus, the composer is centred", () => {
  const notes = css.slice(css.indexOf("Notes redesign:"));
  assert.match(notes, /\.notes-layout \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(notes, /\.notes-board \{ display: flex; align-items: flex-start;/);
  assert.match(notes, /\.notes-column \{ flex: 1 1 0; min-width: 0;/);
  assert.ok(!/column-width|column-count/.test(css.slice(css.indexOf("Notes redesign:"))), "never a CSS multi-column board: it made Notes take 2-15 seconds to draw");
  assert.match(notes, /\.notes-search, \.note-composer, \.note-composer-compact \{ max-width: 680px; margin-inline: auto; \}/);
  assert.match(notes, /@media \(hover: hover\) \{\s*\.note-check-row \.note-check-menu \{ opacity: 0;/);
  assert.match(notes, /:focus-within \.note-check-menu/, "keyboard users see the row actions too");
  assert.ok(app.includes('title="${note.pinned ? "Unpin note" : "Pin note"}" aria-pressed='));
});

test("Wealth: debts fold their payoff and payment boxes, and a flat net-worth history is a sentence, not a flat line", () => {
  assert.ok(app.includes('<details class="debt-more" data-keep-open data-debt-more='));
  assert.ok(app.includes("const wealthTrendIsFlat ="));
  assert.ok(app.includes("The history draws itself as your balances change"));
});

test("Paycheck/Income: each entry keeps name, amount and its lines in view, with date, repeat and deposit account behind one summary line", () => {
  assert.ok(app.includes('<details class="paycheck-more" data-keep-open data-paycheck-more='));
  assert.ok(app.includes("const paycheckMoreOpen = new Set();") && app.includes(`withData("data-paycheck-more")`));
  assert.match(css, /\.paycheck-more > summary \{ cursor: pointer;/);
});

test("Plan: unfinished tasks offer a Move to today with Undo, and an empty day offers yesterday's tasks or a Notes checklist", () => {
  assert.ok(app.includes("data-plan-roll-over") && app.includes("unfinishedEarlierTasks(privateData.plans.tasks, planToday)"));
  assert.ok(app.includes('actionLabel: "Undo", duration: 10000'));
  assert.ok(app.includes("data-plan-copy-yesterday") && app.includes("data-plan-from-note"));
});

test("a delete can be taken back: the toast carries a real Undo button, wired for checklist items, paychecks, debts, goals and Plan tasks", () => {
  assert.ok(app.includes("function offerUndo(message, restore, save)"));
  assert.ok(app.includes('action.className = "toast-action"') && app.includes('action.type = "button"'));
  ["Deleted the checklist item.", "Deleted ${paycheck.name || \"the paycheck\"}.", "Deleted ${debt.name || \"the debt\"}.", "Deleted ${removedGoal.name || \"the goal\"}.", "Deleted \"${(removedPlanTask.title"].forEach((piece) => assert.ok(app.includes(piece), piece));
  assert.equal((app.match(/offerUndo\(/g) || []).length >= 6, true);
});

test("Notes search shows a match count and is not kept between visits; Goals fold like accounts and debts", () => {
  assert.ok(app.includes('id="notesSearchCount"') && app.includes('state.notes.search = "";'));
  assert.ok(app.includes("const goalKey = `goal:${index}`;") && app.includes('<div class="account-summary-head goal-summary-head">'));
  assert.ok(app.includes("wealthEditingAccounts.add(`goal:${state.goals.sinkingFunds.length - 1}`)"));
});

test("keyboard focus is visible on buttons and fold-away summaries, and the quick-add task field has a name", () => {
  assert.match(css, /:is\(button, summary, \[role="button"\]\):focus-visible \{ outline: 2px solid var\(--blue\); outline-offset: 2px; \}/);
  assert.ok(app.includes('aria-label="Add a task for ${dayLabel}"'));
});

test("dark mode: tag chips, note labels and delete crosses clear 4.5:1 with the lighter green and coral", () => {
  assert.match(css, /\.mini-tags span, \.note-labels span, [^)]*\) \{ --green: #6ee5be; \}/);
  assert.match(css, /html\[data-theme="dark"\] :is\(\.icon-button\.danger-button, \.mini-tag-remove, \.note-check-delete\) \{ color: #ff9a9a; \}/);
});

test("Notes can be reordered by dragging a card's handle onto another card, or with Move earlier / later; search hints say where a note matched", () => {
  assert.ok(app.includes("}).sort(compareNotes);"));
  assert.ok(app.includes('data-note-drag-handle="${note.id}" type="button" draggable="true"'));
  assert.ok(app.includes('const NOTE_DRAG_TYPE = "application/x-familyloop-note";') && app.includes("reorderNotes(state.notes.entries, visibleNotes()"));
  assert.ok(app.includes('data-move-note="${note.id}:-1"') && app.includes('data-move-note="${note.id}:1"'));
  assert.ok(app.includes("sortOrder: undefined,"), "a copy lands on top");
  assert.ok(app.includes("data-note-match-hint") && app.includes("noteMatchLocations(note, query)"));
  assert.match(css, /\.note-drop-target \{ outline: 2px dashed var\(--blue\);/);
  assert.match(css, /@media \(hover: none\) \{ \.note-drag-handle \{ display: none; \}/, "touch screens use the menu instead");
});

test("Reports' net-worth trend is a sentence, not a lone dot, when there is no history", () => {
  assert.ok(app.includes("The history draws itself once your balances change from month to month."));
});

test("the Notes board's columns are real elements filled row by row, resized on a window change that alters the column count", () => {
  assert.ok(app.includes("function notesBoardColumnsHtml(cardHtmlList)") && app.includes("function notesColumnCount()"));
  assert.ok(app.includes("cardHtmlList.forEach((html, index) => columns[index % count].push(html));"));
  assert.equal((app.match(/notesBoardColumnsHtml\(/g) || []).length >= 4, true, "all three boards use it");
  assert.ok(app.includes('window.addEventListener("resize"') && app.includes("notesColumnCount() !== notesColumnCountShown"));
});

test("tablet widths: the header wraps instead of widening the page, and Budget/Wealth/Investments rows may shrink (found by scripts/check-layout.js)", () => {
  assert.match(css, /\.topbar-actions \{ flex-wrap: wrap; justify-content: flex-end; min-width: 0; \}/);
  assert.match(css, /\.work-grid > \*, \.main-stack, \.side-stack \{ min-width: 0; \}/);
  assert.match(css, /@media \(max-width: 900px\) and \(min-width: 761px\) \{\s*\.budget-ledger-head, \.budget-money-row \{ grid-template-columns: minmax\(0, 1\.5fr\)/);
  assert.match(css, /\.net-worth-items \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /@media \(max-width: 1000px\) \{ \.inv-grid2 \{ grid-template-columns: 1fr; \} \}/);
});

test("Shared Expenses: the add-friend, record-a-debt and split-a-bill forms fold away and remember they were open", () => {
  assert.ok(app.includes('data-ious-fold="friend" data-keep-open') && app.includes('data-ious-fold="debt" data-keep-open') && app.includes('data-ious-fold="split" data-keep-open'));
  assert.ok(app.includes("const iousOpenPanels = new Set();") && app.includes(`withData("data-ious-fold")`));
});

test("scripts/check-layout.js exists and package.json exposes it as check:layout", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  assert.equal(pkg.scripts["check:layout"], "node scripts/check-layout.js");
  assert.ok(fs.existsSync(path.join(__dirname, "..", "scripts", "check-layout.js")));
});

test("Wealth accounts: the remove (x) button sits right beside Edit, in the same row, not in the card's far corner", () => {
  const row = app.slice(app.indexOf("function accountItemRow(account, index) {"), app.indexOf("function transferRow(transfer, index) {"));
  assert.ok(row.indexOf("account-edit-toggle") < row.indexOf("account-remove-button"), "Edit first, then the x");
  assert.ok(row.indexOf("account-remove-button") < row.indexOf("</div>"), "inside the summary row");
  assert.ok(!row.includes("card-close-button"), "no corner button any more");
  assert.ok(app.includes('<div class="account-edit-actions">'), "investment and holding cards too");
  assert.match(css, /\.account-item\.account-has-inline-remove \{ padding-top: 0\.9rem; \}/);
});

test("the deploy script runs the layout check first (a failure stops it; a checker that cannot run only warns), and tests run four files at a time", () => {
  const deploy = fs.readFileSync(path.join(__dirname, "..", "scripts", "deploy-cloud-run.sh"), "utf8");
  assert.ok(deploy.includes('node "$(dirname "$0")/check-layout.js"') && deploy.includes("SKIP_LAYOUT_CHECK") && deploy.includes("LAYOUT_CHECK_ONLY"));
  assert.ok(deploy.indexOf("check-layout.js") < deploy.indexOf("gcloud builds") || !deploy.includes("gcloud builds"), "the gate comes before any build");
  assert.match(deploy, /layout_status.*-eq 1.*exit 1/s);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  assert.equal(pkg.scripts.test, "node --test --test-concurrency=4 --test-timeout=240000 test/*.test.js", "four files at a time, and a test that hangs fails after four minutes instead of stalling the run");
});

test("net worth rows fold like accounts: one summary line with Edit and the remove button side by side, the fields behind Edit", () => {
  const row = app.slice(app.indexOf("function netWorthItemRow(item, type, index) {"), app.indexOf("function renderSharing() {"));
  assert.ok(row.includes("net-worth-item-folded") && row.includes('<div class="nw-edit-fields">'));
  assert.ok(row.indexOf("account-edit-toggle") < row.indexOf("account-remove-button"));
  assert.ok(!row.includes("card-close-button"), "no corner button");
  assert.ok(app.includes("wealthEditingAccounts.add(`nw:asset:${newAssetId}`)"), "a new asset opens ready to edit");
});

test("contrast groups: dark-mode green ink and coral are lighter, and the layout check reports none left", () => {
  assert.match(css, /html\[data-theme="dark"\] \{ --green-ink: #86ecc8; \}/);
  assert.match(css, /\.category-name small \{ color: var\(--green-ink\); \}/);
  assert.match(css, /html\[data-theme="dark"\] :is\(\.ghost-accent, \.home-more > summary, \.help-tips strong,/);
});

test("Plan: '+ From Calendar' lists the next 7 days of chores, birthdays, anniversaries and reminders for the signed-in person and copies them in with a link back", () => {
  assert.ok(app.includes("function planCalendarItems(fromDate, days = 7)") && app.includes("function renderPlanFromCalendar()"));
  assert.ok(app.includes('<details class="plan-from-calendar" id="planFromCalendar" data-keep-open'));
  assert.ok(app.includes("data-plan-add-calendar-day") && app.includes("data-plan-add-calendar=") && app.includes("data-plan-open-source"));
  assert.ok(app.includes("planCalendarItemsNotAdded(planCalendarItems(planSelectedDate, 7), privateData.plans.tasks)"));
  assert.ok(app.includes("Added ${added.length} item${added.length === 1 ? \"\" : \"s\"} from Calendar to Plan."), "with an Undo");
  assert.ok(app.includes('metaChips.push(`from ${task.source.sourceKind === "bill" ? "Bills" : task.source.sourceKind === "meal" ? "Meals" : String(task.source.sourceKind).startsWith("canvas") ? "Canvas" : "Calendar"}'), "a copy says where it came from");
});

test("the schedule can be computed for another month without touching the Budget's month (a Plan week can cross a month end), and is always restored", () => {
  assert.ok(app.includes("function scheduleMonth() { return scheduleMonthOverride || state.budget.month; }"));
  const schedule = app.slice(app.indexOf("function scheduleItems() {"), app.indexOf("const paycheckRecurrenceLabels"));
  assert.ok(!schedule.includes("state.budget.month"), "scheduleItems reads the month through scheduleMonth()");
  assert.ok(app.includes('scheduleMonthOverride = "";\n  }\n  return [...found, ...planBillItems(wanted)'), "reset in a finally block");
});

test("CI runs the syntax check, the tests and the layout check on every push to main and every pull request, on the Node version production uses", () => {
  const ci = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "ci.yml"), "utf8");
  const docker = fs.readFileSync(path.join(__dirname, "..", "Dockerfile"), "utf8");
  const productionNode = (docker.match(/^FROM node:(\d+)/m) || [])[1];
  assert.ok(productionNode, "the Dockerfile names a Node version");
  assert.ok(ci.includes(`node-version: ${productionNode}`), "CI uses production's Node version");
  ["npm ci", "npm run check", "npm test", "npx playwright install --with-deps chromium", "npm run check:layout", "npm run check:a11y"].forEach((step) => assert.ok(ci.includes(`- run: ${step}`) || ci.includes(`run: ${step}`), step));
  assert.match(ci, /push:\s*\n\s*branches: \[main\]/);
  assert.match(ci, /pull_request:/);
  assert.match(ci, /permissions:\s*\n\s*contents: read/, "read-only token");
});

test("Plan's picker also lists bills falling due and planned meals, each opening its own page; goals are not a source (they have no due date)", () => {
  assert.ok(app.includes("function planBillItems(wanted)") && app.includes("function planMealItems(wanted)"));
  assert.ok(app.includes("return [...found, ...planBillItems(wanted), ...planMealItems(wanted), ...planCanvasItems(wanted)]"));
  assert.ok(app.includes('if (kind === "bill") void goToViewAndRun("bills"') && app.includes('else if (kind === "meal") void goToViewAndRun("meals"'));
  assert.ok(app.includes("line.recurringBill.frequency !== \"monthly\""), "bills that repeat less often than monthly are left out");
  assert.ok(app.includes("+ From Calendar, Bills, Meals and Canvas"));
});

test("a copy can follow the Calendar: the opt-in checkbox shows only when an item can sync, and ticking a copy in Plan sets the Calendar side", () => {
  assert.ok(app.includes('id="planSyncDone"') && app.includes("let planSyncDoneChecked = false;"));
  assert.ok(app.includes("{ syncDone: planSyncDoneChecked }"));
  assert.ok(app.includes("applyPlanDoneToCalendar(state.calendar, task.source, isDailyTaskDoneOnDate(task, task.anchorDate), sessionUser?.email || \"\")"));
  assert.ok(app.includes('" · synced"'), "the task says it is synced");
});

test("Plan's week strip says what each day holds and the day row steps a whole week", () => {
  assert.ok(app.includes('class="plan-week-day-count ${day.total && !day.openCount ? "all-done" : ""}"'));
  assert.ok(app.includes('data-plan-day="prev-week"') && app.includes('data-plan-day="next-week"'));
  assert.ok(app.includes('else if (button.dataset.planDay === "prev-week") date.setDate(date.getDate() - 7);'));
  assert.match(css, /@media \(max-width: 560px\) \{ \.plan-week-day-count-text \{ display: none; \} \}/, "a phone shows just the number");
});

test("Recipes: another video of the same recipe is read and merged into the one recipe, with the differences kept; from a draft or from a saved recipe", () => {
  assert.ok(app.includes("recipeImportDraft = mergeRecipeDrafts(before, read);"));
  assert.ok(app.includes('id="recipeImportAnotherButton"') && app.includes("+ Add another video of this recipe"));
  assert.ok(app.includes("Read it and merge") && app.includes('id="recipeImportAnotherCancelButton"'));
  assert.ok(app.includes("data-recipe-add-video") && app.includes("recipeImportDraft = recipeDraftFromRecipe(recipe);"));
  assert.ok(app.includes('recipeImportTargetId ? "Update recipe" : "Add recipe"'));
  assert.ok(app.includes("Object.assign(target, { name }, fields);"), "a saved recipe is updated in place (same id), not duplicated");
  assert.ok(app.includes("...((draft.sources || []).length > 1 ? { sources: draft.sources } : {})") && app.includes("...((draft.differences || []).length ? { differences: draft.differences } : {})"));
  assert.ok(app.includes("What differs between the videos") && app.includes('class="recipe-versions recipe-field-wide"'));
  assert.ok(app.includes('recipe.sources.length} videos'), "the recipe card says how many videos it was made from");
  assert.match(css, /\.recipe-versions \{ display: grid;/);
});

test("Home: a Next up line from today's Plan, an overdue summary across Calendar, Plan and Bills, and Move-to-today on the Today's plan card", () => {
  assert.ok(app.includes("function homeNextUp()") && app.includes('<section class="card home-next-up">') && app.includes('id="homeNextUpOpenPlan"'));
  assert.ok(app.includes("function homeOverdueSummary(calendarItems)") && app.includes('<p class="home-overdue-summary" role="status"><b>Overdue:</b>'));
  assert.ok(app.includes("billsRows().filter((bill) => !bill.paid && bill.dueDay < dayOfMonth)"));
  assert.ok(app.includes("function moveUnfinishedPlanTasksToToday()"));
  assert.ok(app.includes('withData("data-plan-roll-over").forEach((button) => button.addEventListener("click", moveUnfinishedPlanTasksToToday));'), "Plan's banner and Home's share one handler");
  assert.equal((app.match(/data-plan-roll-over/g) || []).length >= 3, true, "Plan and Home both have the button");
});

test("Plan's School (Canvas) panel: connect a child's assignments link or a course's announcements link, read them through the server, copy them into Plan; the link never stays in the browser", () => {
  assert.ok(app.includes("function renderPlanSchool()") && app.includes('<details class="card plan-school" id="planSchool" data-keep-open'));
  assert.ok(app.includes('<input name="url" type="password" placeholder="Paste the link here" required autocomplete="off" spellcheck="false">'), "the link field is masked");
  assert.ok(app.includes('api("/api/canvas/feeds", { method: "POST", body: JSON.stringify({ kind: data.kind, child: data.child, label: data.label || "", url: data.url }) })'));
  assert.ok(app.includes('id="canvasChildChoice"') && app.includes("Someone else (type a name)"), "the child is picked from the household, or typed as a new name");
  assert.ok(app.includes("...feeds.map((feed) => feed.child), ...calendarAssigneeOptions().map((member) => member.name)"));
  assert.ok(app.includes('data.child = String(data.childChoice === "__new__" ? data.child : data.childChoice || "").trim();'));
  assert.ok(!/localStorage[^;]*canvas|sessionStorage[^;]*canvas/i.test(app), "no link is kept in browser storage");
  assert.ok(app.includes("async function loadCanvasItems(force = false)") && app.includes('api(`/api/canvas/items${force ? "?refresh=1" : ""}`)'));
  assert.ok(app.includes("...planCanvasItems(wanted)"), "assignments are offered in the + From picker");
  assert.ok(app.includes("function canvasLocalWhen(start)") && app.includes("— due ${time}"));
  assert.ok(app.includes('data-canvas-announcement-to-plan') && app.includes("`Read: ${item.title} (${item.course})`"));
  assert.ok(app.includes('data-canvas-remove') && app.includes("To connect it again you will need to paste the link from Canvas again."));
  assert.ok(app.includes('id="canvasConnect" data-keep-open') && app.includes("canvasConnectOpen = true; render();"), "choosing a kind does not fold the form shut");
  assert.ok(app.includes('title="Open in Canvas">🎓</a>'));
});

test("a copied Canvas item keeps its link back (and only when it has one)", () => {
  const { planTaskFromCalendarItem } = require("../lib/shared-logic");
  const task = planTaskFromCalendarItem({ sourceKind: "canvas", sourceId: "a1", date: "2026-12-15", title: "Essay", label: "Canvas · Ana", url: "https://school.instructure.com/courses/1/assignments/1" }, "p", "now");
  assert.equal(task.source.url, "https://school.instructure.com/courses/1/assignments/1");
  assert.equal("url" in planTaskFromCalendarItem({ sourceKind: "chore", sourceId: "c", date: "2026-12-15", title: "x" }, "p", "now").source, false);
});

test("Canvas: a per-child switch adds new assignments to Plan automatically (with Undo, never again once deleted), Home has a School card, links report their status, and the bell warns", () => {
  assert.ok(app.includes("function runCanvasAutoAdd()") && app.includes("plans.canvasAutoDone ||= [];") && app.includes("task.source.auto = true;"));
  assert.ok(app.includes("!done.has(planCalendarTaskKey(item))"), "an assignment added before (and since deleted) is not added again");
  assert.ok(app.includes("plans.canvasAutoDone = [...done].slice(-500);"));
  assert.ok(app.includes('data-canvas-auto="${escapeHtml(feed.id)}"') && app.includes("Add new assignments to Plan automatically"));
  assert.ok(app.includes("assignment${added.length === 1 ? \"\" : \"s\"} added to Plan from Canvas.") && app.includes('actionLabel: "Undo", duration: 12000'));
  assert.ok(app.includes("function renderHomeSchoolCard()") && app.includes('<section class="card home-school">') && app.includes("${renderHomeSchoolCard()}"));
  assert.ok(app.includes("Nothing due in the next two days.") && app.includes('id="homeSchoolSeen"') && app.includes("assignment${addedToday === 1 ? \"\" : \"s\"} added to Plan today."));
  assert.ok(app.includes("function newCanvasAnnouncements()") && app.includes("function noteFirstCanvasAnnouncements()"), "the first time is not a flood of 'new'");
  assert.ok(app.includes("Canvas link stopped working: ${problem.who}") && app.includes("new school announcement${newCanvasAnnouncements().length === 1"), "the notification bell (and its red dot) carries it");
  assert.ok(app.includes('<small class="canvas-error">⚠ ${escapeHtml(status.message)}</small>') && app.includes("read ${escapeHtml(new Date(status.readAt)"), "each link says when it was read, how much it gave, or why it failed");
  assert.ok(app.includes("The same assignment listed twice (two sections, or an event as well as the assignment) is one item."));
  assert.ok(app.includes("canvasProblems().map((problem)"));
});

test("accessibility audit (axe-core): scripted as npm run check:a11y and run in CI; the findings it made are fixed", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  assert.equal(pkg.scripts["check:a11y"], "node scripts/check-layout.js --a11y --widths=1440");
  assert.ok(pkg.devDependencies["axe-core"]);
  assert.ok(fs.readFileSync(path.join(__dirname, "..", "scripts", "check-layout.js"), "utf8").includes('violations.forEach((item) => failures.push(`${where}: accessibility ${item}`));'));
  // invalid ARIA on checklist boxes: aria-expanded only on real inputs, which now say they are comboboxes
  assert.ok(!/<textarea class="note-check-text"[^>]*aria-expanded/.test(app));
  assert.ok(app.includes('role="combobox" placeholder="${noteAddAsSub.has(note.id) ? "Add a sub-item" : "Add checklist item"}"'));
  assert.ok(app.includes('if (input.tagName === "INPUT") input.setAttribute("aria-expanded"'));
  // side panels are plain containers (an aside inside main is a nested landmark); the notes filters are a labelled group
  assert.equal((app.match(/<aside class="side-stack">/g) || []).length, 0);
  assert.ok(app.includes('<div class="notes-filter-panel" role="group" aria-label="Notes views and labels">'));
  // a calendar day holds buttons, so it is not itself a button; its "+" is a real one
  assert.ok(app.includes('class="day-add-button" aria-label="Add an item on ${cell.dateKey}">+</button>') && !app.includes('data-calendar-day="${cell.dateKey}" role="button"'));
  // labelled income fields and a focusable scroll region on Budget
  assert.ok(app.includes('aria-label="Name for this income"') && app.includes('aria-label="Planned amount for ${escapeHtml(paycheck.name)}"'));
  assert.ok(app.includes('<div class="envelope-flow-targets" tabindex="0" role="region" aria-label='));
});

test("Plan: reminder choice on a task, copy-this-week summary and the morning school email switch are wired", () => {
  assert.ok(app.includes('select name="remind"') && app.includes("remindMinutes: Number(data.remind)"));
  assert.ok(app.includes("function canvasWeekSummaryText()") && app.includes('id="canvasCopySummaryButton"'));
  assert.ok(app.includes('id="canvasDigestBox"') && app.includes("privateData.plans.canvasDigest = event.target.checked"));
  assert.ok(require("node:fs").readFileSync("scripts/deploy-cloud-run.sh", "utf8").includes("/api/internal/school/digest"));
});

test("Paycheck/Income: the real pay dates of the month show on each card (not the series' old start date, not folded away)", () => {
  assert.ok(app.includes('class="paycheck-dates"') && app.includes("paycheck-date-chip") && app.includes("No pay date this month"));
  assert.ok(app.includes('<summary>Change dates, repeat or deposit account</summary>') && app.includes('"First pay date"'));
  assert.ok(!app.includes("<summary>${formatShortDate(paycheck.date)} · "), "the summary no longer shows the series' first date");
});

test("Plan: the add-a-task bar and the log are on both the List and the Timeline tab", () => {
  const renderDaily = app.slice(app.indexOf("function renderDailyPlan()"));
  assert.equal((renderDaily.match(/renderPlanQuickAdd\(/g) || []).length, 2);
  assert.ok(app.includes("function renderPlanQuickAdd(") && app.includes('<form id="planTaskForm"'));
});

test("Meals: the week wraps onto a second row when narrow instead of cutting Sunday off at the card's edge", () => {
  const rule = css.match(/\.meal-grid \{[^}]*\}/)[0];
  assert.match(rule, /repeat\(auto-fit, minmax\(min\(100%, \d+px\), 1fr\)\)/);
  assert.ok(!/overflow-x:\s*auto/.test(rule), "no hidden sideways scrolling");
});

test("Plan: open items of Notes to-do lists can be added to the day (one, or a whole list), and ticking them can tick the note", () => {
  assert.ok(app.includes("function renderPlanFromNotes()") && app.includes("${renderPlanFromNotes()}"));
  assert.ok(app.includes("data-plan-add-note=") && app.includes("data-plan-add-note-all="));
  assert.ok(app.includes("planTaskFromNoteItem(item, uniqueId(\"plan\"), planSelectedDate"));
  assert.ok(app.includes("applyPlanDoneToNote(state.notes?.entries, task.source"));
});

test("Notes: a lone pinned note keeps normal card width, a checklist note has no empty text line, the pin and toolbar icons are consistent", () => {
  assert.ok(app.includes("const count = Math.max(1, notesColumnCount());"), "the full set of columns, even for one note");
  assert.ok(app.includes("note-body-collapsed") && app.includes("data-note-add-text="));
  assert.ok(app.includes('aria-pressed="${note.pinned ? "true" : "false"}">📌</button>'));
  assert.match(css, /\.note-card-toolbar \{ justify-content: start; gap: 0\.3rem; \}/);
});

test("Home: the missing-bank-history card is worked out from the records now (one row per account, months still missing, a progress bar, a direct import button)", () => {
  assert.ok(app.includes("historyGapSummary(openGapNotices(), state.transactions, state.transactionInboxDrafts)"));
  assert.ok(app.includes("Still missing: ${escapeHtml(monthRunsLabel(row.missing))}") && app.includes("history-gap-progress"));
  assert.ok(app.includes('data-statement-gap-import="${escapeHtml(row.accountId)}"'), "Import a statement opens Transactions on that account");
  assert.ok(app.includes('split(",")'), "one 'I've imported it' clears all of an account's notices");
});

test("Notes: the composer uses colour swatches and a pin, the top bar tucks Archive/Trash/Edit labels under More, checklist cards show progress and can send open items to Plan", () => {
  assert.ok(app.includes('class="note-swatches"') && app.includes('type="radio" name="color"'));
  assert.ok(app.includes('class="notes-more-views') && app.includes('id="editNoteLabelsButton"'));
  assert.ok(app.includes('class="note-progress"'));
  assert.ok(app.includes('data-note-all-to-plan="${note.id}"') && app.includes('Send open items to today\'s Plan'));
});

test("Home: Action needed comes right after Next up and What's new moves to the end of the main column", () => {
  const home = app.slice(app.indexOf("function renderHome() {"), app.indexOf('<div class="side-stack">', app.indexOf("function renderHome() {")));
  assert.ok(home.indexOf("Past due and due today") < home.indexOf("renderHomeSchoolCard()"));
  // One to-do list: calendar items, bills and goals, and note reminders share the card; the side column keeps only Recent activity.
  assert.ok(home.includes('<section class="card home-todo">') && home.includes("homeTodoRowsHtml(items, noteReminders, billsAndGoals)"));
  assert.ok(!app.includes("Needs funding or payment") && !app.includes("homeOpenNoteRemindersButton\" class"));
  assert.ok(home.lastIndexOf("renderWhatsNewCard()") > home.indexOf("renderPlanSuggestionsCard()"));
  assert.ok(!home.slice(0, home.indexOf("renderHomeBriefingCard()")).includes("renderWhatsNewCard()"));
});

test("Transactions: a search box finds rows by payee, note, category, account or amount across every month", () => {
  assert.ok(app.includes('id="ledgerSearchInput"') && app.includes("function ledgerSearchMatches"));
  assert.ok(app.includes("ledgerSearchWords().length ? ledgerSearchMatches(transaction) : ledgerMonthMatches(transaction)"), "a search lifts the month limit");
});

test("Budget: a 'This month so far' strip shows left to spend, a progress bar and the lines over plan", () => {
  assert.ok(app.includes("function budgetSoFarHtml") && app.includes("${budgetSoFarHtml()}"));
  assert.ok(app.includes("left to spend") && app.includes("budget-so-far-bar"));
});

test("Calendar: Month / Agenda switch, agenda by default on a phone, one chip renderer for both", () => {
  assert.ok(app.includes("const calendarItemChip = (item) =>") && app.includes("cell.items.map(calendarItemChip)"));
  assert.ok(app.includes('data-calendar-layout="agenda"') && app.includes('max-width: 640px'));
});

test("Notes: long checklists fold after six open items (search reveals them) and the card toolbar stays one quiet colour until hover", () => {
  assert.ok(app.includes("const NOTE_ITEMS_SHOWN = 6") && app.includes("data-note-items-toggle"));
  assert.ok(app.includes("note-item-overflow") && app.includes('classList.toggle("notes-is-searching"'));
  assert.match(css, /\.notes-is-searching \.note-card \.note-item-overflow \{ display: flex; \}/);
  assert.match(css, /\.note-card-toolbar > button[^{]*\{ filter: grayscale\(1\); opacity: 0\.6;/);
});

test("Budget carry-forward: login opens today's month through switchBudgetMonth, a new month carries from the newest month that lists each line, an empty month is filled with Undo, and Home offers lines still at $0", () => {
  assert.ok(app.includes("switchBudgetMonth(loginMonth)"), "login no longer sets the month directly");
  assert.ok(app.includes("plannedCarryByLine(state.budgetHistory, newMonth)"));
  assert.ok(app.includes("state.budget.carryChecked[month]") && app.includes("linesMissingPlan(state.budget.categories, state.budgetHistory, month)"), "once per month, lines at $0 that an earlier month planned get their amount back");
  assert.ok(app.includes("renderMissingPlanCard()") && app.includes('id="fillAllMissingPlans"'));
});

test("Wealth: the edit region of an investment account only exists while editing", () => {
  assert.ok(app.includes('${editing ? `<div class="account-edit-region">'));
});

test("Budget and Calendar upgrades: fixed bills are planned from what was paid, earlier $0 months can be filled, Home watches overspending, bills show on the Calendar", () => {
  assert.ok(app.includes("function planFillRows(month)") && app.includes("fixedBillLines(state.transactions, state.budget.categories, month)"));
  assert.ok(app.includes("function budgetHistoryFixHtml") && app.includes("${budgetHistoryFixHtml()}") && app.includes("data-fix-history="));
  assert.ok(app.includes("function renderBudgetWatchCard") && app.includes("${renderBudgetWatchCard()}") && app.includes("budgetWatchRows(state.budget.categories, state.transactions"));
  assert.ok(app.includes("function calendarBillItems") && app.includes("...calendarBillItems()") && app.includes('startsWith("bill:")'));
  assert.ok(app.includes('id="calendarBillsToggle"'));
});

test("Navigation: related pages share one sidebar link with tabs on the page, no grouped page is listed twice, and the name at the top opens Profile", () => {
  assert.ok(app.includes("const VIEW_GROUPS = {") && app.includes("function viewTabsHtml()"));
  for (const group of ['budget: { label: "Budget"', 'transactions: { label: "Activity"', 'wealth: { label: "Wealth"', 'notes: { label: "Notes"', 'meals: { label: "Meals"', 'plan: { label: "Plan"', 'profile: { label: "Profile"', '["budget", "Plan"], ["bills", "Bills"], ["paychecks", "Income"]]', '["transactions", "Transactions"], ["reports", "Reports"], ["ious", "Shared expenses"]', '["notes", "Notes"], ["documents", "Documents"]', '["plan", "Plan"], ["todo", "To-do"], ["journal", "Journal"]', '["profile", "Profile"], ["sharing", "Sharing"]']) assert.ok(app.includes(group), group);
  assert.match(app, /\["Money", \["budget", "transactions", "wealth"\]\]/);
  assert.match(app, /\["Household", \["calendar", "notes", "meals"\]\]/);
  assert.ok(app.includes("group.tabs.map(([key]) => key))]);"), "a grouped page is not repeated under More");
  assert.ok(app.includes("const activeKey = viewGroupOf(currentView) ||"), "the phone bottom bar lights the group");
  assert.ok(app.includes("[data-view-tab]") && css.includes(".view-tabs {"));
  assert.ok(fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").includes('id="userChip"') && app.includes('$("#userChip")?.addEventListener("click", openProfileFromChip);'));
});


test("Decisions is out of the sidebar, search and Home's activity, but its page and data are kept", () => {
  assert.ok(!app.includes('["decisions", "Decisions"'), "no sidebar entry");
  assert.ok(!app.includes('"documents", "decisions"'));
  assert.ok(!app.includes("decisionsActivity") && !app.includes('type: "Decision"'));
  assert.ok(app.includes("decisions: renderDecisions,") && app.includes("function ensureDecisionsData()"), "the page and its data stay");
});

test("Investments: opening the tab fetches fresh prices once; account cards keep Edit and remove beside the market value", () => {
  assert.ok(app.includes('currentView === "investments" && lastRenderedView !== "investments"') && app.includes("void investmentsRefreshPrices();"));
  assert.ok(app.includes('<div class="stock-group-head">') && !app.includes('<div class="stock-group-foot">'));
  assert.ok(css.includes(".stock-group-head { display: flex; flex: 0 0 12.5rem; width: 12.5rem; order: 2; }") && css.includes(".stock-group-side {"), "Edit account and the remove button sit at the right end of the market value box's row");
  assert.ok(css.includes(".stock-group-side .stock-group-value-panel { flex: 0 0 17rem; width: 17rem;") && css.includes("order: 1; box-sizing: border-box; }"), "the value box first, with a fixed width so every card's columns line up; the buttons last");
  assert.ok(/<div class="stock-group-side">\s*<div class="stock-group-head">[\s\S]*?<\/div>\s*\$\{valuePanel\}\s*<\/div>/.test(app), "the buttons and the value panel share one row");
});

test("Shared expenses: a friend's name, email field and remove button share one line", () => {
  assert.ok(app.includes('<div class="compact-row friend-row">'));
  assert.ok(css.includes(".friend-row > div:first-child { flex: 0 1 11rem;"));
});

test("Notes: a note can be a buying list, which keeps its completed items open and in view", () => {
  assert.ok(app.includes("note.buyingList = Boolean(note.buyingList);"));
  assert.ok(app.includes('data-toggle-buying-list="${note.id}"') && app.includes("Make this a buying list"));
  assert.ok(app.includes('note.buyingList ? "note-got-it" : ""') && app.includes('${note.buyingList ? "open data-keep-open" : ""}'));
  assert.ok(css.includes(".note-got-it .note-check-row { opacity: 0.6; }"));
});

test("Transactions side panel is two cards: Bank stream and one Bank connection card; tags are a ledger filter, subcategories are on Budget, clean-up is in Profile", () => {
  const tx = app.slice(app.indexOf("function renderTransactions()"), app.indexOf("function renderPaychecks()"));
  const side = tx.slice(tx.indexOf('<div class="side-stack">'));
  assert.ok(side.includes('id="bankStreamCard"') && side.includes('<section class="card bank-connection-card"'));
  for (const part of ["${connectedAccountsCardHtml()}", "${pendingAtBanksCard()}", "${bankCheckCardHtml()}"]) assert.ok(side.includes(part), part);
  for (const gone of ["groupTransactionsByTag", 'id="manageSubcategories"', 'id="cleanupPanel"', "learned-rules-pointer"]) assert.ok(!side.includes(gone), gone + " left the side panel");
  assert.ok(tx.includes('<div class="ledger-tag-filter">') && tx.includes('id="transactionTagFilter"'), "tags are a ledger filter");
  assert.ok(app.includes('<details class="bank-stream-more">'), "Re-date sits behind More");
  assert.ok(app.includes("function cleanupCardHtml()") && app.includes("function manageSubcategoriesCardHtml()"));
});


test("Receipts: when nothing has the exact total (a bill split with friends), the pop-up lets you pick the row yourself", () => {
  assert.ok(app.includes("receiptMatchNearby(summary, state.transactions, 8)"));
  assert.ok(app.includes("Split with friends, or a different amount? Pick the transaction yourself"));
  assert.ok(app.includes('<details class="receipt-link-pick" data-keep-open>'), "closed until you open it: it no longer opens by itself when nothing matches");
});

test("Plan: birthdays and anniversaries pulled in from the Calendar are offered with durationMinutes 10", () => {
  assert.ok(app.includes('ANNUAL_EVENT_TYPES.includes(item.type) ? { durationMinutes: 10 } : {}'));
});

test("Notes checklist: the add box keeps focus for the next item, Tab/↳ adds sub-items, Enter/Tab/Backspace work inside an item, and pasted lines become items", () => {
  for (const part of ["let pendingNoteFocus = null;", "const noteAddAsSub = new Set();", "function addNoteChecklistFromBox(note, text)", "function noteIndentItem(note, item, outdent)", "function noteInsertIndexAfter(note, item)", 'data-note-add-sub-toggle="${note.id}"', 'input.addEventListener("paste"']) assert.ok(app.includes(part), part);
  assert.ok(app.includes('event.key === "Enter" && !event.shiftKey && item') && app.includes('event.key === "Backspace" && item && input.value === ""') && app.includes('event.key === "Tab" && item && noteIndentItem(note, item, event.shiftKey)'));
  assert.ok(app.includes("An item left empty (a new line you did not fill in) disappears when you move away from it."));
});

test("Profile: two columns (Account and Security | learned rules and clean-up) that stack on a narrow screen", () => {
  assert.ok(app.includes('<section class="profile-layout">\n    <div class="profile-col">'));
  assert.match(css, /\.profile-layout \{\s*display: grid;\s*grid-template-columns: minmax\(300px, 480px\) minmax\(0, 1fr\);/);
});

test("Friends: an invite email goes out only on the Invite button or Enter (never on change or autofill), never to your own address, and an emptied box clears the email", () => {
  assert.ok(app.includes("function isOwnEmail(email)") && app.includes('data-friend-invite="${index}"'));
  assert.ok(!app.includes('withData("data-friend-list-email").forEach((input) => {\n    input.addEventListener("change"'), "no more inviting on change");
  assert.ok(app.includes('autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore name="friend-invite-${index}"'));
  assert.ok(app.includes("if (isOwnEmail(trimmedEmail)) { showToast(") && app.includes("if (isOwnEmail(trimmedEmail)) { showToast(\"That is your own email, so no invite was sent.\", { type: \"info\" }); trimmedEmail = \"\"; }"));
  assert.ok(app.includes("stored.email = \"\"; stored.invitedAt = \"\";"));
});

test("Reports, Transactions, Calendar, Bills, Income and Sharing have their own page titles instead of 'December 2026 plan', with a short month so the title stays on one line", () => {
  assert.ok(app.includes('? `Reports · ${shortMonthLabel()}`') && app.includes('? `Transactions · ${shortMonthLabel()}`'));
  assert.ok(app.includes('? `Calendar · ${shortMonthLabel()}`') && app.includes('? `Bills · ${shortMonthLabel()}`') && app.includes('? `Income · ${shortMonthLabel()}`'));
  assert.ok(app.includes('? "Sharing"') && app.includes("function shortMonthLabel()"));
});

test("Help is a ? button in the top bar (not a Profile tab); the rarely used Partners panels fold away", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes('id="helpButton"') && html.includes('aria-label="Help"'));
  assert.ok(app.includes('$("#helpButton")?.addEventListener("click", () => { currentView = "help"; render();'));
  assert.ok(!app.includes('["sharing", "Sharing"], ["help", "Help"]'));
  for (const part of ['data-partners-panel="pool"', 'data-partners-panel="share"', 'data-partners-panel="bycat"', 'data-partners-panel="bymonth"', 'const partnersPanelState = new Map();', 'partnersPanelState.set(panel.dataset.partnersPanel, panel.open)']) assert.ok(app.includes(part), part);
  assert.ok(app.includes('${hasRows ? poolPicker : ""}\n    ${shareCard}'), "once rows exist, the import panel sits below the statement and list");
});

test("Help has no sidebar link (the ? button is its entry); it is not a leftover under More", () => {
  assert.ok(app.includes('const HEADER_BUTTON_VIEWS = ["help"];') && app.includes("!HEADER_BUTTON_VIEWS.includes(key));"));
});

test("Prices is a tab under Activity (with Transactions, Reports and Shared expenses), no longer under Wealth", () => {
  assert.ok(app.includes('["ious", "Shared expenses"], ["prices", "Prices"]] }'));
  assert.ok(!app.includes('["investments", "Investments"], ["prices", "Prices"]'));
});

test("Friends: a notice offers one button to clear your own email from friends it was autofilled onto", () => {
  assert.ok(app.includes('id="clearOwnEmailFriends"') && app.includes("your own email saved (a browser autofilled it)"));
  assert.ok(app.includes('friend.email = ""; friend.invitedAt = "";'));
});

test("Meal planner: one box both searches recipes and takes any typed meal (Enter plans it); picking a chip fills the box", () => {
  assert.ok(app.includes('aria-label="Search recipes or type any meal"') && app.includes("Search your ${state.meals.recipes.length} recipes, or type any meal"));
  assert.ok(!app.includes('class="meal-picker-search"') && !app.includes("Or type any meal"));
  assert.ok(app.includes("data-meal-picker-hint") && app.includes('Plan adds "${typed}" as a meal.'));
  assert.ok(app.includes('input.closest(".meal-slot-picker")?.querySelector("[data-plan-meal-slot]")?.click()'));
});

test("Transactions, lower section: Bank stream is a slim strip when idle, and Bank connection is full width with the sync line and the two folds side by side", () => {
  for (const part of ['<div class="bank-stream-title"><h3>Bank stream</h3><small class="muted bank-stream-idle-note">Nothing waiting for review</small>', 'class="section-head bank-stream-head"']) assert.ok(app.includes(part), part);
  assert.match(css, /#bankStreamCard\.bank-stream-idle \.bank-stream-idle-note \{ display: block; \}/);
  assert.match(css, /\.transactions-grid > \.side-stack > \.bank-connection-card \{ grid-column: 1 \/ -1; order: -1; display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.bank-connection-card > details\.card\[open\] \{ grid-column: 1 \/ -1; \}/);
  assert.match(css, /\.bank-connection-card > \.soft-card > \.button-row \{ margin-left: auto; \}/);
});

test("Linked accounts (Wealth): a status chip per connection, the bank's warnings as one list, the per-account result folded to what changed, storage last", () => {
  for (const part of ["function linkedStatusLinesHtml(link)", "function linkedNoticesHtml(links)", 'class="linked-result-quiet" data-keep-open', "let linkedNotices = [];", "linkedNotices = Array.isArray(payload.errors)"]) assert.ok(app.includes(part), part);
  assert.ok(!app.includes('tail += ` The bank reported: ${payload.errors.join("; ")}`'), "the bank's words no longer run on in the one-line summary");
  assert.ok(app.indexOf("${householdSizeLineHtml()}\n  </section>`;\n}\n\nfunction renderLinkedMappingPanel") > 0, "the storage line is last in the card");
  assert.ok(app.indexOf("${links.map((link) => `<div class=\"linked-account-row\">") < app.indexOf("${linkedNoticesHtml(links)}"), "the connection and its Sync button come before the warnings");
});

test("Journal: write-first composer (fold for mood/gratitude/tags/photos, prompts, word count, Ctrl/Cmd+Enter, draft kept as typed) in a layout with a rail", () => {
  for (const part of ['class="journal-compose-body"', 'class="journal-composer-more" data-keep-open', 'id="journalPromptNext"', "const JOURNAL_PROMPTS = [", "function journalWordCountText(text)", 'event.key === "Enter" && (event.metaKey || event.ctrlKey)', 'journalForm.addEventListener("input", () => {', '<aside class="journal-rail"']) assert.ok(app.includes(part), part);
  assert.ok(!app.includes("Your private journal</h3>") && !app.includes("Capture today"), "no second heading above the form");
  assert.match(css, /\.journal-layout-grid \{ grid-template-columns: minmax\(0, 1fr\) 280px;/);
});

test("Journal: star entries, filter by starred/mood/day, a little month calendar (a past empty day starts an entry for it), On this day, Read more for long entries, export as text", () => {
  for (const part of ["data-journal-star=", "data-journal-starred-filter", "data-journal-mood-filter=", "data-journal-clear-filters", "function renderJournalCalendar(entries)", "data-journal-cal-day=", "data-journal-cal-nav=", "function renderJournalOnThisDay(entries)", "data-journal-expand=", "function journalExportText(entries, photoNames = new Map())", "data-journal-export", "entry.starred = !entry.starred;", "if (journalMoodFilter && entry.mood !== journalMoodFilter) return false;", "if (journalDayFilter && entry.entryDate !== journalDayFilter) return false;"]) assert.ok(app.includes(part), part);
  assert.ok(app.includes("journalComposerDraft = { ...(journalComposerDraft || {}), entryDate: day };"), "an empty day starts an entry dated for it");
  assert.ok(app.includes("captureJournalComposerDraft(); // the list redraws the page"), "searching keeps the half-written entry");
});

test("Export, copy and print buttons: Investments, Prices, Partners, Shared expenses, Notes, Meals, Recipes, Plan, Journal import; one delegated handler; keyboard shortcuts", () => {
  for (const part of ["data-export-investments", "data-export-prices", "data-export-partners-statement", "data-export-ious", "data-iou-copy-reminder", "data-note-copy-text", "data-note-print", "data-note-clear-checks", "data-grocery-copy", "data-grocery-to-note", "data-grocery-print", "data-recipe-print", "data-recipe-copy", "data-plan-copy-day", "data-plan-print-day", "data-journal-import",
    "function csvFromRows(rows)", "function printHtmlDocument(title, bodyHtml)", "function parseJournalExport(text)", "function ioReminderText(group)", "Start a new trip (untick all)", 'id="journalImportInput"']) assert.ok(app.includes(part), part);
  assert.ok(app.includes('if (event.key === "/") {') && app.includes('event.key === "n" || event.key === "N"') && app.includes('else if (event.key === "?")'), "shortcuts");
  assert.ok(app.includes("setTimeout(() => URL.revokeObjectURL(url), 2000);"), "downloads are not cancelled by an instant revoke");
  assert.ok(/journal-private-row/.test(app) && app.indexOf("data-journal-import") < app.indexOf('<form id="journalComposer" class="journal-composer card'), "Import sits at the top of the Journal, so an empty journal can use it");
});

test("Journal export bundles photos in a zip (stored, with a reader for Import), and Profile has the monthly summary switch", () => {
  for (const part of ["function zipStore(files)", "function zipReadStored(buffer)", "function dataUrlToBytes(dataUrl)", "function bytesToDataUrl(bytes, mime)", 'downloadZipFile(`journal-${dateKey(new Date())}.zip`, journalZipFiles(entries))', 'line.startsWith("Photos: ")', "zipFiles.has(name)", 'id="monthlyDigestBox"', "privateData.plans.monthlyDigest = event.target.checked;"]) assert.ok(app.includes(part), part);
  assert.ok(app.includes('accept=".txt,.md,.zip,text/plain,application/zip"'));
});

test("Profile: sample of the monthly email and overspend alerts; Home: receipts that arrived by email; Budget and Reports print", () => {
  for (const part of ['id="monthlyDigestSampleButton"', 'box: "overspendAlertBox"', 'privateData.plans.overspendAlert = event.target.checked;', '"/api/monthly-digest/sample"',
    "function newEmailReceipts()", "function renderHomeEmailReceiptsCard()", "data-home-open-receipts", "data-home-seen-receipts", "receipt.source === \"email\" && receipt.status === \"read\"",
    'id="printPageButton"', "function printBudgetPage()", "function printReportsPage()"]) assert.ok(app.includes(part) || fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").includes(part), part);
  assert.ok(app.includes('$("#printPageButton").addEventListener("click"') && app.includes('currentView === "budget") printBudgetPage()') && app.includes('currentView === "reports") printReportsPage()'), "the header Print button prints Budget and Reports");
  assert.ok(!app.includes("data-print-budget") && !app.includes("data-print-reports"), "no second Print button inside the pages");
  assert.ok(app.includes('(currentView === "transactions" || currentView === "home") && !receiptInboxLoading'), "Home loads the receipt list");
});

test("Journal: photo viewer, per-entry copy/share/print, tag links, search marks, focus mode, quick dates and a draft note", () => {
  for (const part of ["function openJournalPhotoViewer(", "data-journal-photo=", "data-journal-entry-copy", "data-journal-entry-share", "data-journal-entry-print", "function journalEntryPlainText(", "function journalHighlight(",
    'class="journal-tag-link" data-journal-tag-filter=', "journalFocusMode", 'id="journalFocusButton"', "data-journal-date-chip", 'id="journalDraftState"', "function journalZipFiles(", "function downloadZipFile("]) assert.ok(app.includes(part), part);
  for (const part of [".journal-lightbox", ".journal-composer.journal-composer-focus", ".journal-entry-menu-list", ".journal-tags .journal-tag-link"]) assert.ok(css.includes(part), part);
  assert.ok(app.includes('if (currentView !== "journal") { journalFocusMode = false;'), "leaving the Journal also leaves focus mode (the page must scroll again)");
  assert.ok(app.includes("journalFocusMode = false; // saving leaves focus mode"));
});

test("Profile: Download everything (a zip built on the device), bill reminders and the weekly summary; Shared expenses: Share and Venmo request; grocery amounts add up", () => {
  for (const part of ["data-download-everything", "function backupZipFiles()", 'privateData.plans.billReminders = event.target.checked;', 'privateData.plans.weeklyDigest = event.target.checked;', 'box: "billRemindersBox"', 'box: "weeklyDigestBox"',
    "data-iou-share=", "data-iou-venmo=", "function venmoRequestUrl(", "familyloop.venmoHandles", "grocerySummarize(lines)", "function groceryItemLabel("]) assert.ok(app.includes(part), part);
  assert.ok(!app.includes("counts.set(ingredient"), "the old per-recipe count is gone");
});

test("Linked accounts: the chooser shows what the Bridge says (or how many accounts it reported), so a missing account is explained", () => {
  for (const part of ["const { accounts, notices } = await api(`/api/linked-accounts/${linkId}/remote-accounts`);", "notices: notices || []", 'class="linked-bridge-notices"', "linked-bridge-count", "The Bridge says:"]) assert.ok(app.includes(part), part);
  assert.ok(css.includes(".linked-bridge-notices") && css.includes('html[data-theme="dark"] .linked-bridge-notices'));
  const server = fs.readFileSync(path.join(__dirname, "..", "server", "linked-accounts.js"), "utf8");
  assert.ok(server.includes("notices = bridgeNotices(fetched.errors)") && server.includes("res.json({ accounts, notices });"));
});

test("Wealth: the account rows' balance block has a fixed width on a wide screen, so the chart and the sync tags start in the same place on every card", () => {
  assert.ok(css.includes(".account-balance-row .split-stat { flex: 0 0 15rem; }") && css.includes(".account-balance-row .account-trend-empty { flex: 0 0 min(280px, 100%); }"));
  assert.ok(/@media \(min-width: 900px\) \{\s*\.account-balance-row \.split-stat \{ flex: 0 0 15rem; \}/.test(css), "only on a wide screen; narrower ones keep the stretching row");
});

test("Wealth: the Closed / Synced / Imported tags stack one below the other in their own column, so how many a card has never moves anything else", () => {
  assert.ok(/<div class="account-sync-tags">\s*\$\{account\.closedAt[\s\S]*?\$\{account\.syncedThrough[\s\S]*?<\/div>\s*<\/div>`;/.test(app), "the four tags share one container inside the balance row");
  assert.ok(css.includes(".account-sync-tags { display: flex; flex-direction: column; align-items: flex-start;") && css.includes(".account-sync-tags:not(:has(.pill)) { display: none; }"));
});

test("Wealth: on a wide screen the sync tags sit at the right end of the row, right-aligned with Edit and remove", () => {
  assert.ok(/@media \(min-width: 900px\) \{ \.account-sync-tags \{ margin-left: auto; align-items: flex-end; \} \}/.test(css));
});

test("Wealth: an investment card's columns, value box and buttons are all top-aligned", () => {
  assert.ok(/\.stock-group-grid \{[^}]*align-items: start;/.test(css) && !/\.stock-group-grid \{[^}]*align-items: end;/.test(css), "Name, Asset class and Holdings start on the same line");
});

test("Wealth: from 1200px the account chart grows into the free space and the tag column keeps a fixed width, so no gap and the same chart width on every card", () => {
  assert.ok(/@media \(min-width: 1200px\) \{\s*\.account-balance-row \.account-trend \{ flex: 1 1 280px; min-width: 240px; \}\s*\.account-sync-tags \{ flex: 0 0 15rem; width: 15rem; \}\s*\.account-sync-tags:not\(:has\(\.pill\)\) \{ display: flex; \}/.test(css));
});

test("Wealth: on a phone the no-chart note takes its own line, so the balance is never split; a card with no ticker does not offer a live price", () => {
  assert.ok(css.includes(".account-balance-row .account-trend-empty { flex: 1 1 100%; }"));
  assert.ok(app.includes("No ticker symbol, so there is no live price") && app.includes('group.items.some((item) => item.holdingType !== "cash" && (item.symbol || "").trim())'));
  assert.ok(app.includes("if (await refreshHoldingQuotes(group.items)) markStockGroupRefreshed(group.groupId);"), "a card only says it was updated when a price came back");
});

test("Reports: a drill-down row has its own subcategory picker, and investment movements are marked before any page adds up spending", () => {
  assert.ok(app.includes('class="tag-transaction-row with-category"') && app.includes('data-ledger-entry-line="${state.transactions.indexOf(transaction)}"'));
  assert.ok(app.includes("markInvestmentMovements(state); // before any page adds up spending"));
  assert.ok(app.includes('if (!transaction.lineId) return transaction.notSpending ? "Investment movement, not spending" : "No category";'));
  assert.ok(css.includes(".tag-transaction-row.with-category { display: grid;"));
});

test("Reports: rows in a list can be ticked and moved together, a subcategory in the Category report opens its list, and search finds a category name", () => {
  assert.ok(app.includes('reportsEditableListHtml(expandedSankeyTransactions, "sankey"') && app.includes('reportsEditableListHtml(categoryLineTransactions, "categoryline"'));
  assert.ok(app.includes("data-reports-bulk-apply") && app.includes("moveRowsToLine(rows, lineId);") && app.includes('data-report-line="${line.id}"'));
  assert.ok(css.includes(".reports-bulk-move[hidden] { display: none; }"), "the move bar stays hidden until a row is ticked");
  assert.ok(app.includes("row.payee, row.note, row.memo, ledgerSearchLabels(row),") && app.includes("return line ? `${line.category} ${line.name}`"));
});

test("a household switch, Sync and Add household flush every pending save first", () => {
  assert.match(app, /async function flushBeforeHouseholdChange\(\) \{\n  for \(let attempt = 0; attempt < 4; attempt \+= 1\) \{\n    await saveStateNow\(\);\n    if \(!autosavePending\) return;/);
  assert.equal((app.match(/await flushBeforeHouseholdChange\(\);/g) || []).length, 3, "picker, Sync and Add household");
  const picker = app.slice(app.indexOf('$("#householdPicker").addEventListener("change"'));
  assert.ok(picker.indexOf("flushBeforeHouseholdChange()") < picker.indexOf("householdSwitchInProgress = true"), "the flush happens before the switch flag blocks autosaves");
});

test("on a touch screen the note header is title + pin (no 24px column left for the hidden drag handle), also for a trashed note's spacer", () => {
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "styles.css"), "utf8");
  const last = css.lastIndexOf("@media (hover: none) {\n  .note-card-head { grid-template-columns: minmax(0, 1fr) 34px 34px; }");
  const lastHandleColumns = css.lastIndexOf(".note-card-head { grid-template-columns: 24px minmax(0, 1fr) 34px; }");
  assert.ok(last > lastHandleColumns && lastHandleColumns > 0, "the touch rule comes after the rule that reserves the handle column");
  assert.match(css.slice(last), /\.note-card-head > span:first-child:empty \{ display: none; \}/);
});
