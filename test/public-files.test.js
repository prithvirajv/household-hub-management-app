const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");
const { startTestServer } = require("./helpers");

const get = (url, headers = {}) => new Promise((resolve, reject) => {
  http.get(url, { headers }, (res) => {
    const parts = [];
    res.on("data", (part) => parts.push(part));
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, size: Buffer.concat(parts).length }));
  }).on("error", reject);
});

test("only the app's own files are served: server code, notes, scripts and git data are not", async () => {
  const app = await startTestServer();
  try {
    const at = (path) => `${app.baseUrl}${path}`;
    for (const path of ["/", "/index.html", "/welcome.html", "/calculators.html", "/app.js?v=1", "/styles.css", "/sw.js", "/manifest.webmanifest", "/lib/shared-logic.js", "/assets/favicon.svg", "/assets/icon-192.png"]) {
      assert.equal((await get(at(path))).status, 200, path);
    }
    for (const path of ["/server/index.js", "/server/schema.sql", "/docs/SOPS.md", "/scripts/deploy-cloud-run.sh", "/test/helpers.js", "/package.json", "/package-lock.json", "/Dockerfile", "/.git/config", "/.claude/launch.json", "/.github/workflows/ci.yml",
      "/README.md", "/k8s/secret.example.yaml", "/lib/..%2fserver%2findex.js", "/assets/..%2fpackage.json", "/assets/%2e%2e/package.json", "/SERVER/index.js", "/node_modules/express/package.json"]) {
      assert.equal((await get(at(path))).status, 404, path);
    }
  } finally { await app.stop(); }
});

test("text files go out compressed and are not sent again to a browser that has them", async () => {
  const app = await startTestServer();
  try {
    const plain = await get(`${app.baseUrl}/app.js`);
    const small = await get(`${app.baseUrl}/app.js`, { "accept-encoding": "gzip, br" });
    assert.equal(small.headers["content-encoding"], "br");
    assert.ok(small.size < plain.size / 3, `${small.size} of ${plain.size}`);
    assert.equal((await get(`${app.baseUrl}/app.js`, { "accept-encoding": "gzip" })).headers["content-encoding"], "gzip");
    assert.equal(small.headers["cache-control"], "no-cache");
    const again = await get(`${app.baseUrl}/app.js`, { "accept-encoding": "gzip, br", "if-none-match": small.headers.etag });
    assert.deepEqual([again.status, again.size], [304, 0]);
  } finally { await app.stop(); }
});
