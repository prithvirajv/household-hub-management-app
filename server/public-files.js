"use strict";

// The files a browser may fetch, and nothing else. The project folder also holds the server's code, the database layout, operations notes and
// scripts, so a file is served only when it is named here. Text files go out compressed, and a browser that already has the current copy is told
// so (304) without it being sent again.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { promisify } = require("node:util");

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

const PUBLIC_FILE = /^\/(?:index\.html|welcome\.html|calculators\.html|app\.js|styles\.css|sw\.js|manifest\.webmanifest|lib\/[a-z0-9-]+\.js|assets\/[A-Za-z0-9_][A-Za-z0-9_.-]*)$/;
const TEXT_TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function publicFiles(root, express) {
  const images = express.static(root, { index: false });
  const built = new Map(); // one compressed copy per file, rebuilt when the file changes

  async function load(file) {
    const stat = await fs.promises.stat(file);
    const version = `${stat.mtimeMs}:${stat.size}`;
    let entry = built.get(file);
    if (!entry || entry.version !== version) {
      const copies = fs.promises.readFile(file).then(async (plain) => ({
        plain,
        br: await brotli(plain, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } }),
        gzip: await gzip(plain),
        tag: crypto.createHash("sha256").update(plain).digest("base64url").slice(0, 22)
      }));
      entry = { version, copies };
      built.set(file, entry);
      copies.catch(() => built.delete(file));
    }
    return entry.copies;
  }

  return async function servePublicFile(req, res, next) {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const asked = req.path === "/" ? "/welcome.html" : req.path;
    if (!PUBLIC_FILE.test(asked)) return next();
    const type = TEXT_TYPES[path.extname(asked)];
    if (!type) return images(req, res, next);
    let copies;
    try {
      copies = await load(path.join(root, asked));
    } catch (error) {
      return next(error.code === "ENOENT" ? undefined : error);
    }
    const accepts = String(req.headers["accept-encoding"] || "");
    const encoding = /\bbr\b/.test(accepts) ? "br" : /\bgzip\b/.test(accepts) ? "gzip" : "";
    const etag = `"${copies.tag}${encoding ? `-${encoding}` : ""}"`;
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "no-cache"); // kept by the browser, but checked with the server every time, so a deploy is never hidden
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("ETag", etag);
    if (String(req.headers["if-none-match"] || "").split(",").map((value) => value.trim().replace(/^W\//, "")).includes(etag)) return res.status(304).end();
    const body = encoding ? copies[encoding] : copies.plain;
    if (encoding) res.setHeader("Content-Encoding", encoding);
    res.setHeader("Content-Length", body.length);
    res.end(req.method === "HEAD" ? undefined : body);
  };
}

module.exports = { publicFiles, PUBLIC_FILE };
