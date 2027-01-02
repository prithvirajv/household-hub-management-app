const test = require("node:test");
const assert = require("node:assert/strict");
const { bankAmountOf, shareLedgerRow, unshareLedgerRow, transactionForIou, shareCandidates, findRowsAlreadyShared, accountBalance, spentByLineInMonth, isDuplicateTransaction, checkRowsAgainstRecords } = require("../lib/shared-logic");
const { receiptMatchCandidates } = require("../lib/receipt-match");

const dinner = () => ({ date: "2027-01-02", payee: "Corner Bistro", amount: 90, lineId: "dining", accountId: "chk" });
const accounts = [{ id: "chk", type: "checking", openingBalance: 500 }, { id: "card", type: "credit_card", openingBalance: 0 }];
const balance = (row, ious = []) => accountBalance(row.accountId, { accounts, transactions: [row], ious }, "2027-01-31");

test("a shared bill stays in Transactions: your share counts in the budget, the whole bill leaves the account", () => {
  const row = dinner();
  assert.equal(shareLedgerRow(row, 60, "bill1"), true);
  assert.deepEqual([row.amount, row.friendShare, row.billShareId, bankAmountOf(row)], [30, 60, "bill1", 90]);
  assert.equal(spentByLineInMonth([row], "dining", "2027-01"), 30);
  assert.equal(balance(row), 410);
  const paid = [{ accountId: "chk", amount: 60, direction: "owed_to_me", date: "2027-01-02", settled: true, settledDate: "2027-01-09" }];
  assert.equal(balance(row, paid), 470, "once they pay back, the account is down by your share only");
  assert.equal(balance({ ...row, accountId: "card" }), 90, "a card owes the whole bill");
});

test("a bill shared in full stays as a row that costs you nothing, and a second friend adds to the same bill", () => {
  const row = dinner();
  shareLedgerRow(row, 30, "bill1");
  shareLedgerRow(row, 100, "other");
  assert.deepEqual([row.amount, row.friendShare, row.billShareId], [0, 90, "bill1"]);
  assert.equal(shareLedgerRow(row, 5, "x"), false, "nothing of yours is left to share");
  assert.equal(balance(row), 410);
});

test("category splits keep their proportions when shared and when a record is taken back", () => {
  const row = { ...dinner(), lineId: "", splits: [{ lineId: "dining", amount: 60 }, { lineId: "drinks", amount: 30 }] };
  shareLedgerRow(row, 45, "bill1");
  assert.deepEqual(row.splits.map((split) => split.amount), [30, 15]);
  unshareLedgerRow(row, 45);
  assert.deepEqual(row.splits.map((split) => split.amount), [60, 30]);
  assert.deepEqual([row.amount, "friendShare" in row, "billShareId" in row], [90, false, false]);
});

test("taking back one friend's part leaves the other's on the bill", () => {
  const row = dinner();
  shareLedgerRow(row, 60, "bill1");
  unshareLedgerRow(row, 30);
  assert.deepEqual([row.amount, row.friendShare, row.billShareId], [60, 30, "bill1"]);
});

test("a record finds its transaction by the link, or by account, date and wording for older records", () => {
  const row = dinner();
  assert.equal(transactionForIou({ date: "2027-01-02", accountId: "chk", reason: "Corner Bistro" }, [row]), row);
  assert.equal(transactionForIou({ date: "2027-01-03", accountId: "chk", reason: "Corner Bistro" }, [row]), null);
  row.billShareId = "bill1";
  assert.equal(transactionForIou({ billShareId: "bill1", reason: "anything" }, [row]), row);
});

test("the rows offered for a bill are big enough and not already shared, the exact total first", () => {
  const rows = [{ date: "2027-01-01", payee: "a", amount: 20 }, { date: "2026-12-30", payee: "b", amount: 90 }, { date: "2027-01-02", payee: "c", amount: 200 }, { date: "2027-01-02", payee: "d", amount: -90 }, { date: "2027-01-02", payee: "e", amount: 90, billShareId: "z" }];
  assert.deepEqual(shareCandidates(rows, { total: 90, friendTotal: 45, date: "2027-01-02" }).map((row) => row.payee), ["b", "c"]);
});

test("the bank's copy and a receipt still match a shared row by the whole bill", () => {
  const row = { ...dinner(), externalId: "" };
  shareLedgerRow(row, 60, "bill1");
  assert.equal(isDuplicateTransaction({ date: "2027-01-02", amount: 90 }, [row]), true);
  assert.equal(checkRowsAgainstRecords({ rows: [{ date: "2027-01-02", payee: "Corner Bistro", amount: 90 }], accountId: "chk", transactions: [row] }).counts.missing, 0);
  assert.equal(receiptMatchCandidates({ total: 90, date: "2027-01-02", merchant: "Corner Bistro" }, [row]).length, 1);
});

test("a half-shared row is not mistaken for a second copy of the bill", () => {
  const row = { ...dinner(), externalId: "sf:conn:acct:t1" };
  const record = { accountId: "chk", date: "2027-01-02", reason: "Corner Bistro", amount: 45, direction: "owed_to_me" };
  shareLedgerRow(row, 45, "bill1");
  assert.deepEqual(findRowsAlreadyShared([row], [{ ...record, billShareId: "bill1" }]), []);
});
