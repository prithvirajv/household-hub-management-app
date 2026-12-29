// Tax-time sheet: the year's transactions that carry a tag (charity, medical, work and so on), grouped by tag with totals, ready to hand to an accountant
// or paste into tax software. It uses the tags already on transactions, so there is nothing new to set up. Pure functions.

const taxShared = typeof module !== "undefined" && module.exports ? require("./shared-logic") : null;
const TAX_HEADER = ["Tag", "Date", "Payee", "Budget line", "Amount", "Note"];

function taxTagOf(tag) {
  return String(tag || "").trim().replace(/^#/, "").toLowerCase();
}

const taxRound = (value) => Math.round((Number(value) || 0) * 100) / 100;

// Every tag used on a transaction dated in `year`: how many, and the total (a refund, which is a negative amount, takes from it).
function taxTagSummary(transactions, year) {
  const found = new Map();
  (transactions || []).forEach((row) => {
    if (!row || !String(row.date || "").startsWith(`${year}-`)) return;
    const seen = new Set();
    (row.tags || []).map(taxTagOf).filter(Boolean).forEach((tag) => {
      if (seen.has(tag)) return; // the same tag twice on one row counts once
      seen.add(tag);
      const entry = found.get(tag) || { tag, count: 0, total: 0 };
      entry.count += 1;
      entry.total += Number(row.amount) || 0;
      found.set(tag, entry);
    });
  });
  return [...found.values()].map((entry) => ({ ...entry, total: taxRound(entry.total) })).sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
}

// This year's tags with last year's figure beside each: [{ tag, count, total, prevTotal, prevCount, change }] where change is the percent difference from last year
// (null when there was nothing last year to compare with).
function taxTagComparison(transactions, year) {
  const previous = new Map(taxTagSummary(transactions, Number(year) - 1).map((entry) => [entry.tag, entry]));
  return taxTagSummary(transactions, year).map((entry) => {
    const last = previous.get(entry.tag);
    return { ...entry, prevTotal: last ? last.total : 0, prevCount: last ? last.count : 0, change: last && last.total > 0 ? Math.round(((entry.total - last.total) / last.total) * 100) : null };
  });
}

// "Ready for your preparer?": what usually goes wrong at tax time, for one year. Pure; each item has the charges to look at ({ index, date, payee, amount, tag }).
//   noReceipt     tagged charges of $75 or more with no receipt attached
//   charityProof  a charity payee that got $250 or more in the year (one gift or in total): the IRS wants a written acknowledgement
//   oneOff        a tag used on a single charge (a typo such as "medicl" looks exactly like this)
//   untagged      charges that look tax-related (the "Looks tax-related" suggestions) but carry no tag
//   unconfirmed   tags FamilyLoop added by itself that nobody has said "looks right" to
function taxReadiness(transactions, year, { dismissed = [], receiptMin = 75, charityMin = 250 } = {}) {
  const inYear = [];
  (transactions || []).forEach((row, index) => { if (row && String(row.date || "").startsWith(year + "-") && Number(row.amount) > 0) inYear.push({ row, index }); });
  const entry = ({ row, index }, tag) => ({ index, date: row.date, payee: row.payee || "", amount: Number(row.amount) || 0, tag });
  const tagged = inYear.filter(({ row }) => (row.tags || []).map(taxTagOf).some(Boolean));
  const items = [];
  const s = (n) => (n === 1 ? "" : "s");
  const noReceipt = tagged.filter(({ row }) => Number(row.amount) >= receiptMin && !(row.receiptIds || []).length).map((item) => entry(item, (item.row.tags || []).map(taxTagOf).find(Boolean)));
  if (noReceipt.length) items.push({ key: "noReceipt", count: noReceipt.length, label: noReceipt.length + " tagged charge" + s(noReceipt.length) + " of $" + receiptMin + "+ with no receipt attached", rows: noReceipt.sort((a, b) => b.amount - a.amount).slice(0, 5) });
  const gifts = new Map();
  inYear.filter(({ row }) => (row.tags || []).map(taxTagOf).includes("charity")).forEach((item) => {
    const key = (taxShared || { payeeLearnKey }).payeeLearnKey(item.row.payee) || String(item.row.payee || "").trim().toLowerCase();
    const group = gifts.get(key) || { total: 0, rows: [] };
    group.total += Number(item.row.amount) || 0;
    group.rows.push(item);
    gifts.set(key, group);
  });
  const proof = [...gifts.values()].filter((group) => group.total >= charityMin || group.rows.some(({ row }) => Number(row.amount) >= charityMin));
  if (proof.length) items.push({ key: "charityProof", count: proof.length, label: proof.length + " charity payee" + s(proof.length) + " over $" + charityMin + " for the year: ask for a written acknowledgement", rows: proof.sort((a, b) => b.total - a.total).slice(0, 5).map((group) => ({ ...entry(group.rows[0], "charity"), amount: Math.round(group.total * 100) / 100 })) });
  const counts = new Map();
  tagged.forEach((item) => new Set((item.row.tags || []).map(taxTagOf).filter(Boolean)).forEach((tag) => { const list = counts.get(tag) || []; list.push(item); counts.set(tag, list); }));
  const oneOff = [...counts.entries()].filter(([tag, list]) => list.length === 1 && !TAX_TAG_WORDS.includes(tag)).map(([tag, list]) => entry(list[0], tag));
  if (oneOff.length) items.push({ key: "oneOff", count: oneOff.length, label: oneOff.length + (oneOff.length === 1 ? " tag is" : " tags are") + " used on a single charge (a typo, or worth merging)", rows: oneOff.slice(0, 5) });
  const untagged = taxTagSuggestions(transactions, year, dismissed);
  if (untagged.length) items.push({ key: "untagged", count: untagged.length, label: untagged.length + " payee" + s(untagged.length) + " look tax-related but are not tagged", rows: untagged.slice(0, 5).map((group) => ({ index: group.indexes[0], date: "", payee: group.payee, amount: group.total, tag: group.tag })) });
  const unconfirmed = inYear.filter(({ row }) => row.autoTax && !row.autoTax.confirmed && (row.autoTax.tags || []).length);
  if (unconfirmed.length) items.push({ key: "unconfirmed", count: unconfirmed.length, label: unconfirmed.length + " charge" + s(unconfirmed.length) + " FamilyLoop tagged by itself that you have not checked", rows: unconfirmed.slice(0, 5).map((item) => entry(item, (item.row.autoTax.tags || [])[0])) });
  return { ready: tagged.length > 0 && !items.length, tagged: tagged.length, items };
}

// Merges one tag into another on every transaction that has it ("health" into "medical"): the tag is replaced, a charge that already has both keeps one.
// Mutates the transactions; returns [{ index, tags, autoTags }] with each changed charge as it was, so the caller can offer Undo.
// Undo of a tag merge for one row: the old tag comes back, and tags added since stay.
function taxUnmergeTags(current, original, from, to) {
  const a = taxTagOf(from);
  const b = taxTagOf(to);
  const hadTarget = original.some((tag) => taxTagOf(tag) === b);
  const tags = (current || []).filter((tag) => hadTarget || taxTagOf(tag) !== b);
  original.filter((tag) => taxTagOf(tag) === a).forEach((tag) => { if (!tags.some((item) => taxTagOf(item) === a)) tags.push(tag); });
  return tags;
}

function taxMergeTags(transactions, from, to) {
  const a = taxTagOf(from);
  const b = taxTagOf(to);
  if (!a || !b || a === b) return [];
  const changed = [];
  (transactions || []).forEach((row, index) => {
    if (!row || !Array.isArray(row.tags) || !row.tags.map(taxTagOf).includes(a)) return;
    changed.push({ index, tags: [...row.tags], autoTags: row.autoTax ? [...(row.autoTax.tags || [])] : null });
    const seen = new Set();
    row.tags = row.tags.map((tag) => (taxTagOf(tag) === a ? b : tag)).filter((tag) => { const key = taxTagOf(tag); if (seen.has(key)) return false; seen.add(key); return true; });
    if (row.autoTax) row.autoTax.tags = [...new Set((row.autoTax.tags || []).map((tag) => (taxTagOf(tag) === a ? b : tag)))];
  });
  return changed;
}

// CSV rows: a header, then for each chosen tag its transactions oldest first and a subtotal line. `tags` limits it (none given means every tag).
// A transaction with two chosen tags appears under each, so the sheet's grand total is a sum of the subtotals, not of the transactions.
function taxSheetRows(transactions, year, { tags = [], lineName = () => "" } = {}) {
  const chosen = new Set((tags || []).map(taxTagOf).filter(Boolean));
  const summary = taxTagSummary(transactions, year).filter((entry) => !chosen.size || chosen.has(entry.tag));
  const rows = [TAX_HEADER];
  summary.forEach((entry) => {
    (transactions || []).filter((row) => row && String(row.date || "").startsWith(`${year}-`) && (row.tags || []).map(taxTagOf).includes(entry.tag))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .forEach((row) => rows.push([entry.tag, row.date, row.payee || "", lineName(row.lineId) || "", taxRound(row.amount).toFixed(2), row.memo || row.note || ""]));
    rows.push([`${entry.tag} total`, "", `${entry.count} transaction${entry.count === 1 ? "" : "s"}`, "", entry.total.toFixed(2), ""]);
  });
  return rows;
}

// Tags a person uses for tax time. A payee already tagged with one of these elsewhere is suggested for the same tag on its untagged charges.
const TAX_TAG_WORDS = ["charity", "donation", "donations", "medical", "health", "dental", "work", "business", "education", "tuition", "childcare", "tax", "deductible", "office"];
// Payees that very likely belong to a tag even before anything is tagged.
const TAX_KEYWORD_RULES = [
  { tag: "medical", test: /\b(pharmacy|chemist|clinic|dental|dentist|hospital|doctor|physio|optometrist|optical|urgent care|medical)\b/i },
  { tag: "charity", test: /\b(red cross|salvation army|unicef|charity|foundation|donation|food ?bank|goodwill|oxfam|world vision|save the children)\b/i }
];

// The tax tags a shop or payee name very likely carries on its own (a pharmacy is medical, the Red Cross is charity): the same keyword rules as the suggestions.
function taxKeywordTags(text) {
  return TAX_KEYWORD_RULES.filter((rule) => rule.test.test(String(text || ""))).map((rule) => rule.tag);
}

// Tags to put on a charge as it reaches the ledger from the bank: the keyword tags (a pharmacy is medical) plus a tag this payee already carries on at
// least two other charges in the ledger (a payee tagged work twice is work again). Spending only. A payee the person said "No" to for a tag (dismissed
// holds "payeekey|tag") is left alone, and a tag the charge already has is not repeated.
function taxAutoTags(transactions, payee, amount, dismissed = [], existing = []) {
  if (!String(payee || "").trim() || !(Number(amount) > 0)) return [];
  const shared = taxShared || { payeeLearnKey };
  const key = shared.payeeLearnKey(payee) || String(payee).trim().toLowerCase();
  const skip = new Set(dismissed || []);
  const have = new Set((existing || []).map(taxTagOf));
  const counts = new Map();
  (transactions || []).forEach((row) => {
    if (!row || !row.payee || !(row.tags || []).length) return;
    if ((shared.payeeLearnKey(row.payee) || String(row.payee).trim().toLowerCase()) !== key) return;
    (row.tags || []).map(taxTagOf).filter((tag) => TAX_TAG_WORDS.includes(tag)).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
  });
  const wanted = new Set(taxKeywordTags(payee));
  counts.forEach((count, tag) => { if (count >= 2) wanted.add(tag); });
  return [...wanted].filter((tag) => !have.has(tag) && !skip.has(`${key}|${tag}`));
}

// Charges that were tagged for the Tax sheet by FamilyLoop itself (autoTax = { tags, at }) and not yet confirmed, newest first, for the Home review card. They stay
// listed for 30 days or until "Looks right" or Undo.
function taxAutoReviewRows(transactions, todayKey, daysBack = 30) {
  const date = new Date(`${todayKey}T12:00:00`);
  date.setDate(date.getDate() - daysBack);
  const from = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return (transactions || []).map((transaction, index) => ({ index, transaction }))
    .filter(({ transaction }) => transaction && transaction.autoTax && !transaction.autoTax.confirmed && (transaction.autoTax.tags || []).length && String(transaction.autoTax.at || transaction.date || "") >= from)
    .sort((a, b) => String(b.transaction.date).localeCompare(String(a.transaction.date)));
}

// Takes the automatic tags off a charge: returns the tags removed (for an Undo) and the "payeekey|tag" keys to remember as a No, so the same payee is not auto-tagged again.
function taxAutoUndo(transaction) {
  const added = (transaction && transaction.autoTax && transaction.autoTax.tags || []).map(taxTagOf);
  const shared = taxShared || { payeeLearnKey };
  const key = shared.payeeLearnKey(transaction.payee) || String(transaction.payee || "").trim().toLowerCase();
  const before = [...(transaction.tags || [])];
  transaction.tags = before.filter((tag) => !added.includes(taxTagOf(tag)));
  delete transaction.autoTax;
  return { removed: before.filter((tag) => added.includes(taxTagOf(tag))), dismissKeys: added.map((tag) => `${key}|${tag}`) };
}

// Untagged spending in `year` that looks like it belongs to a tax tag, grouped by payee and tag so one tap can tag a whole batch. `indexes` are
// positions in the transactions list (the ledger has no ids), so apply them straight away. dismissed holds the keys the person said no to.
function taxTagSuggestions(transactions, year, dismissed = []) {
  const keyOf = (payee) => {
    const shared = taxShared || { payeeLearnKey };
    return shared.payeeLearnKey(payee) || String(payee || "").trim().toLowerCase();
  };
  const skip = new Set(dismissed || []);
  const learned = new Map(); // payee key -> tags it already carries somewhere in the ledger
  (transactions || []).forEach((row) => {
    if (!row || !row.payee) return;
    (row.tags || []).map(taxTagOf).filter((tag) => TAX_TAG_WORDS.includes(tag)).forEach((tag) => {
      const key = keyOf(row.payee);
      if (!learned.has(key)) learned.set(key, new Set());
      learned.get(key).add(tag);
    });
  });
  const groups = new Map();
  (transactions || []).forEach((row, index) => {
    if (!row || !String(row.date || "").startsWith(`${year}-`) || !(Number(row.amount) > 0) || row.notSpending || !row.payee) return;
    const key = keyOf(row.payee);
    const have = new Set((row.tags || []).map(taxTagOf));
    const wanted = new Map();
    (learned.get(key) || []).forEach((tag) => wanted.set(tag, "learned"));
    TAX_KEYWORD_RULES.forEach((rule) => { if (rule.test.test(String(row.payee)) && !wanted.has(rule.tag)) wanted.set(rule.tag, "looks like"); });
    wanted.forEach((why, tag) => {
      if (have.has(tag) || skip.has(`${key}|${tag}`)) return;
      const id = `${key}|${tag}`;
      const group = groups.get(id) || { key: id, tag, payee: String(row.payee), why, count: 0, total: 0, indexes: [] };
      group.count += 1;
      group.total += Number(row.amount);
      group.indexes.push(index);
      groups.set(id, group);
    });
  });
  return [...groups.values()].map((group) => ({ ...group, total: taxRound(group.total) })).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

const taxEscape = (text) => String(text == null ? "" : text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// One printable page per tax year: each tag with its transactions and a total, for handing to a tax preparer. The caller prints it
// (the web page through its print frame, the phone through the system print dialog, which can save a PDF).
function taxSummaryHtml(transactions, year, { tags = [], lineName = () => "", currency = "USD", householdName = "" } = {}) {
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(Number(value) || 0);
  const chosen = new Set((tags || []).map(taxTagOf).filter(Boolean));
  const summary = taxTagSummary(transactions, year).filter((entry) => !chosen.size || chosen.has(entry.tag));
  if (!summary.length) return `<h1>Tax summary ${taxEscape(year)}</h1><p class="meta">No tagged transactions in ${taxEscape(year)}.</p>`;
  const sections = summary.map((entry) => {
    const rows = (transactions || []).filter((row) => row && String(row.date || "").startsWith(`${year}-`) && (row.tags || []).map(taxTagOf).includes(entry.tag))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map((row) => `<tr><td>${taxEscape(row.date)}</td><td>${taxEscape(row.payee || "")}</td><td>${taxEscape(lineName(row.lineId) || "")}</td><td>${money(row.amount)}</td></tr>`).join("");
    return `<h2>${taxEscape(entry.tag)}: ${money(entry.total)} (${entry.count} transaction${entry.count === 1 ? "" : "s"})</h2><table><thead><tr><th>Date</th><th>Payee</th><th>Budget line</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>`;
  }).join("");
  return `<h1>Tax summary ${taxEscape(year)}</h1><p class="meta">${householdName ? `${taxEscape(householdName)} · ` : ""}Tagged transactions by tag. A transaction with two tags is listed under both, so the tag totals should not be added together.</p>${sections}`;
}

if (typeof module !== "undefined" && module.exports) module.exports = { taxTagSummary, taxSheetRows, taxTagOf, taxKeywordTags, taxTagComparison, taxMergeTags, taxUnmergeTags, taxReadiness, taxAutoTags, taxAutoReviewRows, taxAutoUndo, taxTagSuggestions, taxSummaryHtml, TAX_HEADER };
