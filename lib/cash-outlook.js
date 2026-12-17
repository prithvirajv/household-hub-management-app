// "Will checking cover what is coming?": today's bank balance carried forward day by day through paydays, bills and scheduled payments, plus
// the everyday spending seen lately. Pure logic, no page; uses the date rules in shared-logic.

const cashShared = typeof module !== "undefined" && module.exports ? require("./shared-logic") : null;
const CASH_OUTLOOK_DAYS = 45;
const CASH_EVERYDAY_WINDOW = 90;
const CASH_CARD_PAYMENT = /\b(credit card|card ?payment|crd ?(e?pay|autopay)|payment to .*card|autopay payment)\b/i;

const cashAddDays = (dateKey, days) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}-${String(moved.getUTCDate()).padStart(2, "0")}`;
};

// What goes out on an ordinary day from these accounts, over the last 90 days: money out that is not a bill or a scheduled payment (those are
// counted on their own dates). One-off moves (a transfer, or an amount far above the usual) are left out, but card payments stay however large.
// Zero when there is less than a month of it to go on.
function cashEverydaySpending(transactions, accountIds, skipLineIds, today, skipPayees = []) {
  const since = cashAddDays(today, -CASH_EVERYDAY_WINDOW);
  const scheduled = new Set(skipPayees.map((payee) => String(payee || "").trim().toLowerCase()).filter(Boolean));
  const out = (transactions || []).filter((row) => accountIds.includes(row.accountId) && row.date > since && row.date <= today
    && Number(row.amount) > 0 && !row.notSpending && !skipLineIds.includes(row.lineId) && !row.recurringId && !scheduled.has(String(row.payee || "").trim().toLowerCase()));
  if (!out.length) return 0;
  const sorted = out.map((row) => Number(row.amount)).sort((a, b) => a - b);
  const cap = Math.max(2000, sorted[Math.floor(sorted.length / 2)] * 10);
  const rows = out.filter((row) => CASH_CARD_PAYMENT.test(String(row.payee || "")) || (Number(row.amount) <= cap && !/\btransfer\b/i.test(String(row.payee || ""))));
  if (!rows.length) return 0;
  const first = out.reduce((earliest, row) => (row.date < earliest ? row.date : earliest), today);
  const span = Math.round((Date.parse(today) - Date.parse(first)) / 86400000) + 1;
  if (span < 30) return 0;
  return rows.reduce((sum, row) => sum + Number(row.amount), 0) / span;
}

// Every payment and payday from tomorrow to the end of the window.
// bills: [{ id, name, amount, dueDay, paid, left, nextDue }] - a monthly bill has dueDay, paid and what is left to pay this month; a less frequent one has nextDue.
function cashComing({ today, days = CASH_OUTLOOK_DAYS, accountIds, paychecks, bills, scheduled }) {
  const shared = cashShared || { paycheckAllOccurrenceDatesInRange, recurringExpenseOccurrenceDates };
  const first = cashAddDays(today, 1);
  const end = cashAddDays(today, days);
  const events = [];
  (paychecks || []).forEach((paycheck) => {
    const account = paycheck.depositAccountId || paycheck.autoDetected?.accountId;
    if (account && !accountIds.includes(account)) return;
    shared.paycheckAllOccurrenceDatesInRange(paycheck, first, end).forEach((date) => events.push({ date, label: paycheck.name || "Pay", amount: Number(paycheck.amount) || 0, kind: "pay" }));
  });
  (bills || []).forEach((bill) => {
    if (!(bill.amount > 0)) return;
    if (bill.nextDue !== undefined) {
      if (bill.nextDue >= first && bill.nextDue <= end) events.push({ date: bill.nextDue, label: bill.name, amount: -bill.amount, kind: "bill" });
      return;
    }
    let [year, month] = today.split("-").map(Number);
    for (let step = 0; ; step += 1) {
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const due = `${year}-${String(month).padStart(2, "0")}-${String(Math.min(bill.dueDay, lastDay)).padStart(2, "0")}`;
      if (due > end) break;
      if (step === 0) {
        // This month: a bill already paid is gone; one past its date and still unpaid has to be paid soon.
        if (!bill.paid) events.push({ date: due < first ? first : due, label: bill.name, amount: -(bill.left ?? bill.amount), kind: "bill", late: due <= today });
      } else events.push({ date: due, label: bill.name, amount: -bill.amount, kind: "bill" });
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
  });
  const billLines = (bills || []).map((bill) => bill.id);
  (scheduled || []).forEach((item) => {
    if (billLines.includes(item.lineId) || (item.accountId && !accountIds.includes(item.accountId))) return;
    shared.recurringExpenseOccurrenceDates(item, end).filter((date) => date >= first).forEach((date) => events.push({ date, label: item.payee || "Scheduled payment", amount: -(Number(item.amount) || 0), kind: "scheduled" }));
  });
  return events.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

// The next dates, from today on, that fall on `dueDay` of a month (the last day where a month is shorter).
function cardDueDates(dueDay, today, end) {
  let [year, month] = today.split("-").map(Number);
  const dates = [];
  for (;;) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const due = `${year}-${String(month).padStart(2, "0")}-${String(Math.min(dueDay, lastDay)).padStart(2, "0")}`;
    if (due > end) return dates;
    if (due >= today) dates.push(due);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
}

// What one card will take from checking. The next due date takes the statement amount typed for it (or everything owed now); a payment made in
// the 25 days before counts against it. Later dates take what is left owing, or what is usually charged in a month.
// card: { dueDay, owed, statement: { amount, dueDate } | null, monthlySpend, payments: [{ date, amount }] }
function cardPayments(card, today, days = CASH_OUTLOOK_DAYS) {
  const dates = cardDueDates(card.dueDay, today, cashAddDays(today, days));
  const nextDue = cardDueDates(card.dueDay, today, cashAddDays(today, 62))[0];
  const since = cashAddDays(nextDue, -25);
  const paid = (card.payments || []).filter((item) => item.date > since && item.date <= today).reduce((sum, item) => sum + item.amount, 0);
  const owed = Math.max(0, Number(card.owed) || 0);
  const typed = card.statement && card.statement.dueDate === nextDue ? Math.max(0, Number(card.statement.amount) || 0) : null;
  const first = typed !== null ? Math.max(0, typed - paid) : paid > 0 ? 0 : owed;
  const monthly = Math.max(0, Number(card.monthlySpend) || 0);
  const payments = dates.map((date, index) => ({ date, amount: date === nextDue ? first : index <= 1 ? Math.max(owed - first, monthly) : monthly }));
  return { nextDue, next: first, typed, paid, payments };
}

// The balance at the end of each day, the lowest it gets and the first day it is under `floor`.
function cashOutlook({ today, days = CASH_OUTLOOK_DAYS, startBalance, events, everydayPerDay = 0, floor = 0 }) {
  let balance = Number(startBalance) || 0;
  const list = [{ date: today, balance, events: [] }];
  for (let offset = 1; offset <= days; offset += 1) {
    const date = cashAddDays(today, offset);
    const due = events.filter((event) => event.date === date);
    balance += due.reduce((sum, event) => sum + event.amount, 0) - everydayPerDay;
    list.push({ date, balance, events: due });
  }
  const lowest = list.reduce((low, day) => (day.balance < low.balance ? day : low), list[0]);
  const below = list.find((day) => day.balance < floor);
  return { days: list, lowest, below: below || null, end: list[list.length - 1] };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { cardDueDates, cardPayments, CASH_OUTLOOK_DAYS, CASH_CARD_PAYMENT, cashAddDays, cashEverydaySpending, cashComing, cashOutlook };
}
