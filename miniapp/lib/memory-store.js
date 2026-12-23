"use strict";

class MemoryBotStore {
  constructor(state, defaultTimeZone) {
    this.state = state && state.users ? state : { users: {} };
    this.defaultTimeZone = defaultTimeZone;
  }

  reload() {}

  getUser(chatId) {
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

  save() {}
}

module.exports = { MemoryBotStore };
