// Month-end check-in: in the last days of the month, a short summary of where the month stands and what is worth fixing before it closes. Pure functions;
// app.js gathers the budget lines and the count of bank rows that still need a category. The next month opens by itself from this plan (switchBudgetMonth),
// so the card says what will carry over rather than asking the person to start it.

const MONTH_END_DAYS = 3; // shown on the last day and the three before it

function monthEndWindow(todayKey) {
  const [year, month, day] = String(todayKey).split("-").map(Number);
  if (!year || !month || !day) return { show: false, monthKey: "", daysLeft: 0 };
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysLeft = last - day;
  return { show: daysLeft >= 0 && daysLeft <= MONTH_END_DAYS, monthKey: `${year}-${String(month).padStart(2, "0")}`, daysLeft };
}

const monthEndRound = (value) => Math.round((Number(value) || 0) * 100) / 100;

// lines: [{ name, category, planned, spent, rolloverEnabled, dueDay }]. Lines with nothing planned and nothing spent are ignored.
function monthEndSummary({ lines = [], uncategorized = 0 } = {}) {
  const used = lines.filter((line) => Number(line.planned) > 0 || Number(line.spent) > 0);
  const planned = monthEndRound(used.reduce((sum, line) => sum + Number(line.planned || 0), 0));
  const spent = monthEndRound(used.reduce((sum, line) => sum + Number(line.spent || 0), 0));
  const overLines = used.filter((line) => Number(line.planned) > 0 && Number(line.spent) > Number(line.planned) + 0.005)
    .map((line) => ({ name: line.name, by: monthEndRound(line.spent - line.planned) })).sort((a, b) => b.by - a.by);
  const carryLines = used.filter((line) => line.rolloverEnabled && Number(line.planned) > Number(line.spent))
    .map((line) => ({ name: line.name, amount: monthEndRound(line.planned - line.spent) })).sort((a, b) => b.amount - a.amount);
  const unpaidLines = used.filter((line) => line.dueDay && Number(line.planned) > 0 && Number(line.spent) < Number(line.planned))
    .map((line) => ({ name: line.name, amount: monthEndRound(line.planned - line.spent) })).sort((a, b) => b.amount - a.amount);
  const left = monthEndRound(used.reduce((sum, line) => sum + Math.max(0, Number(line.planned || 0) - Number(line.spent || 0)), 0));
  const sum = (list, key) => monthEndRound(list.reduce((total, item) => total + item[key], 0));
  return {
    planned, spent, left,
    over: { count: overLines.length, total: sum(overLines, "by"), top: overLines.slice(0, 3) },
    carry: { count: carryLines.length, total: sum(carryLines, "amount"), top: carryLines.slice(0, 3) },
    unpaid: { count: unpaidLines.length, total: sum(unpaidLines, "amount"), top: unpaidLines.slice(0, 3) },
    uncategorized: Math.max(0, Number(uncategorized) || 0),
    nothingToFix: overLines.length === 0 && unpaidLines.length === 0 && !(Number(uncategorized) > 0)
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { monthEndWindow, monthEndSummary, MONTH_END_DAYS };
