"use strict";

function isValidTimeZone(timeZone) {
  if (typeof timeZone !== "string" || timeZone.length > 80)
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function zonedParts(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(timestamp));
  const values = {};
  for (const part of parts) {
    if (part.type !== "literal")
      values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second
  };
}

function timeZoneOffset(timestamp, timeZone) {
  const parts = zonedParts(timestamp, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(timestamp / 1000) * 1000;
}

function zonedTimeToUtc(year, month, day, hour, minute, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let timestamp = utcGuess - timeZoneOffset(utcGuess, timeZone);
  const secondOffset = timeZoneOffset(timestamp, timeZone);
  timestamp = utcGuess - secondOffset;
  return timestamp;
}

function parseDateTime(input, timeZone) {
  const match = String(input || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!match)
    return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59)
    return null;
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day)
    return null;
  return zonedTimeToUtc(year, month, day, hour, minute, timeZone);
}

function tomorrowAt(hour, minute, timeZone, now) {
  const parts = zonedParts(now, timeZone);
  const tomorrow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day) + 86400000);
  return zonedTimeToUtc(
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    hour,
    minute,
    timeZone
  );
}

function formatDateTime(timestamp, timeZone) {
  const months = [
    "yanvar", "fevral", "mart", "aprel", "may", "iyun",
    "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"
  ];
  const parts = zonedParts(timestamp, timeZone);
  const day = String(parts.day).padStart(2, "0");
  const hour = String(parts.hour).padStart(2, "0");
  const minute = String(parts.minute).padStart(2, "0");
  return `${day} ${months[parts.month - 1]} ${parts.year}, ${hour}:${minute}`;
}

module.exports = {
  isValidTimeZone,
  zonedParts,
  zonedTimeToUtc,
  parseDateTime,
  tomorrowAt,
  formatDateTime
};
