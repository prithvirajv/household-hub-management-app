const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");
const express = require("express");
const { registerReceiptRoutes, createReceiptStore, zipSafeName, receiptZipPath } = require("../server/receipts");

test("zip paths are safe, readable and never collide", () => {
  assert.equal(zipSafeName("../../evil/..\\name:x?.pdf"), "evil-..-name-x-.pdf".replace(/^[.\s-]+/, ""));
  assert.equal(zipSafeName("   "), "");
  assert.equal(zipSafeName("", "fallback"), "fallback");
  const used = new Set();
  const receipt = { date: "2026-03-03", merchant: "Walgreens / #12" };
  assert.equal(receiptZipPath(receipt, { name: "IMG_1.JPG" }, 0, 1, used), "receipts/2026-03-03 Walgreens - #12.jpg");
  assert.equal(receiptZipPath(receipt, { name: "IMG_2.JPG" }, 0, 1, used), "receipts/2026-03-03 Walgreens - #12 (2).jpg", "a second receipt the same day and shop");
  assert.equal(receiptZipPath({ date: "", merchant: "" }, { contentType: "application/pdf" }, 1, 2, used), "receipts/undated receipt 2.pdf");
});

async function pack({ body, householdId = "h1", rows = [] }) {
  const store = createReceiptStore({ memory: true });
  const ids = {};
  for (const [key, household, documents, fields] of rows) {
    const created = await store.create(household, "u1", documents);
    ids[key] = created.id;
    if (fields) await store.update?.(household, created.id, fields);
  }
  const app = express();
  app.use(express.json());
  let sent = null;
  registerReceiptRoutes({
    app, store, requireSession: (req, _res, next) => { req.sessionUser = { household_id: householdId, id: "u1" }; next(); }, requireEditAccess: (_req, _res, next) => next(),
    findDocuments: async () => [], loadDocumentFiles: async () => null, readReceipt: async () => null, aiConfigured: false,
    sendReceiptPack: async (args) => { sent = args; args.res.json({ ok: true }); }
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/receipts/pack`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(typeof body === "function" ? body(ids) : body) });
  await new Promise((resolve) => server.close(resolve));
  return { status: response.status, sent, ids };
}

test("the tax pack route reads only this household's receipts and cleans the file names", async () => {
  const doc = (id) => [{ documentId: id, name: "scan.jpg", contentType: "image/jpeg" }];
  const result = await pack({
    rows: [["mine", "h1", doc("11111111-1111-4111-8111-111111111111")], ["theirs", "h2", doc("22222222-2222-4222-8222-222222222222")]],
    body: (ids) => ({ packName: "../tax pack 2026.zip", receiptIds: [ids.mine, ids.theirs, "not-an-id", ids.mine], files: [{ name: "../tax-sheet.csv", text: "a,b" }, { name: "", text: "x" }] })
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.sent.entries.map((entry) => entry.documentId), ["11111111-1111-4111-8111-111111111111"], "the other household's receipt and the duplicate are left out");
  assert.match(result.sent.entries[0].zipPath, /^receipts\/undated receipt\.jpg$/);
  assert.equal(result.sent.packName, "tax pack 2026.zip");
  assert.deepEqual(result.sent.files, [{ name: "tax-sheet.csv", text: "a,b" }]);
});

test("without a zip sender the route says so plainly", async () => {
  const app = express();
  app.use(express.json());
  registerReceiptRoutes({ app, store: createReceiptStore({ memory: true }), requireSession: (req, _res, next) => { req.sessionUser = { household_id: "h1" }; next(); }, requireEditAccess: (_req, _res, next) => next(), findDocuments: async () => [], loadDocumentFiles: async () => null, readReceipt: async () => null, aiConfigured: false });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/receipts/pack`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  await new Promise((resolve) => server.close(resolve));
  assert.equal(response.status, 501);
});
