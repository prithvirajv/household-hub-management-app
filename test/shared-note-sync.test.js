const assert = require("node:assert/strict");
const test = require("node:test");
const { startTestServer } = require("./helpers");
const { markItem, markRemoved, mergeGuestNotes, guestRevTotal } = require("../server/guest-notes");

const clone = (value) => JSON.parse(JSON.stringify(value));
const noteWith = (...items) => ({ entries: [{ id: "n1", title: "Trip", body: "", checklist: items.map(([id, text, done = false]) => ({ id, text, done, parentId: "" })) }] });

// --- the merge on its own ---

test("a save made before a guest's changes gets them laid over it, and keeps the person's own edits", () => {
  const mine = noteWith(["a", "Tent"], ["b", "Stove"], ["c", "Maps"]);
  const stored = clone(mine);
  const note = stored.entries[0];
  note.checklist[0].text = "Tent - Sam";
  markItem(note, note.checklist[0], "text");
  note.checklist[0].done = true;
  markItem(note, note.checklist[0], "done");
  note.checklist.push({ id: "d", text: "Lantern", done: false, parentId: "" });
  markItem(note, note.checklist[3], "added");
  note.checklist = note.checklist.filter((item) => item.id !== "c");
  markRemoved(note, "c");

  mine.entries[0].checklist[1].text = "Camp stove"; // the person's own edit, made on the older copy
  assert.equal(mergeGuestNotes(mine, stored), true);
  assert.deepEqual(mine.entries[0].checklist.map((item) => [item.text, item.done]), [["Tent - Sam", true], ["Camp stove", false], ["Lantern", false]]);
  assert.equal(mine.entries[0].guestRev, stored.entries[0].guestRev);

  // Saved again from the same old screen (it has not reloaded yet): the same result, nothing doubled.
  const again = clone(mine);
  again.entries[0].guestRev = 0;
  mergeGuestNotes(again, stored);
  assert.equal(again.entries[0].checklist.length, 3);
});

test("once a screen has seen the guest changes, what it does with them stands", () => {
  const stored = noteWith(["a", "Tent"]);
  const note = stored.entries[0];
  note.checklist.push({ id: "g", text: "Guest item", done: true, parentId: "" });
  markItem(note, note.checklist[1], "added");

  const reloaded = clone(stored);
  reloaded.entries[0].checklist = [{ id: "a", text: "Tent", done: false, parentId: "" }]; // deletes the guest's item
  assert.equal(mergeGuestNotes(reloaded, stored), false);
  assert.equal(reloaded.entries[0].checklist.length, 1);
});

test("an item the person deleted stays deleted even if a guest ticked it meanwhile, and a deleted note stays deleted", () => {
  const mine = noteWith(["a", "Tent"], ["b", "Stove"]);
  const stored = clone(mine);
  stored.entries[0].checklist[1].done = true;
  markItem(stored.entries[0], stored.entries[0].checklist[1], "done");

  mine.entries[0].checklist.pop();
  mergeGuestNotes(mine, stored);
  assert.deepEqual(mine.entries[0].checklist.map((item) => item.id), ["a"]);

  const gone = { entries: [] };
  assert.equal(mergeGuestNotes(gone, stored), false);
  assert.equal(gone.entries.length, 0);
});

test("the guest total ignores trashed notes", () => {
  assert.equal(guestRevTotal({ entries: [{ guestRev: 3 }, { guestRev: 2, trashed: true }, {}] }), 3);
});

// --- against the server ---

let server;
test.before(async () => { server = await startTestServer(); });
test.after(async () => { await server.stop(); });

let accounts = 0;
async function setUp(checklist) {
  accounts += 1;
  const signup = await server.request("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email: `note-sync-${accounts}@example.com`, password: "Note-Sync-Owner-Password-123!", name: "Owner", householdName: "Sync", country: "US" })
  });
  assert.equal(signup.status, 201);
  const cookie = signup.cookie;
  const state = (await server.request("/api/state", { headers: { cookie } })).body;
  state.notes.entries = [{ id: "trip", title: "Trip to-do", body: "", checklist: checklist.map((text, index) => ({ id: `i${index}`, text, done: false, parentId: "" })), pinned: false, archived: false, trashed: false, color: "#ffffff", labels: [] }];
  state.notes.initialized = true;
  assert.equal((await save(cookie, state)).status, 200);
  const link = await server.request("/api/notes/share-link", { method: "POST", headers: { cookie }, body: JSON.stringify({ noteId: "trip" }) });
  const token = link.body.url.split("/shared-notes/")[1].split("/")[0];
  return { cookie, token, api: `/api/shared-notes/${token}` };
}

