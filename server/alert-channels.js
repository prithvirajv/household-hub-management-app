"use strict";

// Where each alert goes. The four alerts that can reach a phone (overspend, bills, expiring documents, unusual charges) each send an email and a phone
// notification by default; Profile > Notifications lets a person keep just one. The choice is stored with their private plans as
// plans.alertChannels = { <alert switch>: { email: bool, phone: bool } }, and a missing entry means both, which is how things worked before the choice existed.
// The weekly and monthly summaries are emails only, so they are not listed here.

const PHONE_ALERTS = ["overspendAlert", "billReminders", "expiryReminders", "oddChargeAlerts"];

function alertChannels(plans, flag) {
  const saved = plans && plans.alertChannels && plans.alertChannels[flag];
  const email = !saved || saved.email !== false;
  const phone = !saved || saved.phone !== false;
  // Neither is the same as switching the alert off, which Profile does by unticking it; if both are ever false, fall back to email so nothing is silently lost.
  return email || phone ? { email, phone } : { email: true, phone: false };
}

// Only known alerts and plain booleans are kept, so a saved plan cannot grow arbitrary data through this key.
function cleanAlertChannels(value) {
  const out = {};
  if (!value || typeof value !== "object") return out;
  PHONE_ALERTS.forEach((flag) => {
    const item = value[flag];
    if (item && typeof item === "object") out[flag] = { email: item.email !== false, phone: item.phone !== false };
  });
  return out;
}

module.exports = { PHONE_ALERTS, alertChannels, cleanAlertChannels };
