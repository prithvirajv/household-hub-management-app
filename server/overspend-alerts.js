"use strict";

// The overspend alert email (opt-in, from Profile): when a budget line gets close to (80%) or past (100%) what was planned for it this month,
// the person gets one email listing the lines that crossed a threshold since the last one. Each line and level is sent once per month.

const { spentByLineInMonth } = require("../lib/shared-logic");

const LEVELS = [100, 80];

// Every line at or over 80% of a planned amount this month, with the highest level it has reached. Lines with nothing planned are never alerted.
function overspendLines(state, monthKey) {
  const found = [];
  ((state.budget && state.budget.categories) || []).forEach((category) => (category.lines || []).forEach((line) => {
    const planned = Number(line.planned || 0);
    if (!(planned > 0) || !line.id) return;
    const spent = spentByLineInMonth(state.transactions, line.id, monthKey);
    const percent = (spent / planned) * 100;
    const level = LEVELS.find((value) => percent >= value);
    if (level) found.push({ id: line.id, name: line.name, category: category.name, planned, spent, percent: Math.round(percent), level });
  }));
  return found.sort((a, b) => b.percent - a.percent);
}

// Which of those have not been emailed yet this month. `sentKeys` is the list recorded last time ("lineId:100"); a line already told about at 80%
// is told again when it passes 100%, and one told at 100% is not told at 80%.
function newOverspend(lines, sentKeys = []) {
  const sent = new Set(sentKeys);
  return lines.filter((line) => !sent.has(`${line.id}:${line.level}`) && !(line.level === 80 && sent.has(`${line.id}:100`)));
}

function buildOverspendEmail({ lines, monthKey, currency = "USD", name = "" }) {
  if (!lines.length) return null;
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(value) || 0);
  const [year, month] = monthKey.split("-").map(Number);
  const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const over = lines.filter((line) => line.level === 100);
  const close = lines.filter((line) => line.level === 80);
  const row = (line) => `  - ${line.category} / ${line.name}: ${money(line.spent)} of ${money(line.planned)} (${line.percent}%)`;
  const text = [
    `${name ? `Hi ${name}, a` : "A"} heads-up on your ${label} budget:`, "",
    ...(over.length ? ["OVER what you planned:", ...over.map(row), ""] : []),
    ...(close.length ? ["Getting close (80% or more used):", ...close.map(row), ""] : []),
    "You are getting this because you turned on overspend alerts in Profile. Turn them off there any time."
  ].join("\n");
  const subject = over.length ? `Over budget: ${over.slice(0, 2).map((line) => line.name).join(", ")}${over.length > 2 ? ` and ${over.length - 2} more` : ""}` : `Budget heads-up: ${close.slice(0, 2).map((line) => line.name).join(", ")}${close.length > 2 ? ` and ${close.length - 2} more` : ""} nearly used`;
  return { subject, text };
}

module.exports = { overspendLines, newOverspend, buildOverspendEmail };
