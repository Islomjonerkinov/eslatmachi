"use strict";

const { Client } = require("pg");
const { MemoryBotStore } = require("./memory-store");

const connectionString = process.env.MINIAPP_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
const enabled = Boolean(connectionString);
let schemaPromise;

async function ensureSchema(client) {
  if (!schemaPromise) {
    schemaPromise = client.query(`CREATE TABLE IF NOT EXISTS bot_states (
      language TEXT PRIMARY KEY,
      state JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

async function withDatabaseStore(language, defaultTimeZone, callback, persist = true) {
  if (!enabled)
    throw new Error("MINIAPP_DATABASE_URL is not configured");
  const client = new Client({
    connectionString,
    ssl: connectionString.includes("sslmode=require") || process.env.VERCEL
      ? { rejectUnauthorized: false }
      : undefined
  });
  await client.connect();
  try {
    await ensureSchema(client);
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`eslatmachi:${language}`]);
      const result = await client.query("SELECT state FROM bot_states WHERE language = $1", [language]);
      const state = result.rows[0] && result.rows[0].state ? result.rows[0].state : { users: {} };
      const store = new MemoryBotStore(state, defaultTimeZone);
      const value = await callback(store);
      if (persist) {
        await client.query(`INSERT INTO bot_states (language, state, updated_at)
          VALUES ($1, $2::jsonb, now())
          ON CONFLICT (language) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
        [language, JSON.stringify(store.state)]);
      }
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    await client.end();
  }
}

module.exports = { enabled, withDatabaseStore };
