// "Can we afford this?": a price checked against the household's own numbers, with no AI call. Pure functions; app.js gathers what is true today.
//
// Four checks, each ok / tight / no:
//   the budget line it would come out of (when one is chosen) - is there that much planned and still unspent?
//   the month - is there that much left across everything planned this month?
//   cash - would the balance still stay above the household's floor for the whole outlook if the money left today? If not, the first day it would be safe
//   goals - savings goals due within 90 days that are still short, named so the trade-off is visible.

const BUY_GOAL_DAYS = 90;

// days: [{ date, balance }] from the cash outlook (today first). Buying on day `index` lowers every balance from then on.
function buySafeDate(days, price, floor) {
  for (let index = 0; index < days.length; index += 1) {
    let lowest = Infinity;
    for (let later = index; later < days.length; later += 1) lowest = Math.min(lowest, days[later].balance);
    if (lowest - price >= floor) return { date: days[index].date, today: index === 0 };
  }
  return null;
}

function purchaseCheck({ price, days = [], floor = 0, line = null, monthLeft = null, goals = [], money = (value) => String(value) }) {
  const cost = Number(price);
  if (!(cost > 0)) return null;
  const checks = [];

  if (line) {
    const left = Math.round((Number(line.planned || 0) - Number(line.spent || 0)) * 100) / 100;
    checks.push(left >= cost
      ? { key: "line", status: "ok", title: `${line.name} has room`, detail: `${money(left)} of ${money(line.planned)} is still unspent, so this fits.` }
      : left > 0
        ? { key: "line", status: "tight", title: `${line.name} is short by ${money(cost - left)}`, detail: `Only ${money(left)} of ${money(line.planned)} is left. It would go over its plan.` }
        : { key: "line", status: "no", title: `${line.name} has nothing left`, detail: `${money(line.spent)} spent of ${money(line.planned)} planned already.` });
  }

  if (monthLeft !== null && Number.isFinite(monthLeft)) {
    checks.push(monthLeft >= cost
      ? { key: "month", status: "ok", title: "The month can absorb it", detail: `${money(monthLeft)} is still unspent across this month's plan.` }
      : { key: "month", status: monthLeft > 0 ? "tight" : "no", title: "It goes past this month's plan", detail: `${money(Math.max(0, monthLeft))} is left across the plan, ${money(cost - Math.max(0, monthLeft))} less than the price.` });
  }

  let safe = null;
  if (days.length) {
    const lowest = days.reduce((low, day) => Math.min(low, day.balance), Infinity);
    const after = lowest - cost;
    safe = buySafeDate(days, cost, floor);
    if (after >= floor) checks.push({ key: "cash", status: "ok", title: "Cash stays above your floor", detail: `The lowest point in the next ${days.length - 1} days would be ${money(after)}${floor > 0 ? `, above your ${money(floor)} floor` : ""}.` });
    else checks.push({
      key: "cash", status: after >= 0 ? "tight" : "no",
      title: after >= 0 ? `Cash would dip under your ${money(floor)} floor` : "Cash would run out",
      detail: `The lowest point would be ${money(after)}.${safe ? ` It would be safe from ${safe.date}.` : " It is not safe within this period."}`
    });
  }

  const near = (goals || []).filter((goal) => goal.left > 0 && goal.daysAway >= 0 && goal.daysAway <= BUY_GOAL_DAYS).sort((a, b) => a.daysAway - b.daysAway);
  if (near.length) {
    const cashStatus = checks.find((check) => check.key === "cash")?.status;
    checks.push({ key: "goals", status: cashStatus === "ok" || !cashStatus ? "ok" : "tight", title: `${near.length === 1 ? "A goal is" : `${near.length} goals are`} due soon`, detail: near.slice(0, 3).map((goal) => `${goal.name} still needs ${money(goal.left)} by ${goal.dateLabel}`).join("; ") + "." });
  }

  const worst = checks.some((check) => check.status === "no") ? "no" : checks.some((check) => check.status === "tight") ? "tight" : "ok";
  const headline = worst === "ok" ? "Yes, you can afford it." : worst === "tight" ? "It fits, but it is tight." : "Not right now.";
  // The most that could be spent today without breaking the cash floor or the chosen line.
  const lowestBalance = days.length ? days.reduce((low, day) => Math.min(low, day.balance), Infinity) : Infinity;
  const caps = [Number.isFinite(lowestBalance) ? lowestBalance - floor : Infinity, line ? Number(line.planned || 0) - Number(line.spent || 0) : Infinity].filter(Number.isFinite);
  const most = caps.length ? Math.max(0, Math.round(Math.min(...caps) * 100) / 100) : null;
  return { verdict: worst, headline, checks, safeDate: safe, mostToday: most };
}

// "Safe to spend today": how much could leave checking today and still keep every day of the outlook at or above the floor. It is the gap between the
// lowest balance coming up and the floor, and it says what that low point is: the day, the balance and the biggest bill or card payment landing on it
// (or just before it). days: [{ date, balance, events: [{ label, amount }] }] from the cash outlook.
function safeToSpend({ days = [], floor = 0 }) {
  if (!days.length) return null;
  const low = days.reduce((best, day) => (day.balance < best.balance ? day : best), days[0]);
  const gap = Math.round((low.balance - floor) * 100) / 100;
  const lowIndex = days.indexOf(low);
  const lastOut = days.slice(Math.max(1, lowIndex - 3), lowIndex + 1).flatMap((day) => day.events || []).filter((event) => event.amount < 0).sort((a, b) => a.amount - b.amount)[0] || null;
  return {
    amount: Math.max(0, gap), short: gap < 0 ? Math.round(-gap * 100) / 100 : 0,
    lowDate: low.date, lowBalance: Math.round(low.balance * 100) / 100, floor, today: Math.round(days[0].balance * 100) / 100,
    because: lastOut ? { label: lastOut.label, amount: Math.abs(lastOut.amount) } : null
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { purchaseCheck, buySafeDate, safeToSpend, BUY_GOAL_DAYS };
