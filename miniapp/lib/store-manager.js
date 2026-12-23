"use strict";

const os = require("node:os");
const path = require("node:path");
const { BotStore } = require("./store");
const database = require("./database");

const DATA_DIRECTORY = process.env.BOT_DATA_DIR || (process.env.VERCEL
  ? path.join(os.tmpdir(), "eslatmachi-miniapp")
  : path.join(__dirname, "..", "data"));
const DEFAULT_TIME_ZONE = process.env.DEFAULT_TIME_ZONE || "Asia/Tashkent";

async function withStore(language, callback, persist = true) {
  if (database.enabled)
    return database.withDatabaseStore(language, DEFAULT_TIME_ZONE, callback, persist);
  const fileName = language === "en" ? "reminders-en.json" : "reminders.json";
  const store = new BotStore(path.join(DATA_DIRECTORY, fileName), DEFAULT_TIME_ZONE);
  const value = await callback(store);
  if (persist)
    store.save();
  return value;
}

module.exports = { withStore, DEFAULT_TIME_ZONE };
