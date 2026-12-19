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

// A note's text file as noteToPlainText wrote it: the first plain line is the title, the rest of the plain lines the body, then the checklist ("[ ] item",
// "[x] item", "- item", sub-items indented four spaces).
function parseBackupNote(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const plain = [];
  const checklist = [];
  lines.forEach((line) => {
    const item = /^( {4})?(?:\[( |x)\]|-) (.+)$/.exec(line);
    if (item) checklist.push({ text: item[3].trim(), done: item[2] === "x", sub: Boolean(item[1]), plainStyle: !/^( {4})?\[/.test(line) });
    else plain.push(line);
  });
  while (plain.length && !plain[plain.length - 1].trim()) plain.pop();
  const title = (plain.shift() || "").trim();
  return { title, body: plain.join("\n").trim(), checklist, showChecklist: !checklist.some((item) => item.plainStyle) };
}

// A recipe's text file as recipeToPlainText wrote it.
function parseBackupRecipe(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const recipe = { name: (lines.shift() || "").trim(), calories: 0, protein: 0, ingredients: [], steps: [], tips: [] };
  let part = "";
  lines.forEach((line) => {
    const macros = /^(\d+) cal · (\d+(?:\.\d+)?)g protein$/.exec(line);
    if (macros) { recipe.calories = Number(macros[1]); recipe.protein = Number(macros[2]); return; }
    if (/^(Ingredients|Steps|Tips)$/.test(line)) { part = line.toLowerCase(); return; }
    if (!line.trim()) return;
    if (part === "ingredients") recipe.ingredients.push(line.replace(/^- /, "").trim());
    else if (part === "steps") recipe.steps.push(line.replace(/^\d+\. /, "").trim());
    else if (part === "tips") recipe.tips.push(line.replace(/^- /, "").trim());
  });
  return recipe;
}

// files: { "budget.csv": text, "transactions.csv": text, "shared-expenses.csv": text, "assets-and-debts.csv": text, notes: [text], recipes: [text] } (any may be
// missing). Returns what would be added, and counts.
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
  const noteKey = (note) => `${restoreKey(note.title)}|${restoreKey(note.body).slice(0, 40)}`;
  const haveNotes = new Set(((state.notes && state.notes.entries) || []).map(noteKey));
  const notes = (files.notes || []).map(parseBackupNote).filter((note) => (note.title || note.body || note.checklist.length) && !haveNotes.has(noteKey(note)) && haveNotes.add(noteKey(note)));
  const haveRecipes = new Set(((state.meals && state.meals.recipes) || []).map((recipe) => restoreKey(recipe.name)));
  const recipes = (files.recipes || []).map(parseBackupRecipe).filter((recipe) => recipe.name && !haveRecipes.has(restoreKey(recipe.name)) && haveRecipes.add(restoreKey(recipe.name)));
  const worth = (state.goals && state.goals.netWorth) || {};
  const haveAssets = new Set([...(worth.assets || []).map((item) => `asset|${restoreKey(item.name)}`), ...(worth.liabilities || []).map((item) => `debt|${restoreKey(item.name)}`)]);
  const assets = [];
  restoreRows(files["assets-and-debts.csv"]).slice(1).forEach(([kind, name, value]) => {
    const type = /^debt$/i.test(String(kind).trim()) ? "debt" : /^asset$/i.test(String(kind).trim()) ? "asset" : "";
    if (!type || !String(name || "").trim() || haveAssets.has(`${type}|${restoreKey(name)}`)) return;
    haveAssets.add(`${type}|${restoreKey(name)}`);
    assets.push({ kind: type, name: String(name).trim(), value: restoreMoney(value) });
  });
  return { budgetLines, transactions, ious, notes, recipes, assets, unplaced, total: budgetLines.length + transactions.length + ious.length + notes.length + recipes.length + assets.length };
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
  const now = new Date().toISOString();
  if (plan.notes && plan.notes.length) {
    state.notes ||= { entries: [] };
    state.notes.entries ||= [];
    plan.notes.forEach((note) => {
      const checklist = [];
      let parent = "";
      note.checklist.forEach((item) => {
        const id = createId("check");
        checklist.push({ id, text: item.text, done: item.done, ...(item.sub && parent ? { parentId: parent } : {}) });
        if (!item.sub) parent = id;
      });
      state.notes.entries.push({ id: createId("note"), title: note.title, body: note.body, checklist, showChecklist: note.showChecklist, labels: [], pinned: false, archived: false, trashed: false, color: "#ffffff", createdAt: now });
    });
  }
  if (plan.recipes && plan.recipes.length) {
    state.meals ||= { recipes: [] };
    state.meals.recipes ||= [];
    plan.recipes.forEach((recipe) => state.meals.recipes.push({ id: createId("recipe"), name: recipe.name, ingredients: recipe.ingredients, calories: recipe.calories, protein: recipe.protein, steps: recipe.steps, tips: recipe.tips.map((text) => ({ id: createId("tip"), text })) }));
  }
  if (plan.assets && plan.assets.length) {
    state.goals ||= {};
    state.goals.netWorth ||= { assets: [], liabilities: [] };
    state.goals.netWorth.assets ||= [];
    state.goals.netWorth.liabilities ||= [];
    plan.assets.forEach((item) => (item.kind === "debt" ? state.goals.netWorth.liabilities : state.goals.netWorth.assets).push({ id: createId(item.name), name: item.name, value: item.value, ...(item.kind === "asset" ? { assetClass: "other" } : {}) }));
  }
  return { budgetLines: plan.budgetLines.length, transactions: plan.transactions.length, ious: plan.ious.length, notes: (plan.notes || []).length, recipes: (plan.recipes || []).length, assets: (plan.assets || []).length };
}

if (typeof module !== "undefined" && module.exports) module.exports = { backupRestorePlan, applyBackupRestore, parseBackupNote, parseBackupRecipe };
