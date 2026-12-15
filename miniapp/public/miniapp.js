(() => {
  "use strict";

  const telegram = window.Telegram && window.Telegram.WebApp;
  const initData = telegram ? telegram.initData : "";
  const byId = (id) => document.getElementById(id);
  const ui = {
    syncStatus: byId("syncStatus"),
    planSource: byId("planSource"),
    connectionError: byId("connectionError"),
    connectionErrorText: byId("connectionErrorText"),
    retryButton: byId("retryButton"),
    smartText: byId("smartText"),
    smartHint: byId("smartHint"),
    smartError: byId("smartError"),
    imageInput: byId("imageInput"),
    recordButton: byId("recordButton"),
    voicePreview: byId("voicePreview"),
    voicePlayer: byId("voicePlayer"),
    deleteVoiceButton: byId("deleteVoiceButton"),
    mediaStatus: byId("mediaStatus"),
    importButton: byId("importButton"),
    calendarGrid: byId("calendarGrid"),
    weekLabel: byId("weekLabel"),
    previousWeek: byId("previousWeek"),
    currentWeek: byId("currentWeek"),
    nextWeek: byId("nextWeek"),
    allDatesButton: byId("allDatesButton"),
    reminderForm: byId("reminderForm"),
    titleInput: byId("titleInput"),
    dateInput: byId("dateInput"),
    timeInput: byId("timeInput"),
    repeatInput: byId("repeatInput"),
    notesInput: byId("notesInput"),
    formError: byId("formError"),
    saveReminder: byId("saveReminder"),
    remindersTitle: byId("remindersTitle"),
    activeCount: byId("activeCount"),
    reminderList: byId("reminderList"),
    reminderTemplate: byId("reminderTemplate"),
    emptyState: byId("emptyState"),
    emptyTitle: byId("emptyTitle"),
    toast: byId("toast")
  };

  const MAX_MEDIA_BYTES = 6 * 1024 * 1024;
  let timeZone = "Asia/Tashkent";
  let planSource = "local";
  let smartImportEnabled = false;
  let reminders = [];
  let currentFilter = "active";
  let selectedDate = null;
  let weekStart = startOfWeek(dateFromKey(dayKey(Date.now())));
  let loading = false;
  let toastTimer = null;
  let imageFile = null;
  let voiceBlob = null;
  let voiceUrl = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let recordingTimer = null;

  async function api(pathname, options = {}) {
    const headers = { "X-Telegram-Init-Data": initData, ...(options.headers || {}) };
    if (options.body)
      headers["Content-Type"] = "application/json";
    const url = new URL("/api/miniapp" + pathname, window.location.origin);
    const response = await fetch(url.toString(), { ...options, headers });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(`${result.error || "Request failed"} (${response.status}: ${url.pathname})`);
    return result;
  }

  async function loadState(showError = true) {
    if (loading)
      return;
    if (!initData) {
      ui.connectionErrorText.textContent = "Open this Mini App from the Telegram bot.";
      ui.connectionError.hidden = false;
      ui.syncStatus.textContent = "Telegram connection required";
      return;
    }
    loading = true;
    ui.syncStatus.textContent = "Loading…";
    try {
      const state = await api("/state");
      timeZone = state.timeZone || timeZone;
      planSource = state.planSource || "local";
      smartImportEnabled = Boolean(state.smartImport);
      reminders = Array.isArray(state.reminders) ? state.reminders : [];
      ui.planSource.textContent = planSource === "gemini" ? "Google Gemini enabled" : "Local plans";
      ui.smartHint.textContent = smartImportEnabled
        ? "Write naturally in English, Uzbek, or Russian, or attach an image/voice message. Gemini will extract the tasks, times, and action plans."
        : "Use one reminder per line: Task | YYYY-MM-DD HH:mm | once/daily/weekly | optional note. Image and voice import require a Gemini API key.";
      render();
      ui.syncStatus.textContent = "Synced with the bot";
      ui.connectionError.hidden = true;
    } catch (error) {
      ui.syncStatus.textContent = "Connection failed";
      if (showError) {
        ui.connectionErrorText.textContent = error.message || "Could not reach the server. Please try again.";
        ui.connectionError.hidden = false;
      }
    } finally {
      loading = false;
    }
  }

  function effectiveTime(reminder) {
    return reminder.snoozeUntil || reminder.remindAt;
  }

  function dayKey(timestamp) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(timestamp));
    const values = {};
    for (const part of parts) {
      if (part.type !== "literal")
        values[part.type] = part.value;
    }
    return `${values.year}-${values.month}-${values.day}`;
  }

  function localDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function dateFromKey(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function startOfWeek(date) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    result.setDate(result.getDate() - (result.getDay() + 6) % 7);
    return result;
  }

  function addDays(date, count) {
    const result = new Date(date);
    result.setDate(result.getDate() + count);
    return result;
  }

  function occursOn(reminder, key) {
    if (reminder.snoozeUntil || reminder.repeat === "none")
      return dayKey(effectiveTime(reminder)) === key;
    const first = dayKey(reminder.remindAt);
    if (key < first)
      return false;
    if (reminder.repeat === "daily")
      return true;
    const days = Math.round((dateFromKey(key) - dateFromKey(first)) / 86400000);
    return days >= 0 && days % 7 === 0;
  }

  function formatDateTime(timestamp) {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(timestamp));
  }

  function renderCalendar() {
    const end = addDays(weekStart, 6);
    const formatWeekDay = (date) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
    ui.weekLabel.textContent = `${formatWeekDay(weekStart)} – ${formatWeekDay(end)}`;
    ui.calendarGrid.replaceChildren();
    const today = dayKey(Date.now());
    for (let index = 0; index < 7; index++) {
      const date = addDays(weekStart, index);
      const key = localDateKey(date);
      const count = reminders.filter((reminder) => !reminder.completed && occursOn(reminder, key)).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "calendar-day";
      button.classList.toggle("today", key === today);
      button.classList.toggle("selected", key === selectedDate);
      button.setAttribute("aria-label", `${new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(date)}, ${count} reminders`);
      const weekday = document.createElement("span");
      weekday.className = "weekday";
      weekday.textContent = new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date);
      const dayNumber = document.createElement("span");
      dayNumber.className = "day-number";
      dayNumber.textContent = String(date.getDate());
      const countLabel = document.createElement("span");
      countLabel.className = "reminder-count";
      countLabel.textContent = count ? `${count} plan${count === 1 ? "" : "s"}` : "—";
      button.append(weekday, dayNumber, countLabel);
      button.addEventListener("click", () => {
        selectedDate = selectedDate === key ? null : key;
        if (selectedDate)
          ui.dateInput.value = selectedDate;
        render();
      });
      ui.calendarGrid.append(button);
    }
    ui.allDatesButton.hidden = !selectedDate;
  }

  function render() {
    renderCalendar();
    const activeCount = reminders.filter((reminder) => !reminder.completed).length;
    ui.activeCount.textContent = `${activeCount} active`;
    ui.remindersTitle.textContent = selectedDate
      ? `Plans for ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(dateFromKey(selectedDate))}`
      : "Reminders";
    const visible = reminders.filter((reminder) => {
      const statusMatches = currentFilter === "active" ? !reminder.completed : reminder.completed;
      return statusMatches && (!selectedDate || occursOn(reminder, selectedDate));
    });
    ui.reminderList.replaceChildren();
    for (const reminder of visible) {
      const fragment = ui.reminderTemplate.content.cloneNode(true);
      const card = fragment.querySelector(".reminder-card");
      card.dataset.id = reminder.id;
      card.classList.toggle("completed", reminder.completed);
      fragment.querySelector(".status-badge").textContent = reminder.completed ? "Completed" : reminder.snoozeUntil ? "Snoozed" : "Scheduled";
      fragment.querySelector(".repeat-label").textContent = reminder.repeat === "none" ? "Once" : reminder.repeat === "daily" ? "Daily" : "Weekly";
      fragment.querySelector(".reminder-title").textContent = reminder.title;
      const notes = fragment.querySelector(".reminder-notes");
      notes.textContent = reminder.notes || "";
      notes.hidden = !reminder.notes;
      const time = fragment.querySelector(".reminder-time");
      time.textContent = formatDateTime(effectiveTime(reminder));
      time.dateTime = new Date(effectiveTime(reminder)).toISOString();
      const plan = fragment.querySelector(".reminder-plan");
      plan.hidden = !reminder.plan;
      plan.querySelector("p").textContent = reminder.plan || "";
      fragment.querySelector(".complete-action").disabled = reminder.completed;
      fragment.querySelector(".snooze-action").disabled = reminder.completed;
      ui.reminderList.append(fragment);
    }
    ui.emptyState.hidden = visible.length !== 0;
    ui.emptyTitle.textContent = currentFilter === "completed" ? "No completed reminders" : selectedDate ? "No plans for this day" : "No reminders yet";
  }

  function setDefaultDateTime() {
    const date = new Date(Date.now() + 60 * 60 * 1000);
    ui.dateInput.value = localDateKey(date);
    ui.timeInput.value = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function selectedDateTime() {
    const dateParts = ui.dateInput.value.split("-").map(Number);
    const timeParts = ui.timeInput.value.split(":").map(Number);
    if (dateParts.length !== 3 || timeParts.length !== 2 || [...dateParts, ...timeParts].some(Number.isNaN))
      return NaN;
    return new Date(dateParts[0], dateParts[1] - 1, dateParts[2], timeParts[0], timeParts[1], 0, 0).getTime();
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.hidden = false;
    toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 3500);
  }

  function showSmartError(message) {
    ui.smartError.textContent = message;
    ui.smartError.hidden = false;
  }

  function updateMediaStatus() {
    const parts = [];
    if (imageFile)
      parts.push(`Image: ${imageFile.name}`);
    if (voiceBlob)
      parts.push(`Voice: ${Math.max(1, Math.round(voiceBlob.size / 1024))} KB`);
    if (mediaRecorder && mediaRecorder.state === "recording")
      parts.push("Recording voice…");
    ui.mediaStatus.textContent = parts.length ? parts.join(" • ") : "No image or voice attached.";
  }

  function clearVoicePreview() {
    ui.voicePlayer.pause();
    if (voiceUrl)
      URL.revokeObjectURL(voiceUrl);
    voiceUrl = null;
    ui.voicePlayer.removeAttribute("src");
    ui.voicePlayer.load();
    ui.voicePreview.hidden = true;
  }

  function showVoicePreview() {
    clearVoicePreview();
    if (!voiceBlob)
      return;
    voiceUrl = URL.createObjectURL(voiceBlob);
    ui.voicePlayer.src = voiceUrl;
    ui.voicePreview.hidden = false;
  }

  function blobToPayload(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ mimeType: blob.type || "application/octet-stream", data: String(reader.result).split(",")[1] });
      reader.onerror = () => reject(new Error("Could not read the attached media."));
      reader.readAsDataURL(blob);
    });
  }

  async function toggleRecording() {
    ui.smartError.hidden = true;
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      showSmartError("Voice recording is not supported in this Telegram version.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const options = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? { mimeType: "audio/webm;codecs=opus" } : {};
      audioChunks = [];
      voiceBlob = null;
      clearVoicePreview();
      mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorder.addEventListener("dataavailable", (event) => {
        if (event.data.size)
          audioChunks.push(event.data);
      });
      mediaRecorder.addEventListener("stop", () => {
        clearTimeout(recordingTimer);
        voiceBlob = new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" });
        showVoicePreview();
        stream.getTracks().forEach((track) => track.stop());
        ui.recordButton.textContent = "Record voice";
        ui.recordButton.classList.remove("recording");
        updateMediaStatus();
      });
      mediaRecorder.addEventListener("error", () => {
        showSmartError("Voice recording failed. Please try again.");
      });
      mediaRecorder.start(250);
      ui.recordButton.textContent = "Stop recording";
      ui.recordButton.classList.add("recording");
      recordingTimer = setTimeout(() => {
        if (mediaRecorder && mediaRecorder.state === "recording")
          mediaRecorder.stop();
      }, 120000);
      updateMediaStatus();
    } catch {
      showSmartError("Microphone permission is required for voice plans.");
    }
  }

  ui.importButton.addEventListener("click", async () => {
    ui.smartError.hidden = true;
    const text = ui.smartText.value.trim();
    if (mediaRecorder && mediaRecorder.state === "recording") {
      showSmartError("Stop the voice recording before creating reminders.");
      return;
    }
    if (!text && !imageFile && !voiceBlob) {
      showSmartError("Enter your plans, choose an image, or record a voice message.");
      return;
    }
    if ((imageFile && imageFile.size > MAX_MEDIA_BYTES) || (voiceBlob && voiceBlob.size > MAX_MEDIA_BYTES)) {
      showSmartError("Each image or voice attachment must be 6 MB or smaller.");
      return;
    }
    ui.importButton.disabled = true;
    ui.importButton.textContent = "Understanding your plans…";
    try {
      const media = [];
      if (imageFile)
        media.push(await blobToPayload(imageFile));
      if (voiceBlob)
        media.push(await blobToPayload(voiceBlob));
      const result = await api("/import", {
        method: "POST",
        body: JSON.stringify({ text, media })
      });
      reminders.push(...result.reminders);
      selectedDate = null;
      ui.smartText.value = "";
      ui.imageInput.value = "";
      imageFile = null;
      voiceBlob = null;
      clearVoicePreview();
      updateMediaStatus();
      render();
      showToast(`${result.reminders.length} reminders created. Bot notifications are enabled.`);
      if (telegram && telegram.HapticFeedback)
        telegram.HapticFeedback.notificationOccurred("success");
    } catch (error) {
      showSmartError(error.message);
    } finally {
      ui.importButton.disabled = false;
      ui.importButton.textContent = "Create reminders";
    }
  });

  ui.imageInput.addEventListener("change", () => {
    imageFile = ui.imageInput.files && ui.imageInput.files[0] ? ui.imageInput.files[0] : null;
    updateMediaStatus();
  });
  ui.deleteVoiceButton.addEventListener("click", () => {
    voiceBlob = null;
    clearVoicePreview();
    updateMediaStatus();
  });
  ui.recordButton.addEventListener("click", toggleRecording);

  ui.reminderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    ui.formError.hidden = true;
    const title = ui.titleInput.value.trim();
    const remindAt = selectedDateTime();
    if (!title) {
      ui.formError.textContent = "Enter a task title.";
      ui.formError.hidden = false;
      return;
    }
    if (!Number.isFinite(remindAt) || remindAt <= Date.now()) {
      ui.formError.textContent = "Choose a future date and time.";
      ui.formError.hidden = false;
      return;
    }
    ui.saveReminder.disabled = true;
    ui.saveReminder.textContent = "Creating your plan…";
    try {
      const result = await api("/reminders", {
        method: "POST",
        body: JSON.stringify({ title, remindAt, repeat: ui.repeatInput.value, notes: ui.notesInput.value.trim() })
      });
      reminders.push(result.reminder);
      selectedDate = null;
      ui.reminderForm.reset();
      setDefaultDateTime();
      render();
      showToast("Reminder and plan saved. The bot will notify you.");
    } catch (error) {
      ui.formError.textContent = error.message;
      ui.formError.hidden = false;
    } finally {
      ui.saveReminder.disabled = false;
      ui.saveReminder.textContent = "Create reminder and plan";
    }
  });

  ui.previousWeek.addEventListener("click", () => { weekStart = addDays(weekStart, -7); render(); });
  ui.nextWeek.addEventListener("click", () => { weekStart = addDays(weekStart, 7); render(); });
  ui.currentWeek.addEventListener("click", () => { weekStart = startOfWeek(dateFromKey(dayKey(Date.now()))); render(); });
  ui.allDatesButton.addEventListener("click", () => { selectedDate = null; render(); });

  document.querySelectorAll(".filter-button").forEach((button) => {
    button.addEventListener("click", () => {
      currentFilter = button.dataset.filter;
      document.querySelectorAll(".filter-button").forEach((item) => {
        const selected = item === button;
        item.classList.toggle("active", selected);
        item.setAttribute("aria-selected", String(selected));
      });
      render();
    });
  });

  ui.reminderList.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button)
      return;
    const card = button.closest(".reminder-card");
    const reminder = reminders.find((item) => item.id === card.dataset.id);
    if (!reminder)
      return;
    const action = button.dataset.action;
    if (action === "delete" && !window.confirm(`Delete “${reminder.title}”?`))
      return;
    button.disabled = true;
    try {
      if (action === "delete") {
        await api(`/reminders/${encodeURIComponent(reminder.id)}`, { method: "DELETE" });
        reminders = reminders.filter((item) => item.id !== reminder.id);
        showToast("Reminder deleted.");
      } else {
        const result = await api(`/reminders/${encodeURIComponent(reminder.id)}/${action}`, { method: "POST" });
        const index = reminders.findIndex((item) => item.id === reminder.id);
        reminders[index] = result.reminder;
        showToast("Reminder updated.");
      }
      render();
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  });

  ui.retryButton.addEventListener("click", () => loadState());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden)
      loadState(false);
  });

  if (telegram) {
    telegram.ready();
    telegram.expand();
    document.body.classList.toggle("telegram-dark", telegram.colorScheme === "dark");
    telegram.onEvent("themeChanged", () => {
      document.body.classList.toggle("telegram-dark", telegram.colorScheme === "dark");
    });
  }
  setDefaultDateTime();
  render();
  loadState();
  setInterval(() => loadState(false), 10000);
})();
