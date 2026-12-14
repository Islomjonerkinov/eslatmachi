"use strict";

const { parseDateTime } = require("../bot/time");

function inputError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function validateInput(body) {
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const media = Array.isArray(body.media) ? body.media : [];
  if (text.length > 10000)
    throw inputError("Text is too long");
  if (media.length > 2)
    throw inputError("Attach at most one image and one voice message");
  for (const item of media) {
    if (!item || !/^(image|audio)\/[a-z0-9.+-]+(?:;[a-z0-9_.+=,-]+)*$/i.test(item.mimeType || "") ||
        typeof item.data !== "string" || item.data.length > 9000000 || !/^[a-z0-9+/=]+$/i.test(item.data))
      throw inputError("Invalid or oversized media attachment");
  }
  if (!text && media.length === 0)
    throw inputError("Enter text or attach an image or voice message");
  return { text, media };
}

function parseLocalText(text, timeZone) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 30)
    throw inputError("Enter between 1 and 30 reminders");
  const repeatValues = { once: "none", none: "none", daily: "daily", weekly: "weekly" };
  return lines.map((line, index) => {
    const parts = line.split("|").map((part) => part.trim());
    const title = parts[0] || "";
    const remindAt = parseDateTime(parts[1], timeZone);
    const repeat = repeatValues[String(parts[2] || "once").toLowerCase()];
    const notes = parts.slice(3).join(" | ").trim();
    if (!title || title.length > 200 || !remindAt || remindAt <= Date.now() || !repeat || notes.length > 500)
      throw inputError(`Line ${index + 1} is invalid. Use Task | YYYY-MM-DD HH:mm | once/daily/weekly | optional note`);
    return { title, remindAt, repeat, notes, plan: "" };
  });
}

async function extractWithGemini(text, media, timeZone, planner) {
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    dateStyle: "full",
    timeStyle: "short"
  }).format(new Date());
  const parts = [{
    text: `Convert the user's text, image, and voice into calendar reminders. Understand English, Uzbek, and Russian; transcribe speech and read image text. Return only a JSON array with at most 30 items. Each item must have: title in English, date as YYYY-MM-DD, time as HH:mm in 24-hour format, repeat as none/daily/weekly, notes in English, and plan as exactly three short numbered English action lines. Use the user's time zone ${timeZone}. Current local date and time: ${now}. Resolve weekdays and relative dates against that time. Dates must be in the future. If a time is missing, use 09:00. Do not invent extra tasks.${text ? `\n\nUser text:\n${text}` : ""}`
  }];
  for (const item of media) {
    parts.push({
      inline_data: {
        mime_type: item.mimeType,
        data: item.data
      }
    });
  }
  const result = await planner.request({
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 8000,
      responseMimeType: "application/json"
    }
  }, 90000);
  const content = result.candidates && result.candidates[0] && result.candidates[0].content;
  const responseText = (content && content.parts ? content.parts : []).filter((part) => typeof part.text === "string").map((part) => part.text).join("").trim();
  let parsed;
  try {
    parsed = JSON.parse(responseText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    throw inputError("Gemini returned an unreadable reminder list", 502);
  }
  const items = Array.isArray(parsed) ? parsed : parsed.reminders;
  if (!Array.isArray(items) || !items.length || items.length > 30)
    throw inputError("No reminders were found in the input");
  return items.map((item, index) => {
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
    const notes = typeof item.notes === "string" ? item.notes.trim().slice(0, 500) : "";
    const remindAt = parseDateTime(`${item.date || ""} ${item.time || ""}`, timeZone);
    const repeat = ["none", "daily", "weekly"].includes(item.repeat) ? item.repeat : "none";
    if (!title || !remindAt || remindAt <= Date.now())
      throw inputError(`Reminder ${index + 1} does not have a valid title and future date`);
    return {
      title,
      notes,
      remindAt,
      repeat,
      plan: typeof item.plan === "string" ? item.plan.trim().slice(0, 1200) : ""
    };
  });
}

async function extractReminders(body, timeZone, planner) {
  const { text, media } = validateInput(body);
  if (planner.enabled)
    return extractWithGemini(text, media, timeZone, planner);
  if (media.length)
    throw inputError("A Gemini API key is required for image and voice import", 503);
  return parseLocalText(text, timeZone);
}

module.exports = { extractReminders, parseLocalText };
