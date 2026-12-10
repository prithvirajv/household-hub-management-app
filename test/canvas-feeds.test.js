const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const {
  assertCanvasFeedUrl, sealUrl, openUrl, publicFeed, parseIcs, parseIcsTime, splitCourse, parseAnnouncementFeed, htmlToText, fetchFeedText, plansForBrowser, plansWithStoredFeeds
} = require("../server/canvas-feeds");
const { startTestServer } = require("./helpers");

// All made-up: a fake school, fake children's names, a fake Canvas served from this machine. No real Canvas account is ever contacted.
const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Instructure//Canvas//EN",
  "BEGIN:VEVENT", "UID:event-assignment-101", "DTSTART:20261215T045900Z", "DTEND:20261215T045900Z",
  "SUMMARY:Essay 3 - Argument\\, with evidence [ELA 7 - Smith]", "URL:https://school.example.instructure.com/courses/1/assignments/101",
  "DESCRIPTION:<p>Write 500 words.</p><p>Use <b>two</b> sources.</p>", "END:VEVENT",
  "BEGIN:VEVENT", "UID:event-calendar-event-55", "DTSTART;VALUE=DATE:20261218", "SUMMARY:Spirit day", "END:VEVENT",
  "BEGIN:VEVENT", "UID:event-assignment-102", "DTSTART;TZID=America/New_York:20261216T235900", "SUMMARY:Quiz 5 [Ma",
  " th 7]", "END:VEVENT",
  "BEGIN:VEVENT", "UID:", "SUMMARY:No start", "END:VEVENT", "END:VCALENDAR"
].join("\r\n");

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>ELA 7 Announcements</title>
<entry><id>tag:school,2026:/announcement_1</id><title>Field trip forms due Friday</title><updated>2026-12-10T14:00:00Z</updated>
<author><name>Ms. Smith</name></author><link rel="alternate" href="https://school.example.instructure.com/courses/1/discussion_topics/9"/>
<content type="html">&lt;p&gt;Please return the signed form &amp;amp; $5 by Friday.&lt;/p&gt;&lt;p&gt;Thank you!&lt;/p&gt;</content></entry>
<entry><id>tag:school,2026:/announcement_2</id><title><![CDATA[Reading log reminder]]></title><published>2026-12-08T09:00:00Z</published>
<link href="http://insecure.example/not-https"/><summary>Log 20 minutes a night.</summary></entry></feed>`;

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Math</title><item><title>Test moved</title><pubDate>Wed, 09 Dec 2026 12:00:00 GMT</pubDate>
<link>https://school.example.instructure.com/courses/2/discussion_topics/4</link><guid>g-4</guid><description>The test is now Thursday.</description></item></channel></rss>`;

