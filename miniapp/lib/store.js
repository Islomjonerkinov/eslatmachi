"use strict";

const fs = require("node:fs");
const path = require("node:path");

class BotStore {
  constructor(filePath, defaultTimeZone) {
    this.filePath = filePath;
    this.defaultTimeZone = defaultTimeZone;
    this.state = { users: {} };
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && parsed.users)
        this.state = parsed;
    }
  }

  reload() {
    if (!fs.existsSync(this.filePath))
      return;
    const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    if (parsed && parsed.users)
      this.state = parsed;
  }

  getUser(chatId) {
    this.reload();
    const key = String(chatId);
    if (!this.state.users[key]) {
      this.state.users[key] = {
        timeZone: this.defaultTimeZone,
        reminders: [],
        draft: null,
        pendingAction: null
      };
    }
    return this.state.users[key];
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.filePath);
  }
}

module.exports = { BotStore };
