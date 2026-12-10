const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The deploy helpers (retry on a network timeout, the live check) and rollback.sh, run for real against stub `gcloud` and `curl` programs first on
// PATH. Nothing here can reach Google Cloud or the live site.
const SCRIPTS = path.join(__dirname, "..", "scripts");

function sandbox(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-tools-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  Object.entries(files).forEach(([name, body]) => fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 }));
  return { dir, bin, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const run = (box, script, env = {}, input) => spawnSync("bash", ["-c", script], {
  cwd: box.dir, encoding: "utf8", input, env: { ...process.env, PATH: `${box.bin}:${process.env.PATH}`, GCLOUD_RETRY_SLEEP: "0", LIVE_CHECK_SLEEP: "0", ...env }
});

// A stub gcloud that fails the first N calls with a given message, then succeeds; it counts its calls in a file.
const flakyGcloud = (dir, failures, message) => `#!/bin/sh\ncount=$(cat "${dir}/calls" 2>/dev/null || echo 0)\ncount=$((count+1))\necho $count > "${dir}/calls"\nif [ $count -le ${failures} ]; then echo "${message}" >&2; exit 1; fi\necho "gcloud ok: $*"\nexit 0\n`;

test("gcloud_retry tries again after a network timeout and then succeeds", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), flakyGcloud(box.dir, 2, "ERROR: gcloud crashed (ReadTimeout): HTTPSConnectionPool read timed out"), { mode: 0o755 });
    const result = run(box, `source ${SCRIPTS}/deploy-lib.sh; gcloud_retry run deploy svc`);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(box.dir, "calls"), "utf8").trim(), "3", "two failures, then the good call");
    assert.match(result.stderr, /trying again \(1\/2\)/);
    assert.match(result.stdout, /gcloud ok: run deploy svc/);
  } finally { box.cleanup(); }
});

test("gcloud_retry gives up after GCLOUD_RETRIES network failures and returns gcloud's own exit code", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), `#!/bin/sh\ncount=$(cat "${box.dir}/calls" 2>/dev/null || echo 0)\necho $((count+1)) > "${box.dir}/calls"\necho "ConnectTimeout talking to google" >&2\nexit 7\n`, { mode: 0o755 });
    const result = run(box, `source ${SCRIPTS}/deploy-lib.sh; gcloud_retry builds submit; echo "exit=$?"`, { GCLOUD_RETRIES: "1" });
    assert.equal(fs.readFileSync(path.join(box.dir, "calls"), "utf8").trim(), "2", "one try plus one retry");
    assert.match(result.stdout, /exit=7/);
  } finally { box.cleanup(); }
});

test("gcloud_retry never retries a real error (a bad flag, a permission, a failed build)", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), flakyGcloud(box.dir, 5, "ERROR: (gcloud.run.deploy) PERMISSION_DENIED: caller does not have permission"), { mode: 0o755 });
    const result = run(box, `source ${SCRIPTS}/deploy-lib.sh; gcloud_retry run deploy svc; echo "exit=$?"`);
    assert.equal(fs.readFileSync(path.join(box.dir, "calls"), "utf8").trim(), "1", "one call only");
    assert.match(result.stdout, /exit=1/);
    assert.doesNotMatch(result.stderr, /trying again/);
  } finally { box.cleanup(); }
});

// curl stub: answers /readyz with CODE and index.html with PAGE (read from files so a test can change them).
const curlStub = (dir) => `#!/bin/sh\nfor last; do :; done\ncase "$last" in\n  */readyz) cat "${dir}/readyz" ;;\n  */index.html) cat "${dir}/page" ;;\nesac\n`;

test("verify_live passes when every domain answers 200 and serves the expected app.js version", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "curl"), curlStub(box.dir), { mode: 0o755 });
    fs.writeFileSync(path.join(box.dir, "readyz"), "200");
    fs.writeFileSync(path.join(box.dir, "page"), '<script src="/app.js?v=20261213-2"></script>');
    const result = run(box, `source ${SCRIPTS}/deploy-lib.sh; verify_live "a.example b.example" "app.js?v=20261213-2"; echo "exit=$?"`);
    assert.match(result.stdout, /ok    a\.example: \/readyz 200, serving app\.js\?v=20261213-2/);
    assert.match(result.stdout, /ok    b\.example/);
    assert.match(result.stdout, /exit=0/);
  } finally { box.cleanup(); }
});

test("verify_live fails when a domain is up but still serves the old version, or does not answer 200", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "curl"), curlStub(box.dir), { mode: 0o755 });
    fs.writeFileSync(path.join(box.dir, "readyz"), "200");
    fs.writeFileSync(path.join(box.dir, "page"), '<script src="/app.js?v=20261212-1"></script>');
    let result = run(box, `source ${SCRIPTS}/deploy-lib.sh; verify_live "a.example" "app.js?v=20261213-2"; echo "exit=$?"`, { LIVE_CHECK_TRIES: "2" });
    assert.match(result.stderr, /FAIL  a\.example: \/readyz 200, app\.js\?v=20261213-2 not served/);
    assert.match(result.stdout, /exit=1/);
    fs.writeFileSync(path.join(box.dir, "readyz"), "503");
    result = run(box, `source ${SCRIPTS}/deploy-lib.sh; verify_live "a.example" ""; echo "exit=$?"`, { LIVE_CHECK_TRIES: "2" });
    assert.match(result.stderr, /FAIL  a\.example: \/readyz 503/);
    assert.match(result.stdout, /exit=1/);
  } finally { box.cleanup(); }
});

