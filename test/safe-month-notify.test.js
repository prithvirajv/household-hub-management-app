const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { safeToSpend } = require("../lib/can-we-afford");
const { monthEndWindow, monthEndSummary } = require("../lib/month-end");
const { alertChannels, cleanAlertChannels, PHONE_ALERTS } = require("../server/alert-channels");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const day = (date, balance, events = []) => ({ date, balance, events });

test("safe to spend: the gap between the lowest coming balance and the floor, with what causes the low point", () => {
  const days = [day("2026-12-18", 2000), day("2026-12-19", 1800), day("2026-12-20", 900, [{ label: "Visa payment", amount: -900 }]), day("2026-12-21", 1500), day("2027-01-01", 3000)];
  const safe = safeToSpend({ days, floor: 500 });
  assert.equal(safe.amount, 400);
  assert.equal(safe.short, 0);
  assert.equal(safe.lowDate, "2026-12-20");
  assert.equal(safe.lowBalance, 900);
  assert.deepEqual(safe.because, { label: "Visa payment", amount: 900 });
  assert.equal(safe.today, 2000);
});

test("safe to spend: under the floor already is zero with the shortfall named, and nothing to look at is null", () => {
  const short = safeToSpend({ days: [day("2026-12-18", 300), day("2026-12-19", 100)], floor: 500 });
  assert.equal(short.amount, 0);
  assert.equal(short.short, 400);
  assert.equal(safeToSpend({ days: [], floor: 0 }), null);
  assert.equal(safeToSpend({ days: [day("2026-12-18", 700)], floor: 0 }).because, null, "a quiet low point has no cause to name");
});

test("month-end window: the last day and the three before it, nothing earlier", () => {
  assert.deepEqual(monthEndWindow("2026-12-31"), { show: true, monthKey: "2026-12", daysLeft: 0 });
  assert.equal(monthEndWindow("2026-12-28").show, true);
  assert.equal(monthEndWindow("2026-12-27").show, false);
  assert.equal(monthEndWindow("2026-02-25").show, true, "February has 28 days in 2026");
  assert.equal(monthEndWindow("2026-02-24").show, false);
  assert.equal(monthEndWindow("2028-02-26").show, true, "and 29 in 2028");
  assert.equal(monthEndWindow("nonsense").show, false);
});

test("month-end summary: totals, lines over plan, bills not fully paid, what rolls over and rows still to categorise", () => {
  const lines = [
    { name: "Groceries", planned: 600, spent: 680 },
    { name: "Rent", planned: 1800, spent: 1800, dueDay: 1 },
    { name: "Internet", planned: 80, spent: 0, dueDay: 21 },
    { name: "Fun", planned: 200, spent: 120, rolloverEnabled: true },
    { name: "Gifts", planned: 100, spent: 100, rolloverEnabled: true },
    { name: "Unused", planned: 0, spent: 0 }
  ];
  const summary = monthEndSummary({ lines, uncategorized: 3 });
  assert.equal(summary.planned, 2780);
  assert.equal(summary.spent, 2700);
  assert.equal(summary.left, 160, "unspent plan, with the overspent line not subtracting from it");
  assert.deepEqual(summary.over, { count: 1, total: 80, top: [{ name: "Groceries", by: 80 }] });
  assert.deepEqual(summary.unpaid, { count: 1, total: 80, top: [{ name: "Internet", amount: 80 }] });
  assert.deepEqual(summary.carry, { count: 1, total: 80, top: [{ name: "Fun", amount: 80 }] });
  assert.equal(summary.uncategorized, 3);
  assert.equal(summary.nothingToFix, false);
  const clean = monthEndSummary({ lines: [{ name: "Fun", planned: 100, spent: 100 }], uncategorized: 0 });
  assert.equal(clean.nothingToFix, true);
});

test("alert channels: both by default, either one can be dropped, never neither, and only known alerts are stored", () => {
  assert.deepEqual(alertChannels({}, "billReminders"), { email: true, phone: true });
  assert.deepEqual(alertChannels({ alertChannels: { billReminders: { email: false, phone: true } } }, "billReminders"), { email: false, phone: true });
  assert.deepEqual(alertChannels({ alertChannels: { billReminders: { email: true, phone: false } } }, "billReminders"), { email: true, phone: false });
  assert.deepEqual(alertChannels({ alertChannels: { billReminders: { email: false, phone: false } } }, "billReminders"), { email: true, phone: false }, "neither falls back to email");
  assert.deepEqual(alertChannels({ alertChannels: { billReminders: { phone: false } } }, "oddChargeAlerts"), { email: true, phone: true }, "another alert is unaffected");
  const cleaned = cleanAlertChannels({ billReminders: { email: false, phone: "yes", junk: 1 }, hacked: { email: false }, overspendAlert: "x" });
  assert.deepEqual(cleaned, { billReminders: { email: false, phone: true } });
  assert.deepEqual(cleanAlertChannels(null), {});
  assert.deepEqual(PHONE_ALERTS.slice().sort(), ["billReminders", "expiryReminders", "oddChargeAlerts", "overspendAlert"]);
});

test("every phone alert goes through the shared sender and the pages are wired", () => {
  const server = read("server/index.js"), app = read("app.js"), html = read("index.html");
  for (const flag of PHONE_ALERTS) assert.match(server, new RegExp(`deliverAlert\\(person, "${flag}"`), flag);
  assert.equal((server.match(/await pushToUser\(person\.userId/g) || []).length, 1, "the only person-level push is inside the shared sender, so no alert pushes around the channel choice");
  assert.match(server, /plans\.alertChannels = cleanAlertChannels\(plans\.alertChannels\)/);
  assert.match(app, /id="notificationsCard"/);
  assert.match(app, /data-alert-channel=/);
  assert.match(app, /\$\{homeSafeToSpendHtml\(\)\}/);
  assert.match(app, /\$\{homeMonthEndHtml\(\)\}/);
  assert.match(app, /data-bills-not-a-bill/);
  assert.match(app, /Open Wealth/, "bank problems without a Sync button offer a way to the linked banks");
  assert.match(html, /lib\/month-end\.js/);
  assert.doesNotMatch(html, /pdf\.min\.js/, "the PDF library is no longer loaded on every page");
  assert.match(app, /await loadPdfJs\(\)/);
});

test("the browser cannot read or overwrite what the server stored about channels, only the choice it is given", async () => {
  const { plansForBrowser, plansWithStoredFeeds } = require("../server/canvas-feeds");
  const kept = plansWithStoredFeeds({ alertChannels: { billReminders: { email: false, phone: true } } }, { oddServer: { sent: ["x"] } });
  assert.deepEqual(kept.alertChannels, { billReminders: { email: false, phone: true } }, "the choice itself is the person's to save");
  assert.deepEqual(kept.oddServer, { sent: ["x"] });
  assert.deepEqual(plansForBrowser({ alertChannels: { billReminders: { phone: false } } }).alertChannels, { billReminders: { phone: false } });
});
