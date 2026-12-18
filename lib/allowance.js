// Allowance for chores: a chore can carry an amount ("reward") that each assignee earns every time they mark it done. This adds it up per person
// since they were last paid. Pure functions; the page keeps the "paid up to" dates in state.calendar.allowancePaid, keyed by assignee key.

// [{ key, name, earned, count, since, items: [{ title, count, amount }] }], biggest first. `paidThrough[key]` is the day they were last paid:
// completions on that day or earlier are settled, so a chore done after the payout counts toward the next one.
function allowanceOwed(chores, paidThrough, todayKey) {
  const people = new Map();
  (chores || []).forEach((chore) => {
    const reward = Math.max(0, Number(chore.reward) || 0);
    if (!(reward > 0)) return;
    Object.entries(chore.completedBy || {}).forEach(([date, keys]) => {
      if (date > todayKey) return;
      (keys || []).forEach((key) => {
        const assignee = (chore.assignees || []).find((item) => item.key === key);
        if (!assignee) return; // not an assignee any more: nothing is owed
        const paid = (paidThrough || {})[key] || "";
        if (paid && date <= paid) return;
        if (!people.has(key)) people.set(key, { key, name: assignee.name || key, earned: 0, count: 0, since: paid, items: new Map() });
        const person = people.get(key);
        person.earned += reward;
        person.count += 1;
        const item = person.items.get(chore.id) || { title: chore.title, count: 0, amount: 0 };
        item.count += 1;
        item.amount += reward;
        person.items.set(chore.id, item);
      });
    });
  });
  return [...people.values()].map((person) => ({ ...person, earned: Math.round(person.earned * 100) / 100, items: [...person.items.values()].sort((a, b) => b.amount - a.amount) }))
    .sort((a, b) => b.earned - a.earned);
}

// Whether any chore pays anything, so the card is only shown to households that use it.
function allowanceInUse(chores) {
  return (chores || []).some((chore) => Number(chore.reward) > 0);
}

if (typeof module !== "undefined" && module.exports) module.exports = { allowanceOwed, allowanceInUse };
