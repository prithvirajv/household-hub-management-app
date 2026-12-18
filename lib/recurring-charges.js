// Charges that repeat: subscriptions, memberships and regular bills read from the ledger, with price rises. Pure logic, no page.

const repeatingShared = typeof module !== "undefined" && module.exports ? require("./shared-logic") : null;
const REPEATING_CADENCES = [
  { key: "monthly", low: 25, high: 36, needs: 3, perYear: 12 },
  { key: "yearly", low: 350, high: 380, needs: 2, perYear: 1 }
];

// Moving money, not buying something.
const REPEATING_NOT_A_CHARGE = /\b(transfer|credit card|card ?payment|crd ?(e?pay|autopay)|autopay payment|payment thank you)\b/i;

const repeatingMedian = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const repeatingDaysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const repeatingSame = (a, b) => Math.abs(a - b) <= Math.max(0.5, b * 0.02);

// A price rise: the newest amount is higher than a level that had held for at least two charges before it, within the last year.
function repeatingRise(charges, today) {
  const latest = charges[charges.length - 1];
  let index = charges.length - 1;
  while (index > 0 && repeatingSame(charges[index - 1].amount, latest.amount)) index -= 1;
  if (index < 2) return null;
  const before = charges[index - 1].amount;
  if (!repeatingSame(charges[index - 2].amount, before) || !(latest.amount > before)) return null;
  if (repeatingDaysBetween(charges[index].date, today) > 366) return null;
  return { from: before, to: latest.amount, since: charges[index].date };
}

// When a charge that repeats is due again: a month or a year after the last one (the day clamped to the month's length), moved forward to the
// next future date if the last charge was a while ago.
function repeatingNextDate(lastDate, cadenceKey, today) {
  const months = cadenceKey === "yearly" ? 12 : 1;
  const [year, month, day] = lastDate.split("-").map(Number);
  let next = lastDate;
  for (let step = 1; step <= 24; step += 1) {
    const target = new Date(Date.UTC(year, month - 1 + months * step, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    next = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
    if (next > today) return next;
  }
  return next;
}

function repeatingCharges(transactions, today) {
  const shared = repeatingShared || { payeeLearnKey };
  const groups = new Map();
  (transactions || []).forEach((row) => {
    const amount = Number(row.amount);
    if (!(amount > 0) || row.notSpending || !row.date || row.date > today || REPEATING_NOT_A_CHARGE.test(String(row.payee || ""))) return;
    const key = shared.payeeLearnKey(row.payee); // transfers to people and the like have no key, so are never listed
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ date: row.date, amount, payee: String(row.payee) });
  });
  const found = [];
  groups.forEach((rows, key) => {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    // Two charges on one day from one merchant are one visit.
    const charges = rows.reduce((list, row) => {
      const last = list[list.length - 1];
      if (last && last.date === row.date) last.amount += row.amount;
      else list.push({ ...row });
      return list;
    }, []);
    const recent = charges.slice(-7);
    const gaps = recent.slice(1).map((charge, index) => repeatingDaysBetween(recent[index].date, charge.date));
    const cadence = REPEATING_CADENCES.find((item) => charges.length >= item.needs && gaps.length && gaps.filter((gap) => gap >= item.low && gap <= item.high).length / gaps.length >= 0.75);
    if (!cadence) return;
    const latest = charges[charges.length - 1];
    if (repeatingDaysBetween(latest.date, today) > cadence.high * 1.6) return; // it has stopped
    const amounts = recent.map((charge) => charge.amount);
    const middle = repeatingMedian(amounts);
    const varies = amounts.some((amount) => Math.abs(amount - middle) > middle * 0.25);
    const amount = varies ? middle : latest.amount;
    found.push({
      key, payee: latest.payee, cadence: cadence.key, amount, varies, lastDate: latest.date, count: charges.length,
      perYear: amount * cadence.perYear, rise: varies ? null : repeatingRise(charges, today),
      nextDate: repeatingNextDate(latest.date, cadence.key, today)
    });
  });
  return found.sort((a, b) => b.perYear - a.perYear);
}