const load = async (cookie) => (await server.request("/api/state", { headers: { cookie } })).body;
const save = (cookie, state) => server.request("/api/state", { method: "PUT", headers: { cookie }, body: JSON.stringify(state) });
const guest = (path, method, body) => server.request(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const list = async (api) => (await guest(api, "GET")).body.checklist;

test("many people adding at once lose nothing", async () => {
  const { api } = await setUp([]);
  const names = Array.from({ length: 25 }, (_, index) => `Item ${index}`);
  const results = await Promise.all(names.map((text) => guest(`${api}/items`, "POST", { text })));
  assert.ok(results.every((result) => result.status === 200));
  assert.deepEqual((await list(api)).map((item) => item.text).sort(), [...names].sort());
});

test("typing a name and ticking at the same moment keeps both", async () => {
  const { api, cookie } = await setUp(["Tent", "Stove"]);
  await Promise.all([
    guest(`${api}/items/i0`, "PUT", { text: "Tent - Sam" }),
    guest(`${api}/toggle`, "POST", { itemId: "i0", done: true }),
    guest(`${api}/items/i1`, "PUT", { text: "Stove - Lee" })
  ]);
  assert.deepEqual((await list(api)).map((item) => [item.text, item.done]), [["Tent - Sam", true], ["Stove - Lee", false]]);
  const note = (await load(cookie)).notes.entries[0];
  assert.equal(note.checklist[0].text, "Tent - Sam");
});

test("the owner's older screen saving afterwards does not undo what guests did", async () => {
  const { api, cookie } = await setUp(["Tent", "Stove", "Maps"]);
  const stale = await load(cookie);
  const before = (await server.request("/api/state/version", { headers: { cookie } })).body;

  await guest(`${api}/items/i0`, "PUT", { text: "Tent - Sam" });
  await guest(`${api}/toggle`, "POST", { itemId: "i0", done: true });
  await guest(`${api}/items`, "POST", { text: "Lantern - Kim" });
  await guest(`${api}/items/i2`, "DELETE");

  const after = (await server.request("/api/state/version", { headers: { cookie } })).body;
  assert.equal(after.version, before.version, "a guest change must not make the owner's save be refused");
  assert.ok(after.guest > before.guest, "but the open screen is told to reload");

  stale.notes.entries[0].checklist[1].text = "Camp stove";
  stale.household.name = "Renamed meanwhile";
  const saved = await save(cookie, stale);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.merged, true);
  assert.deepEqual((await list(api)).map((item) => [item.text, item.done]), [["Tent - Sam", true], ["Camp stove", false], ["Lantern - Kim", false]]);
  assert.equal((await load(cookie)).household.name, "Renamed meanwhile");

  // After reloading, the owner can remove what a guest added and it stays removed.
  const fresh = await load(cookie);
  fresh.notes.entries[0].checklist = fresh.notes.entries[0].checklist.filter((item) => item.text !== "Lantern - Kim");
  const second = await save(cookie, fresh);
  assert.equal(second.body.merged, undefined);
  assert.deepEqual((await list(api)).map((item) => item.text), ["Tent - Sam", "Camp stove"]);
});

test("bad requests are refused and a revoked link stops working", async () => {
  const { api, cookie } = await setUp(["Tent"]);
  assert.equal((await guest(`${api}/items/i0`, "PUT", { text: "   " })).status, 400);
  assert.equal((await guest(`${api}/items/nope`, "PUT", { text: "x" })).status, 404);
  assert.equal((await guest(`${api}/items/nope`, "DELETE")).status, 404);
  assert.equal((await guest(`${api}/items`, "POST", { text: "" })).status, 400);
  assert.equal((await server.request("/api/notes/share-link", { method: "DELETE", headers: { cookie }, body: JSON.stringify({ noteId: "trip" }) })).status, 200);
  assert.equal((await guest(api, "GET")).status, 404);
  assert.equal((await guest(`${api}/items`, "POST", { text: "late" })).status, 404);
});

test("the shared page's script parses, and offers no way to lose the next item typed", async () => {
  const { token } = await setUp(["Tent"]);
  const page = await server.request(`/shared-notes/${token}`);
  const html = typeof page.body === "string" ? page.body : await (await fetch(`${server.baseUrl}/shared-notes/${token}`)).text();
  const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
  assert.doesNotThrow(() => new Function(script));
  assert.ok(script.indexOf("input.value = '';") < script.indexOf("send('POST', '/items'"), "the box is emptied before the request, not when it returns");
});
