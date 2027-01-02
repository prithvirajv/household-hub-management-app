// The read-only report a group's owner can share by link, for partners who have no login: a plain HTML page (no scripts) with the same figures as the
// Partners page. It shows names, amounts and descriptions the owner chose to share, never e-mail addresses, rules or the household behind the group.
const { buildPartnersStatement, partnersContributionPlan, partnersForecast, partnersKindList, PARTNERS_POOL_ID } = require("../lib/partners-logic");

const PERIODS = [["all", "All time"], ["12", "Last 12 months"], ["3", "Last 3 months"], ["month", "This month"]];
const MAX_TRANSACTION_ROWS = 500;

const escapeHtml = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (value) => usd.format(Number(value) || 0);
const signed = (value) => `<span class="${Number(value) < 0 ? "neg" : "pos"}">${Number(value) < 0 ? "-" : ""}${usd.format(Math.abs(Number(value) || 0))}</span>`;
const shortDate = (key) => {
  const [year, month, day] = String(key || "").split("-").map(Number);
  if (!year || !month || !day) return "";
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const monthLabel = (key) => {
  const [year, month] = String(key || "").split("-").map(Number);
  return year && month ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : key;
};

function rangeFor(period, now) {
  const current = now.toISOString().slice(0, 7);
  const back = (count) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - count + 1, 1)).toISOString().slice(0, 7);
  if (period === "month") return { fromMonth: current, toMonth: current };
  if (period === "3") return { fromMonth: back(3), toMonth: current };
  if (period === "12") return { fromMonth: back(12), toMonth: current };
  return {};
}

