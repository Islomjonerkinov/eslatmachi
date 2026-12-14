"use strict";

const crypto = require("node:crypto");
const { formatDateTime } = require("./time");

const REPEAT_LABELS = {
  none: "Bir marta",
  daily: "Har kuni",
  weekly: "Har hafta"
};

function createReminder(fields) {
  return {
    id: crypto.randomUUID(),
    title: fields.title,
    notes: fields.notes || "",
    remindAt: fields.remindAt,
    repeat: fields.repeat || "none",
    snoozeUntil: null,
    completed: false,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

function isActive(reminder) {
  return !reminder.completed;
}

function effectiveTime(reminder) {
  return reminder.snoozeUntil || reminder.remindAt;
}

function addInterval(timestamp, repeat) {
  return timestamp + (repeat === "daily" ? 86400000 : 7 * 86400000);
}

function advanceReminder(reminder, now) {
  reminder.snoozeUntil = null;
  if (reminder.repeat === "none") {
    reminder.completed = true;
  } else {
    do {
      reminder.remindAt = addInterval(reminder.remindAt, reminder.repeat);
    } while (reminder.remindAt <= now);
  }
  reminder.updatedAt = Date.now();
}

function prepareForAlert(reminder, now, wasSnoozed) {
  reminder.snoozeUntil = null;
  if (!wasSnoozed)
    advanceReminder(reminder, now);
  else if (reminder.repeat === "none")
    reminder.completed = true;
  reminder.updatedAt = Date.now();
}

function completeReminder(reminder, now) {
  if (reminder.snoozeUntil) {
    reminder.snoozeUntil = null;
    if (reminder.repeat === "none")
      reminder.completed = true;
    reminder.updatedAt = Date.now();
  } else {
    advanceReminder(reminder, now);
  }
}

function snoozeReminder(reminder, now) {
  reminder.snoozeUntil = now + 10 * 60 * 1000;
  reminder.completed = false;
  reminder.updatedAt = Date.now();
}

function reminderText(reminder, timeZone) {
  const status = reminder.completed ? "Bajarildi" : reminder.snoozeUntil ? "Kechiktirildi" : "Kutilmoqda";
  const lines = [
    reminder.title,
    `Vaqt: ${formatDateTime(effectiveTime(reminder), timeZone)}`,
    `Takror: ${REPEAT_LABELS[reminder.repeat] || REPEAT_LABELS.none}`,
    `Holat: ${status}`
  ];
  if (reminder.notes)
    lines.push(`Izoh: ${reminder.notes}`);
  if (reminder.plan)
    lines.push(`Reja:\n${reminder.plan}`);
  return lines.join("\n");
}

module.exports = {
  REPEAT_LABELS,
  createReminder,
  isActive,
  effectiveTime,
  addInterval,
  advanceReminder,
  prepareForAlert,
  completeReminder,
  snoozeReminder,
  reminderText
};
