"use strict";

const fs = require("node:fs");
const path = require("node:path");

const configuredUrl = process.env.PUBLIC_APP_URL || process.env.MINI_APP_URL || "";
const baseUrl = configuredUrl ? new URL(configuredUrl).origin : "";
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!baseUrl || !secret) {
  console.error("PUBLIC_APP_URL (or MINI_APP_URL) and TELEGRAM_WEBHOOK_SECRET are required.");
  process.exit(1);
}

async function main() {
  for (const [language, fileName] of [["en", "reminders-en.json"], ["uz", "reminders.json"]]) {
    const filePath = path.join(__dirname, "..", "bot", "data", fileName);
    if (!fs.existsSync(filePath)) {
      console.log(`Skipped ${language}: ${filePath} does not exist.`);
      continue;
    }
    const state = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const response = await fetch(`${baseUrl}/api/telegram/migrate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": secret
      },
      body: JSON.stringify({ language, state })
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || `Migration failed for ${language}`);
    console.log(`Migrated ${language}: ${result.users} users.`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
