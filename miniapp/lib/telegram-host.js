"use strict";

const { TelegramClient } = require("./telegram");
const { VoiceService } = require("./voice");
const { GoogleVoiceService } = require("./google-voice");
const { Planner } = require("./planner");
const { withStore, DEFAULT_TIME_ZONE } = require("./store-manager");
const { ReminderBot: UzbekBot } = require("./reminder-bot");
const { ReminderBot: EnglishBot } = require("./reminder-bot-en");

function configFor(language) {
  const token = language === "en" ? process.env.TELEGRAM_BOT_TOKEN : process.env.ESLATMACHI_TOKEN_UZ;
  if (!token)
    throw new Error(`Telegram token is not configured for ${language}`);
  return {
    token,
    ReminderBot: language === "en" ? EnglishBot : UzbekBot
  };
}

function createBot(language, store) {
  const config = configFor(language);
  const client = new TelegramClient(config.token);
  const googleApiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const voice = googleApiKey
    ? new GoogleVoiceService(googleApiKey)
    : new VoiceService(process.env.OPENAI_API_KEY);
  const planner = new Planner(googleApiKey);
  const miniAppUrl = process.env.MINI_APP_URL || (process.env.PUBLIC_APP_URL
    ? new URL(process.env.PUBLIC_APP_URL).origin + "/miniapp.html"
    : "");
  return new config.ReminderBot(client, store, voice, planner, miniAppUrl);
}

async function handleWebhook(request, response, language, helpers) {
  const { readJson, sendJson } = helpers;
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed" });
    return;
  }
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expectedSecret || request.headers["x-telegram-bot-api-secret-token"] !== expectedSecret) {
    sendJson(response, 401, { error: "Invalid webhook secret" });
    return;
  }
  try {
    const update = await readJson(request);
    await withStore(language, async (store) => {
      const bot = createBot(language, store);
      await bot.handleUpdate(update);
    });
    sendJson(response, 200, { ok: true });
  } catch (error) {
    console.error(`Telegram ${language} webhook failed:`, error.message);
    sendJson(response, 500, { error: "Webhook processing failed" });
  }
}

async function handleScheduler(request, response, helpers) {
  const { sendJson } = helpers;
  const expectedSecret = process.env.CRON_SECRET;
  const authorization = request.headers.authorization;
  const suppliedSecret = request.headers["x-cron-secret"] || (authorization === `Bearer ${expectedSecret}` ? expectedSecret : "");
  if (!expectedSecret || suppliedSecret !== expectedSecret) {
    sendJson(response, 401, { error: "Invalid cron secret" });
    return;
  }
  const results = {};
  for (const language of ["en", "uz"]) {
    if (!(language === "en" ? process.env.TELEGRAM_BOT_TOKEN : process.env.ESLATMACHI_TOKEN_UZ))
      continue;
    try {
      await withStore(language, async (store) => {
        const bot = createBot(language, store);
        await bot.runScheduler();
      });
      results[language] = "ok";
    } catch (error) {
      console.error(`Telegram ${language} scheduler failed:`, error.message);
      results[language] = "failed";
    }
  }
  sendJson(response, 200, { ok: Object.values(results).every((value) => value === "ok"), results });
}

async function handleMigration(request, response, helpers) {
  const { readJson, sendJson } = helpers;
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed" });
    return;
  }
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expectedSecret || request.headers["x-telegram-bot-api-secret-token"] !== expectedSecret) {
    sendJson(response, 401, { error: "Invalid webhook secret" });
    return;
  }
  try {
    const { language, state } = await readJson(request);
    if (!["en", "uz"].includes(language) || !state || typeof state.users !== "object") {
      sendJson(response, 400, { error: "Invalid migration state" });
      return;
    }
    await withStore(language, async (store) => {
      store.state = state;
    });
    sendJson(response, 200, { ok: true, users: Object.keys(state.users).length });
  } catch (error) {
    console.error("Migration failed:", error.message);
    sendJson(response, 500, { error: "Migration failed" });
  }
}

module.exports = { handleWebhook, handleScheduler, handleMigration };