// Charges in the last `days` days worth a second look, newest first. Two kinds:
//  big: a payee seen at least four times before, and this charge is at least 2.5 times its usual (median) amount, $50 or more above it, and a quarter
//       above anything it ever charged (so a grocer with a wide range does not trip it);
//  new: a monthly charge whose third payment just landed (it only now counts as repeating), so a subscription nobody noticed shows up once.
// `reviewed` holds the ids the person marked "That's fine". [{ id, kind, payee, amount, date, usual, key }].
function oddCharges(transactions, today, reviewed = [], days = 14) {
  const shared = repeatingShared || { payeeLearnKey };
  const since = new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
  const skip = new Set(reviewed || []);
  const groups = new Map();
  (transactions || []).forEach((row) => {
    const amount = Number(row.amount);
    if (!(amount > 0) || row.notSpending || !row.date || row.date > today || REPEATING_NOT_A_CHARGE.test(String(row.payee || ""))) return;
    const key = shared.payeeLearnKey(row.payee);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ date: row.date, amount, payee: String(row.payee) });
  });
  const found = [];
  groups.forEach((rows, key) => {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const charges = rows.reduce((list, row) => {
      const last = list[list.length - 1];
      if (last && last.date === row.date) last.amount += row.amount;
      else list.push({ ...row });
      return list;
    }, []);
    const latest = charges[charges.length - 1];
    if (latest.date < since) return;
    const id = `${key}:${latest.date}`;
    if (skip.has(id)) return;
    const before = charges.slice(0, -1);
    if (before.length >= 4) {
      const usual = repeatingMedian(before.map((charge) => charge.amount));
      const highest = Math.max(...before.map((charge) => charge.amount));
      if (latest.amount >= usual * 2.5 && latest.amount - usual >= 50 && latest.amount > highest * 1.25) {
        found.push({ id, kind: "big", payee: latest.payee, amount: latest.amount, date: latest.date, usual, key });
        return;
      }
    }
    // A price rise: a fixed price that held for two charges, and the charge that just landed is higher. Only when the last three charges are a month (or a
    // year) apart, so a bill that simply varies is never called a rise; a jump to three times the old price is left to the "big" rule above.
    if (before.length >= 2) {
      const [older, prev] = [before[before.length - 2], before[before.length - 1]];
      const gapsOk = (cadence) => [repeatingDaysBetween(older.date, prev.date), repeatingDaysBetween(prev.date, latest.date)].every((gap) => gap >= cadence.low && gap <= cadence.high);
      const regular = REPEATING_CADENCES.some(gapsOk);
      if (regular && repeatingSame(older.amount, prev.amount) && latest.amount > prev.amount && !repeatingSame(latest.amount, prev.amount) && latest.amount <= prev.amount * 3) {
        found.push({ id, kind: "rise", payee: latest.payee, amount: latest.amount, date: latest.date, usual: prev.amount, key });
        return;
      }
    }
    const monthly = REPEATING_CADENCES[0];
    if (charges.length === monthly.needs) {
      const gaps = charges.slice(1).map((charge, index) => repeatingDaysBetween(charges[index].date, charge.date));
      if (gaps.every((gap) => gap >= monthly.low && gap <= monthly.high)) found.push({ id, kind: "new", payee: latest.payee, amount: latest.amount, date: latest.date, usual: charges[0].amount, key });
    }
  });
  return found.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
}

