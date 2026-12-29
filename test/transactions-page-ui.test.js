const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

test("the new-transaction form is folded away on Transactions and its open state survives a re-render", () => {
  assert.match(app, /<details class="new-transaction" id="newTransactionDetails" \$\{newTransactionOpen \? "open" : ""\}>\s*<summary>\+ New transaction<\/summary>\s*<form id="transactionForm"/);
  assert.match(app, /\$\("#newTransactionDetails"\)\?\.addEventListener\("toggle", \(event\) => \{ newTransactionOpen = event\.currentTarget\.open; \}\)/);
  assert.match(app, /homeAddTransactionButton"\)\?\.addEventListener\("click", \(\) => goToViewAndRun\("transactions", \(\) => \{\s*newTransactionOpen = true;/, "the Home shortcut opens it before focusing the payee");
});

test("an empty month with rows waiting in Bank stream says so instead of reading as nothing synced", () => {
  assert.match(app, /waiting in Bank stream \(\$\{escapeHtml\(why\)\}\)/);
});

test("accounts saved as Other that read like investments are offered one click to Investment", () => {
  assert.match(app, /account\.type === "other" && !account\.closedAt && guessAccountType\(\{ name: account\.name \}\) === "investment"/);
  assert.match(app, /data-retype-investment/);
});

test("removing a deposit that matches no paycheck asks why, and 'my salary' teaches a paycheck", () => {
  assert.match(app, /if \(!plan\) \{\s*if \(await askRemovalReason\(row\)\)[\s\S]{0,160}else announce\(\);\s*return;\s*\}/, "answered takes it off the Income list, closed leaves it waiting");
  assert.match(app, /function depositWorthAsking\(row\)[\s\S]*SALARY_PAYEE_DENYLIST[\s\S]*refundMatch\(row, state\.transactions\)/, "transfers, P2P payments and refunds are not asked about");
  assert.match(app, /depositPayeeKeys: key \? \[key\] : \[\]/, "a new paycheck remembers the payer");
  assert.match(app, /date: nextSalaryPayday\(row\.date, recurrence\)/, "it starts at the next payday, so the removed deposit is not counted twice");
});

test("any removed row asks why, with remembered reasons, and the learned-rules lists live on Profile instead of Transactions", () => {
  assert.match(app, /function askRemovalReason\(row\)/);
  assert.match(app, /REMOVAL_REASONS\.map\(\(reason\) => choice\(`built:\$\{reason\.id\}`, reason\.label\)\)/);
  assert.match(app, /\(state\.removalReasons \|\| \[\]\)\.map\(\(label\) => choice\(`custom:\$\{label\}`, label\)\)/, "reasons typed before are offered again");
  assert.match(app, /removalRule: lookupRemovalRule\(state\.removalRules, transaction\)/, "the Bank stream hold reason shows the rule");
  const profile = app.slice(app.indexOf("function renderProfile()"), app.indexOf("function renderHelp()"));
  assert.ok(profile.includes("learnedRulesCardHtml()"), "Profile shows the learned rules");
  const transactionsPage = app.slice(app.indexOf("function renderTransactions"), app.indexOf("function renderTransactions") + 60000);
  assert.equal(transactionsPage.includes("category-rules-card"), false, "the long category-rules list is gone from Transactions");
  assert.ok(!transactionsPage.includes("data-open-learned-rules"), "the pointer card is gone too");
  assert.ok(profile.includes("${cleanupCardHtml()}"), "Clean up old transactions sits in Profile");
});

test("a sync that skips pending rows says which accounts they are on and the newest posted row the bank sent for each", () => {
  assert.match(app, /const pendingDetail = \[\.\.\.feedByAccount\]\.filter\(\(\[, entry\]\) => entry\.pending\)/);
  assert.match(app, /pending skipped until they post\$\{result\.pendingDetail\.length \?/);
  assert.match(app, /newest posted row sent \$\{entry\.newestPosted \? formatShortDate\(entry\.newestPosted\) : "none"\}/);
});

test("every card in Investments has Edit account: a holding that is not an account edits its name and type there", () => {
  const card = app.slice(app.indexOf("function netWorthStockGroupCard"), app.indexOf("const accountTypeColors"));
  assert.match(card, /const editKey = account \? account\.id : `holding:\$\{group\.groupId\}`/);
  assert.ok(card.includes("data-stock-group-name") && card.includes("data-stock-group-class"), "name and type inputs");
  assert.doesNotMatch(card, /\$\{account \? `<div class="account-edit-region">/, "the Edit account region is no longer account-only");
  assert.match(app, /withData\("data-stock-group-class"\)/);
});

test("the ledger list keeps its scroll position when a row is edited and the page re-renders", () => {
  assert.match(app, /INNER_SCROLL_SELECTORS = \["\.ledger-entry-list"/);
  assert.match(app, /innerScrollKey === lastInnerScrollKey/);
  assert.match(app, /el\.scrollTop = top/);
});

test("the ledger offers to remove extra copies of a bank row that came in through two connections", () => {
  assert.match(app, /findCrossConnectionDuplicates\(state\.transactions\)/);
  assert.match(app, /data-remove-twin-rows/);
  assert.match(app, /selectNewLinkedTransactions\(payload\.transactions, link\.mappings, knownIds, \[\.\.\.state\.transactions/);
});

test("an account type left out of a picker still shows when it is already the chosen account", () => {
  assert.match(app, /account\.type !== excludeType \|\| \(selectedId && account\.id === selectedId\)/);
});

test("splitting a ledger row entirely with friends takes its duplicate copy out of the ledger with it", () => {
  assert.match(app, /const twins = crossConnectionTwinsOf\(record, state\.transactions\);/);
  assert.match(app, /state\.transactions\.splice\(at, 1\)/);
});

test("the ledger offers to remove a bank row that is already in Shared Expenses", () => {
  assert.match(app, /findRowsAlreadyShared\(state\.transactions, state\.ious\)/);
  assert.match(app, /data-remove-shared-rows/);
});

test("the removal dialog's paycheck list is ranked by payer name and payday and shows the payday", () => {
  assert.match(app, /rankPaychecksForDeposit\(row, state\.paychecks\)/);
  assert.match(app, / · payday \$\{escapeHtml\(formatShortDate\(paydayOf\.get\(paycheck\.id\)\)\)\}/);
});

test("the Partners page is in the Money navigation and loads its own logic file", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /<script src="\/lib\/partners-logic\.js\?v=[^"]+"><\/script>/);
  assert.match(app, /\["partners", "Partners", "🏘️"\]/);
  assert.match(app, /\["investments", "Investments"\], \["forecast", "Forecast"\], \["partners", "Partners"\], \["goals", "Goals"\]\] \}/, "a tab of the Wealth link");
  assert.match(app, /partners: renderPartners,/);
  assert.match(app, /buildPartnersStatement\(\{ \.\.\.data, accountIds: \[\.\.\.data\.accountIds, PARTNERS_POOL_ID\] \}, partnersRows\(data\), partnersRange\(\)\)/);
});

test("the bank-link mapping offers a Partners-only choice and the Partners page reads its own rows", () => {
  assert.match(app, /Partners page only \(not in Wealth\)/);
  assert.match(app, /partnersRows\(data\)/);
  assert.match(app, /state\.partnerTransactions = partnersMergeBankRows/);
  assert.match(app, /Transactions in the shared account/);
});

test("the Sync account picker names the Partners-page account instead of showing it as a plain Account", () => {
  assert.match(app, /\["partners", "Partners page"\]/);
  assert.match(app, /isPool \? \(state\.partnerPoolBalance\?\.name \|\| "Shared account"\)/);
});

test("Partners rows can be reassigned in place, turned into a rule, and assigned by AI", () => {
  assert.match(app, /data-partners-entry-kind="\$\{index\}"/);
  assert.match(app, /data-partners-entry-rule="\$\{index\}"/);
  assert.match(app, /\/api\/partners\/suggest/);
  assert.match(app, /Assign with AI/);
});

test("the Partners page works from a group: create, roles, invitations by email, rows kept on the server", () => {
  assert.match(app, /\/api\/partner-groups/);
  assert.match(app, /renderPartnersStart/);
  assert.match(app, /data-partners-invite=/);
  assert.match(app, /partnersAddMemberForm/);
  assert.match(app, /<fieldset class="partners-fieldset" \$\{canEdit \? "" : "disabled"\}>/);
  assert.match(app, /state\.partnerGroupId/);
});

test("editing a Partners row keeps the folded sections open and the page where it was", () => {
  assert.match(app, /partnersEntriesOpen \? "open" : ""/);
  assert.match(app, /partnersSetupOpen \|\| !data\.rules\.length \? "open" : ""/);
  assert.match(app, /currentView === "partners" && innerScrollKey === lastInnerScrollKey \? window\.scrollY : null/);
  assert.match(app, /window\.scrollTo\(0, pageScroll\)/);
});

test("the Partners transaction list can show more, show all, and be searched", () => {
  assert.match(app, /id="partnersEntriesMore"/);
  assert.match(app, /id="partnersEntriesAll"/);
  assert.match(app, /id="partnersEntriesSearch"/);
  assert.match(app, /partnersEntriesLimit = Infinity/);
});

test("the Partners page does not show the household budget tiles in its header", () => {
  assert.match(app, /if \(currentView === "partners"\) return \[\];/);
});

test("the Partners page edits amounts, adds rows by hand, takes custom categories and shares a read-only report link", () => {
  assert.match(app, /data-partners-entry-amount="\$\{index\}"/);
  assert.match(app, /partnersSetAmount\(data, entry\.rowId, money, entry\.originalMoney\)/);
  assert.match(app, /id="partnersAddRowForm"/);
  assert.match(app, /id="partnersAddKind"/);
  assert.match(app, /partnersKindList\(data\)/);
  assert.match(app, /id="partnersShareCreate"/);
  assert.match(app, /\/partners\/share\/\$\{partnersShare\.token\}/);
});

test("Ask FamilyLoop answers about the rental properties from the open Partners group, from any page", () => {
  assert.match(app, /function partnersAssistantFacts\(\)/);
  assert.match(app, /if \(partnerGroupsInfo === null\) await loadPartnerGroups\(\);/);
  assert.match(app, /currentView === "partners" && partnersFacts \? \[partnersFacts, householdFacts\] : \[householdFacts, partnersFacts\]/);
});

test("the Partners page tracks tenant deposits: tenant and lease end in Setup, a held-deposits table, and a reminder when one is due", () => {
  assert.match(app, /data-partners-property-tenant="\$\{index\}"/);
  assert.match(app, /data-partners-property-leaseend="\$\{index\}"/);
  assert.match(app, /Tenant deposits held/);
  assert.match(app, /return due in \$\{days\} day/);
  assert.match(app, /<div class="partners-statement-wrap" \$\{hasRows \? "" : "hidden"\}>/);
});

test("the Partners transaction list is one readable line per row (date, description, amount, counted as); the property, partner and amount controls open with the pencil", () => {
  assert.match(app, /class="partners-table partners-entries-table"/);
  assert.match(app, /<th>Date<\/th><th>Description<\/th><th>Amount<\/th><th>Counted as<\/th><th><\/th>/);
  assert.match(app, /data-partners-entry-edit="\$\{escapeHtml\(entry\.rowId\)\}"/);
  assert.match(app, /<label>Property<select data-partners-entry-property=/);
  assert.ok(!app.includes('<div class="card-label">Needs a rule</div><h3>'), "the separate Needs a rule card is folded into the list");
  assert.ok(app.includes('id="partnersEntriesUnmatched"') && app.includes('id="partnersAiButton"'));
});

test("checkboxes are always small squares, and the Linked accounts rows share one control height", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  const tail = css.slice(css.lastIndexOf("/* ---- Checkboxes and the Linked accounts rows"));
  assert.match(tail, /input\[type="checkbox"\] \{\s*width: 18px;\s*height: 18px;[^}]*padding: 0;/);
  assert.match(tail, /\.invite-form label > input\[type="checkbox"\] \{ width: 18px; \}/);
  assert.match(tail, /\.linked-history-row > button \{ min-height: 38px; height: 38px;/);
  assert.match(tail, /\.linked-account-row \.button-row button \{ min-height: 38px;/);
});

test("Transactions shows what the banks list as pending, read-only and apart from every total, and the Linked accounts line counts them", () => {
  assert.ok(app.includes("${pendingAtBanksCard()}") && app.includes('<section class="card bank-connection-card"'), "the card sits in the Bank connection card");
  assert.match(app, /<details class="card pending-banks" id="pendingBanksDetails" \$\{pendingBanksOpen \? "open" : ""\}>/);
  assert.match(app, /\$\("#pendingBanksDetails"\)\?\.addEventListener\("toggle", \(event\) => \{ pendingBanksOpen = event\.currentTarget\.open; \}\)/, "its open state survives a re-render");
  assert.match(app, /not in your ledger, budget or balances; each one comes in by itself once the bank posts it/);
  assert.match(app, /markAccountsPending\(state\.accounts, link\.mappings, payload\.accounts, payload\.transactions,/, "the in-app sync keeps the list too");
  assert.match(app, /pending item\$\{pending === 1 \? "" : "s"\} at the bank, not counted until posted \(see Transactions\)/, "Linked accounts says how many are waiting");
});
