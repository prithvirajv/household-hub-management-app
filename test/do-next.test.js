const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { aiReviewRows, doNextList } = require("../lib/do-next.js");

const money = (value) => `$${value}`;

test("do next puts a money problem ahead of a chore, shows at most three, and each has one button", () => {
  const list = doNextList({
    money,
    cash: { floor: 500, dateLabel: "Dec 20" },
    cards: [{ id: "card:a:2026-12-20", name: "Visa", amount: 620, dateLabel: "Dec 20", daysAway: 3 }],
    overdue: [{ view: "calendar", count: 4, label: "4 in Calendar" }, { view: "bills", count: 2, label: "2 bills" }, { view: "plan", count: 3, label: "3 unfinished in Plan" }],
    expiring: [{ name: "Passport", when: "expires in 20 days", expired: false }],
    review: { uncategorized: 0, picks: 1 },
    goals: []
  });
  assert.deepEqual(list.map((item) => item.key), ["cash", "card:card:a:2026-12-20", "bills"]);
  assert.ok(list.every((item) => item.action.label));
  assert.equal(list[1].action.dismiss, "card:a:2026-12-20");
  assert.match(list[2].title, /2 bills past due/);
});

test("do next is empty when nothing needs doing, and a few AI picks alone are not worth a to-do", () => {
  assert.deepEqual(doNextList({ money, review: { uncategorized: 0, picks: 2 } }), []);
  assert.equal(doNextList({ money, review: { uncategorized: 0, picks: 3 } })[0].key, "review");
  const waiting = doNextList({ money, review: { uncategorized: 2, picks: 0 } })[0];
  assert.match(waiting.title, /2 bank transactions need a category/);
  assert.equal(waiting.action.scroll, "homeAiReview");
});

test("the AI review lists bank rows still without a category and picks not yet confirmed or changed", () => {
  const rows = [
    { date: "2026-12-15", payee: "A", amount: -5, lineId: "", memo: "Needs a category", externalId: "x1" },
    { date: "2026-12-14", payee: "B", amount: -6, lineId: "l1", aiPick: { lineId: "l1", at: "2026-12-14" } },
    { date: "2026-12-13", payee: "C", amount: -7, lineId: "l1", aiPick: { lineId: "l1", at: "2026-12-13", confirmed: true } },
    { date: "2026-12-12", payee: "D", amount: -8, lineId: "l2", aiPick: { lineId: "l1", at: "2026-12-12" } },
    { date: "2026-12-11", payee: "E", amount: -9, lineId: "", memo: "typed by hand" },
    { date: "2026-10-01", payee: "F", amount: -1, lineId: "l1", aiPick: { lineId: "l1", at: "2026-10-01" } }
  ];
  const review = aiReviewRows(rows, "2026-12-17");
  assert.deepEqual(review.uncategorized.map((item) => item.transaction.payee), ["A"]);
  assert.deepEqual(review.picks.map((item) => item.transaction.payee), ["B"], "confirmed, changed by hand, hand-typed and 30-day-old rows are left out");
  assert.equal(review.picks[0].index, 1);
});

test("Home wires Do next and the review, and bank rows posted by the AI are marked", () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const app = read("app.js");
  assert.ok(app.includes("${homeDoNextHtml()}") && app.includes("${homeAiReviewHtml()}"));
  for (const hook of ["data-do-next-view", "data-do-next-dismiss", "data-do-next-scroll", "data-air-line", "data-air-ok", "data-air-ok-all"]) assert.ok(app.includes(hook), hook);
  assert.ok(app.includes('inboxItem.lineSource === "ai-high"'));
  const apply = read("lib/linked-apply.js");
  assert.ok(apply.includes('draft.lineSource === "ai-high"') && apply.includes("aiPick: { lineId: result.lineId"));
  assert.ok(read("index.html").includes("/lib/do-next.js"));
});
