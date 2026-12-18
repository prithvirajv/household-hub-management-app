// Tax-time sheet: the year's transactions that carry a tag (charity, medical, work and so on), grouped by tag with totals, ready to hand to an accountant
// or paste into tax software. It uses the tags already on transactions, so there is nothing new to set up. Pure functions.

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

if (typeof module !== "undefined" && module.exports) module.exports = { taxTagSummary, taxSheetRows, taxTagOf, TAX_HEADER };