test("a Canvas feed link is only accepted when it points at Canvas itself", () => {
  const ok = "https://school.example.instructure.com/feeds/calendars/user_AbC123.ics";
  assert.equal(assertCanvasFeedUrl(ok).hostname, "school.example.instructure.com");
  assert.equal(assertCanvasFeedUrl("  " + ok + "  ").pathname, "/feeds/calendars/user_AbC123.ics", "pasted whitespace is fine");
  assert.equal(assertCanvasFeedUrl("https://canvas.myschool.org/feeds/courses/1/x.atom", { extraHosts: ["myschool.org"] }).hostname, "canvas.myschool.org");
  [
    ["http://school.instructure.com/feeds/calendars/u.ics", /https/],
    ["https://instructure.com.evil.example/feeds/calendars/u.ics", /does not point at Canvas/],
    ["https://evilinstructure.com/feeds/calendars/u.ics", /does not point at Canvas/],
    ["https://169.254.169.254/feeds/calendars/u.ics", /does not point at Canvas/],
    ["https://localhost/feeds/calendars/u.ics", /does not point at Canvas/],
    ["https://school.instructure.com:8443/feeds/calendars/u.ics", /does not point at Canvas/],
    ["https://user:pass@school.instructure.com/feeds/calendars/u.ics", /login/],
    ["https://school.instructure.com/courses/1", /\/feeds\//],
    ["not a link", /doesn't look like a link/],
    ["", /doesn't look like a link/]
  ].forEach(([link, message]) => assert.throws(() => assertCanvasFeedUrl(link), message, link));
  assert.throws(() => assertCanvasFeedUrl("https://localhost/feeds/x.ics"), /does not point at Canvas/, "local hosts are refused unless a test allows them");
  assert.equal(assertCanvasFeedUrl("http://127.0.0.1:5000/feeds/calendars/u.ics", { allowLocal: true }).hostname, "127.0.0.1");
});

test("a stored link is encrypted, can be opened only with the key, and never appears in what the browser gets", () => {
  const link = "https://school.example.instructure.com/feeds/calendars/user_SECRETTOKEN.ics";
  const sealed = sealUrl("a-key", link);
  assert.ok(!sealed.includes("SECRETTOKEN") && !sealed.includes("instructure"));
  assert.equal(openUrl("a-key", sealed), link);
  assert.throws(() => openUrl("another-key", sealed));
  assert.throws(() => openUrl("a-key", "garbage"));
  assert.notEqual(sealUrl("a-key", link), sealed, "a fresh random IV every time");
  const feed = { id: "f1", kind: "calendar", child: "Ana", label: "Ana", enc: sealed, host: "school.example.instructure.com", addedAt: "2026-12-14T00:00:00Z" };
  assert.deepEqual(Object.keys(publicFeed(feed)).sort(), ["addedAt", "child", "host", "id", "kind", "label"]);
  const forBrowser = plansForBrowser({ tasks: [1], canvasFeeds: [feed] });
  assert.ok(!JSON.stringify(forBrowser).includes(sealed) && !JSON.stringify(forBrowser).includes("enc"));
  assert.deepEqual(forBrowser.tasks, [1]);
  assert.deepEqual(plansForBrowser({ tasks: [] }), { tasks: [] });
});

test("a save of the Plan from the browser cannot change, add or drop the stored Canvas links", () => {
  const stored = { tasks: [], canvasFeeds: [{ id: "f1", enc: "sealed" }] };
  assert.deepEqual(plansWithStoredFeeds({ tasks: [{ id: "t" }], canvasFeeds: [{ id: "evil", enc: "x" }] }, stored), { tasks: [{ id: "t" }], canvasFeeds: [{ id: "f1", enc: "sealed" }] });
  assert.deepEqual(plansWithStoredFeeds({ tasks: [], canvasFeeds: [] }, stored).canvasFeeds, [{ id: "f1", enc: "sealed" }], "an emptied list from the browser does not delete them");
  assert.deepEqual(plansWithStoredFeeds({ tasks: [], canvasFeeds: [{ id: "evil" }] }, { tasks: [] }), { tasks: [] }, "nothing stored: nothing the browser sends is kept");
  assert.deepEqual(plansWithStoredFeeds(undefined, undefined), {});
});

test("the assignments calendar is read: due time, all-day dates, course in brackets, folded lines, escaped commas, and events with no start are skipped", () => {
  const events = parseIcs(ICS);
  assert.deepEqual(events.map((event) => event.uid), ["event-assignment-101", "event-calendar-event-55", "event-assignment-102"]);
  const essay = events[0];
  assert.equal(essay.title, "Essay 3 - Argument, with evidence");
  assert.equal(essay.course, "ELA 7 - Smith");
  assert.deepEqual(essay.start, { iso: "2026-12-15T04:59:00Z", allDay: false });
  assert.equal(essay.url, "https://school.example.instructure.com/courses/1/assignments/101");
  assert.equal(essay.description, "Write 500 words.\nUse two sources.");
  assert.deepEqual(events[1].start, { date: "2026-12-18", allDay: true });
  assert.equal(events[1].course, "");
  assert.deepEqual(events[2].start, { local: "2026-12-16T23:59", allDay: false, tzid: "America/New_York" });
  assert.equal(events[2].title, "Quiz 5", "a folded line is joined back before it is read");
  assert.equal(events[2].course, "Math 7");
  assert.deepEqual(parseIcs(""), []);
  assert.deepEqual(parseIcs("garbage"), []);
});

test("time and title helpers", () => {
  assert.deepEqual(parseIcsTime("20261215T235900Z"), { iso: "2026-12-15T23:59:00Z", allDay: false });
  assert.equal(parseIcsTime("nonsense"), null);
  assert.deepEqual(splitCourse("Read ch. 4 [Science 7]"), { title: "Read ch. 4", course: "Science 7" });
  assert.deepEqual(splitCourse("No course here"), { title: "No course here", course: "" });
  assert.deepEqual(splitCourse("[Only course]"), { title: "Only course", course: "Only course" });
});

test("announcement feeds (Atom and RSS) are read into plain text, with only https links kept", () => {
  const atom = parseAnnouncementFeed(ATOM);
  assert.equal(atom.length, 2);
  assert.equal(atom[0].title, "Field trip forms due Friday");
  assert.equal(atom[0].author, "Ms. Smith");
  assert.equal(atom[0].at, "2026-12-10T14:00:00.000Z");
  assert.equal(atom[0].body, "Please return the signed form & $5 by Friday.\nThank you!");
  assert.equal(atom[0].link, "https://school.example.instructure.com/courses/1/discussion_topics/9");
  assert.equal(atom[1].title, "Reading log reminder", "CDATA titles work");
  assert.equal(atom[1].link, "", "an http link is dropped");
  assert.equal(atom[1].at, "2026-12-08T09:00:00.000Z");
  const rss = parseAnnouncementFeed(RSS);
  assert.deepEqual(rss.map((item) => [item.title, item.body, item.link, item.at]), [["Test moved", "The test is now Thursday.", "https://school.example.instructure.com/courses/2/discussion_topics/4", "2026-12-09T12:00:00.000Z"]]);
  assert.deepEqual(parseAnnouncementFeed("<html>not a feed</html>"), []);
});

test("an announcement's HTML becomes safe plain text (no tags, scripts or styles survive)", () => {
  assert.equal(htmlToText('<p>Hi <b>all</b></p><script>alert(1)</script><style>p{}</style><p>Line&nbsp;two &lt;3</p>'), "Hi all\nLine two <3");
});

function stubServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test("reading a feed: a redirect, a refused link, an oversized feed and an unreachable host each give a plain message without the link in it", async () => {
  const { server, base } = await stubServer((req, res) => {
    if (req.url.split("?")[0] === "/redirect") { res.writeHead(302, { location: "http://169.254.169.254/" }); return res.end(); }
    if (req.url.split("?")[0] === "/gone") { res.writeHead(404); return res.end(); }
    if (req.url.split("?")[0] === "/boom") { res.writeHead(500); return res.end(); }
    if (req.url.split("?")[0] === "/big") { res.writeHead(200, { "content-length": String(4 * 1024 * 1024) }); return res.end(); }
    res.writeHead(200); res.end("BEGIN:VCALENDAR\nEND:VCALENDAR");
  });
  try {
    await assert.rejects(fetchFeedText(`${base}/redirect?token=SECRET`), (error) => /sent that link somewhere else/.test(error.message) && !error.message.includes("SECRET") && error.statusCode === 502);
    await assert.rejects(fetchFeedText(`${base}/gone?token=SECRET`), (error) => /does not accept that link any more/.test(error.message) && !error.message.includes("SECRET") && error.statusCode === 422);
    await assert.rejects(fetchFeedText(`${base}/boom`), /error \(500\)/);
    await assert.rejects(fetchFeedText(`${base}/big`), /too large/);
    assert.match(await fetchFeedText(`${base}/fine`), /VCALENDAR/);
  } finally { server.close(); }
  await assert.rejects(fetchFeedText("http://127.0.0.1:1/feeds/x.ics?token=SECRET"), (error) => /Could not reach Canvas/.test(error.message) && !error.message.includes("SECRET"));
});

// ---- the server routes, against a fake Canvas on this machine ---------------------------------------------------------------------------------

test("Canvas routes: connect, list without the link, read assignments and announcements (cached), refuse a bad link, delete, and a Plan save cannot touch the links", async () => {
  let hits = 0;
  const { server: canvas, base } = await stubServer((req, res) => {
    hits += 1;
    if (req.url.startsWith("/feeds/calendars/user_ok.ics")) { res.writeHead(200, { "content-type": "text/calendar" }); return res.end(ICS); }
    if (req.url.startsWith("/feeds/courses/1/announcements.atom")) { res.writeHead(200, { "content-type": "application/atom+xml" }); return res.end(ATOM); }
    if (req.url.startsWith("/feeds/courses/2/announcements.rss")) { res.writeHead(200); return res.end(RSS); }
    if (req.url.startsWith("/feeds/calendars/user_expired.ics")) { res.writeHead(401); return res.end(); }
    res.writeHead(200); res.end("<html>a login page</html>");
  });
  const app = await startTestServer({ LINK_ENCRYPTION_KEY: "test-link-encryption-key-with-enough-entropy", CANVAS_ALLOW_LOCAL_HOSTS: "true" });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "canvas-parent@example.com", password: "Canvas-Parent-Password-123!", name: "Canvas Parent", householdName: "Canvas Household", country: "US" }) });
    assert.equal(signup.status, 201);
    const cookie = signup.cookie;
    const call = (path, options = {}) => app.request(path, { ...options, headers: { cookie, ...(options.headers || {}) } });
    const post = (body) => call("/api/canvas/feeds", { method: "POST", body: JSON.stringify(body) });

    assert.equal((await app.request("/api/canvas/feeds")).status, 401, "needs a session");
    assert.equal((await app.request("/api/canvas/items")).status, 401);
    assert.deepEqual((await call("/api/canvas/feeds")).body, { configured: true, feeds: [] });

    // refused links
    assert.equal((await post({ kind: "calendar", child: "Ana", url: "https://evil.example.com/feeds/calendars/user_ok.ics" })).status, 400);
    assert.equal((await post({ kind: "calendar", child: "", url: `${base}/feeds/calendars/user_ok.ics` })).status, 400, "a child's name is required");
    assert.equal((await post({ kind: "announcements", child: "Ana", label: "", url: `${base}/feeds/courses/1/announcements.atom` })).status, 400, "a course name is required for announcements");
    const expired = await post({ kind: "calendar", child: "Ana", url: `${base}/feeds/calendars/user_expired.ics?secret=ZZZ` });
    assert.equal(expired.status, 422);
    assert.ok(!JSON.stringify(expired.body).includes("ZZZ"), "the link is never echoed");
    const wrongKind = await post({ kind: "calendar", child: "Ana", url: `${base}/feeds/courses/1/announcements.atom` });
    assert.equal(wrongKind.status, 422);
    assert.match(wrongKind.body.error, /did not give a calendar/);
    const notAFeed = await post({ kind: "announcements", child: "Ana", label: "ELA", url: `${base}/feeds/calendars/user_login.ics` });
    assert.equal(notAFeed.status, 422);
    assert.deepEqual((await call("/api/canvas/feeds")).body.feeds, [], "nothing was saved by the refused ones");

    // connect three
    const calendar = await post({ kind: "calendar", child: "Ana", url: `${base}/feeds/calendars/user_ok.ics?token=TOPSECRET` });
    assert.equal(calendar.status, 200, JSON.stringify(calendar.body));
    assert.equal(calendar.body.found, 3);
    assert.equal((await post({ kind: "announcements", child: "Ana", label: "ELA 7", url: `${base}/feeds/courses/1/announcements.atom` })).status, 200);
    const third = await post({ kind: "announcements", child: "Ana", label: "Math 7", url: `${base}/feeds/courses/2/announcements.rss` });
    assert.equal(third.status, 200);
    assert.equal(third.body.feeds.length, 3);
    const listed = await call("/api/canvas/feeds");
    assert.deepEqual(listed.body.feeds.map((feed) => [feed.kind, feed.child, feed.label]), [["calendar", "Ana", "Ana"], ["announcements", "Ana", "ELA 7"], ["announcements", "Ana", "Math 7"]]);
    assert.ok(!JSON.stringify(listed.body).includes("TOPSECRET") && !JSON.stringify(listed.body).includes("enc"), "the list never carries the link");

    // the browser's private data carries the feeds without links, and a save cannot change them
    const privateData = await call("/api/private-data");
    assert.equal(privateData.body.plans.canvasFeeds.length, 3);
    assert.ok(!JSON.stringify(privateData.body).includes("TOPSECRET") && !JSON.stringify(privateData.body).includes('"enc"'));
    const saved = await call("/api/private-data/plans", { method: "PUT", body: JSON.stringify({ tasks: [{ id: "t1", title: "x" }], canvasFeeds: [] }) });
    assert.equal(saved.status, 200);
    assert.equal((await call("/api/canvas/feeds")).body.feeds.length, 3, "an emptied list from the browser did not delete the links");
    assert.deepEqual((await call("/api/private-data")).body.plans.tasks, [{ id: "t1", title: "x" }], "the Plan itself did save");

    // reading: assignments + announcements, then cached
    const before = hits;
    const items = await call("/api/canvas/items");
    assert.equal(items.status, 200);
    assert.equal(items.body.assignments.length, 3);
    assert.equal(items.body.assignments[0].child, "Ana");
    assert.equal(items.body.announcements.length, 3);
    assert.deepEqual(items.body.announcements.map((item) => item.title), ["Field trip forms due Friday", "Test moved", "Reading log reminder"], "newest first");
    assert.equal(items.body.announcements[0].course, "ELA 7");
    assert.deepEqual(items.body.errors, []);
    assert.deepEqual(items.body.status.map((entry) => [entry.kind, entry.ok, entry.count]).sort(), [["announcements", true, 1], ["announcements", true, 2], ["calendar", true, 3]], "each link reports how many items it gave");
    assert.ok(items.body.status.every((entry) => /^\d{4}-\d\d-\d\dT/.test(entry.readAt)), "and when it was read");
    assert.equal(hits - before, 3, "one read per feed");
    await call("/api/canvas/items");
    assert.equal(hits - before, 3, "the second look is served from the 20-minute cache");
    await call("/api/canvas/items?refresh=1");
    assert.equal(hits - before, 6, "refresh reads again");

    // another person cannot see or remove these
    const other = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "canvas-other@example.com", password: "Canvas-Other-Password-123!", name: "Other", householdName: "Other Household", country: "US" }) });
    assert.deepEqual((await app.request("/api/canvas/feeds", { headers: { cookie: other.cookie } })).body.feeds, []);
    assert.equal((await app.request(`/api/canvas/feeds/${calendar.body.feeds[0].id}`, { method: "DELETE", headers: { cookie: other.cookie } })).status, 404);

    // delete one
    const removed = await call(`/api/canvas/feeds/${third.body.feeds[2].id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.feeds.length, 2);
    assert.equal((await call(`/api/canvas/feeds/${third.body.feeds[2].id}`, { method: "DELETE" })).status, 404);
    assert.equal((await call("/api/canvas/items")).body.announcements.length, 2);
  } finally {
    await app.stop();
    canvas.close();
  }
});

test("Canvas routes say so plainly when the server has no encryption key, and never store anything", async () => {
  const app = await startTestServer({ LINK_ENCRYPTION_KEY: "", CANVAS_ALLOW_LOCAL_HOSTS: "true" });
  try {
    const signup = await app.request("/api/auth/signup", { method: "POST", body: JSON.stringify({ email: "canvas-nokey@example.com", password: "Canvas-NoKey-Password-123!", name: "No Key", householdName: "No Key Household", country: "US" }) });
    const cookie = signup.cookie;
    assert.deepEqual((await app.request("/api/canvas/feeds", { headers: { cookie } })).body, { configured: false, feeds: [] });
    const attempt = await app.request("/api/canvas/feeds", { method: "POST", headers: { cookie }, body: JSON.stringify({ kind: "calendar", child: "Ana", url: "http://127.0.0.1:1/feeds/calendars/x.ics" }) });
    assert.equal(attempt.status, 503);
    assert.deepEqual((await app.request("/api/canvas/items", { headers: { cookie } })).body, { configured: false, assignments: [], announcements: [], errors: [] });
  } finally { await app.stop(); }
});

test("announcement text keeps a link's address when its words are not the address; an assignment listed twice appears once; titles are tidied", () => {
  assert.equal(htmlToText('<p>Sign up <a href="https://forms.example.com/s/1">here</a> or see <a href="https://school.example.com/x">https://school.example.com/x</a>.</p>'), "Sign up here (https://forms.example.com/s/1) or see https://school.example.com/x.");
  assert.equal(htmlToText('<a href="javascript:alert(1)">click</a>'), "click", "only http(s) links are kept");
  const twice = parseIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:same-1", "DTSTART:20261215T045900Z", "SUMMARY:Lab report &amp; graph [Science 7]", "END:VEVENT", "BEGIN:VEVENT", "UID:same-1", "DTSTART:20261215T045900Z", "SUMMARY:Lab report &amp; graph [Science 7]", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
  assert.equal(twice.length, 1);
  assert.equal(twice[0].title, "Lab report & graph");
});