function renderPartnerReportHtml({ group, period = "all", showTransactions = false, now = new Date(), path = "" }) {
  const setup = group.setup || {};
  const chosen = PERIODS.some(([key]) => key === period) ? period : "all";
  const statement = buildPartnersStatement({ ...setup, accountIds: [PARTNERS_POOL_ID] }, (group.rows || []).map((row) => ({ ...row, accountId: PARTNERS_POOL_ID })), rangeFor(chosen, now));
  const kinds = partnersKindList(setup);
  const kindLabel = (id) => (kinds.find((kind) => kind.id === id) || {}).label || "";
  const propertyName = (id) => ((setup.properties || []).find((item) => item.id === id) || {}).name || "";
  const partnerName = (id) => ((setup.partners || []).find((item) => item.id === id) || {}).name || "";
  const pool = statement.pool;
  const newest = (group.rows || []).reduce((best, row) => (row.date > best ? row.date : best), "");
  const tile = (label, value, note = "") => `<div class="tile"><span>${escapeHtml(label)}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ""}</div>`;
  const propertyRows = statement.properties.map((row) => `<tr><th>${escapeHtml(row.name)}</th><td>${money(row.income)}</td><td>${money(row.loan)}</td><td>${money(row.hoa)}</td><td>${money(row.repair + row.expense)}</td><td>${signed(row.net)}</td></tr>`).join("");
  const partnerRows = statement.partners.map((row) => `<tr><th>${escapeHtml(row.name)}</th><td>${row.effectivePct.toFixed(0)}%</td><td>${money(row.contributed)}</td><td>${money(row.withdrawn)}</td><td>${signed(row.share)}</td><td>${signed(row.balance)}</td><td>${row.toSquare > 0.005 ? `<b>send ${money(row.toSquare)}</b>` : row.toSquare < -0.005 ? `receive ${money(-row.toSquare)}` : "even"}</td><td>${statement.averageShortfall > 0 ? money(row.suggested) : "-"}</td></tr>`).join("");
  const monthRows = statement.months.slice().reverse().map((row) => `<tr><th>${escapeHtml(monthLabel(row.month))}</th><td>${money(row.income)}</td><td>${money(row.expenses)}</td><td>${signed(row.net)}</td><td>${money(row.contributions)}</td><td>${money(row.withdrawals)}</td></tr>`).join("");
  const kindRows = statement.byKind.map((row) => `<tr><th>${escapeHtml(row.label)}</th><td>${row.group === "income" ? "Income" : row.group === "cost" ? "Cost" : row.group === "deposit" ? "Tenant deposit" : "Partner money"}</td><td>${money(row.total)}</td></tr>`).join("");
  const today = now.toISOString().slice(0, 10);
  const daysUntil = (key) => Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  // Deposits still held for tenants: per property, with the lease end (the tenant's name is not shown on a shared report).
  const depositRows = statement.properties.filter((row) => row.id && (row.depositHeld || row.depositIn)).map((row) => {
    const days = row.leaseEnd ? daysUntil(row.leaseEnd) : null;
    const status = row.depositHeld <= 0.005 ? "nothing held" : days === null ? "lease end not set" : days < 0 ? `lease ended ${-days} days ago: return it` : days <= 60 ? `return due in ${days} days` : `lease ends ${shortDate(row.leaseEnd)}`;
    return `<tr><th>${escapeHtml(row.name)}</th><td>${money(row.depositHeld)}</td><td>${escapeHtml(row.leaseEnd ? shortDate(row.leaseEnd) : "")}</td><td class="left">${escapeHtml(status)}</td></tr>`;
  }).join("");
  // The agreed monthly contribution, if the group set one: who has sent it each month (read from all rows, whatever period is shown).
  const plan = partnersContributionPlan({ ...setup, accountIds: [PARTNERS_POOL_ID] }, (group.rows || []).map((row) => ({ ...row, accountId: PARTNERS_POOL_ID })), now.toISOString().slice(0, 7));
  const planCell = (cell) => (cell.state === "paid" ? `<td class="pos">&#10003; ${money(cell.sent)}</td>` : cell.state === "covered" ? `<td class="pos">&#10003; covered by an earlier extra${cell.sent > 0.005 ? ` (${money(cell.sent)})` : ""}</td>` : cell.state === "partial" ? `<td class="warn">${money(cell.sent)} (short ${money(cell.short)})</td>` : cell.state === "pending" ? `<td class="muted">due this month</td>` : `<td class="neg">not sent</td>`);
  const planStatus = (row) => (row.status === "behind" ? `<span class="neg">behind ${money(row.behind)} (${row.monthsBehind} month${row.monthsBehind === 1 ? "" : "s"})</span>` : row.status === "due" ? `${money(row.dueNow)} due this month` : row.ahead > 0.005 ? `paid up, ${money(row.ahead)} ahead` : "paid up");
  const planHtml = plan.enabled ? `<h2>Monthly contribution: ${money(plan.amount)} each since ${escapeHtml(monthLabel(plan.startMonth))}</h2>
<div class="scroll"><table><thead><tr><th></th><th>Sent since then</th><th>Should have sent</th><th class="left">Status</th></tr></thead><tbody>${plan.partners.map((row) => `<tr><th>${escapeHtml(row.name)}</th><td>${money(row.sent)}</td><td>${money(row.expected)}</td><td class="left">${planStatus(row)}</td></tr>`).join("")}</tbody></table></div>
<div class="scroll"><table><thead><tr><th>Month</th>${plan.partners.map((row) => `<th>${escapeHtml(row.name)}</th>`).join("")}</tr></thead><tbody>${plan.months.slice().reverse().slice(0, 36).map((row) => `<tr><th>${escapeHtml(monthLabel(row.month))}</th>${plan.partners.map((partner) => planCell(row.cells[partner.id])).join("")}</tr>`).join("")}</tbody></table></div>
<p class="muted">Counts money received as a partner contribution from that partner. Sending more than ${money(plan.amount)} once covers the next months too, and the current month is not late until it ends.</p>` : "";
  // Is there enough for next month? The same forecast as the Partners page, whatever period is shown.
  const forecast = partnersForecast({ ...setup, accountIds: [PARTNERS_POOL_ID] }, (group.rows || []).map((row) => ({ ...row, accountId: PARTNERS_POOL_ID })), { today, balance: group.poolBalance || null });
  let forecastHtml = "";
  if (forecast.enabled) {
    const name = (month) => monthLabel(month).split(" ")[0];
    const nextName = name(forecast.nextMonth);
    const short = forecast.needed > 0.005;
    const from = forecast.neededBy ? (forecast.neededBy <= today ? "starting today" : `starting ${shortDate(forecast.neededBy)}`) : "";
    const verdict = !forecast.balance
      ? (short ? `${nextName}'s costs are ${money(forecast.needed)} more than the money expected in (the bank balance is not known here).` : `The money expected in ${nextName} is more than its costs (the bank balance is not known here).`)
      : !short ? `Yes, there is enough. The account should end ${nextName} with ${money(forecast.endNext)}.`
        : forecast.endNext >= -0.005 ? `Not in time: ${nextName} ends with ${money(forecast.endNext)}, but the account runs ${money(forecast.needed)} short along the way, ${from}.`
          : `No, there is not enough: short by ${money(forecast.needed)}, ${from}.`;
    const rowsFor = (title, items) => (items.length ? `<tr><th colspan="3">${escapeHtml(title)}</th></tr>${items.map((item) => `<tr><td>${escapeHtml(shortDate(item.date))}</td><td class="left">${escapeHtml(item.label)}</td><td>${signed(item.direction === "in" ? item.amount : -item.amount)}</td></tr>`).join("")}` : "");
    forecastHtml = `<h2>Forecast: is there enough for ${escapeHtml(monthLabel(forecast.nextMonth))}?</h2>
<p class="verdict${short ? " short" : ""}">${escapeHtml(verdict)}</p>
${forecast.split.length ? `<div class="scroll"><table><thead><tr><th>To cover it</th><th>Share</th><th>Send</th></tr></thead><tbody>${forecast.split.map((row) => `<tr><th>${escapeHtml(row.name)}</th><td>${row.pct.toFixed(0)}%</td><td><b>${money(row.amount)}</b></td></tr>`).join("")}</tbody></table></div>` : ""}
${forecast.shortKeepingDeposits > forecast.needed + 0.005 ? `<p class="muted">The balance includes ${money(forecast.depositsHeld)} of tenant deposits. Leaving that money untouched, the account would be ${money(forecast.shortKeepingDeposits)} short.</p>` : ""}
<div class="scroll"><table><thead><tr><th>Date</th><th class="left">Expected</th><th>Money in / out</th></tr></thead><tbody>${rowsFor(`Still to come in ${name(forecast.currentMonth)}`, forecast.current)}${rowsFor(nextName, forecast.next)}</tbody></table></div>
<p class="muted">An estimate from earlier months and what the partners added. ${forecast.balance && forecast.balance.date ? `Starts from the bank balance of ${escapeHtml(shortDate(forecast.balance.date))}.` : ""}</p>`;
  }
  const entryRows = showTransactions ? statement.entries.slice(0, MAX_TRANSACTION_ROWS).map((entry) => {
    const counted = entry.kind ? [kindLabel(entry.kind), propertyName(entry.propertyId), partnerName(entry.partnerId)].filter(Boolean).join(" · ") : "not yet sorted";
    return `<tr><td>${escapeHtml(shortDate(entry.date))}</td><td class="left">${escapeHtml(String(entry.payee || "").slice(0, 90))}</td><td>${signed(entry.money)}${entry.edited ? ` <small title="The bank's own figure was ${escapeHtml(money(entry.originalMoney))}">(corrected)</small>` : ""}</td><td class="left">${escapeHtml(counted)}</td></tr>`;
  }).join("") : "";
  const periodLinks = PERIODS.map(([key, label]) => (key === chosen ? `<b>${label}</b>` : `<a href="${escapeHtml(path)}?period=${key}">${label}</a>`)).join(" · ");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${escapeHtml(group.name)} - partners report</title>
<style>
:root { --bg: #fffdf8; --ink: #1d2a24; --muted: #6d6a60; --line: #e5dfd0; --green: #14805e; --soft: #e8f3ee; --red: #c24e4a; }
@media (prefers-color-scheme: dark) { :root { --bg: #17201c; --ink: #eef2ee; --muted: #a3aca5; --line: #2c3a33; --green: #5cc9a1; --soft: #20322a; --red: #ef8d88; } }
* { box-sizing: border-box; } body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1000px; margin: 0 auto; padding: 24px 16px 48px; } h1 { margin: 0 0 4px; font-size: 1.6rem; } h2 { margin: 28px 0 8px; font-size: 1.05rem; }
.muted { color: var(--muted); } .verdict { padding: 10px 14px; border-radius: 10px; border-left: 4px solid var(--green); background: var(--soft); font-weight: 700; } .verdict.short { border-left-color: var(--red); } .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin: 16px 0; }
.tile { background: var(--soft); border-radius: 10px; padding: 12px 14px; display: grid; gap: 2px; } .tile span { font-size: 0.7rem; font-weight: 800; text-transform: uppercase; color: var(--muted); } .tile strong { font-size: 1.25rem; } .tile small { color: var(--muted); }
.scroll { overflow-x: auto; } table { width: 100%; border-collapse: collapse; font-size: 0.9rem; } th, td { padding: 7px 10px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
th:first-child, td:first-child, td.left { text-align: left; } td.left { white-space: normal; } thead th { font-size: 0.7rem; text-transform: uppercase; color: var(--muted); }
.neg { color: var(--red); font-weight: 700; } .warn { color: #a56a00; font-weight: 700; } .pos { color: var(--green); font-weight: 700; } a { color: var(--green); } footer { margin-top: 32px; font-size: 0.8rem; color: var(--muted); }
</style></head><body><main>
<p class="muted" style="margin:0">Partners report, read-only</p>
<h1>${escapeHtml(group.name)}</h1>
<p class="muted">${newest ? `Latest transaction: ${escapeHtml(shortDate(newest))}. ` : ""}${periodLinks}</p>
<div class="tiles">
${tile("Rent and income in", money(pool.income))}
${tile("Loans, HOA and repairs", money(pool.expenses))}
${tile(pool.net < 0 ? "Shortfall" : "Surplus", signed(pool.net), statement.months.length ? `${money(Math.abs(pool.net) / statement.months.length)} a month on average` : "")}
${tile("Partners sent in", money(pool.contributions), pool.withdrawals ? `${money(pool.withdrawals)} withdrawn` : "")}
${pool.depositsHeld ? tile("Tenant deposits held", money(pool.depositsHeld), pool.depositsHeld < 0 ? "more was returned than received here" : "owed back to tenants, not income") : ""}
${group.poolBalance ? tile("Bank balance", money(group.poolBalance.amount), group.poolBalance.date ? `as of ${escapeHtml(shortDate(group.poolBalance.date))}` : "") : ""}
</div>
${forecastHtml}
<h2>By property</h2><div class="scroll"><table><thead><tr><th></th><th>Rent in</th><th>Loan</th><th>HOA</th><th>Repairs and other</th><th>Result</th></tr></thead><tbody>${propertyRows}</tbody></table></div>
<h2>By partner</h2><div class="scroll"><table><thead><tr><th></th><th>Share</th><th>Sent in</th><th>Withdrawn</th><th>Share of result</th><th>Balance</th><th>To square up</th><th>Suggested a month</th></tr></thead><tbody>${partnerRows}</tbody></table></div>
<p class="muted">Balance is what a partner sent in, less what they withdrew, plus their share of the result. To square up shares the money put in by ownership: "send" means send that much more, "receive" means they put in more than their share.</p>
${planHtml}
${depositRows ? `<h2>Tenant deposits held</h2><div class="scroll"><table><thead><tr><th>Property</th><th>Held</th><th>Lease ends</th><th class="left">Status</th></tr></thead><tbody>${depositRows}</tbody></table></div><p class="muted">Deposits and advances from tenants are owed back at the end of the lease, so they are not counted as income.</p>` : ""}
${kindRows ? `<h2>By category</h2><div class="scroll"><table><thead><tr><th>Category</th><th>Type</th><th>Total</th></tr></thead><tbody>${kindRows}</tbody></table></div>` : ""}
${monthRows ? `<h2>Month by month</h2><div class="scroll"><table><thead><tr><th></th><th>Income</th><th>Costs</th><th>Result</th><th>Sent in</th><th>Withdrawn</th></tr></thead><tbody>${monthRows}</tbody></table></div>` : ""}
${showTransactions ? `<h2>Transactions</h2><div class="scroll"><table><thead><tr><th>Date</th><th class="left">Description</th><th>Money in / out</th><th class="left">Counted as</th></tr></thead><tbody>${entryRows}</tbody></table></div>${statement.entries.length > MAX_TRANSACTION_ROWS ? `<p class="muted">Showing the newest ${MAX_TRANSACTION_ROWS} of ${statement.entries.length}.</p>` : ""}` : ""}
<footer>Shared read-only by the group's owner. This page changes as the group's figures change; ask the owner if you need a new link.</footer>
</main></body></html>`;
}

module.exports = { renderPartnerReportHtml, PERIODS };
