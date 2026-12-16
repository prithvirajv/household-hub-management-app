"use strict";

// The weekly summary email (opt-in, from Profile), sent on Sunday mornings: what the household spent in the last 7 days and on what, how much of this
// month's plan is used, the bills due in the coming week, and what is on the household calendar.

const { monthSpendingSummary } = require("../lib/shared-logic");
const { addDays, unpaidBillOn } = require("./bill-reminders");

function buildWeeklyDigest({ state, todayKey, name = "" }) {
  const currency = (state.household && state.household.currency) || "USD";
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(value) || 0);
  const from = addDays(todayKey, -6);
  const monthKey = todayKey.slice(0, 7);
  const categoryOfLine = new Map();
  const categories = (state.budget && state.budget.categories) || [];
  categories.forEach((category) => (category.lines || []).forEach((line) => categoryOfLine.set(line.id, category.name)));
  const byCategory = new Map();
  let weekTotal = 0;
  (state.transactions || []).forEach((transaction) => {
    if (!transaction.date || transaction.date < from || transaction.date > todayKey) return;
    const parts = transaction.splits && transaction.splits.length ? transaction.splits : [{ lineId: transaction.lineId, amount: transaction.amount }];
    parts.forEach((part) => {
      const amount = Number(part.amount || 0);
      if (!(amount > 0)) return;
      const name = categoryOfLine.get(part.lineId) || "Not filed under a budget line";
      byCategory.set(name, (byCategory.get(name) || 0) + amount);
      weekTotal += amount;
    });
  });
  const top = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const planned = categories.reduce((sum, category) => sum + (category.lines || []).reduce((inner, line) => inner + Number(line.planned || 0), 0), 0);
  const spentMonth = monthSpendingSummary(state.transactions, categories, monthKey).total;
  const dayOfMonth = Number(todayKey.slice(8, 10));
  const daysInMonth = new Date(Date.UTC(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)), 0)).getUTCDate();

  // Only bills still unpaid: one already covered this month is not "due" news.
  const upcomingBills = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const date = addDays(todayKey, offset);
    unpaidBillOn(state, date).forEach((bill) => upcomingBills.push({ name: bill.name, planned: bill.planned, date }));
  }
  const events = ((state.calendar && state.calendar.events) || []).filter((event) => event.date && event.date > todayKey && event.date <= addDays(todayKey, 7)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  const dayLabel = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

  if (weekTotal <= 0 && !upcomingBills.length && !events.length) return null;
  const lines = [`${name ? `Hi ${name}, here` : "Here"} is your week in FamilyLoop.`, ""];
  if (weekTotal > 0) {
    lines.push("LAST 7 DAYS", `The household spent ${money(weekTotal)}.`, ...top.map(([category, amount]) => `  - ${category}: ${money(amount)}`));
    if (planned > 0) lines.push(`This month so far: ${money(spentMonth)} of ${money(planned)} planned (${Math.round((spentMonth / planned) * 100)}%), ${Math.round((dayOfMonth / daysInMonth) * 100)}% of the month gone.`);
    lines.push("");
  }
  if (upcomingBills.length) lines.push("BILLS DUE THIS WEEK", ...upcomingBills.map((bill) => `  - ${dayLabel(bill.date)}: ${bill.name}, ${money(bill.planned)}`), "");
  if (events.length) lines.push("ON THE CALENDAR", ...events.map((event) => `  - ${dayLabel(event.date)}: ${event.title || "Event"}`), "");
  lines.push("You are getting this because you turned on the weekly summary in Profile. Turn it off there any time.");
  return { subject: `Your week in FamilyLoop (${dayLabel(todayKey)})`, text: lines.join("\n") };
}

module.exports = { buildWeeklyDigest };
