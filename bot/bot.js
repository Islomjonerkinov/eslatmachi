"use strict";

const path = require("node:path");
const { TelegramClient } = require("./telegram");
const { BotStore } = require("./store");
const { VoiceService } = require("./voice");
const { GoogleVoiceService } = require("./google-voice");
const { Planner } = require("./planner");

const botLanguage = process.env.BOT_LANGUAGE === "en" ? "en" : "uz";
const { ReminderBot } = require(botLanguage === "en" ? "./reminder-bot-en" : "./reminder-bot");
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is required. Create a bot with @BotFather, then set the token as an environment variable.");
  process.exit(1);
}

const defaultTimeZone = process.env.DEFAULT_TIME_ZONE || "Asia/Tashkent";
const defaultDataFile = botLanguage === "en" ? "reminders-en.json" : "reminders.json";
const dataFile = process.env.BOT_DATA_FILE || path.join(__dirname, "data", defaultDataFile);
const client = new TelegramClient(token);
const store = new BotStore(dataFile, defaultTimeZone);
const googleApiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const voice = googleApiKey
  ? new GoogleVoiceService(googleApiKey)
  : new VoiceService(process.env.OPENAI_API_KEY);
const planner = new Planner(googleApiKey);
const miniAppUrl = process.env.MINI_APP_URL || "";
const bot = new ReminderBot(client, store, voice, planner, miniAppUrl);
let stopped = false;
let offset = 0;

const commands = botLanguage === "en" ? [
  { command: "add", description: "Add a reminder" },
  { command: "bulk", description: "Add multiple reminders" },
  { command: "list", description: "Show active reminders" },
  { command: "completed", description: "Show completed reminders" },
  { command: "settings", description: "Time zone and voice settings" },
  { command: "cancel", description: "Cancel the current action" },
  { command: "app", description: "Open the Mini App" },
  { command: "help", description: "Show instructions" }
] : [
  { command: "add", description: "Eslatma qo‘shish" },
  { command: "bulk", description: "Bir nechta eslatma qo‘shish" },
  { command: "list", description: "Faol eslatmalarni ko‘rsatish" },
  { command: "completed", description: "Bajarilgan eslatmalarni ko‘rsatish" },
  { command: "settings", description: "Vaqt zonasi va ovoz sozlamalari" },
  { command: "cancel", description: "Joriy amalni bekor qilish" },
  { command: "app", description: "Mini App’ni ochish" },
  { command: "help", description: "Foydalanish bo‘yicha yordam" }
];

async function main() {
  await client.deleteWebhook();
  const me = await client.getMe();
  await client.call("setMyCommands", { commands });
  if (/^https:\/\//.test(miniAppUrl)) {
    await client.call("setChatMenuButton", {
      menu_button: {
        type: "web_app",
        text: "Mini App",
        web_app: { url: miniAppUrl }
      }
    });
  }
  console.log(`Telegram bot @${me.username} is running in ${botLanguage}. Voice features: ${voice.enabled ? "enabled" : "not configured"}. Plans: ${planner.enabled ? "Google Gemini + fallback" : "local fallback"}.`);
  setInterval(() => {
    bot.runScheduler().catch((error) => console.error("Reminder scheduler failed:", error.message));
  }, 1000).unref();
  bot.runScheduler().catch((error) => console.error("Reminder scheduler failed:", error.message));

  while (!stopped) {
    try {
      const updates = await client.getUpdates(offset);
      for (const update of updates) {
        offset = update.update_id + 1;
        try {
          await bot.handleUpdate(update);
        } catch (error) {
          console.error("Could not process an update:", error.message);
        }
      }
    } catch (error) {
      if (stopped)
        break;
      console.error("Telegram polling failed:", error.message);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

function shutdown() {
  stopped = true;
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
main().catch((error) => {
  console.error("The bot could not start:", error.message);
  process.exit(1);
});
