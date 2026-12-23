"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const connectionString = process.env.MINIAPP_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!connectionString) {
  console.error("MINIAPP_DATABASE_URL is required.");
  process.exit(1);
}

async function main() {
  const client = new Client({
    connectionString,
    ssl: connectionString.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined
  });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS bot_states (
      language TEXT PRIMARY KEY,
      state JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    for (const [language, fileName] of [["en", "reminders-en.json"], ["uz", "reminders.json"]]) {
      const filePath = path.join(__dirname, "..", "bot", "data", fileName);
      if (!fs.existsSync(filePath)) {
        console.log(`Skipped ${language}: ${filePath} does not exist.`);
        continue;
      }
      const state = JSON.parse(fs.readFileSync(filePath, "utf8"));
      await client.query(`INSERT INTO bot_states (language, state, updated_at)
        VALUES ($1, $2::jsonb, now())
        ON CONFLICT (language) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
      [language, JSON.stringify(state)]);
      console.log(`Migrated ${language}: ${Object.keys(state.users || {}).length} users.`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