test("the deploy script wraps the build, deploy and API-enable steps in gcloud_retry and ends with the live check", () => {
  const deploy = fs.readFileSync(path.join(SCRIPTS, "deploy-cloud-run.sh"), "utf8");
  ["gcloud_retry services enable", "gcloud_retry builds submit", 'gcloud_retry run deploy "${DEPLOY_ARGS[@]}"'].forEach((piece) => assert.ok(deploy.includes(piece), piece));
  assert.ok(deploy.includes("verify_live") && deploy.includes("SKIP_LIVE_CHECK") && deploy.includes("LIVE_CHECK_DOMAINS"));
  assert.ok(deploy.lastIndexOf("verify_live") > deploy.indexOf('echo "Cloud Run URL'), "the live check comes last");
});

const rollbackGcloud = (dir) => `#!/bin/sh\necho "$*" >> "${dir}/gcloud-calls"\ncase "$*" in\n  *"services describe"*) echo familyloop-00396-hlr ;;\n  *"revisions list"*) echo "REVISION CREATED READY"; echo "familyloop-00396-hlr 2026-12-13 True"; echo "familyloop-00395-vk2 2026-12-12 True" ;;\n  *"revisions describe"*) case "$*" in *familyloop-00395-vk2*) exit 0 ;; *) exit 1 ;; esac ;;\n  *"update-traffic"*) echo "traffic moved" ;;\nesac\nexit 0\n`;

test("rollback.sh with no revision only lists, and changes nothing", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), rollbackGcloud(box.dir), { mode: 0o755 });
    const result = run(box, `${SCRIPTS}/rollback.sh`, { PROJECT_ID: "p" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /traffic goes to: familyloop-00396-hlr/);
    assert.match(result.stdout, /familyloop-00395-vk2/);
    assert.match(result.stdout, /Nothing changed/);
    assert.ok(!fs.readFileSync(path.join(box.dir, "gcloud-calls"), "utf8").includes("update-traffic"));
  } finally { box.cleanup(); }
});

test("rollback.sh refuses without confirmation, rejects an unknown revision, and with --yes moves 100% of traffic then checks the domains", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), rollbackGcloud(box.dir), { mode: 0o755 });
    fs.writeFileSync(path.join(box.bin, "curl"), `#!/bin/sh\nprintf 200\n`, { mode: 0o755 });
    let result = run(box, `${SCRIPTS}/rollback.sh familyloop-00395-vk2 </dev/null`, { PROJECT_ID: "p" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Refusing to switch traffic without a terminal/);
    result = run(box, `${SCRIPTS}/rollback.sh familyloop-99999-zzz --yes`, { PROJECT_ID: "p" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No revision called familyloop-99999-zzz/);
    assert.ok(!fs.readFileSync(path.join(box.dir, "gcloud-calls"), "utf8").includes("update-traffic"), "nothing moved so far");
    result = run(box, `${SCRIPTS}/rollback.sh familyloop-00395-vk2 --yes`, { PROJECT_ID: "p", LIVE_CHECK_DOMAINS: "a.example" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(fs.readFileSync(path.join(box.dir, "gcloud-calls"), "utf8"), /update-traffic familyloop .*--to-revisions familyloop-00395-vk2=100/);
    assert.match(result.stdout, /ok    a\.example/);
    assert.match(result.stdout, /To undo: scripts\/rollback\.sh familyloop-00396-hlr/);
  } finally { box.cleanup(); }
});

test("rollback.sh already on the revision does nothing; without PROJECT_ID it stops", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), rollbackGcloud(box.dir), { mode: 0o755 });
    const same = run(box, `${SCRIPTS}/rollback.sh familyloop-00396-hlr --yes`, { PROJECT_ID: "p" });
    assert.equal(same.status, 0);
    assert.match(same.stdout, /already takes all the traffic/);
    assert.ok(!fs.readFileSync(path.join(box.dir, "gcloud-calls"), "utf8").includes("update-traffic"));
    const noProject = run(box, `unset PROJECT_ID; ${SCRIPTS}/rollback.sh`, { PROJECT_ID: "" });
    assert.notEqual(noProject.status, 0);
  } finally { box.cleanup(); }
});

test("gcloud_retry behaves the same under the deploy script's strict mode (set -euo pipefail): a timeout is retried, a real failure still stops the caller", () => {
  const box = sandbox({});
  try {
    fs.writeFileSync(path.join(box.bin, "gcloud"), flakyGcloud(box.dir, 1, "ERROR: gcloud crashed (ReadTimeout): read timed out"), { mode: 0o755 });
    let result = run(box, `set -euo pipefail; source ${SCRIPTS}/deploy-lib.sh; gcloud_retry builds submit; echo reached`);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /reached/);
    fs.rmSync(path.join(box.dir, "calls"));
    fs.writeFileSync(path.join(box.bin, "gcloud"), flakyGcloud(box.dir, 9, "ERROR: invalid argument"), { mode: 0o755 });
    result = run(box, `set -euo pipefail; source ${SCRIPTS}/deploy-lib.sh; gcloud_retry builds submit; echo reached`);
    assert.notEqual(result.status, 0, "errexit still stops the deploy on a real failure");
    assert.doesNotMatch(result.stdout, /reached/);
  } finally { box.cleanup(); }
});
