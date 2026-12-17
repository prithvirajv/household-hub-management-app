// Documents with an expiration date: which ones are coming up, and when to say so. Pure logic, used by Home and by the daily email.

const EXPIRY_NOTICE_DAYS = 30;

const expiryDaysLeft = (expiryDate, today) => Math.round((Date.parse(String(expiryDate).slice(0, 10)) - Date.parse(today)) / 86400000);

// Ready documents that expire within 30 days, or ran out in the last 30, soonest first.
function expiringDocuments(documents, today) {
  return (documents || [])
    .filter((document) => document && document.expiryDate && document.status !== "pending")
    .map((document) => ({ id: document.id, name: document.name, expiryDate: String(document.expiryDate).slice(0, 10), days: expiryDaysLeft(document.expiryDate, today) }))
    .filter((document) => document.days <= EXPIRY_NOTICE_DAYS && document.days >= -EXPIRY_NOTICE_DAYS)
    .sort((a, b) => a.days - b.days || String(a.name).localeCompare(String(b.name)));
}

// Told three times at most: 30 days ahead, a week ahead and on the day. A new date starts over.
const expiryStage = (days) => (days <= 0 ? "out" : days <= 7 ? "week" : "month");

const expiryWhen = (days) => (days < 0 ? `expired ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "expires today" : `expires in ${days} day${days === 1 ? "" : "s"}`);

if (typeof module !== "undefined" && module.exports) {
  module.exports = { EXPIRY_NOTICE_DAYS, expiringDocuments, expiryStage, expiryWhen, expiryDaysLeft };
}
