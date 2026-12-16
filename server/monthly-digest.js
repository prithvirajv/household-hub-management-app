"use strict";

// The monthly summary email (opt-in, from Profile): how much the household spent last month and on what, net worth and how it moved, and
// how often the person wrote in their journal. The journal part is COUNTS ONLY (entries and days): what was written never leaves the journal.

const { monthSpendingSummary, computeNetWorthAtDate, monthEndDateKey } = require("../lib/shared-logic");

const dateKeyToMonthKey = (value) => String(value || "").slice(0, 7);

function shiftMonthKey(monthKey, delta) {
  const [year, month] = String(monthKey).split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}`;
}

// The month that just ended, as seen in the household's timezone.
function lastMonthKey(now = new Date(), timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return shiftMonthKey(`${get("year")}-${get("month")}`, -1);
}

// The month it is right now in the household's timezone.
function currentMonthKey(now = new Date(), timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}`;
}

function monthLabel(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function spendByCategory(state, monthKey) {
  const categoryOfLine = new Map();
  ((state.budget && state.budget.categories) || []).forEach((category) => (category.lines || []).forEach((line) => categoryOfLine.set(line.id, category.name)));
  const totals = new Map();
  (state.transactions || []).forEach((transaction) => {
    if (dateKeyToMonthKey(transaction.date) !== monthKey) return;
    const parts = transaction.splits && transaction.splits.length ? transaction.splits : [{ lineId: transaction.lineId, amount: transaction.amount }];
    parts.forEach((part) => {
      const amount = Number(part.amount || 0);
      const name = categoryOfLine.get(part.lineId) || (amount > 0 ? "Not filed under a budget line" : "");
      if (name) totals.set(name, (totals.get(name) || 0) + amount);
    });
  });
  return [...totals.entries()].filter(([, amount]) => amount > 0.004).sort((a, b) => b[1] - a[1]);
}

function journalMonthStats(entries, monthKey) {
  const days = new Set();
  let count = 0;
  (entries || []).forEach((entry) => {
    if (dateKeyToMonthKey(entry.entryDate) !== monthKey) return;
    count += 1;
    days.add(entry.entryDate);
  });
  return { entries: count, days: days.size };
}

// Returns { subject, text, html } or null when there is nothing worth sending (no spending, no net worth items, no journal entries).
function buildMonthlyDigest({ state, journalEntries = null, monthKey, name = "" }) {
  const currency = (state && state.household && state.household.currency) || "USD";
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(value) || 0);
  const label = monthLabel(monthKey);
  const previousKey = shiftMonthKey(monthKey, -1);
  const spent = monthSpendingSummary(state.transactions, (state.budget && state.budget.categories) || [], monthKey).total;
  const spentBefore = monthSpendingSummary(state.transactions, (state.budget && state.budget.categories) || [], previousKey).total;
  const categories = spendByCategory(state, monthKey).slice(0, 4);
  const hasAssets = Boolean(state.goals && state.goals.netWorth && ((state.goals.netWorth.assets || []).length || (state.goals.netWorth.liabilities || []).length));
  const netNow = hasAssets ? computeNetWorthAtDate(state, monthEndDateKey(monthKey)) : null;
  const netBefore = hasAssets ? computeNetWorthAtDate(state, monthEndDateKey(previousKey)) : null;
  const journal = journalEntries ? journalMonthStats(journalEntries, monthKey) : null;
  if (spent <= 0 && netNow === null && !(journal && journal.entries)) return null;

  const lines = [`${name ? `Hi ${name}, here` : "Here"} is your ${label} in FamilyLoop.`, ""];
  if (spent > 0) {
    lines.push("SPENDING");
    const change = spentBefore > 0 ? Math.round(((spent - spentBefore) / spentBefore) * 100) : null;
    lines.push(`You spent ${money(spent)}${change === null ? "" : change === 0 ? ", the same as the month before" : `, ${Math.abs(change)}% ${change > 0 ? "more" : "less"} than the month before (${money(spentBefore)})`}.`);
    if (categories.length) lines.push("Most of it went on:", ...categories.map(([category, amount]) => `  - ${category}: ${money(amount)}`));
    lines.push("");
  }
  if (netNow !== null) {
    lines.push("NET WORTH");
    const moved = netNow - netBefore;
    lines.push(`${money(netNow)} at the end of ${label}${Math.abs(moved) >= 1 ? `, ${moved > 0 ? "up" : "down"} ${money(Math.abs(moved))} from the month before` : ""}.`);
    lines.push("");
  }
  if (journal && journal.entries) {
    lines.push("JOURNAL");
    lines.push(`You wrote ${journal.entries} entr${journal.entries === 1 ? "y" : "ies"} on ${journal.days} day${journal.days === 1 ? "" : "s"}. (Only the count is shown here; what you wrote stays private in the app.)`);
    lines.push("");
  }
  lines.push("You are getting this because you turned on the monthly summary in Profile. Turn it off there any time.");
  const text = lines.join("\n");
  return { subject: `Your ${label} in FamilyLoop`, text, monthKey };
}

module.exports = { buildMonthlyDigest, lastMonthKey, currentMonthKey, shiftMonthKey, journalMonthStats, spendByCategory };
