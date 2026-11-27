"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const dataDirectory = path.join(__dirname, "data");
const lockPath = path.join(dataDirectory, "supervisor.lock");
const logPath = path.join(dataDirectory, "supervisor.log");
const botPath = path.join(__dirname, "bot.js");
const children = new Map();
let stopping = false;

fs.mkdirSync(dataDirectory, { recursive: true });

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  process.stdout.write(line);
  try {
    fs.appendFileSync(logPath, line);
    if (fs.statSync(logPath).size > 1024 * 1024) {
      const content = fs.readFileSync(logPath, "utf8");
      fs.writeFileSync(logPath, content.slice(-512 * 1024));
    }
  } catch (error) {
    process.stderr.write(`Could not write supervisor log: ${error.message}\n`);
  }
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  if (fs.existsSync(lockPath)) {
    const pid = Number(fs.readFileSync(lockPath, "utf8"));
    if (pid && pid !== process.pid && running(pid)) {
      log(`Supervisor is already running with PID ${pid}.`);
      process.exit(0);
    }
    fs.rmSync(lockPath, { force: true });
  }
  fs.writeFileSync(lockPath, String(process.pid), { flag: "wx" });
}

function releaseLock() {
  try {
    if (fs.existsSync(lockPath) && Number(fs.readFileSync(lockPath, "utf8")) === process.pid)
      fs.rmSync(lockPath, { force: true });
  } catch {
    return;
  }
}

function requiredEnvironment() {
  const values = {
    english: process.env.ESLATMACHI_TOKEN_EN,
    uzbek: process.env.ESLATMACHI_TOKEN_UZ,
    google: process.env.ESLATMACHI_GEMINI_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  };
  const missing = Object.entries(values).filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) {
    console.error(`Missing bot credentials: ${missing.join(", ")}`);
    process.exit(1);
  }
  return values;
}

function pipeOutput(child, language) {
  let buffered = "";
  child.stdout.on("data", (chunk) => {
    buffered += chunk.toString("utf8");
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop();
    for (const line of lines.filter(Boolean))
      log(`[${language}] ${line}`);
  });
  child.stderr.on("data", (chunk) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/).filter(Boolean))
      log(`[${language}] ${line}`);
  });
}

function startBot(language, token, googleKey) {
  let restartDelay = 3000;
  const launch = () => {
    if (stopping)
      return;
    const child = spawn(process.execPath, [botPath], {
      env: {
        ...process.env,
        BOT_LANGUAGE: language,
        TELEGRAM_BOT_TOKEN: token,
        GEMINI_API_KEY: googleKey
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    children.set(language, child);
    log(`[${language}] Bot process started with PID ${child.pid}.`);
    pipeOutput(child, language);
    child.on("error", (error) => log(`[${language}] Process error: ${error.message}`));
    child.on("exit", (code, signal) => {
      children.delete(language);
      if (stopping)
        return;
      log(`[${language}] Bot stopped (code=${code}, signal=${signal}). Restarting in ${restartDelay / 1000}s.`);
      setTimeout(launch, restartDelay);
      restartDelay = Math.min(restartDelay * 2, 60000);
    });
    setTimeout(() => { restartDelay = 3000; }, 60000);
  };
  launch();
}

function shutdown() {
  if (stopping)
    return;
  stopping = true;
  log("Stopping supervisor and bot processes.");
  for (const child of children.values())
    child.kill();
  setTimeout(() => {
    releaseLock();
    process.exit(0);
  }, 1000);
}

acquireLock();
process.on("exit", releaseLock);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
const credentials = requiredEnvironment();
log(`Supervisor started with PID ${process.pid}.`);
startBot("en", credentials.english, credentials.google);
startBot("uz", credentials.uzbek, credentials.google);
