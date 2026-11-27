"use strict";

class TelegramClient {
  constructor(token) {
    this.baseUrl = `https://api.telegram.org/bot${token}`;
    this.fileUrl = `https://api.telegram.org/file/bot${token}`;
  }

  async call(method, payload = {}, timeoutMs = 40000) {
    const response = await fetch(`${this.baseUrl}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const result = await response.json();
    if (!response.ok || !result.ok)
      throw new Error(result.description || `Telegram request failed with status ${response.status}`);
    return result.result;
  }

  getMe() {
    return this.call("getMe");
  }

  deleteWebhook() {
    return this.call("deleteWebhook", { drop_pending_updates: false });
  }

  getUpdates(offset) {
    return this.call("getUpdates", {
      offset,
      timeout: 30,
      allowed_updates: ["message", "callback_query"]
    }, 45000);
  }

  sendMessage(chatId, text, extra = {}) {
    return this.call("sendMessage", {
      chat_id: chatId,
      text,
      ...extra
    });
  }

  answerCallbackQuery(callbackQueryId, text) {
    return this.call("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      text
    });
  }

  editMessageReplyMarkup(chatId, messageId, replyMarkup) {
    return this.call("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup
    });
  }

  async callForm(method, form) {
    const response = await fetch(`${this.baseUrl}/${method}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(90000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok)
      throw new Error(result.description || `Telegram upload failed with status ${response.status}`);
    return result.result;
  }

  sendVoice(chatId, audio) {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("voice", new Blob([audio], { type: "audio/ogg" }), "reminder.ogg");
    return this.callForm("sendVoice", form);
  }

  getFile(fileId) {
    return this.call("getFile", { file_id: fileId });
  }

  async downloadFile(filePath) {
    const response = await fetch(`${this.fileUrl}/${filePath}`, {
      signal: AbortSignal.timeout(60000)
    });
    if (!response.ok)
      throw new Error(`Could not download the voice message (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }
}

module.exports = { TelegramClient };
