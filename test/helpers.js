const { spawn } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");

// Ask the OS for a free port instead of guessing one at random: two test files starting at once (or a dev server) could land on the same
// guessed port, and the readiness check would then succeed against the OTHER server - which a different test later stops, closing the
// socket under this one ("other side closed") or leaving a run hanging.
function pickPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// What the server printed, kept (last ~4 KB) so a server that exits early says why instead of just "exited early".
function captureOutput(server) {
  const box = { text: "" };
  const keep = (chunk) => { box.text = (box.text + chunk).slice(-4000); };
  if (server.stdout) server.stdout.on("data", keep);
  if (server.stderr) server.stderr.on("data", keep);
  return box;
}

async function waitForServer(baseUrl, server, output) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (server && server.exitCode !== null) {
      const error = new Error(`Test server exited early (code ${server.exitCode})${output && output.text ? `\n--- server output ---\n${output.text.trim()}` : ""}`);
      error.exitedEarly = true;
      error.portTaken = Boolean(output && /EADDRINUSE|address already in use/i.test(output.text));
      throw error;
    }
    try {
      const response = await fetch(`${baseUrl}/readyz`);
      if (response.ok) return;
    } catch (_error) {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Test server did not become ready");
}

// The OS hands out a free port, it is released, and only then does the server bind it, so another test starting at the same moment can take it
// in between. When the server dies because its port was taken, try again with a new one; any other early exit fails with the server's own output.
async function startTestServer(env = {}) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await startTestServerOnce(env);
    } catch (error) {
      lastError = error;
      if (!error.portTaken) throw error;
    }
  }
  throw lastError;
}

async function startTestServerOnce(env = {}) {
  const port = await pickPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["server/index.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      MEMORY_DB: "true",
      NODE_ENV: "test",
      SESSION_SECRET: "test-session-secret-with-sufficient-entropy",
      APP_BASE_URL: baseUrl,
      SMTP_HOST: "",
      ...env
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const output = captureOutput(server);
  try {
    await waitForServer(baseUrl, server, output);
  } catch (error) {
    if (server.exitCode === null) server.kill("SIGKILL"); // never leave a half-started server behind
    throw error;
  }

  return {
    baseUrl,
    async stop() {
      if (server.exitCode !== null) return;
      server.kill("SIGTERM");
      // A server that ignores SIGTERM must not hang the whole run.
      const forceKill = setTimeout(() => server.kill("SIGKILL"), 5000);
      await once(server, "exit");
      clearTimeout(forceKill);
    },
    async request(path, options = {}) {
      const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: { "content-type": "application/json", ...(options.headers || {}) }
      });
      // Mirrors the client's own api() wrapper (app.js): most endpoints are
      // JSON, but a couple (the public shared-note page) send back real
      // HTML, so tests checking those need the actual markup rather than
      // the old always-{} fallback from a failed .json() parse.
      const responseContentType = response.headers.get("content-type") || "";
      const body = responseContentType.includes("application/json")
        ? await response.json().catch(() => ({}))
        : await response.text();
      const setCookies = typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [response.headers.get("set-cookie")].filter(Boolean);
      return {
        status: response.status,
        body,
        headers: response.headers,
        cookie: setCookies.map((cookie) => cookie.split(";")[0]).join("; ")
      };
    }
  };
}

function combineCookies(...cookieHeaders) {
  const cookies = new Map();
  cookieHeaders.filter(Boolean).forEach((header) => {
    header.split(";").map((item) => item.trim()).filter(Boolean).forEach((cookie) => {
      const separator = cookie.indexOf("=");
      cookies.set(cookie.slice(0, separator), cookie.slice(separator + 1));
    });
  });
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

module.exports = { startTestServer, combineCookies };
