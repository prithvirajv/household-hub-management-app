// The net worth forecast: today's money carried forward year by year, with the household's life events. Pure logic, no page: the household's
// choices live in state.goals.forecast. Every amount a person types is in today's money; inflation turns it into the money of that year.

const FORECAST_LIMITS = { years: [5, 60], returnRate: [-10, 20], inflation: [0, 15] };
const FORECAST_CASH_RATE = 1; // what money in bank accounts is assumed to earn, % a year
const FORECAST_HOME_LOAN_YEARS = 30;
const FORECAST_MAX_EVENTS = 40;

// Each kind of life event: what a new one starts as, and the fields the page shows for it.
const FORECAST_EVENT_KINDS = {
  college: { label: "College", start: { name: "College", amount: 30000, length: 4, inYears: 10 }, fields: [["name", "Name"], ["year", "Starts in"], ["amount", "Cost each year"], ["length", "Number of years"]] },
  car: { label: "A car every few years", start: { name: "New car", amount: 35000, every: 8, inYears: 3 }, fields: [["name", "Name"], ["year", "First one in"], ["amount", "Cost each time"], ["every", "Every how many years"]] },
  home: { label: "Buy a home", start: { name: "Buy a home", price: 450000, downPayment: 90000, rate: 6.5, rent: 2000, owning: 700, inYears: 3 }, fields: [["name", "Name"], ["year", "Buy in"], ["price", "Price"], ["downPayment", "Down payment"], ["rate", "Loan rate %"], ["rent", "Monthly rent you stop paying"], ["owning", "Monthly tax, insurance and upkeep"]] },
  retire: { label: "Retirement", start: { name: "Retirement", spend: 6000, income: 2000, inYears: 20 }, fields: [["name", "Name"], ["year", "Stop working in"], ["spend", "Monthly spending then"], ["income", "Monthly pension or Social Security"]] },
  once: { label: "One-time cost", start: { name: "One-time cost", amount: 20000, inYears: 2 }, fields: [["name", "Name"], ["year", "In"], ["amount", "Cost"]] },
  income: { label: "Money coming in", start: { name: "Money coming in", amount: 20000, inYears: 2 }, fields: [["name", "Name"], ["year", "In"], ["amount", "Amount"]] }
};

const forecastNumber = (value, fallback = 0) => (value === "" || value === null || value === undefined || !Number.isFinite(Number(value)) ? fallback : Number(value));
const forecastWithin = (value, [low, high], fallback) => Math.min(high, Math.max(low, forecastNumber(value, fallback)));

function forecastNewEvent(kind, thisYear, id) {
  const spec = FORECAST_EVENT_KINDS[kind];
  if (!spec) return null;
  const { inYears, ...start } = spec.start;
  return { id, kind, ...start, year: thisYear + inYears };
}

// The saved choices with anything missing or out of range put right.
function forecastSanitize(saved) {
  const source = saved && typeof saved === "object" ? saved : {};
  return {
    monthlySaving: source.monthlySaving === null || source.monthlySaving === undefined || source.monthlySaving === "" || !Number.isFinite(Number(source.monthlySaving)) ? null : Number(source.monthlySaving),
    returnRate: forecastWithin(source.returnRate, FORECAST_LIMITS.returnRate, 6),
    inflation: forecastWithin(source.inflation, FORECAST_LIMITS.inflation, 3),
    years: Math.round(forecastWithin(source.years, FORECAST_LIMITS.years, 30)),
    todayMoney: source.todayMoney !== false,
    events: (Array.isArray(source.events) ? source.events : []).filter((event) => event && FORECAST_EVENT_KINDS[event.kind] && event.id).slice(0, FORECAST_MAX_EVENTS).map((event) => {
      const clean = { id: String(event.id), kind: event.kind, name: String(event.name || FORECAST_EVENT_KINDS[event.kind].label).slice(0, 60), year: Math.round(forecastNumber(event.year, 0)) };
      FORECAST_EVENT_KINDS[event.kind].fields.forEach(([field]) => { if (field !== "name" && field !== "year") clean[field] = Math.max(0, forecastNumber(event[field], 0)); });
      return clean;
    })
  };
}

// What the household has today, from its net worth list: investments, cash, property, other things, and each debt with its payment when known.
function forecastStart(assets, liabilities, debts, valueOf) {
  const start = { invested: 0, cash: 0, property: 0, other: 0, debts: [] };
  (assets || []).forEach((asset) => {
    const value = Math.max(0, forecastNumber(valueOf(asset)));
    if (asset.assetClass === "stock" || asset.assetClass === "retirement") start.invested += value;
    else if (asset.assetClass === "cash") start.cash += value;
    else if (asset.assetClass === "property") start.property += value;
    else start.other += value;
  });
  (liabilities || []).forEach((liability) => {
    const balance = Math.max(0, forecastNumber(liability.value));
    if (!balance) return;
    const debt = (debts || []).find((item) => item.id === liability.id);
    start.debts.push({ balance, apr: Math.max(0, forecastNumber(debt?.rate)), payment: Math.max(0, forecastNumber(debt?.minimum)) });
  });
  return start;
}

