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
    reminderForm: byId("reminderForm"),
    titleInput: byId("titleInput"),
    dateInput: byId("dateInput"),
    timeInput: byId("timeInput"),
    repeatInput: byId("repeatInput"),
    notesInput: byId("notesInput"),
    formError: byId("formError"),
    saveReminder: byId("saveReminder"),
    activeCount: byId("activeCount"),
    reminderList: byId("reminderList"),
    reminderTemplate: byId("reminderTemplate"),
    emptyState: byId("emptyState"),
    emptyTitle: byId("emptyTitle"),
    toast: byId("toast")
  };

  const translations = {
    uz: {
      appTitle: "Eslatmachi",
      subtitle: "Bot va Mini App — umumiy eslatmalar",
      loading: "Yuklanmoqda…",
      synced: "Bot bilan sinxronlangan",
      retry: "Qayta urinish",
      addTitle: "Yangi eslatma",
      titleLabel: "Ish nomi",
      dateLabel: "Sana",
      timeLabel: "Vaqt",
      repeatLabel: "Takrorlash",
      once: "Bir marta",
      daily: "Har kuni",
      weekly: "Har hafta",
      notesLabel: "Izoh (ixtiyoriy)",
      save: "Eslatma va reja yaratish",
      saving: "Reja tuzilmoqda…",
      remindersTitle: "Eslatmalar",
      active: "Faol",
      completed: "Bajarilgan",
      empty: "Hozircha eslatma yo‘q",
      noCompleted: "Bajarilgan eslatma yo‘q",
      emptyHint: "Yuqoridagi forma yoki Telegram bot orqali eslatma qo‘shing.",
      plan: "Reja",
      done: "Bajarildi",
      snooze: "10 daqiqa kechiktirish",
      delete: "O‘chirish",
      waiting: "Kutilmoqda",
      snoozed: "Kechiktirildi",
      activeCount: "ta faol",
      titleRequired: "Ish nomini kiriting.",
      futureRequired: "Kelajakdagi sana va vaqtni tanlang.",
      saved: "Eslatma va reja saqlandi.",
      updated: "Eslatma yangilandi.",
      deleted: "Eslatma o‘chirildi.",
      deleteConfirm: "eslatmasi o‘chirilsinmi?",
      openTelegram: "Mini App’ni Telegram bot ichidan oching.",
      connectionFailed: "Server bilan aloqa uzildi. Qayta urinib ko‘ring.",
      geminiPlans: "Google Gemini rejasi",
      localPlans: "Avtomatik reja"
    },
    en: {
      appTitle: "Eslatmachi",
      subtitle: "Shared reminders in the bot and Mini App",
      loading: "Loading…",
      synced: "Synced with the bot",
      retry: "Try again",
      addTitle: "New reminder",
      titleLabel: "Task",
      dateLabel: "Date",
      timeLabel: "Time",
      repeatLabel: "Repeat",
      once: "Once",
      daily: "Daily",
      weekly: "Weekly",
      notesLabel: "Notes (optional)",
      save: "Create reminder and plan",
      saving: "Creating your plan…",
      remindersTitle: "Reminders",
      active: "Active",
      completed: "Completed",
      empty: "No reminders yet",
      noCompleted: "No completed reminders",
      emptyHint: "Add one here or through the Telegram bot.",
      plan: "Plan",
      done: "Done",
      snooze: "Snooze 10 min",
      delete: "Delete",
      waiting: "Scheduled",
      snoozed: "Snoozed",
      activeCount: "active",
      titleRequired: "Enter a task title.",
      futureRequired: "Choose a future date and time.",
      saved: "Reminder and plan saved.",
      updated: "Reminder updated.",
      deleted: "Reminder deleted.",
      deleteConfirm: "Delete this reminder?",
      openTelegram: "Open this Mini App from the Telegram bot.",
      connectionFailed: "Could not reach the server. Please try again.",
      geminiPlans: "Google Gemini plan",
      localPlans: "Automatic plan"
    }
  };

  let language = telegram && telegram.initDataUnsafe && telegram.initDataUnsafe.user && telegram.initDataUnsafe.user.language_code === "en" ? "en" : "uz";
  let timeZone = "Asia/Tashkent";
  let planSource = "local";
  let reminders = [];
  let currentFilter = "active";
  let loading = false;
  let toastTimer = null;

  function t(key) {
    return translations[language][key] || translations.uz[key] || key;
  }

  function applyTranslations() {
    document.documentElement.lang = language;
    document.querySelectorAll("[data-i18n]").forEach((element) => {
      element.textContent = t(element.dataset.i18n);
    });
    ui.saveReminder.textContent = t("save");
    ui.planSource.textContent = planSource === "gemini" ? t("geminiPlans") : t("localPlans");
  }

  async function api(pathname, options = {}) {
    const headers = { "X-Telegram-Init-Data": initData, ...(options.headers || {}) };
    if (options.body)
      headers["Content-Type"] = "application/json";
    const response = await fetch("api" + pathname, { ...options, headers });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(result.error || `Request failed (${response.status})`);
    return result;
  }

  async function loadState(showError = true) {
    if (loading)
      return;
    if (!initData) {
      ui.connectionErrorText.textContent = t("openTelegram");
      ui.connectionError.hidden = false;
      ui.syncStatus.textContent = t("openTelegram");
      return;
    }
    loading = true;
    ui.syncStatus.textContent = t("loading");
    try {
      const state = await api("/state");
      language = state.language === "en" ? "en" : "uz";
      timeZone = state.timeZone || timeZone;
      planSource = state.planSource || "local";
      reminders = Array.isArray(state.reminders) ? state.reminders : [];
      applyTranslations();
      render();
      ui.syncStatus.textContent = t("synced");
      ui.connectionError.hidden = true;
    } catch (error) {
      ui.syncStatus.textContent = t("connectionFailed");
      if (showError) {
        ui.connectionErrorText.textContent = error.message || t("connectionFailed");
        ui.connectionError.hidden = false;
      }
    } finally {
      loading = false;
    }
  }

  function effectiveTime(reminder) {
    return reminder.snoozeUntil || reminder.remindAt;
  }

  function formatDateTime(timestamp) {
    return new Intl.DateTimeFormat(language === "en" ? "en-US" : "uz-UZ", {
      timeZone,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(timestamp));
  }

  function render() {
    const activeCount = reminders.filter((reminder) => !reminder.completed).length;
    ui.activeCount.textContent = `${activeCount} ${t("activeCount")}`;
    const visible = reminders.filter((reminder) => currentFilter === "active" ? !reminder.completed : reminder.completed);
    ui.reminderList.replaceChildren();
    for (const reminder of visible) {
      const fragment = ui.reminderTemplate.content.cloneNode(true);
      const card = fragment.querySelector(".reminder-card");
      card.dataset.id = reminder.id;
      card.classList.toggle("completed", reminder.completed);
      fragment.querySelector(".status-badge").textContent = reminder.completed ? t("completed") : reminder.snoozeUntil ? t("snoozed") : t("waiting");
      fragment.querySelector(".repeat-label").textContent = t(reminder.repeat === "none" ? "once" : reminder.repeat);
      fragment.querySelector(".reminder-title").textContent = reminder.title;
      const notes = fragment.querySelector(".reminder-notes");
      notes.textContent = reminder.notes || "";
      notes.hidden = !reminder.notes;
      const time = fragment.querySelector(".reminder-time");
      time.textContent = formatDateTime(effectiveTime(reminder));
      time.dateTime = new Date(effectiveTime(reminder)).toISOString();
      const plan = fragment.querySelector(".reminder-plan");
      plan.hidden = !reminder.plan;
      plan.querySelector("summary").textContent = t("plan");
      plan.querySelector("p").textContent = reminder.plan || "";
      fragment.querySelector(".complete-action").disabled = reminder.completed;
      fragment.querySelector(".snooze-action").disabled = reminder.completed;
      fragment.querySelector(".complete-action").textContent = t("done");
      fragment.querySelector(".snooze-action").textContent = t("snooze");
      fragment.querySelector(".delete-action").textContent = t("delete");
      ui.reminderList.append(fragment);
    }
    ui.emptyState.hidden = visible.length !== 0;
    ui.emptyTitle.textContent = currentFilter === "completed" ? t("noCompleted") : t("empty");
  }

  function setDefaultDateTime() {
    const date = new Date(Date.now() + 60 * 60 * 1000);
    ui.dateInput.value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    ui.timeInput.value = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function selectedDateTime() {
    const dateParts = ui.dateInput.value.split("-").map(Number);
    const timeParts = ui.timeInput.value.split(":").map(Number);
    if (dateParts.length !== 3 || timeParts.length !== 2 || [...dateParts, ...timeParts].some(Number.isNaN))
      return NaN;
    return new Date(dateParts[0], dateParts[1] - 1, dateParts[2], timeParts[0], timeParts[1], 0, 0).getTime();
  }

  function showFormError(message) {
    ui.formError.textContent = message;
    ui.formError.hidden = false;
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.hidden = false;
    toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 3200);
  }

  ui.reminderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    ui.formError.hidden = true;
    const title = ui.titleInput.value.trim();
    const remindAt = selectedDateTime();
    if (!title) {
      showFormError(t("titleRequired"));
      return;
    }
    if (!Number.isFinite(remindAt) || remindAt <= Date.now()) {
      showFormError(t("futureRequired"));
      return;
    }
    ui.saveReminder.disabled = true;
    ui.saveReminder.textContent = t("saving");
    try {
      const result = await api("/reminders", {
        method: "POST",
        body: JSON.stringify({
          title,
          remindAt,
          repeat: ui.repeatInput.value,
          notes: ui.notesInput.value.trim()
        })
      });
      reminders.push(result.reminder);
      ui.reminderForm.reset();
      setDefaultDateTime();
      render();
      showToast(t("saved"));
      if (telegram && telegram.HapticFeedback)
        telegram.HapticFeedback.notificationOccurred("success");
    } catch (error) {
      showFormError(error.message);
    } finally {
      ui.saveReminder.disabled = false;
      ui.saveReminder.textContent = t("save");
    }
  });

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
    if (action === "delete" && !window.confirm(`${reminder.title} — ${t("deleteConfirm")}`))
      return;
    button.disabled = true;
    try {
      if (action === "delete") {
        await api(`/reminders/${encodeURIComponent(reminder.id)}`, { method: "DELETE" });
        reminders = reminders.filter((item) => item.id !== reminder.id);
        showToast(t("deleted"));
      } else {
        const result = await api(`/reminders/${encodeURIComponent(reminder.id)}/${action}`, { method: "POST" });
        const index = reminders.findIndex((item) => item.id === reminder.id);
        reminders[index] = result.reminder;
        showToast(t("updated"));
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
  applyTranslations();
  setDefaultDateTime();
  loadState();
  setInterval(() => loadState(false), 10000);
})();
