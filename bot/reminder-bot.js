"use strict";

const {
  createReminder,
  isActive,
  effectiveTime,
  prepareForAlert,
  completeReminder,
  snoozeReminder,
  reminderText
} = require("./reminders");
const { isValidTimeZone, parseDateTime, tomorrowAt, formatDateTime } = require("./time");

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
        [{ text: "Eslatma qo‘shish" }, { text: "Ko‘p qo‘shish" }],
        [{ text: "Eslatmalarim" }, { text: "Sozlamalar" }],
        [{ text: "Yordam" }]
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
        "Eslatmachi’ga xush kelibsiz!\n\nMen ishlarinizni eslatib turaman, eslatmalarni har kuni yoki har hafta takrorlayman va 10 daqiqaga kechiktira olaman.\n\nBoshlash uchun quyidagi tugmalardan foydalaning.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    if (text.startsWith("/app")) {
      await this.openMiniApp(chatId);
      return;
    }
    if (text.startsWith("/help") || text === "Yordam" || text === "Help") {
      await this.client.sendMessage(chatId,
        "Eslatmachi’dan foydalanish:\n\n1. “Eslatma qo‘shish” tugmasini bosing.\n2. Ish nomini yozing yoki ovozli xabar yuboring.\n3. Sana va vaqtni tanlang.\n4. Bir marta, har kuni yoki har hafta takrorlashni tanlang.\n5. Xohlasangiz, izoh qo‘shing.\n\nBir nechta eslatma uchun “Ko‘p qo‘shish” tugmasini bosing va har qatorga bittadan yozing:\nIsh | YYYY-MM-DD HH:mm | bir marta/har kuni/har hafta | izoh\n\nBuyruqlar:\n/add — eslatma qo‘shish\n/bulk — bir nechta eslatma qo‘shish\n/list — faol eslatmalar\n/completed — bajarilgan eslatmalar\n/settings — vaqt zonasi va ovoz sozlamalari\n/cancel — joriy amalni bekor qilish\n/app — Mini App’ni ochish\n\nHar bir yangi eslatmaga avtomatik amaliy reja tuziladi.\n\nOvozli xabarlar sozlangan ovoz xizmati orqali matnga yoziladi. Ovozli javoblar ham shu xizmatdan foydalanadi.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    if (text.startsWith("/bulk") || text === "Ko‘p qo‘shish" || text === "Bulk add") {
      await this.startBulk(chatId, user);
      return;
    }
    if (text.startsWith("/add") || text === "Eslatma qo‘shish" || text === "Add reminder") {
      const title = text.startsWith("/add") ? text.slice(4).trim() : "";
      await this.startAdd(chatId, user, title);
      return;
    }
    if (text.startsWith("/list") || text === "Eslatmalarim" || text === "My reminders") {
      await this.sendList(chatId, user, true);
      return;
    }
    if (text.startsWith("/completed")) {
      await this.sendList(chatId, user, false);
      return;
    }
    if (text.startsWith("/settings") || text === "Sozlamalar" || text === "Settings") {
      await this.sendSettings(chatId, user);
      return;
    }
    if (text.startsWith("/cancel")) {
      user.draft = null;
      user.pendingAction = null;
      this.store.save();
      await this.client.sendMessage(chatId, "Joriy amal bekor qilindi.", { reply_markup: this.mainKeyboard });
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
      "Buni tushunmadim. Quyidagi tugmalardan foydalaning yoki /help yuboring.",
      { reply_markup: this.mainKeyboard });
  }

  async openMiniApp(chatId) {
    if (!/^https:\/\//.test(this.miniAppUrl)) {
      await this.client.sendMessage(chatId, "Mini App hali sozlanmagan. Server uchun HTTPS Mini App manzili kerak.");
      return;
    }
    await this.client.sendMessage(chatId, "Eslatmalar va rejalarni Mini App orqali boshqaring:", {
      reply_markup: { inline_keyboard: [[{ text: "Mini App’ni ochish", web_app: { url: this.miniAppUrl } }]] }
    });
  }

  async startBulk(chatId, user) {
    user.pendingAction = "bulk";
    user.draft = null;
    this.store.save();
    const exampleDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await this.client.sendMessage(chatId,
      `Bitta xabarda 20 tagacha eslatma yuboring, har qatorga bittadan.\n\nFormat:\nIsh | YYYY-MM-DD HH:mm | takror | izoh\n\nTakror: bir marta, har kuni yoki har hafta. Takror va izoh ixtiyoriy.\n\nMisol:\nMijozga qo‘ng‘iroq | ${exampleDate} 09:00 | bir marta\nDori ichish | ${exampleDate} 08:00 | har kuni | Nonushtadan keyin\n\nVaqt zonangiz: ${user.timeZone}\nChiqish uchun /cancel yuboring.`);
  }

  async handleBulk(chatId, user, text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0 || lines.length > 20) {
      await this.client.sendMessage(chatId, "1 tadan 20 tagacha eslatma yuboring.");
      return;
    }

    const errors = [];
    const parsed = [];
    const repeatValues = {
      once: "none",
      "bir marta": "none",
      "bir martalik": "none",
      daily: "daily",
      "har kuni": "daily",
      weekly: "weekly",
      "har hafta": "weekly"
    };
    lines.forEach((line, index) => {
      const parts = line.split("|").map((part) => part.trim());
      const title = parts[0] || "";
      const remindAt = parseDateTime(parts[1], user.timeZone);
      const repeatInput = (parts[2] || "bir marta").toLowerCase();
      const repeat = repeatValues[repeatInput];
      const notes = parts.slice(3).join(" | ").trim();
      if (parts.length < 2 || !title) {
        errors.push(`${index + 1}-qator: Ish | YYYY-MM-DD HH:mm | bir marta/har kuni/har hafta | izoh formatidan foydalaning.`);
        return;
      }
      if (title.length > 200) {
        errors.push(`${index + 1}-qator: ish nomi 200 ta belgidan oshmasligi kerak.`);
        return;
      }
      if (!remindAt || remindAt <= Date.now()) {
        errors.push(`${index + 1}-qator: kelajakdagi sanani YYYY-MM-DD HH:mm formatida kiriting.`);
        return;
      }
      if (!repeat) {
        errors.push(`${index + 1}-qator: takror bir marta, har kuni yoki har hafta bo‘lishi kerak.`);
        return;
      }
      if (notes.length > 500) {
        errors.push(`${index + 1}-qator: izoh 500 ta belgidan oshmasligi kerak.`);
        return;
      }
      parsed.push({ title, remindAt, repeat, notes });
    });

    if (errors.length > 0) {
      await this.client.sendMessage(chatId,
        `Hech narsa saqlanmadi. Xatolarni tuzatib, butun ro‘yxatni qaytadan yuboring:\n\n${errors.slice(0, 10).join("\n")}`);
      return;
    }

    const created = parsed.map((fields) => createReminder(fields));
    if (this.planner) {
      for (const reminder of created)
        reminder.plan = await this.planner.createPlan(reminder, "uz");
    }
    user.reminders.push(...created);
    user.pendingAction = null;
    this.store.save();
    const titles = created.slice(0, 5).map((reminder) => `• ${reminder.title}`).join("\n");
    const more = created.length > 5 ? `\n• …va yana ${created.length - 5} ta` : "";
    await this.client.sendMessage(chatId,
      `${created.length} ta eslatma saqlandi:\n\n${titles}${more}`,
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
      await this.client.sendMessage(chatId, "Nima haqida eslatib turay?\n\nIsh nomini yozing yoki ovozli xabar yuboring.");
      return;
    }
    await this.sendTimeChoices(chatId, title);
  }

  async handleDraftText(chatId, user, text) {
    const draft = user.draft;
    if (draft.step === "title") {
      if (text.length > 200) {
        await this.client.sendMessage(chatId, "Ish nomi 200 ta belgidan oshmasligi kerak.");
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
          `Kelajakdagi sana va vaqtni quyidagi formatda kiriting:\nYYYY-MM-DD HH:mm\n\nMisol: ${exampleDate} 18:30\nVaqt zonangiz: ${user.timeZone}`);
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
        await this.client.sendMessage(chatId, "Izoh 500 ta belgidan oshmasligi kerak.");
        return;
      }
      draft.notes = text;
      await this.finalizeDraft(chatId, user);
      return;
    }
    await this.client.sendMessage(chatId, "Davom etish uchun tugmalardan foydalaning yoki /cancel yuboring.");
  }

  async sendTimeChoices(chatId, title) {
    await this.client.sendMessage(chatId, `Eslatma: ${title}\n\nQachon eslatib turay?`, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "10 daqiqadan keyin", callback_data: "time:10" },
            { text: "30 daqiqadan keyin", callback_data: "time:30" }
          ],
          [
            { text: "1 soatdan keyin", callback_data: "time:60" },
            { text: "Ertaga 09:00 da", callback_data: "time:tomorrow" }
          ],
          [{ text: "Boshqa sana va vaqt", callback_data: "time:custom" }]
        ]
      }
    });
  }

  async sendRepeatChoices(chatId, remindAt, timeZone) {
    await this.client.sendMessage(chatId, `Vaqt: ${formatDateTime(remindAt, timeZone)}.\n\nTakrorlansinmi?`, {
      reply_markup: {
        inline_keyboard: [[
          { text: "Bir marta", callback_data: "repeat:none" },
          { text: "Har kuni", callback_data: "repeat:daily" },
          { text: "Har hafta", callback_data: "repeat:weekly" }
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
        await this.client.sendMessage(chatId, "Bu eslatma endi mavjud emas.");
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
      reminder.plan = await this.planner.createPlan(reminder, "uz");
    user.draft = null;
    this.store.save();
    await this.client.sendMessage(chatId, `Eslatma saqlandi.\n\n${reminderText(reminder, user.timeZone)}`, {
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
        await this.client.answerCallbackQuery(callback.id, "Qaytadan boshlaymiz.");
        await this.startAdd(chatId, user);
        return;
      }
      if (user.draft.step === "title") {
        await this.client.answerCallbackQuery(callback.id, "Avval ish nomini yuboring.");
        await this.client.sendMessage(chatId, "Nima haqida eslatib turay?\n\nIsh nomini yozing yoki ovozli xabar yuboring.");
        return;
      }
      if (user.draft.step !== "when") {
        await this.client.answerCallbackQuery(callback.id, "Joriy bosqich tugmalaridan foydalaning.");
        return;
      }
      if (value === "custom") {
        user.draft.step = "custom";
        this.store.save();
        await this.client.answerCallbackQuery(callback.id);
        const exampleDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        await this.client.sendMessage(chatId,
          `Sana va vaqtni kiriting:\nYYYY-MM-DD HH:mm\n\nMisol: ${exampleDate} 18:30\nVaqt zonasi: ${user.timeZone}`);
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
        await this.client.answerCallbackQuery(callback.id, "Qaytadan boshlaymiz.");
        await this.startAdd(chatId, user);
        return;
      }
      user.draft.repeat = value;
      user.draft.step = "note";
      this.store.save();
      await this.client.answerCallbackQuery(callback.id);
      await this.client.sendMessage(chatId, "Izoh qo‘shasizmi?", {
        reply_markup: {
          inline_keyboard: [[{ text: "Izohsiz saqlash", callback_data: "note:skip" }]]
        }
      });
      return;
    }

    if (action === "note" && value === "skip") {
      if (!user.draft || !user.draft.title || !user.draft.remindAt) {
        await this.client.answerCallbackQuery(callback.id, "Qaytadan boshlaymiz.");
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
      await this.client.answerCallbackQuery(callback.id, user.voiceReplies ? "Ovozli javob yoqildi" : "Ovozli javob o‘chirildi");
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
      await this.client.answerCallbackQuery(callback.id, "Bajarildi deb belgilandi");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, `Yangilandi.\n\n${reminderText(reminder, user.timeZone)}`);
      return;
    }
    if (action === "ack" && reminder) {
      reminder.snoozeUntil = null;
      if (reminder.repeat === "none")
        reminder.completed = true;
      reminder.updatedAt = Date.now();
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Bajarildi");
      await this.clearButtons(chatId, message.message_id);
      return;
    }
    if (action === "snooze" && reminder) {
      snoozeReminder(reminder, Date.now());
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "10 daqiqaga kechiktirildi");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, `Eslatma ${formatDateTime(effectiveTime(reminder), user.timeZone)} gacha kechiktirildi.`);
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
      await this.client.sendMessage(chatId, `“${reminder.title}” tahrirlanmoqda.\n\nYangi ish nomini yuboring.`);
      return;
    }
    if (action === "delete" && reminder) {
      await this.client.answerCallbackQuery(callback.id);
      await this.client.sendMessage(chatId, `“${reminder.title}” o‘chirilsinmi?`, {
        reply_markup: {
          inline_keyboard: [[
            { text: "Ha, o‘chirish", callback_data: `confirmdelete:${reminder.id}` },
            { text: "Saqlab qolish", callback_data: `view:${reminder.id}` }
          ]]
        }
      });
      return;
    }
    if (action === "confirmdelete" && reminder) {
      user.reminders = user.reminders.filter((item) => item.id !== reminder.id);
      this.store.save();
      await this.client.answerCallbackQuery(callback.id, "Eslatma o‘chirildi");
      await this.clearButtons(chatId, message.message_id);
      await this.client.sendMessage(chatId, "Eslatma o‘chirildi.");
      return;
    }
    await this.client.answerCallbackQuery(callback.id, "Eslatma topilmadi. Ro‘yxat yangilandi.");
    await this.sendList(chatId, user, true);
  }

  async sendList(chatId, user, active) {
    const reminders = user.reminders
      .filter((reminder) => isActive(reminder) === active)
      .sort((left, right) => effectiveTime(left) - effectiveTime(right));
    if (reminders.length === 0) {
      await this.client.sendMessage(chatId,
        active ? "Faol eslatmalar yo‘q." : "Bajarilgan eslatmalar yo‘q.",
        { reply_markup: this.mainKeyboard });
      return;
    }
    await this.client.sendMessage(chatId,
      `${reminders.length} ta ${active ? "faol" : "bajarilgan"} eslatma:`);
    for (const reminder of reminders.slice(0, 10))
      await this.sendReminderCard(chatId, user, reminder);
    if (reminders.length > 10)
      await this.client.sendMessage(chatId, "Dastlabki 10 ta eslatma ko‘rsatildi. Ro‘yxat qisqarishi uchun eski eslatmalarni bajaring yoki o‘chiring.");
  }

  async sendReminderCard(chatId, user, reminder) {
    const buttons = [];
    if (isActive(reminder)) {
      buttons.push([
        { text: "Bajarildi", callback_data: `done:${reminder.id}` },
        { text: "10 daqiqa kechiktirish", callback_data: `snooze:${reminder.id}` }
      ]);
    }
    buttons.push([
      { text: "Tahrirlash", callback_data: `edit:${reminder.id}` },
      { text: "O‘chirish", callback_data: `delete:${reminder.id}` }
    ]);
    await this.client.sendMessage(chatId, reminderText(reminder, user.timeZone), {
      reply_markup: { inline_keyboard: buttons }
    });
  }

  async sendSettings(chatId, user) {
    const voiceEnabled = user.voiceReplies !== false;
    const voiceStatus = this.voice && this.voice.enabled
      ? voiceEnabled ? "Yoqilgan" : "O‘chiq"
      : "Sozlanmagan";
    const buttons = [[{ text: "Vaqt zonasini o‘zgartirish", callback_data: "settings:timezone" }]];
    if (this.voice && this.voice.enabled)
      buttons.push([{ text: `Ovozli javob: ${voiceEnabled ? "Yoqilgan" : "O‘chiq"}`, callback_data: "settings:voice" }]);
    await this.client.sendMessage(chatId,
      `Sozlamalar\n\nVaqt zonasi: ${user.timeZone}\nOvozli javob: ${voiceStatus}`,
      { reply_markup: { inline_keyboard: buttons } });
  }

  async askTimeZone(chatId) {
    await this.client.sendMessage(chatId,
      "IANA vaqt zonasi nomini yuboring.\n\nMisollar:\nAsia/Tashkent\nEurope/London\nAmerica/New_York");
  }

  async setTimeZone(chatId, user, timeZone) {
    if (!isValidTimeZone(timeZone)) {
      await this.client.sendMessage(chatId, "Vaqt zonasi noto‘g‘ri. Asia/Tashkent yoki Europe/London kabi yozing.");
      return;
    }
    user.timeZone = timeZone;
    user.pendingAction = null;
    this.store.save();
    await this.client.sendMessage(chatId, `Vaqt zonasi ${timeZone} ga o‘zgartirildi.`, { reply_markup: this.mainKeyboard });
  }

  async handleVoiceMessage(message, user) {
    const chatId = message.chat.id;
    if (!this.voice || !this.voice.enabled) {
      await this.client.sendMessage(chatId, "Ovozli xabar qabuli hali sozlanmagan. Ish nomini yozib yuboring.");
      return;
    }
    if (user.draft && user.draft.step !== "title") {
      await this.client.sendMessage(chatId, "Yangi ovozli eslatma yuborishdan oldin joriy eslatmani tugating yoki /cancel yuboring.");
      return;
    }
    await this.client.sendMessage(chatId, "Ovozli xabar matnga yozilmoqda…");
    try {
      const media = message.voice || message.audio;
      const file = await this.client.getFile(media.file_id);
      const audio = await this.client.downloadFile(file.file_path);
      const transcript = await this.voice.transcribe(audio);
      if (!transcript) {
        await this.client.sendMessage(chatId, "Ovozda ish nomini eshita olmadim. Qaytadan urinib ko‘ring.");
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
      await this.client.sendMessage(chatId, "Ovozni matnga yoza olmadim. Qaytadan urinib ko‘ring yoki ish nomini yozing.");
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
              `Eslatma: ${reminder.title}\n${reminder.notes ? reminder.notes + "\n" : ""}Vaqt: ${formatDateTime(effectiveTime(reminder), user.timeZone)}`,
              {
                reply_markup: {
                  inline_keyboard: [[
                    { text: "Bajarildi", callback_data: `ack:${reminder.id}` },
                    { text: "10 daqiqa kechiktirish", callback_data: `snooze:${reminder.id}` }
                  ]]
                }
              });
            prepareForAlert(reminder, Date.now(), wasSnoozed);
            reminder.retryAfter = null;
            this.store.save();
            if (this.voice && this.voice.enabled && user.voiceReplies !== false) {
              try {
                const audio = await this.voice.speak(`Eslatma. ${reminder.title}. ${reminder.notes || ""}`);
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
