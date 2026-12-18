// Restore from a "Download everything" backup: reads the backup's spreadsheets (budget.csv, transactions.csv, shared-expenses.csv) and works out what the household is
// MISSING. It only ever adds: nothing is replaced or deleted, so restoring into a household that already has the data changes nothing. A backup is plain
// spreadsheets (no ids, tags or accounts), so what comes back is what the spreadsheets hold: dates, payees, amounts, categories, notes. Pure functions.

const restoreShared = typeof module !== "undefined" && module.exports ? require("./shared-logic") : null;

const restoreRows = (text) => {
  const parse = restoreShared ? restoreShared.parseDelimitedText : parseDelimitedText;
  return parse(String(text || "").replace(/^\uFEFF/, "")).filter((row) => row.some((cell) => String(cell || "").trim() !== ""));
};
const restoreKey = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const restoreMoney = (value) => Math.round((Number(String(value || "").replace(/[$,\s]/g, "")) || 0) * 100) / 100;
const restoreDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim()) ? String(value).trim() : "");

// files: { "budget.csv": text, "transactions.csv": text, "shared-expenses.csv": text } (any may be missing). Returns what would be added, and counts.
function backupRestorePlan(state, files = {}) {
  const have = { lines: new Map(), categories: new Set() };
  (state.budget?.categories || []).forEach((category) => {
    have.categories.add(restoreKey(category.name));
    (category.lines || []).forEach((line) => have.lines.set(`${restoreKey(category.name)}/${restoreKey(line.name)}`, true));
  });
  const budgetLines = [];
  const wanted = new Set();
  restoreRows(files["budget.csv"]).slice(1).forEach(([category, line, planned, dueDay]) => {
    const key = `${restoreKey(category)}/${restoreKey(line)}`;
    if (!String(category || "").trim() || !String(line || "").trim() || have.lines.has(key) || wanted.has(key)) return;
    wanted.add(key);
    budgetLines.push({ category: String(category).trim(), line: String(line).trim(), planned: restoreMoney(planned), dueDay: Number(dueDay) > 0 ? Number(dueDay) : "" });
  });
  const known = new Set([...have.lines.keys(), ...wanted]);
  const seen = new Map();
  (state.transactions || []).forEach((row) => { const key = `${row.date}|${restoreKey(row.payee)}|${restoreMoney(row.amount).toFixed(2)}`; seen.set(key, (seen.get(key) || 0) + 1); });
  const transactions = [];
  restoreRows(files["transactions.csv"]).slice(1).forEach(([date, payee, amount, lineName, memo]) => {
    const day = restoreDate(date);
    if (!day || !String(payee || "").trim()) return;
    const key = `${day}|${restoreKey(payee)}|${restoreMoney(amount).toFixed(2)}`;
    if (seen.get(key) > 0) { seen.set(key, seen.get(key) - 1); return; } // already in the household (the same row counted once per copy)
    const [category, line] = String(lineName || "").split(" / ");
    const place = line !== undefined && known.has(`${restoreKey(category)}/${restoreKey(line)}`) ? { category: category.trim(), line: line.trim() } : null;
    transactions.push({ date: day, payee: String(payee).trim(), amount: restoreMoney(amount), place, memo: String(memo || "") });
  });
  const ious = [];
  const iouSeen = new Map();
  (state.ious || []).forEach((iou) => { const key = `${iou.date}|${restoreKey(iou.person)}|${iou.direction}|${restoreMoney(iou.amount).toFixed(2)}|${restoreKey(iou.reason)}`; iouSeen.set(key, (iouSeen.get(key) || 0) + 1); });
  restoreRows(files["shared-expenses.csv"]).slice(1).forEach(([date, person, direction, amount, reason, settled]) => {
    const day = restoreDate(date);
    if (!day || !String(person || "").trim()) return;
    const kind = /they owe/i.test(String(direction)) ? "owed_to_me" : "i_owe";
    const key = `${day}|${restoreKey(person)}|${kind}|${restoreMoney(amount).toFixed(2)}|${restoreKey(reason)}`;
    if (iouSeen.get(key) > 0) { iouSeen.set(key, iouSeen.get(key) - 1); return; }
    ious.push({ date: day, person: String(person).trim(), direction: kind, amount: restoreMoney(amount), reason: String(reason || ""), settled: /^(yes|true|settled)$/i.test(String(settled || "").trim()) });
  });
  const unplaced = transactions.filter((row) => !row.place).length;
  return { budgetLines, transactions, ious, unplaced, total: budgetLines.length + transactions.length + ious.length };
}

// Adds the plan to the state (mutates it). Returns what it added. createId(seed) makes the ids.
function applyBackupRestore(state, plan, createId) {
  const colors = ["#2563eb", "#6f8e1e", "#d7961f", "#c64f4f", "#0f766e", "#7c3aed"];
  plan.budgetLines.forEach(({ category, line, planned, dueDay }) => {
    let target = state.budget.categories.find((item) => restoreKey(item.name) === restoreKey(category));
    if (!target) { target = { name: category, color: colors[state.budget.categories.length % colors.length], lines: [] }; state.budget.categories.push(target); }
    target.lines.push({ id: createId(line), name: line, planned, dueDay });
  });
  const lineIdOf = ({ category, line }) => {
    const owner = state.budget.categories.find((item) => restoreKey(item.name) === restoreKey(category));
    return (owner?.lines || []).find((item) => restoreKey(item.name) === restoreKey(line))?.id || "";
  };
  plan.transactions.forEach((row) => {
    const lineId = row.place ? lineIdOf(row.place) : "";
    state.transactions.push({ date: row.date, payee: row.payee, amount: row.amount, lineId, memo: row.memo || (lineId ? "Restored from a backup" : "Needs a category"), accountId: "", orderNumber: "", tags: [], categoryName: row.place ? row.place.category : "Deleted category", subcategoryName: row.place ? row.place.line : "Deleted subcategory" });
  });
  state.transactions.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  state.ious ||= [];
  plan.ious.forEach((row) => state.ious.push({ id: createId("iou"), person: row.person, amount: row.amount, direction: row.direction, reason: row.reason, date: row.date, settled: row.settled, settledDate: row.settled ? row.date : "" }));
  return { budgetLines: plan.budgetLines.length, transactions: plan.transactions.length, ious: plan.ious.length };
}

if (typeof module !== "undefined" && module.exports) module.exports = { backupRestorePlan, applyBackupRestore };
