"use strict";

const {
  createReminder,
  isActive,
  effectiveTime,
  prepareForAlert,
  completeReminder,
  snoozeReminder,
  reminderText
} = require("./reminders-en");
const { isValidTimeZone, parseDateTime, tomorrowAt, formatDateTime } = require("./time-en");

class ReminderBot {
  constructor(client, store, voice, planner, miniAppUrl) {
    this.client = client;
    this.store = store;
    this.voice = voice;
    this.planner = planner;
    this.miniAppUrl = miniAppUrl || "";
    this.schedulerRunning = false;
    this.mainKeyboard = {
      keyboard: [
        [{ text: "Add reminder" }, { text: "Bulk add" }],
        [{ text: "My reminders" }, { text: "Settings" }],
        [{ text: "Help" }]
      ],
      resize_keyboard: true,
      is_persistent: true
    };
    if (/^https:\/\//.test(this.miniAppUrl))
      this.mainKeyboard.keyboard.splice(1, 0, [{ text: "Mini App", web_app: { url: this.miniAppUrl } }]);
  }

  async handleUpdate(update) {
    if (update.message)
      await this.handleMessage(update.message);
    else if (update.callback_query)
      await this.handleCallback(update.callback_query);
  }

  async handleMessage(message) {
    const chatId = message.chat.id;
    const user = this.store.getUser(chatId);
    if (message.voice || message.audio) {
      await this.handleVoiceMessage(message, user);
      return;
    }
    const text = String(message.text || "").trim();
    if (!text)
      return;

    if (text.startsWith("/start")) {
      user.draft = null;
      user.pendingAction = null;
      this.store.save();
      await this.client.sendMessage(chatId,
        "Welcome to Eslatmachi!\n\nI can remind you about your tasks, repeat reminders daily or weekly, and snooze them for 10 minutes.\n\nUse the buttons below to get started.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    if (text.startsWith("/app")) {
      await this.openMiniApp(chatId);
      return;
    }
    if (text.startsWith("/help") || text === "Help") {
      await this.client.sendMessage(chatId,
        "How to use Eslatmachi:\n\n1. Tap “Add reminder”.\n2. Type a task or send a voice message.\n3. Choose the date and time.\n4. Choose once, daily, or weekly.\n5. Add an optional note.\n\nFor multiple reminders, tap “Bulk add” and send one reminder per line in this format:\nTask | YYYY-MM-DD HH:mm | once/daily/weekly | optional note\n\nCommands:\n/add — add a reminder\n/bulk — add multiple reminders\n/list — active reminders\n/completed — completed reminders\n/settings — time zone and voice settings\n/cancel — cancel the current action\n/app — open the Mini App\n\nEvery new reminder includes an automatically generated action plan.\n\nVoice messages are transcribed using the configured speech service. Voice replies require the same optional service.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    if (text.startsWith("/bulk") || text === "Bulk add") {
      await this.startBulk(chatId, user);
      return;
    }
    if (text.startsWith("/add") || text === "Add reminder") {
      const title = text.startsWith("/add") ? text.slice(4).trim() : "";
      await this.startAdd(chatId, user, title);
      return;
    }
    if (text.startsWith("/list") || text === "My reminders") {
      await this.sendList(chatId, user, true);
      return;
    }
    if (text.startsWith("/completed")) {
      await this.sendList(chatId, user, false);
      return;
    }
    if (text.startsWith("/settings") || text === "Settings") {
      await this.sendSettings(chatId, user);
      return;
    }
    if (text.startsWith("/cancel")) {
      user.draft = null;
      user.pendingAction = null;
      this.store.save();
      await this.client.sendMessage(chatId, "Current action cancelled.", { reply_markup: this.mainKeyboard });
      return;
    }
    if (text.startsWith("/timezone")) {
      const timeZone = text.slice(9).trim();
      if (timeZone) {
        await this.setTimeZone(chatId, user, timeZone);
      } else {
        user.pendingAction = "timezone";
        user.draft = null;
        this.store.save();
        await this.askTimeZone(chatId);
      }
      return;
    }
    if (user.pendingAction === "timezone") {
      await this.setTimeZone(chatId, user, text);
      return;
    }
    if (user.pendingAction === "bulk") {
      await this.handleBulk(chatId, user, text);
      return;
    }
    if (user.draft) {
      await this.handleDraftText(chatId, user, text);
      return;
    }
    await this.client.sendMessage(chatId,
      "I didn’t understand that. Use the buttons below or type /help.",
      { reply_markup: this.mainKeyboard });
  }

  async openMiniApp(chatId) {
    if (!/^https:\/\//.test(this.miniAppUrl)) {
      await this.client.sendMessage(chatId, "The Mini App is not configured yet. An HTTPS Mini App URL is required.");
      return;
    }
    await this.client.sendMessage(chatId, "Manage your reminders and plans in the Mini App:", {
      reply_markup: { inline_keyboard: [[{ text: "Open Mini App", web_app: { url: this.miniAppUrl } }]] }
    });
  }

  async startBulk(chatId, user) {
    user.pendingAction = "bulk";
    user.draft = null;
    this.store.save();
    const exampleDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await this.client.sendMessage(chatId,
      `Send up to 20 reminders in one message, one per line.\n\nFormat:\nTask | YYYY-MM-DD HH:mm | repeat | note\n\nRepeat can be once, daily, or weekly. Repeat and note are optional.\n\nExample:\nCall client | ${exampleDate} 09:00 | once\nTake medicine | ${exampleDate} 08:00 | daily | After breakfast\n\nYour time zone: ${user.timeZone}\nType /cancel to exit.`);
  }

  async handleBulk(chatId, user, text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0 || lines.length > 20) {
      await this.client.sendMessage(chatId, "Please send between 1 and 20 reminders.");
      return;
    }

    const errors = [];
    const parsed = [];
    lines.forEach((line, index) => {
      const parts = line.split("|").map((part) => part.trim());
      const title = parts[0] || "";
      const remindAt = parseDateTime(parts[1], user.timeZone);
      const repeatInput = (parts[2] || "once").toLowerCase();
      const repeat = repeatInput === "once" ? "none" : repeatInput;
      const notes = parts.slice(3).join(" | ").trim();
      if (parts.length < 2 || !title) {
        errors.push(`Line ${index + 1}: use Task | YYYY-MM-DD HH:mm | once/daily/weekly | note.`);
        return;
      }
      if (title.length > 200) {
        errors.push(`Line ${index + 1}: the title is over 200 characters.`);
        return;
      }
      if (!remindAt || remindAt <= Date.now()) {
        errors.push(`Line ${index + 1}: enter a valid future date as YYYY-MM-DD HH:mm.`);
        return;
      }
      if (!["none", "daily", "weekly"].includes(repeat)) {
        errors.push(`Line ${index + 1}: repeat must be once, daily, or weekly.`);
        return;
      }
      if (notes.length > 500) {
        errors.push(`Line ${index + 1}: the note is over 500 characters.`);
        return;
      }
      parsed.push({ title, remindAt, repeat, notes });
    });

    if (errors.length > 0) {
      await this.client.sendMessage(chatId,
        `Nothing was saved. Correct these lines and send the whole list again:\n\n${errors.slice(0, 10).join("\n")}`);
      return;
    }

    const created = parsed.map((fields) => createReminder(fields));
    if (this.planner) {
      for (const reminder of created)
        reminder.plan = await this.planner.createPlan(reminder, "en");
    }
    user.reminders.push(...created);
    user.pendingAction = null;
    this.store.save();
    const titles = created.slice(0, 5).map((reminder) => `• ${reminder.title}`).join("\n");
    const more = created.length > 5 ? `\n• …and ${created.length - 5} more` : "";
    await this.client.sendMessage(chatId,
      `Saved ${created.length} reminder${created.length === 1 ? "" : "s"}:\n\n${titles}${more}`,
      { reply_markup: this.mainKeyboard });
  }

  async startAdd(chatId, user, title = "") {
    user.pendingAction = null;
    user.draft = {
      step: title ? "when" : "title",
      title,
      notes: "",
      remindAt: null,
      repeat: "none",
      editId: null
    };
    this.store.save();
    if (!title) {
      await this.client.sendMessage(chatId, "What should I remind you about?\n\nType a task or send a voice message.");
      return;
    }
    await this.sendTimeChoices(chatId, title);
  }

  async handleDraftText(chatId, user, text) {
    const draft = user.draft;
    if (draft.step === "title") {
      if (text.length > 200) {
        await this.client.sendMessage(chatId, "Please keep the task title under 200 characters.");
        return;
      }
      draft.title = text;
      draft.step = "when";
      this.store.save();
      await this.sendTimeChoices(chatId, text);
      return;
    }
    if (draft.step === "custom") {
      const remindAt = parseDateTime(text, user.timeZone);
      if (!remindAt || remindAt <= Date.now()) {
        const exampleDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        await this.client.sendMessage(chatId,
          `Please enter a future date and time in this format:\nYYYY-MM-DD HH:mm\n\nExample: ${exampleDate} 18:30\nYour time zone: ${user.timeZone}`);
        return;
      }
      draft.remindAt = remindAt;
      draft.step = "repeat";
      this.store.save();
      await this.sendRepeatChoices(chatId, remindAt, user.timeZone);
      return;
    }
    if (draft.step === "note") {
      if (text.length > 500) {
        await this.client.sendMessage(chatId, "Please keep the note under 500 characters.");
        return;
      }
      draft.notes = text;
      await this.finalizeDraft(chatId, user);
      return;
    }
    await this.client.sendMessage(chatId, "Please use the buttons to continue, or type /cancel to start over.");
  }

  async sendTimeChoices(chatId, title) {
    await this.client.sendMessage(chatId, `Reminder: ${title}\n\nWhen should I remind you?`, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "In 10 minutes", callback_data: "time:10" },
            { text: "In 30 minutes", callback_data: "time:30" }
          ],
          [
            { text: "In 1 hour", callback_data: "time:60" },
            { text: "Tomorrow at 09:00", callback_data: "time:tomorrow" }
          ],
          [{ text: "Custom date & time", callback_data: "time:custom" }]
        ]
      }
    });
  }

  async sendRepeatChoices(chatId, remindAt, timeZone) {
    await this.client.sendMessage(chatId, `Scheduled for ${formatDateTime(remindAt, timeZone)}.\n\nShould it repeat?`, {
      reply_markup: {
        inline_keyboard: [[
          { text: "Once", callback_data: "repeat:none" },
          { text: "Daily", callback_data: "repeat:daily" },
          { text: "Weekly", callback_data: "repeat:weekly" }
        ]]
      }
    });
  }

  async finalizeDraft(chatId, user) {
    const draft = user.draft;
    let reminder;
    if (draft.editId) {
      reminder = user.reminders.find((item) => item.id === draft.editId);
      if (!reminder) {
        user.draft = null;
        this.store.save();
        await this.client.sendMessage(chatId, "This reminder no longer exists.");
        return;
      }
      Object.assign(reminder, {
        title: draft.title,
        notes: draft.notes,
        remindAt: draft.remindAt,
        repeat: draft.repeat,
        snoozeUntil: null,
        completed: false,
        updatedAt: Date.now()
      });
    } else {
      reminder = createReminder(draft);
      user.reminders.push(reminder);
    }
    if (this.planner)
      reminder.plan = await this.planner.createPlan(reminder, "en");
    user.draft = null;
    this.store.save();
    await this.client.sendMessage(chatId, `Reminder saved.\n\n${reminderText(reminder, user.timeZone)}`, {
      reply_markup: this.mainKeyboard
    });
  }

  async handleCallback(callback) {
    const message = callback.message;
    const chatId = message.chat.id;
    const user = this.store.getUser(chatId);
    const data = callback.data || "";
    const separator = data.indexOf(":");
    const action = separator < 0 ? data : data.slice(0, separator);
    const value = separator < 0 ? "" : data.slice(separator + 1);

    if (action === "time") {
      if (!user.draft) {
        await this.client.answerCallbackQuery(callback.id, "Let’s start again.");
        await this.startAdd(chatId, user);
        return;
      }
      if (user.draft.step === "title") {
        await this.client.answerCallbackQuery(callback.id, "Send the task title first.");
        await this.client.sendMessage(chatId, "What should I remind you about?\n\nType a task or send a voice message.");
        return;
      }
      if (user.draft.step !== "when") {
        await this.client.answerCallbackQuery(callback.id, "Please use the buttons for the current step.");
        return;
      }
      if (value === "custom") {
        user.draft.step = "custom";
        this.store.save();
        await this.client.answerCallbackQuery(callback.id);
        const exampleDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        await this.client.sendMessage(chatId,
          `Enter the date and time:\nYYYY-MM-DD HH:mm\n\nExample: ${exampleDate} 18:30\nTime zone: ${user.timeZone}`);
        return;
      }
      user.draft.remindAt = value === "tomorrow"
        ? tomorrowAt(9, 0, user.timeZone, Date.now())
        : Date.now() + Number(value) * 60000;
      user.draft.step = "repeat";
      this.store.save();
      await this.client.answerCallbackQuery(callback.id);
      await this.sendRepeatChoices(chatId, user.draft.remindAt, user.timeZone);
      return;
    }

    if (action === "repeat") {
      if (!user.draft || !user.draft.title || !user.draft.remindAt) {
        await this.client.answerCallbackQuery(callback.id, "Let’s start again.");
        await this.startAdd(chatId, user);
        return;
      }
      user.draft.repeat = value;
      user.draft.step = "note";
      this.store.save();
      await this.client.answerCallbackQuery(callback.id);
      await this.client.sendMessage(chatId, "Would you like to add a note?", {
        reply_markup: {
          inline_keyboard: [[{ text: "No note — save reminder", callback_data: "note:skip" }]]
        }
      });
      return;
    }

    if (action === "note" && value === "skip") {
      if (!user.draft || !user.draft.title || !user.draft.remindAt) {
        await this.client.answerCallbackQuery(callback.id, "Let’s start again.");
        await this.startAdd(chatId, user);
        return;
      }
      await this.client.answerCallbackQuery(callback.id);
      await this.finalizeDraft(chatId, user);
      return;
    }

    if (action === "settings" && value === "timezone") {
      user.pendingAction = "timezone";
      user.draft = null;
      this.store.save();
      await this.client.answerCallbackQuery(callback.id);
      await this.askTimeZone(chatId);
      return;
    }

    if (action === "settings" && value === "voice") {
      user.voiceReplies = user.voiceReplies === false;
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, user.voiceReplies ? "Voice replies enabled" : "Voice replies disabled");
      await this.sendSettings(chatId, user);
      return;
    }

    const reminder = user.reminders.find((item) => item.id === value);
    if (action === "view" && reminder) {
      await this.client.answerCallbackQuery(callback.id);
      await this.sendReminderCard(chatId, user, reminder);
      return;
    }
    if (action === "done" && reminder) {
      completeReminder(reminder, Date.now());
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Marked as completed");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, `Updated.\n\n${reminderText(reminder, user.timeZone)}`);
      return;
    }
    if (action === "ack" && reminder) {
      reminder.snoozeUntil = null;
      if (reminder.repeat === "none")
        reminder.completed = true;
      reminder.updatedAt = Date.now();
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Done");
      await this.clearButtons(chatId, message.message_id);
      return;
    }
    if (action === "snooze" && reminder) {
      snoozeReminder(reminder, Date.now());
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Snoozed for 10 minutes");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, `Snoozed until ${formatDateTime(effectiveTime(reminder), user.timeZone)}.`);
      return;
    }
    if (action === "edit" && reminder) {
      user.draft = {
        step: "title",
        title: reminder.title,
        notes: reminder.notes,
        remindAt: reminder.remindAt,
        repeat: reminder.repeat,
        editId: reminder.id
      };
      this.store.save();
      await this.client.answerCallbackQuery(callback.id);
      await this.client.sendMessage(chatId, `Editing “${reminder.title}”.\n\nSend the new task title.`);
      return;
    }
    if (action === "delete" && reminder) {
      await this.client.answerCallbackQuery(callback.id);
      await this.client.sendMessage(chatId, `Delete “${reminder.title}”?`, {
        reply_markup: {
          inline_keyboard: [[
            { text: "Yes, delete", callback_data: `confirmdelete:${reminder.id}` },
            { text: "Keep it", callback_data: `view:${reminder.id}` }
          ]]
        }
      });
      return;
    }
    if (action === "confirmdelete" && reminder) {
      user.reminders = user.reminders.filter((item) => item.id !== reminder.id);
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Reminder deleted");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, "Reminder deleted.");
      return;
    }
    await this.client.answerCallbackQuery(callback.id, "Reminder not found. The list has been refreshed.");
    await this.sendList(chatId, user, true);
  }

  async sendList(chatId, user, active) {
    const reminders = user.reminders
      .filter((reminder) => isActive(reminder) === active)
      .sort((left, right) => effectiveTime(left) - effectiveTime(right));
    if (reminders.length === 0) {
      await this.client.sendMessage(chatId,
        active ? "You have no active reminders." : "You have no completed reminders.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    await this.client.sendMessage(chatId,
      `${reminders.length} ${active ? "active" : "completed"} reminder${reminders.length === 1 ? "" : "s"}:`);
    for (const reminder of reminders.slice(0, 10))
      await this.sendReminderCard(chatId, user, reminder);
    if (reminders.length > 10)
      await this.client.sendMessage(chatId, "Showing the first 10 reminders. Complete or delete old reminders to keep the list short.");
  }

  async sendReminderCard(chatId, user, reminder) {
    const buttons = [];
    if (isActive(reminder)) {
      buttons.push([
        { text: "Done", callback_data: `done:${reminder.id}` },
        { text: "Snooze 10 min", callback_data: `snooze:${reminder.id}` }
      ]);
    }
    buttons.push([
      { text: "Edit", callback_data: `edit:${reminder.id}` },
      { text: "Delete", callback_data: `delete:${reminder.id}` }
    ]);
    await this.client.sendMessage(chatId, reminderText(reminder, user.timeZone), {
      reply_markup: { inline_keyboard: buttons }
    });
  }

  async sendSettings(chatId, user) {
    const voiceEnabled = user.voiceReplies !== false;
    const voiceStatus = this.voice && this.voice.enabled
      ? voiceEnabled ? "On" : "Off"
      : "Not configured";
    const buttons = [[{ text: "Change time zone", callback_data: "settings:timezone" }]];
    if (this.voice && this.voice.enabled)
      buttons.push([{ text: `Voice replies: ${voiceEnabled ? "On" : "Off"}`, callback_data: "settings:voice" }]);
    await this.client.sendMessage(chatId,
      `Settings\n\nTime zone: ${user.timeZone}\nVoice replies: ${voiceStatus}`,
      { reply_markup: { inline_keyboard: buttons } });
  }

  async askTimeZone(chatId) {
    await this.client.sendMessage(chatId,
      "Send your IANA time zone name.\n\nExamples:\nAsia/Tashkent\nEurope/London\nAmerica/New_York");
  }

  async setTimeZone(chatId, user, timeZone) {
    if (!isValidTimeZone(timeZone)) {
      await this.client.sendMessage(chatId, "That time zone is not valid. Try something like Asia/Tashkent or Europe/London.");
      return;
    }
    user.timeZone = timeZone;
    user.pendingAction = null;
    this.store.save();
    await this.client.sendMessage(chatId, `Time zone updated to ${timeZone}.`, { reply_markup: this.mainKeyboard });
  }

  async handleVoiceMessage(message, user) {
    const chatId = message.chat.id;
    if (!this.voice || !this.voice.enabled) {
      await this.client.sendMessage(chatId, "Voice input is not configured yet. Please type your reminder instead.");
      return;
    }
    if (user.draft && user.draft.step !== "title") {
      await this.client.sendMessage(chatId, "Please finish the current reminder or type /cancel before starting a new voice reminder.");
      return;
    }
    await this.client.sendMessage(chatId, "Transcribing your voice message…");
    try {
      const media = message.voice || message.audio;
      const file = await this.client.getFile(media.file_id);
      const audio = await this.client.downloadFile(file.file_path);
      const transcript = await this.voice.transcribe(audio);
      if (!transcript) {
        await this.client.sendMessage(chatId, "I could not hear a task in that voice message. Please try again.");
        return;
      }
      if (user.draft) {
        user.draft.title = transcript.slice(0, 200);
        user.draft.step = "when";
        this.store.save();
        await this.sendTimeChoices(chatId, user.draft.title);
      } else {
        await this.startAdd(chatId, user, transcript.slice(0, 200));
      }
    } catch (error) {
      console.error("Voice transcription failed:", error.message);
      await this.client.sendMessage(chatId, "I could not transcribe that voice message. Please try again or type your reminder.");
    }
  }

  async clearButtons(chatId, messageId) {
    try {
      await this.client.editMessageReplyMarkup(chatId, messageId, { inline_keyboard: [] });
    } catch {
      // The action is already saved if Telegram no longer allows editing the message.
    }
  }

  async runScheduler() {
    if (this.schedulerRunning)
      return;
    this.schedulerRunning = true;
    try {
      this.store.reload();
      const now = Date.now();
      for (const [chatId, user] of Object.entries(this.store.state.users)) {
        for (const reminder of user.reminders) {
          if (!isActive(reminder) || effectiveTime(reminder) > now || (reminder.retryAfter || 0) > now)
            continue;
          const wasSnoozed = Boolean(reminder.snoozeUntil);
          try {
            await this.client.sendMessage(chatId,
              `Reminder: ${reminder.title}\n${reminder.notes ? reminder.notes + "\n" : ""}Time: ${formatDateTime(effectiveTime(reminder), user.timeZone)}`,
              {
                reply_markup: {
                  inline_keyboard: [[
                    { text: "Done", callback_data: `ack:${reminder.id}` },
                    { text: "Snooze 10 min", callback_data: `snooze:${reminder.id}` }
                  ]]
                }
              });
            prepareForAlert(reminder, Date.now(), wasSnoozed);
            reminder.retryAfter = null;
            this.store.save();
            if (this.voice && this.voice.enabled && user.voiceReplies !== false) {
              try {
                const audio = await this.voice.speak(`Reminder. ${reminder.title}. ${reminder.notes || ""}`);
                await this.client.sendVoice(chatId, audio);
              } catch (error) {
                console.error("Voice reminder failed:", error.message);
              }
            }
          } catch (error) {
            reminder.retryAfter = Date.now() + 15000;
            console.error("Reminder delivery failed:", error.message);
          }
        }
      }
    } finally {
      this.schedulerRunning = false;
    }
  }
}

module.exports = { ReminderBot };
