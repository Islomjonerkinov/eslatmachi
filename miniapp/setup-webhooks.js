"use strict";

const { TelegramClient } = require("./lib/telegram");

const configuredUrl = process.env.PUBLIC_APP_URL || process.env.MINI_APP_URL || "";
const baseUrl = configuredUrl ? new URL(configuredUrl).origin.replace(/\/+$/, "") : "";
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!baseUrl.startsWith("https://") || !webhookSecret) {
  console.error("PUBLIC_APP_URL (or MINI_APP_URL) and TELEGRAM_WEBHOOK_SECRET are required.");
  process.exit(1);
}

const bots = [
  {
    language: "en",
    token: process.env.TELEGRAM_BOT_TOKEN,
    commands: [
      { command: "add", description: "Add a reminder" },
      { command: "bulk", description: "Add multiple reminders" },
      { command: "list", description: "Show active reminders" },
      { command: "completed", description: "Show completed reminders" },
      { command: "settings", description: "Time zone and voice settings" },
      { command: "cancel", description: "Cancel the current action" },
      { command: "app", description: "Open the Mini App" },
      { command: "help", description: "Show instructions" }
    ]
  },
  {
    language: "uz",
    token: process.env.ESLATMACHI_TOKEN_UZ,
    commands: [
      { command: "add", description: "Eslatma qo‘shish" },
      { command: "bulk", description: "Bir nechta eslatma qo‘shish" },
      { command: "list", description: "Faol eslatmalarni ko‘rsatish" },
      { command: "completed", description: "Bajarilgan eslatmalarni ko‘rsatish" },
      { command: "settings", description: "Vaqt zonasi va ovoz sozlamalari" },
      { command: "cancel", description: "Joriy amalni bekor qilish" },
      { command: "app", description: "Mini App’ni ochish" },
      { command: "help", description: "Foydalanish bo‘yicha yordam" }
    ]
  }
];

async function main() {
  for (const bot of bots) {
    if (!bot.token) {
      console.log(`Skipped ${bot.language}: token is not set.`);
      continue;
    }
    const client = new TelegramClient(bot.token);
    await client.call("setWebhook", {
      url: `${baseUrl}/api/telegram/${bot.language}`,
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: false
    });
    await client.call("setMyCommands", { commands: bot.commands });
    await client.call("setChatMenuButton", {
      menu_button: {
        type: "web_app",
        text: "Open",
        web_app: { url: `${baseUrl}/miniapp.html` }
      }
    });
    const me = await client.getMe();
    console.log(`Configured @${me.username}: ${baseUrl}/api/telegram/${bot.language}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
