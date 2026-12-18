const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { oddCharges, billSuggestions } = require("../lib/recurring-charges");
const { newOddCharges, buildOddChargeEmail } = require("../server/odd-charge-alerts");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const row = (id, date, amount, payee = "Streamly", lineId = "fun") => ({ id: String(id), date, amount, payee, lineId, accountId: "a" });

test("price rise: a fixed price that held for two charges and then went up, only on a monthly or yearly rhythm", () => {
  const rise = [row(1, "2026-10-12", 9.99), row(2, "2026-11-12", 9.99), row(3, "2026-12-12", 12.99)];
  const [found] = oddCharges(rise, "2026-12-13", [], 2);
  assert.deepEqual([found.kind, found.usual, found.amount, found.date], ["rise", 9.99, 12.99, "2026-12-12"]);
  assert.equal(found.id, "streamly:2026-12-12", "the same id shape as the other kinds, which is what That's fine stores");
  assert.deepEqual(oddCharges([row(1, "2026-10-12", 9.99), row(2, "2026-11-12", 9.99), row(3, "2026-12-12", 9.99)], "2026-12-13", [], 2).map((item) => item.kind), ["new"], "an unchanged price is not a rise");
  assert.deepEqual(oddCharges([row(1, "2026-11-01", 9.99), row(2, "2026-11-08", 9.99), row(3, "2026-11-15", 12.99)], "2026-11-16", [], 2), [], "weekly charges are not a subscription rise");
  assert.deepEqual(oddCharges([row(1, "2026-12-12", 9.99), row(2, "2026-12-12", 12.99)], "2026-12-13", [], 2), [], "two charges are too little history");
  assert.deepEqual(oddCharges(rise, "2027-01-20", [], 14), [], "after the window it is left to the repeating-charges list");
  assert.deepEqual(oddCharges(rise, "2026-12-13", ["streamly:2026-12-12"], 2), [], "'That's fine' hides it");
  const yearly = [row(1, "2024-03-10", 100, "Car Insurance"), row(2, "2025-03-10", 100, "Car Insurance"), row(3, "2026-03-10", 120, "Car Insurance")];
  assert.equal(oddCharges(yearly, "2026-03-11", [], 2)[0].kind, "rise", "a yearly bill that went up");
});

test("price rise: the alert email names old and new price and each rise is told once", () => {
  const state = { transactions: [row(1, "2026-10-12", 9.99), row(2, "2026-11-12", 9.99), row(3, "2026-12-12", 12.99)], goals: {} };
  const found = newOddCharges(state, "2026-12-13", []);
  const email = buildOddChargeEmail({ charges: found, name: "Sam" });
  assert.equal(email.subject, "Price went up: Streamly $9.99 to $12.99");
  assert.match(email.text, /Streamly: the price went up to \$12\.99 on 2026-12-12, from \$9\.99/);
  assert.deepEqual(newOddCharges(state, "2026-12-13", found.map((item) => item.id)), []);
});

const lines = [
  { id: "fun", name: "Fun", planned: 0 }, { id: "power", name: "Utilities", planned: 120 }, { id: "paid", name: "Rent", planned: 1800, dueDay: 1 },
  { id: "rb", name: "Phone", planned: 60, recurringBill: { enabled: true } }, { id: "no", name: "Gym", planned: 40, notABill: true }
];
const monthly = (payee, lineId, amount, day = "12") => ["2026-09", "2026-10", "2026-11"].map((month, index) => row(`${payee}${index}`, `${month}-${day}`, amount, payee, lineId));

test("bill suggestions: monthly repeating charges whose budget line has no due day, one per line, with a due day taken from when it charges", () => {
  const transactions = [...monthly("Streamly", "fun", 9.99), ...monthly("Power Co", "power", 100, "03"), ...monthly("Water Dept", "power", 60, "20"), ...monthly("Landlord", "paid", 1800, "01"), ...monthly("Mobile", "rb", 60), ...monthly("Gym Club", "no", 40), ...monthly("Nowhere", "missing-line", 30)];
  const found = billSuggestions(transactions, lines, "2026-12-01");
  assert.deepEqual(found.map((item) => [item.payee, item.lineName, item.dueDay, item.amount]), [["Power Co", "Utilities", 3, 100], ["Streamly", "Fun", 12, 9.99]], "the line already a bill, the recurring-bill line, the not-a-bill line and a charge with no line are left out; Utilities keeps its largest charge");
  assert.equal(found[1].planned, 0);
  assert.deepEqual(billSuggestions(transactions, lines, "2026-12-01", [found[0].key]).map((item) => item.payee), ["Water Dept", "Streamly"], "a dismissed payee is left out, and the next payee on that line is offered instead");
  assert.deepEqual(billSuggestions(transactions, lines, "2026-12-01", [], [found[1].key]).map((item) => item.payee), ["Power Co"], "so is one hidden from the repeating list");
  assert.equal(billSuggestions(monthly("Late Fee Co", "fun", 25, "31"), lines, "2026-12-01")[0].dueDay, 28, "a 31st becomes the 28th so every month has the day");
  const yearly = [row(1, "2025-03-10", 100, "Insurance", "fun"), row(2, "2026-03-10", 100, "Insurance", "fun")];
  assert.deepEqual(billSuggestions(yearly, lines, "2026-12-01"), [], "yearly charges are not monthly bills");
});

test("pages wire the suggestions, the rise wording and the remembered Not a bill", () => {
  const app = read("app.js");
  assert.match(app, /\$\{billSuggestionsCardHtml\(\)\}/);
  assert.match(app, /data-bill-suggest-add=/);
  assert.match(app, /state\.goals\.dismissedBillSuggestions = \[\.\.\.\(state\.goals\.dismissedBillSuggestions \|\| \[\]\), key\]/);
  assert.match(app, /line\.notABill = true;/);
  assert.match(app, /row\.kind === "rise" \? `price up to /);
});
