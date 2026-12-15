"use strict";

const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { BotStore } = require("../bot/store");
const {
  createReminder,
  completeReminder,
  snoozeReminder,
  effectiveTime
} = require("../bot/reminders");
const { Planner } = require("../bot/planner");
const { extractReminders } = require("./smart-import");

const DATA_DIRECTORY = process.env.BOT_DATA_DIR || (process.env.VERCEL
  ? path.join(os.tmpdir(), "eslatmachi-miniapp")
  : path.join(__dirname, "..", "bot", "data"));
const DEFAULT_TIME_ZONE = process.env.DEFAULT_TIME_ZONE || "Asia/Tashkent";
const planner = new Planner(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);

function authenticate(request) {
  const initData = request.headers["x-telegram-init-data"];
  if (typeof initData !== "string" || initData.length > 8192)
    return null;
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash))
    return null;
  params.delete("hash");
  const dataCheckString = Array.from(params.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const tokens = [
    ["en", process.env.TELEGRAM_BOT_TOKEN],
    ["uz", process.env.ESLATMACHI_TOKEN_UZ]
  ].filter(([, token]) => Boolean(token));
  const now = Math.floor(Date.now() / 1000);
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate > now + 300 || now - authDate > 86400)
    return null;
  for (const [language, token] of tokens) {
    const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
    const expected = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
    if (crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(receivedHash, "hex"))) {
      try {
        const user = JSON.parse(params.get("user") || "null");
        if (user && Number.isSafeInteger(user.id) && user.id > 0)
          return { language, user };
      } catch {
        return null;
      }
    }
  }
  return null;
}

function storeFor(language) {
  const fileName = language === "en" ? "reminders-en.json" : "reminders.json";
  return new BotStore(path.join(DATA_DIRECTORY, fileName), DEFAULT_TIME_ZONE);
}

function publicReminder(reminder) {
  return {
    id: reminder.id,
    title: reminder.title,
    notes: reminder.notes || "",
    remindAt: reminder.remindAt,
    repeat: reminder.repeat || "none",
    snoozeUntil: Number.isFinite(reminder.snoozeUntil) ? reminder.snoozeUntil : null,
    completed: Boolean(reminder.completed),
    createdAt: reminder.createdAt || 0,
    updatedAt: reminder.updatedAt || 0,
    plan: typeof reminder.plan === "string" ? reminder.plan : "",
    source: reminder.source === "miniapp" ? "miniapp" : "bot"
  };
}

function validFields(body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const remindAt = Number(body.remindAt);
  const repeat = ["none", "daily", "weekly"].includes(body.repeat) ? body.repeat : "none";
  if (!title || title.length > 200 || notes.length > 500 || !Number.isFinite(remindAt) || remindAt <= Date.now())
    return null;
  return { title, notes, remindAt, repeat };
}

async function handleMiniAppApi(request, response, pathname, helpers) {
  const { sendJson, readJson } = helpers;
  const auth = authenticate(request);
  if (!auth) {
    sendJson(response, 401, { error: "Open this page from the Telegram bot" });
    return;
  }

  if (request.method === "GET" && pathname === "/api/miniapp/state") {
    const user = storeFor(auth.language).getUser(auth.user.id);
    const reminders = user.reminders.map(publicReminder).sort((left, right) => effectiveTime(left) - effectiveTime(right));
    sendJson(response, 200, {
      language: "en",
      timeZone: user.timeZone,
      planSource: planner.enabled ? "gemini" : "local",
      smartImport: planner.enabled,
      reminders
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/miniapp/import") {
    const body = await readJson(request, 20 * 1024 * 1024);
    const timeZone = storeFor(auth.language).getUser(auth.user.id).timeZone;
    let extracted;
    try {
      extracted = await extractReminders(body, timeZone, planner);
    } catch (error) {
      sendJson(response, error.statusCode || 500, { error: error.message || "Could not import reminders" });
      return;
    }
    const created = [];
    for (const fields of extracted) {
      const reminder = createReminder(fields);
      reminder.plan = fields.plan || await planner.createPlan(reminder, "en");
      reminder.source = "miniapp";
      created.push(reminder);
    }
    const store = storeFor(auth.language);
    const user = store.getUser(auth.user.id);
    if (user.reminders.length + created.length > 500) {
      sendJson(response, 400, { error: "Reminder limit reached" });
      return;
    }
    user.reminders.push(...created);
    user.draft = null;
    user.pendingAction = null;
    store.save();
    sendJson(response, 201, { reminders: created.map(publicReminder) });
    return;
  }

  if (request.method === "POST" && pathname === "/api/miniapp/reminders") {
    const fields = validFields(await readJson(request));
    if (!fields) {
      sendJson(response, 400, { error: "Invalid reminder" });
      return;
    }
    const reminder = createReminder(fields);
    reminder.plan = await planner.createPlan(reminder, "en");
    reminder.source = "miniapp";
    const store = storeFor(auth.language);
    const user = store.getUser(auth.user.id);
    if (user.reminders.length >= 500) {
      sendJson(response, 400, { error: "Reminder limit reached" });
      return;
    }
    user.reminders.push(reminder);
    user.draft = null;
    user.pendingAction = null;
    store.save();
    sendJson(response, 201, { reminder: publicReminder(reminder) });
    return;
  }

  const match = pathname.match(/^\/api\/miniapp\/reminders\/([^/]+)(?:\/(complete|snooze))?$/);
  if (!match) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  const id = decodeURIComponent(match[1]);
  const action = match[2] || "";
  const store = storeFor(auth.language);
  const user = store.getUser(auth.user.id);
  const reminder = user.reminders.find((item) => item.id === id);
  if (!reminder) {
    sendJson(response, 404, { error: "Reminder not found" });
    return;
  }
  if (request.method === "POST" && action === "complete") {
    completeReminder(reminder, Date.now());
  } else if (request.method === "POST" && action === "snooze") {
    snoozeReminder(reminder, Date.now());
  } else if (request.method === "DELETE" && !action) {
    user.reminders = user.reminders.filter((item) => item.id !== id);
  } else {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  store.save();
  sendJson(response, 200, { reminder: publicReminder(reminder) });
}

module.exports = { handleMiniAppApi };
