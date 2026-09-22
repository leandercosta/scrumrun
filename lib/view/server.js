"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");

const MIME = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
});

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function safeResolve(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]).replace(/^\/+/, "");
  const target = path.resolve(root, decoded || "view.html");
  const rootResolved = path.resolve(root);
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) return null;
  return target;
}

function requestHandler(root) {
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Allow": "GET, HEAD" });
      return res.end("Method Not Allowed");
    }
    const target = safeResolve(root, req.url || "/");
    if (!target) {
      res.writeHead(400);
      return res.end("Bad path");
    }
    let filePath = target;
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "view.html");
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    res.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  };
}

function listen(root, { host = "127.0.0.1", port = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(requestHandler(root));
    let attempts = 0;
    const tryPort = (p) => {
      server.once("error", (err) => {
        // Only retry sequentially when the user asked for a specific port; port 0
        // means "let the OS pick", so a collision there is genuinely fatal.
        if (err.code === "EADDRINUSE" && p !== 0 && attempts < 20) {
          attempts += 1;
          setImmediate(() => tryPort(p + 1));
        } else {
          reject(err);
        }
      });
      server.listen(p, host, () => {
        const addr = server.address();
        resolve({ server, port: (addr && addr.port) || p, host });
      });
    };
    tryPort(port);
  });
}

function openInBrowser(url) {
  const platform = process.platform;
  if (platform === "darwin") return spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  if (platform === "win32") return spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
  return spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
}

async function view(projectRoot, { port = 0, host = "127.0.0.1", autoOpen = true, logger = console } = {}) {
  const root = path.join(projectRoot, ".scrumrun");
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`ScrumRun project not found at ${root}. Run \`scrumrun init\` first.`);
  }
  const viewFile = path.join(root, "view.html");
  if (!fs.existsSync(viewFile)) {
    throw new Error(`view.html is missing at ${viewFile}. Run \`scrumrun update --project\` to copy the latest template.`);
  }
  const { server, port: boundPort } = await listen(root, { host, port });
  const url = `http://${host}:${boundPort}/view.html`;
  logger.log(`ScrumRun view running at ${url}`);
  logger.log("Press Ctrl+C to stop.");
  if (autoOpen) {
    try { openInBrowser(url); } catch { /* non-fatal */ }
  }
  return { server, url, port: boundPort, host };
}

module.exports = { view, listen, requestHandler, safeResolve, openInBrowser };
