"use strict";

// The odd-charge alert (opt-in, from Profile): one email and phone notification when a charge is far above what its payee usually costs, a fixed price
// has gone up, or a new monthly subscription has just charged for the third time. The rule is oddCharges() in lib/recurring-charges.js (the same one Home shows).
// Each charge is told once: its id (payee key + date) is recorded in the person's plans.oddServer.

const { oddCharges } = require("../lib/recurring-charges");

// Charges not yet told about, from the last two days (the daily run only needs to catch what landed since the last one; the Home card keeps
// showing them for two weeks). `reviewed` are the ids the person already marked "That's fine" in the app; `sent` those already emailed.
function newOddCharges(state, todayKey, sent = []) {
  const skip = new Set(sent);
  return oddCharges(state.transactions || [], todayKey, state.goals?.reviewedCharges || [], 2).filter((charge) => !skip.has(charge.id));
}

function buildOddChargeEmail({ charges, currency = "USD", name = "" }) {
  if (!charges.length) return null;
  const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
  const row = (charge) => charge.kind === "big"
    ? `  - ${charge.payee}: ${money(charge.amount)} on ${charge.date}, usually about ${money(charge.usual)}`
    : charge.kind === "rise"
      ? `  - ${charge.payee}: the price went up to ${money(charge.amount)} on ${charge.date}, from ${money(charge.usual)}`
      : `  - ${charge.payee}: ${money(charge.amount)} on ${charge.date}, the third month running. A new subscription?`;
  const text = [
    `${name ? `Hi ${name}, ` : ""}${charges.length === 1 ? "a charge" : "some charges"} may be worth a look:`, "",
    ...charges.map(row), "",
    "Open Home in FamilyLoop and press That's fine on each one that is expected.",
    "You are getting this because you turned on odd-charge alerts in Profile. Turn them off there any time."
  ].join("\n");
  const first = charges[0];
  const subject = charges.length === 1
    ? (first.kind === "big" ? `Unusual charge: ${first.payee} ${money(first.amount)}` : first.kind === "rise" ? `Price went up: ${first.payee} ${money(first.usual)} to ${money(first.amount)}` : `New subscription? ${first.payee} ${money(first.amount)}`)
    : `${charges.length} charges worth a look`;
  return { subject, text };
}

module.exports = { newOddCharges, buildOddChargeEmail };
