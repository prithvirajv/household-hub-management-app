const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const test = require("node:test");
const { holdingSymbols, applyQuotes } = require("../server/price-refresh");
const { startTestServer } = require("./helpers");

const holding = (id, extra) => ({ id, name: id, assetClass: "stock", holdingType: "stock", groupId: "g1", shares: 10, price: 5, value: 50, ...extra });
const assets = () => [
  holding("a", { symbol: "aaa" }),
  holding("b", { symbol: "AAA", groupId: "g2", assetClass: "retirement", shares: 2 }),
  holding("cash", { symbol: "CASH", holdingType: "cash" }),
  holding("noticker", { symbol: "", groupId: "g3" }),
  holding("unknown", { symbol: "ZZZ", groupId: "g4" }),
  { id: "house", assetClass: "home", symbol: "AAA", value: 900 }
];

test("price refresh: each ticker once; cash, holdings with no ticker and other assets are not quoted", () => {
  assert.deepEqual(holdingSymbols({ goals: { netWorth: { assets: assets() } } }), ["AAA", "ZZZ"]);
  assert.deepEqual(holdingSymbols({}), []);
});

test("price refresh: quotes update price, value and the card's stamp; a ticker with no quote keeps what it had", () => {
  const state = { goals: { netWorth: { assets: assets() } } };
  assert.equal(applyQuotes(state, new Map([["AAA", 7], ["ZZZ", null]]), "2026-12-17T07:30:00.000Z"), 2);
  const byId = new Map(state.goals.netWorth.assets.map((item) => [item.id, item]));
  assert.deepEqual([byId.get("a").price, byId.get("a").value, byId.get("b").value], [7, 70, 14]);
  assert.deepEqual([byId.get("unknown").price, byId.get("noticker").price, byId.get("cash").price, byId.get("house").value], [5, 5, 5, 900]);
  assert.deepEqual(Object.keys(state.goals.netWorth.priceLastUpdated).sort(), ["g1", "g2"], "only cards that got a price say they were updated");
});

test("POST /api/internal/refresh-prices needs the secret, updates a household's holdings and quotes a ticker once", async (t) => {
  const asked = [];
  const quotes = http.createServer((req, res) => {
    const symbol = new URL(req.url, "http://x").searchParams.get("symbol");
    asked.push(symbol);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ c: symbol === "AAA" ? 12.5 : 0 }));
  });
  quotes.listen(0, "127.0.0.1");
  await once(quotes, "listening");
  const server = await startTestServer({ FINNHUB_API_KEY: "test-key", FINNHUB_QUOTE_URL: `http://127.0.0.1:${quotes.address().port}/quote`, NOTIFICATION_SECRET: "test-notification-secret", PRICE_REFRESH_DELAY_MS: "0" });
  t.after(async () => { await server.stop(); quotes.close(); });

  const signup = await server.request("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email: "prices@example.com", password: "Prices-Owner-Password-123!", name: "Price Owner", householdName: "Price Household", country: "US" })
  });
  const cookie = signup.cookie;
  const state = (await server.request("/api/state", { headers: { cookie } })).body;
  state.goals.netWorth.assets = assets();
  assert.equal((await server.request("/api/state", { method: "PUT", headers: { cookie }, body: JSON.stringify(state) })).status, 200);

  assert.equal((await server.request("/api/internal/refresh-prices", { method: "POST", body: "{}" })).status, 401);
  const run = await server.request("/api/internal/refresh-prices", { method: "POST", headers: { authorization: "Bearer test-notification-secret" }, body: "{}" });
  assert.equal(run.status, 200);
  assert.deepEqual([run.body.households, run.body.holdings, run.body.failed], [1, 2, 0]);
  assert.equal(asked.filter((symbol) => symbol === "AAA").length, 1);

  const after = (await server.request("/api/state", { headers: { cookie } })).body;
  const byId = new Map(after.goals.netWorth.assets.map((item) => [item.id, item]));
  assert.deepEqual([byId.get("a").value, byId.get("b").value, byId.get("unknown").value], [125, 25, 50]);
});