// What was saved in a typical recent month: income less spending, averaged over the months that have both. Null with fewer than three such months.
function forecastSavingFromHistory(months) {
  const usable = (months || []).filter((month) => month.income > 0 && month.expenses > 0);
  if (usable.length < 3) return { amount: null, months: usable.length };
  return { amount: Math.round(usable.reduce((sum, month) => sum + month.income - month.expenses, 0) / usable.length), months: usable.length };
}

const forecastLoanPayment = (principal, apr, years) => {
  const rate = apr / 1200;
  const months = years * 12;
  return rate ? (principal * rate) / (1 - (1 + rate) ** -months) : principal / months;
};

// Runs the years. Point 0 is today; point n is the end of the nth calendar year counted from thisYear.
function runForecast({ start, settings, monthlySaving, thisYear, events = settings.events }) {
  const growth = 1 + settings.returnRate / 100;
  const inflationRate = 1 + settings.inflation / 100;
  let { invested, cash, property, other } = start;
  const debts = start.debts.map((debt) => ({ ...debt, isNew: false }));
  const homes = [];
  let shortfall = 0;
  const net = () => invested + cash + property + other - debts.reduce((sum, debt) => sum + debt.balance, 0) - shortfall;
  const points = [{ year: thisYear, today: true, netWorth: net(), netWorthToday: net(), invested, saved: 0, events: [] }];
  let firstShortYear = null;
  for (let index = 1; index <= settings.years; index += 1) {
    const year = thisYear + index - 1;
    const prices = inflationRate ** (index - 1); // how much dearer things are than today
    const happening = [];
    invested *= growth;
    cash *= 1 + FORECAST_CASH_RATE / 100;
    property *= inflationRate;
    const retired = events.find((event) => event.kind === "retire" && year >= event.year);
    let flow = retired ? 0 : monthlySaving * 12 * prices; // saving keeps pace with inflation, like pay
    if (retired) {
      flow -= (retired.spend - retired.income) * 12 * prices;
      if (year === retired.year || (index === 1 && retired.year < year)) happening.push(retired.name);
    }
    events.forEach((event) => {
      const due = (event.kind === "once" || event.kind === "income" || event.kind === "home") ? event.year === year
        : event.kind === "college" ? year >= event.year && year < event.year + (event.length || 1)
          : event.kind === "car" ? year >= event.year && (year - event.year) % Math.max(1, event.every || 1) === 0 : false;
      if (!due) return;
      happening.push(event.name);
      if (event.kind === "income") flow += event.amount * prices;
      else if (event.kind === "home") {
        const price = event.price * prices;
        const down = Math.min(price, event.downPayment * prices);
        flow -= down;
        property += price;
        const loan = price - down;
        if (loan > 0) debts.push({ balance: loan, apr: event.rate, payment: forecastLoanPayment(loan, event.rate, FORECAST_HOME_LOAN_YEARS), isNew: true });
        homes.push(event);
      } else flow -= event.amount * prices;
    });
    homes.forEach((home) => { flow += (home.rent - home.owning) * 12 * prices; });
    debts.forEach((debt) => {
      if (!debt.payment) return; // no payment known: it stays as it is
      let paid = 0;
      for (let month = 0; month < 12 && debt.balance > 0; month += 1) {
        const owed = debt.balance * (1 + debt.apr / 1200);
        const pay = Math.min(owed, debt.payment);
        debt.balance = owed - pay;
        if (debt.balance < 0.005) debt.balance = 0;
        paid += pay;
      }
      // A new loan's payments come out of the money. An existing loan's payment is already part of spending today, so what is no longer paid once it
      // is cleared is money saved.
      if (debt.isNew) flow -= paid;
      else if (!retired) flow += debt.payment * 12 - paid;
    });
    if (flow >= 0) {
      const repaid = Math.min(shortfall, flow);
      shortfall -= repaid;
      invested += flow - repaid;
    } else {
      let need = -flow;
      const fromCash = Math.min(cash, need); cash -= fromCash; need -= fromCash;
      const fromInvested = Math.min(invested, need); invested -= fromInvested; need -= fromInvested;
      shortfall += need;
    }
    if (shortfall > 0.5 && firstShortYear === null) firstShortYear = year;
    points.push({ year, netWorth: net(), netWorthToday: net() / inflationRate ** index, invested, saved: flow, events: happening });
  }
  return { points, firstShortYear };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { FORECAST_EVENT_KINDS, forecastSanitize, forecastNewEvent, forecastStart, forecastSavingFromHistory, forecastLoanPayment, runForecast };
}
