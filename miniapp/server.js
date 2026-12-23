"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { handleMiniAppApi } = require("./lib/miniapp");
const { handleWebhook, handleScheduler, handleMigration } = require("./lib/telegram-host");
const { enabled: databaseEnabled } = require("./lib/database");

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIRECTORY = path.join(__dirname, "public");

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(body);
}

function readJson(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) {
        reject(new Error("Request too large"));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    request.on("error", reject);
  });
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function serveStatic(request, response, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Invalid path" });
    return;
  }
  const relative = decoded === "/" || decoded === "/miniapp.html"
    ? "index.html"
    : decoded.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIRECTORY, relative);
  if (filePath !== PUBLIC_DIRECTORY && !filePath.startsWith(PUBLIC_DIRECTORY + path.sep)) {
    sendJson(response, 403, { error: "Forbidden" });
    return;
  }
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      sendJson(response, 404, { error: "Not found" });
      return;
    }
    const extension = path.extname(filePath);
    response.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Content-Length": stats.size,
      "Cache-Control": extension === ".html" ? "no-cache" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => response.destroy());
    stream.pipe(response);
  });
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/api/health")
      sendJson(response, 200, {
        ok: true,
        miniApp: true,
        hostedBots: true,
        database: databaseEnabled,
        webhookConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET),
        cronConfigured: Boolean(process.env.CRON_SECRET)
      });
    else if (url.pathname === "/api/telegram/migrate")
      await handleMigration(request, response, { readJson, sendJson });
    else if (url.pathname === "/api/telegram/scheduler")
      await handleScheduler(request, response, { sendJson });
    else if (url.pathname.startsWith("/api/telegram/")) {
      const match = url.pathname.match(/^\/api\/telegram\/(en|uz)$/);
      if (match)
        await handleWebhook(request, response, match[1], { readJson, sendJson });
      else
        sendJson(response, 404, { error: "Not found" });
    }
    else if (url.pathname.startsWith("/api/miniapp/"))
      await handleMiniAppApi(request, response, url.pathname, { sendJson, readJson });
    else if (url.pathname.startsWith("/api/"))
      sendJson(response, 404, { error: "Not found" });
    else if (["GET", "HEAD"].includes(request.method))
      serveStatic(request, response, url.pathname);
    else
      sendJson(response, 405, { error: "Method not allowed" });
  } catch (error) {
    if (!response.headersSent)
      sendJson(response, 400, { error: error.message === "Request too large" ? "Request too large" : "Bad request" });
    else
      response.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Eslatmachi Mini App listening on port ${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
