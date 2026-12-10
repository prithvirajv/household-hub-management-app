const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// The deploy script's layout gate, exercised for real: the actual scripts/deploy-cloud-run.sh is copied into a temp folder next to a stub
// check-layout.js that exits with a chosen code, with a stub `gcloud` first on PATH. LAYOUT_CHECK_ONLY=true makes the script stop right after the
// gate, so no case can ever reach a real deploy.
const DEPLOY_SCRIPT = path.join(__dirname, "..", "scripts", "deploy-cloud-run.sh");

function runGate({ checkerExit, env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-gate-"));
  try {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "gcloud"), "#!/bin/sh\necho 'gcloud must never be called by the gate test' >&2\nexit 99\n", { mode: 0o755 });
    fs.copyFileSync(DEPLOY_SCRIPT, path.join(dir, "deploy-cloud-run.sh"));
    fs.copyFileSync(path.join(__dirname, "..", "scripts", "deploy-lib.sh"), path.join(dir, "deploy-lib.sh"));
    const marker = path.join(dir, "checker-ran");
    fs.writeFileSync(path.join(dir, "check-layout.js"), `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran");\nconsole.log("FAIL  stub page: page is 900px wide on a 768px screen");\nprocess.exit(${checkerExit});\n`);
    const result = spawnSync("bash", [path.join(dir, "deploy-cloud-run.sh")], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PROJECT_ID: "test-project", LAYOUT_CHECK_ONLY: "true", ...env }
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, checkerRan: fs.existsSync(marker) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a failing layout check (exit 1) stops the deploy with a clear message", () => {
  const result = runGate({ checkerExit: 1 });
  assert.equal(result.status, 1, `the script must exit 1; stderr: ${result.stderr}`);
  assert.ok(result.checkerRan);
  assert.match(result.stderr, /Layout check failed/);
  assert.match(result.stderr, /SKIP_LAYOUT_CHECK=true/, "it says how to go on anyway");
});

test("a passing layout check lets the deploy go on", () => {
  const result = runGate({ checkerExit: 0 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.checkerRan);
  assert.doesNotMatch(result.stderr, /Layout check failed|WARNING/);
});

test("a checker that cannot run (exit 2: no browser, no dependency) only warns; the deploy goes on", () => {
  const result = runGate({ checkerExit: 2 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /WARNING: the layout check could not run \(exit 2\)/);
});

test("SKIP_LAYOUT_CHECK=true does not even start the checker, even one that would fail", () => {
  const result = runGate({ checkerExit: 1, env: { SKIP_LAYOUT_CHECK: "true" } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.checkerRan, false);
});

test("SETUP_ONLY deploys (infrastructure only) skip the gate too", () => {
  const result = runGate({ checkerExit: 1, env: { SETUP_ONLY: "true" } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.checkerRan, false);
});
