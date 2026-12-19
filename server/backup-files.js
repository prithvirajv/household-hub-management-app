// The household's backup as files, made on the server for the monthly backup email. It writes the same files as the page's "Download everything" (app.js
// backupZipFiles), so the same "Add what is missing from a backup zip" restore reads it back (test/backup-email.test.js proves the round trip). The journal is
// not included: it is private to one person and is never read by the server's emails.

// The same quoting as the page's csvCell (lib/shared-logic.js): a cell with a comma, quote or line break is quoted.
const csvCell = (value) => { const text = String(value ?? ""); return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };

const csvFromRows = (rows) => `\uFEFF${rows.map((row) => row.map((cell) => csvCell(cell)).join(",")).join("\r\n")}\r\n`;
const safeName = (value, fallback) => String(value || fallback).replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 60) || fallback;

function noteToPlainText(note) {
  const lines = [];
  if (note.title) lines.push(note.title);
  if (note.body) lines.push(note.body);
  const byId = new Map((note.checklist || []).map((item) => [item.id, item]));
  (note.checklist || []).filter((item) => String(item.text || "").trim()).forEach((item) => {
    const indent = item.parentId && byId.has(item.parentId) ? "    " : "";
    lines.push(note.showChecklist === false ? `${indent}- ${item.text}` : `${indent}${item.done ? "[x]" : "[ ]"} ${item.text}`);
  });
  return lines.join("\n");
}

function recipeToPlainText(recipe) {
  const lines = [recipe.name, ""];
  if (recipe.calories || recipe.protein) lines.push(`${recipe.calories} cal · ${recipe.protein}g protein`, "");
  lines.push("Ingredients", ...(recipe.ingredients || []).map((item) => `- ${item}`));
  if ((recipe.steps || []).length) lines.push("", "Steps", ...recipe.steps.map((step, index) => `${index + 1}. ${step}`));
  const tips = (recipe.tips || []).map((tip) => tip.text).filter(Boolean);
  if (tips.length) lines.push("", "Tips", ...tips.map((tip) => `- ${tip}`));
  return lines.join("\n");
}

// [{ name, text }] for one household's state; `today` is the day the backup is made (YYYY-MM-DD).
function backupFilesFromState(state, today) {
  const files = [];
  const lineNames = new Map();
  const budgetRows = [["Category", "Line", "Planned", "Due day"]];
  ((state.budget && state.budget.categories) || []).forEach((category) => (category.lines || []).forEach((line) => {
    lineNames.set(line.id, `${category.name} / ${line.name}`);
    budgetRows.push([category.name, line.name, Number(line.planned || 0), line.dueDay || ""]);
  }));
  files.push({ name: "budget.csv", text: csvFromRows(budgetRows) });
  const txRows = [["Date", "Payee", "Amount", "Budget line", "Memo"]];
  [...(state.transactions || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((transaction) => {
    txRows.push([transaction.date, transaction.payee || "", Number(transaction.amount || 0), lineNames.get(transaction.lineId) || (transaction.splits && transaction.splits.length ? "Split" : ""), transaction.memo || transaction.note || ""]);
  });
  files.push({ name: "transactions.csv", text: csvFromRows(txRows) });
  const ious = [["Date", "Person", "Direction", "Amount", "Reason", "Settled"]];
  [...(state.ious || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((iou) => ious.push([iou.date, iou.person, iou.direction === "owed_to_me" ? "They owe me" : "I owe them", iou.amount, iou.reason || "", iou.settled ? "yes" : "no"]));
  files.push({ name: "shared-expenses.csv", text: csvFromRows(ious) });
  const worth = state.goals && state.goals.netWorth;
  if (worth) {
    const rows = [["Kind", "Name", "Value"]];
    (worth.assets || []).forEach((asset) => rows.push(["Asset", asset.name, Number(asset.value || 0)]));
    (worth.liabilities || []).forEach((debt) => rows.push(["Debt", debt.name, Number(debt.balance != null ? debt.balance : debt.value || 0)]));
    files.push({ name: "assets-and-debts.csv", text: csvFromRows(rows) });
  }
  ((state.notes && state.notes.entries) || []).filter((note) => !note.trashed).forEach((note, index) => files.push({ name: `notes/${String(index + 1).padStart(2, "0")}-${safeName(note.title, "Note")}.txt`, text: noteToPlainText(note) }));
  ((state.meals && state.meals.recipes) || []).forEach((recipe, index) => files.push({ name: `recipes/${String(index + 1).padStart(2, "0")}-${safeName(recipe.name, "Recipe")}.txt`, text: recipeToPlainText(recipe) }));
  files.push({ name: "README.txt", text: `FamilyLoop backup, ${today}\n\nbudget.csv, transactions.csv, shared-expenses.csv and assets-and-debts.csv open in any spreadsheet.\nnotes/ and recipes/ hold one text file each. Your journal is not included in an emailed backup.\n\nTo put this back: Profile > Your data > "Add what is missing from a backup zip". It only adds what is not already there and never deletes anything.\n` });
  return files;
}

// The month ("YYYY-MM") that `now` falls in, in the household's time zone: a monthly backup is sent once per such month.
function currentMonthKey(now = new Date(), timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { monthKey: `${get("year")}-${get("month")}`, today: `${get("year")}-${get("month")}-${get("day")}` };
}

module.exports = { backupFilesFromState, currentMonthKey, noteToPlainText, recipeToPlainText };
