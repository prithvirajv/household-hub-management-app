// "Your year in review": a plain-language summary of one calendar year, built from figures app.js has already worked out (cash flow by month,
// spending by category this year and last, net worth at the start and end, repeating charges). Pure functions; nothing here reads the page.

const yearReviewPercent = (current, previous) => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);
const yearReviewRound = (value) => Math.round(value * 100) / 100;

// Which year to review: this year from December on, otherwise the year just finished.
function yearReviewDefaultYear(todayKey) {
  const year = Number(String(todayKey).slice(0, 4));
  return Number(String(todayKey).slice(5, 7)) >= 12 ? year : year - 1;
}

// months / priorMonths: [{ month: "2026-03", income, expenses }]; categories / priorCategories: [{ name, value }];
// netWorth: { start, end } (start = the month before the year began, or the first month with data); repeating: [{ payee, perYear }].
function yearReview({ year, months = [], priorMonths = [], categories = [], priorCategories = [], netWorth = null, repeating = [] }) {
  const income = yearReviewRound(months.reduce((sum, month) => sum + Number(month.income || 0), 0));
  const spending = yearReviewRound(months.reduce((sum, month) => sum + Number(month.expenses || 0), 0));
  const priorIncome = priorMonths.reduce((sum, month) => sum + Number(month.income || 0), 0);
  const priorSpending = priorMonths.reduce((sum, month) => sum + Number(month.expenses || 0), 0);
  const saved = yearReviewRound(income - spending);
  const withData = months.filter((month) => Number(month.income || 0) > 0 || Number(month.expenses || 0) > 0);
  if (!withData.length) return { year, empty: true };
  const priorByName = new Map((priorCategories || []).map((category) => [category.name, Number(category.value || 0)]));
  const top = [...categories].filter((category) => Number(category.value) > 0).sort((a, b) => b.value - a.value).slice(0, 5)
    .map((category) => ({ name: category.name, value: yearReviewRound(category.value), share: spending > 0 ? Math.round((category.value / spending) * 100) : 0, change: yearReviewPercent(category.value, priorByName.get(category.name) || 0) }));
  const moves = [...categories].map((category) => ({ name: category.name, delta: yearReviewRound(Number(category.value || 0) - (priorByName.get(category.name) || 0)), had: priorByName.has(category.name) && priorByName.get(category.name) > 0 }))
    .filter((item) => item.had);
  const biggestRise = moves.filter((item) => item.delta > 0).sort((a, b) => b.delta - a.delta)[0] || null;
  const biggestDrop = moves.filter((item) => item.delta < 0).sort((a, b) => a.delta - b.delta)[0] || null;
  const spendingMonths = withData.filter((month) => Number(month.expenses) > 0);
  const priciest = [...spendingMonths].sort((a, b) => b.expenses - a.expenses)[0] || null;
  const lightest = spendingMonths.length > 1 ? [...spendingMonths].sort((a, b) => a.expenses - b.expenses)[0] : null;
  const yearly = yearReviewRound((repeating || []).reduce((sum, item) => sum + Number(item.perYear || 0), 0));
  return {
    year, empty: false, monthsWithData: withData.length,
    income, spending, saved, savingsRate: income > 0 ? Math.round((saved / income) * 100) : null,
    incomeChange: yearReviewPercent(income, priorIncome), spendingChange: yearReviewPercent(spending, priorSpending),
    top, biggestRise, biggestDrop,
    priciestMonth: priciest ? { month: priciest.month, value: yearReviewRound(priciest.expenses) } : null,
    lightestMonth: lightest ? { month: lightest.month, value: yearReviewRound(lightest.expenses) } : null,
    netWorth: netWorth && Number.isFinite(netWorth.start) && Number.isFinite(netWorth.end) ? { start: yearReviewRound(netWorth.start), end: yearReviewRound(netWorth.end), change: yearReviewRound(netWorth.end - netWorth.start) } : null,
    repeating: { yearly, top: [...(repeating || [])].sort((a, b) => b.perYear - a.perYear).slice(0, 3).map((item) => ({ payee: item.payee, perYear: yearReviewRound(item.perYear) })) }
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { yearReview, yearReviewDefaultYear };
