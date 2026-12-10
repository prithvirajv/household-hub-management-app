const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { startTestServer } = require("./helpers");
const { validateRecipeCompareRequest, parseRecipeCompare, buildRecipeCompareParts } = require("../lib/recipe-import");

async function startGeminiStub(reply) {
  const requests = [];
  const stub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try { requests.push(JSON.parse(body)); } catch (_error) { requests.push(null); }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${stub.address().port}`, requests, stop: () => new Promise((resolve) => stub.close(resolve)) };
}
const answer = (text) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const A = { name: "Butter chicken", ingredients: ["1 tsp chilli powder", "2 tbsp butter"], steps: ["Marinate the chicken", "Fry the onions"], tips: [{ text: "Marinate overnight", important: true }], calories: 500, protein: 30 };
const B = { name: "Butter chicken", ingredients: ["1 tsp red chilli powder", "2 tbsp butter", "1/2 cup coconut milk"], steps: ["Marinate the chicken", "Finish with honey"], tips: [], calories: 520, protein: 30 };

async function signedIn(server, name) {
  const signup = await server.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: `${name}@example.com`, password: `${name}-Password-123!`, name, householdName: `${name} household`, country: "US" }) });
  return signup.cookie;
}

test("the compare request is cleaned and refused when a version has nothing to compare", () => {
  assert.ok(validateRecipeCompareRequest({ base: A, incoming: B }).base);
  assert.match(validateRecipeCompareRequest({ base: A }).error, /Both versions/);
  assert.match(validateRecipeCompareRequest({ base: { name: "x" }, incoming: B }).error, /Both versions/);
  const long = validateRecipeCompareRequest({ base: { ...A, ingredients: Array.from({ length: 200 }, (_, i) => `item ${i}`) }, incoming: B });
  assert.equal(long.base.ingredients.length, 80, "bounded");
  const text = buildRecipeCompareParts({ base: A, incoming: B })[0].text;
  assert.match(text, /Version A[\s\S]*chilli powder[\s\S]*Version B[\s\S]*coconut milk/);
  assert.match(text, /\[IMPORTANT\] Marinate overnight/);
});

test("the AI's answer is checked: only strings, no duplicates, bounded; anything else is an error", () => {
  assert.deepEqual(parseRecipeCompare('```json\n{"notes":["Salt differs.","salt differs.", 7, null],"newIngredients":["1/2 cup coconut milk"]}\n```'), { notes: ["Salt differs."], newIngredients: ["1/2 cup coconut milk"] });
  assert.deepEqual(parseRecipeCompare('Sure! {"notes":[],"newIngredients":[]} Hope that helps'), { notes: [], newIngredients: [] });
  assert.equal(parseRecipeCompare(JSON.stringify({ notes: Array.from({ length: 80 }, (_, i) => `note ${i}`) })).notes.length, 25);
  assert.throws(() => parseRecipeCompare("not json"), /did not return a comparison/);
  assert.throws(() => parseRecipeCompare('{"notes":"a string"}'), /did not return a comparison/);
  assert.throws(() => parseRecipeCompare("[1,2]"), /did not return a comparison/);
});

test("POST /api/recipes/compare needs a session and an AI key, and refuses a bad request without calling the AI", async () => {
  const noKey = await startTestServer();
  try {
    assert.equal((await noKey.request("/api/recipes/compare", { method: "POST", body: JSON.stringify({ base: A, incoming: B }) })).status, 401);
    const cookie = await signedIn(noKey, "compare-nokey");
    assert.equal((await noKey.request("/api/recipes/compare", { method: "POST", headers: { cookie }, body: JSON.stringify({ base: A, incoming: B }) })).status, 503);
  } finally { await noKey.stop(); }
  const stub = await startGeminiStub(answer('{"notes":[],"newIngredients":[]}'));
  const server = await startTestServer({ GEMINI_API_KEY: "test-key", GEMINI_API_BASE_URL: stub.url });
  try {
    const cookie = await signedIn(server, "compare-validation");
    const bad = await server.request("/api/recipes/compare", { method: "POST", headers: { cookie }, body: JSON.stringify({ base: A }) });
    assert.equal(bad.status, 400);
    assert.equal(stub.requests.length, 0, "nothing reached the AI");
  } finally { await server.stop(); await stub.stop(); }
});

test("POST /api/recipes/compare sends both versions to the AI and returns its checked notes; a nonsense answer is a plain 502", async () => {
  const stub = await startGeminiStub(answer('{"notes":["Instagram video 2 adds coconut milk.","Calories: 500 vs 520."],"newIngredients":["1/2 cup coconut milk"]}'));
  const server = await startTestServer({ GEMINI_API_KEY: "test-key", GEMINI_API_BASE_URL: stub.url });
  try {
    const cookie = await signedIn(server, "compare-ok");
    const ok = await server.request("/api/recipes/compare", { method: "POST", headers: { cookie }, body: JSON.stringify({ base: A, incoming: B }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body, { notes: ["Instagram video 2 adds coconut milk.", "Calories: 500 vs 520."], newIngredients: ["1/2 cup coconut milk"] });
    const sent = JSON.stringify(stub.requests[0]);
    assert.ok(sent.includes("Version A") && sent.includes("Version B") && sent.includes("red chilli powder") && sent.includes("Marinate overnight"));
    assert.ok(sent.includes("same thing") || sent.includes("SAME"), "the instruction to treat different wording as the same is sent");
  } finally { await server.stop(); await stub.stop(); }
  const nonsense = await startGeminiStub(answer("I cannot help with that."));
  const server2 = await startTestServer({ GEMINI_API_KEY: "test-key", GEMINI_API_BASE_URL: nonsense.url });
  try {
    const cookie = await signedIn(server2, "compare-bad");
    const bad = await server2.request("/api/recipes/compare", { method: "POST", headers: { cookie }, body: JSON.stringify({ base: A, incoming: B }) });
    assert.equal(bad.status, 502);
    assert.match(bad.body.error, /did not return a comparison/);
  } finally { await server2.stop(); await nonsense.stop(); }
});
