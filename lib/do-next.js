// Home's "Do next" list and the "Check the AI's work" review. Pure functions: app.js gathers what is true today and this decides what comes first.
//
// Nothing here calls an AI. The ranking is fixed rules (a money problem ahead of a chore), so it is instant and costs nothing.

// Bank rows the AI put in a category on its own, and rows it could not place, for the person to confirm or fix.
// A pick stays on the list for 30 days, until "Looks right" is pressed, or until the category is changed by hand (a changed category is a decision).
const AI_REVIEW_DAYS = 30;

function aiReviewRows(transactions, todayKey, daysBack = AI_REVIEW_DAYS) {
  const from = (() => {
    const date = new Date(`${todayKey}T12:00:00`);
    date.setDate(date.getDate() - daysBack);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  })();
  const uncategorized = [];
  const picks = [];
  (transactions || []).forEach((transaction, index) => {
    if (!transaction) return;
    const fromBank = Boolean(transaction.externalId) || transaction.memo === "Needs a category";
    if (!transaction.lineId && !transaction.notSpending && !(transaction.splits || []).length && fromBank && String(transaction.date || "") >= from) {
      uncategorized.push({ index, transaction });
    } else if (transaction.aiPick && !transaction.aiPick.confirmed && transaction.lineId && transaction.lineId === transaction.aiPick.lineId && String(transaction.aiPick.at || transaction.date || "") >= from) {
      picks.push({ index, transaction });
    }
  });
  const newest = (a, b) => String(b.transaction.date).localeCompare(String(a.transaction.date));
  return { uncategorized: uncategorized.sort(newest), picks: picks.sort(newest) };
}

const doNextPlural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// inputs: { cash: { floor, date } | null, cards: [{ id, name, date, amount }], overdue: [{ view, label }], expiring: [{ name, when }],
//           review: { uncategorized, picks }, goals: [{ name, left, date }] }
// Each entry: { key, icon, title, detail, action: { view } | { dismiss } | { scroll } }. Most urgent first; at most `limit`.
function doNextList(inputs, limit = 3) {
  const items = [];
  const { cash, cards = [], overdue = [], expiring = [], review = null, goals = [], incomeChecks = 0, money = (value) => String(value) } = inputs || {};
  if (incomeChecks) items.push({ score: 80, key: "income", icon: "💵", title: `${doNextPlural(incomeChecks, "deposit")} to verify as income`, detail: "Skipped or deleted, and they look like pay.", action: { view: "paychecks", label: "Open Income" } });
  if (cash) items.push({ score: 100, key: "cash", icon: "⚠️", title: `Checking may drop below ${money(cash.floor)}`, detail: `On ${cash.dateLabel}. See what is coming and move money in time.`, action: { view: "bills", label: "See what is coming" } });
  cards.forEach((card) => items.push({ score: 90 - Math.min(20, Math.max(0, card.daysAway || 0)), key: `card:${card.id}`, icon: "💳", title: `Pay ${card.name}`, detail: `${money(card.amount)} due ${card.dateLabel}`, action: { dismiss: card.id, label: "I paid it" } }));
  const calendar = overdue.find((part) => part.view === "calendar");
  const bills = overdue.find((part) => part.view === "bills");
  if (bills) items.push({ score: 85, key: "bills", icon: "🧾", title: `${doNextPlural(bills.count, "bill")} past due`, detail: "Mark each one paid or move its due day.", action: { view: "bills", label: "Open Bills" } });
  if (expiring.length) {
    const first = expiring[0];
    items.push({ score: first.expired ? 75 : 60, key: "expiring", icon: "🪪", title: expiring.length === 1 ? `${first.name} ${first.when}` : `${doNextPlural(expiring.length, "document")} expiring`, detail: expiring.length === 1 ? "Renew it before it lapses." : `${first.name} ${first.when}, and ${expiring.length - 1} more.`, action: { view: "documents", label: "Open Documents" } });
  }
  if (calendar) items.push({ score: 70, key: "calendar", icon: "📅", title: `${doNextPlural(calendar.count, "item")} overdue in Calendar`, detail: "Chores, reminders and birthdays to mark done.", action: { view: "calendar", label: "Open Calendar" } });
  if (review) {
    const waiting = review.uncategorized || 0;
    const picks = review.picks || 0;
    if (waiting) items.push({ score: 55, key: "review", icon: "🏷️", title: `${doNextPlural(waiting, "bank transaction")} need${waiting === 1 ? "s" : ""} a category`, detail: "The AI could not tell. Pick one and it learns the payee.", action: { scroll: "homeAiReview", label: "Pick categories" } });
    else if (picks >= 3) items.push({ score: 35, key: "review", icon: "✅", title: `Check ${doNextPlural(picks, "AI category pick")}`, detail: "One tap each: Looks right, or change it.", action: { scroll: "homeAiReview", label: "Check them" } });
  }
  const plan = overdue.find((part) => part.view === "plan");
  if (plan) items.push({ score: 45, key: "plan", icon: "📝", title: `${doNextPlural(plan.count, "unfinished task")} from earlier days`, detail: "Move them to today or finish them.", action: { view: "plan", label: "Open Plan" } });
  const goal = goals.filter((item) => item.date && item.daysAway !== undefined && item.daysAway <= 60).sort((a, b) => a.daysAway - b.daysAway)[0];
  if (goal) items.push({ score: 40, key: "goal", icon: "🎯", title: `${goal.name} needs ${money(goal.left)}`, detail: `Target date ${goal.dateLabel}.`, action: { view: "goals", label: "Open Goals" } });
  return items.sort((a, b) => b.score - a.score).slice(0, limit);
}

if (typeof module !== "undefined" && module.exports) module.exports = { AI_REVIEW_DAYS, aiReviewRows, doNextList };
