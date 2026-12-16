"use strict";

// Bill reminders (opt-in, from Profile): an email and a phone notification two days before a monthly bill is due when it has not been paid, and one the
// day after when it still has not. "Paid" is the web app's own rule: spent on the line this month reaches what was planned, or the reminder was dismissed.

const { spentByLineInMonth } = require("../lib/shared-logic");

const addDays = (dateKey, days) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}-${String(moved.getUTCDate()).padStart(2, "0")}`;
};

// today in the household's timezone as YYYY-MM-DD
function todayKeyIn(timeZone = "UTC", now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function unpaidBillOn(state, dateKey) {
  const day = Number(dateKey.slice(8, 10));
  const monthKey = dateKey.slice(0, 7);
  const dismissed = (state.budget && state.budget.dismissedReminders && state.budget.dismissedReminders[monthKey]) || [];
  const found = [];
  ((state.budget && state.budget.categories) || []).forEach((category) => (category.lines || []).forEach((line) => {
    const planned = Number(line.planned || 0);
    if (!line.id || !line.dueDay || Number(line.dueDay) !== day || !(planned > 0)) return;
    const frequency = line.recurringBill && line.recurringBill.enabled ? line.recurringBill.frequency : "monthly";
    if (frequency && frequency !== "monthly") return; // quarterly, yearly and so on: which months they fall in is not guessed here
    if (spentByLineInMonth(state.transactions, line.id, monthKey) >= planned || dismissed.includes(`bill:${line.id}`)) return;
    found.push({ id: line.id, name: line.name, category: category.name, planned, dueDate: dateKey });
  }));
  return found;
}

// What to remind about today: bills due in two days (`soon`) and bills that were due yesterday and are still unpaid (`late`).
function billReminders(state, todayKey) {
  return { soon: unpaidBillOn(state, addDays(todayKey, 2)), late: unpaidBillOn(state, addDays(todayKey, -1)) };
}

function buildBillEmail({ soon, late, currency = "USD", name = "" }) {
  if (!soon.length && !late.length) return null;
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(value) || 0);
  const row = (bill) => `  - ${bill.name}: ${money(bill.planned)}`;
  const text = [
    `${name ? `Hi ${name}, a` : "A"} reminder about your bills:`, "",
    ...(late.length ? ["Were due yesterday and not paid yet:", ...late.map(row), ""] : []),
    ...(soon.length ? ["Due in 2 days:", ...soon.map(row), ""] : []),
    "You are getting this because you turned on bill reminders in Profile. Turn them off there any time."
  ].join("\n");
  const names = (list) => list.slice(0, 2).map((bill) => bill.name).join(", ") + (list.length > 2 ? ` and ${list.length - 2} more` : "");
  const subject = late.length ? `Unpaid: ${names(late)}` : `Due in 2 days: ${names(soon)}`;
  const push = late.length ? `Unpaid since yesterday: ${names(late)}` : `Due in 2 days: ${names(soon)}`;
  return { subject, text, push };
}

module.exports = { billReminders, buildBillEmail, unpaidBillOn, addDays, todayKeyIn };
