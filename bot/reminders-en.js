"use strict";

const shared = require("./reminders");
const { formatDateTime } = require("./time-en");

const REPEAT_LABELS = {
  none: "Once",
  daily: "Daily",
  weekly: "Weekly"
};

function reminderText(reminder, timeZone) {
  const status = reminder.completed ? "Completed" : reminder.snoozeUntil ? "Snoozed" : "Scheduled";
  const lines = [
    reminder.title,
    `When: ${formatDateTime(shared.effectiveTime(reminder), timeZone)}`,
    `Repeats: ${REPEAT_LABELS[reminder.repeat] || REPEAT_LABELS.none}`,
    `Status: ${status}`
  ];
  if (reminder.notes)
    lines.push(`Note: ${reminder.notes}`);
  if (reminder.plan)
    lines.push(`Plan:\n${reminder.plan}`);
  return lines.join("\n");
}

module.exports = { ...shared, REPEAT_LABELS, reminderText };