// Monthly charges that repeat in the ledger but whose budget line is not set up as a bill (no due day, no recurring-bill setting), so the cash outlook and
// Safe to spend do not know about them. Each suggestion would set the line's due day to the day of month it usually charges. Lines the person said are
// "not a bill", payees they dismissed and payees they hid from the repeating list are left out; one suggestion per line (the largest charge).
// lines: [{ id, name, planned, dueDay, recurringBill, notABill }]
function billSuggestions(transactions, lines, today, dismissed = [], hidden = []) {
  const shared = repeatingShared || { payeeLearnKey };
  const skip = new Set([...(dismissed || []), ...(hidden || [])]);
  const byLine = new Map();
  (lines || []).forEach((line) => byLine.set(line.id, line));
  const latestLine = new Map(); // payee key -> the line its newest charge is filed under
  [...(transactions || [])].filter((row) => row && row.lineId && row.date && row.date <= today && Number(row.amount) > 0)
    .sort((a, b) => a.date.localeCompare(b.date)).forEach((row) => latestLine.set(shared.payeeLearnKey(row.payee), row.lineId));
  const best = new Map();
  repeatingCharges(transactions, today).filter((item) => item.cadence === "monthly" && !skip.has(item.key)).forEach((item) => {
    const line = byLine.get(latestLine.get(item.key));
    if (!line || line.dueDay || (line.recurringBill && line.recurringBill.enabled) || line.notABill) return;
    const suggestion = { key: item.key, payee: item.payee, amount: item.amount, dueDay: Math.min(28, Math.max(1, Number(item.lastDate.slice(8, 10)) || 1)), lineId: line.id, lineName: line.name, planned: Number(line.planned || 0) };
    const current = best.get(line.id);
    if (!current || suggestion.amount > current.amount) best.set(line.id, suggestion);
  });
  return [...best.values()].sort((a, b) => b.amount - a.amount);
}

// Bills whose plan is lower than what they actually cost: the last three full months each came to clearly more than the line's planned amount.
// Suggests the middle of those three months as the new plan. lines: [{ id, name, planned, dueDay, recurringBill, notABill }]; dismissed holds "lineId:amount".
function driftMonthKeys(today) {
  const [year, month] = String(today).slice(0, 7).split("-").map(Number);
  return [1, 2, 3].map((back) => {
    const index = year * 12 + (month - 1) - back;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
  });
}
function driftLineAmount(row, lineId) {
  if (Array.isArray(row.splits) && row.splits.length) return row.splits.filter((split) => split.lineId === lineId).reduce((sum, split) => sum + (Number(split.amount) || 0), 0);
  return row.lineId === lineId ? Number(row.amount) || 0 : 0;
}
function billDrift(transactions, lines, today, dismissed = []) {
  const months = driftMonthKeys(today);
  const skip = new Set(dismissed || []);
  const found = [];
  (lines || []).forEach((line) => {
    const planned = Number(line.planned) || 0;
    if (!(planned > 0) || line.notABill || !(line.dueDay || (line.recurringBill && line.recurringBill.enabled))) return;
    const totals = months.map((month) => (transactions || []).filter((row) => row && !row.notSpending && String(row.date || "").startsWith(month)).reduce((sum, row) => sum + driftLineAmount(row, line.id), 0));
    if (!totals.every((total) => total >= planned * 1.05 && total >= planned + 2)) return;
    const suggested = Math.round(repeatingMedian(totals));
    if (suggested <= planned || skip.has(`${line.id}:${suggested}`)) return;
    found.push({ lineId: line.id, name: line.name, planned, suggested, months: totals.map((total) => Math.round(total * 100) / 100) });
  });
  return found.sort((a, b) => (b.suggested - b.planned) - (a.suggested - a.planned) || a.name.localeCompare(b.name));
}

// Yearly charges (insurance, domains, memberships) that come round again within `days`, soonest first.
function yearlyAhead(transactions, today, hidden = [], days = 90) {
  const skip = new Set(hidden || []);
  const limit = new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  return repeatingCharges(transactions, today).filter((item) => item.cadence === "yearly" && !skip.has(item.key) && item.nextDate && item.nextDate >= today && item.nextDate <= limit)
    .map((item) => ({ key: item.key, payee: item.payee, amount: item.amount, nextDate: item.nextDate, daysAway: repeatingDaysBetween(today, item.nextDate) }))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate) || b.amount - a.amount);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { repeatingCharges, repeatingRise, repeatingNextDate, oddCharges, billSuggestions, billDrift, yearlyAhead };
}
