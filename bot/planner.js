"use strict";

class Planner {
  constructor(apiKey) {
    this.enabled = Boolean(apiKey);
    this.apiKey = apiKey;
    this.model = process.env.GEMINI_PLAN_MODEL || "gemini-3.5-flash-lite";
  }

  async createPlan(reminder, language = "uz") {
    const fallback = fallbackPlan(reminder, language);
    if (!this.enabled)
      return fallback;
    try {
      const prompt = language === "en"
        ? "Create a short, practical three-step action plan for this reminder. Return exactly three numbered lines in English, without an introduction or conclusion."
        : "Ushbu eslatma uchun qisqa va amaliy uch bosqichli reja tuzing. Faqat o‘zbek lotin yozuvida uch raqamlangan qator qaytaring, kirish yoki xulosa yozmang.";
      const result = await this.request({
        contents: [{
          role: "user",
          parts: [{
            text: `${prompt}\n\nReminder: ${reminder.title}\nNotes: ${reminder.notes || "None"}\nRepeats: ${reminder.repeat || "none"}\nScheduled: ${new Date(reminder.remindAt).toISOString()}`
          }]
        }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 350 }
      });
      const parts = result.candidates && result.candidates[0] && result.candidates[0].content
        ? result.candidates[0].content.parts || []
        : [];
      const plan = parts.filter((part) => typeof part.text === "string").map((part) => part.text).join("").trim();
      return plan ? plan.slice(0, 1200) : fallback;
    } catch (error) {
      console.error("Plan generation failed:", error.message);
      return fallback;
    }
  }

  async request(payload, timeoutMs = 20000) {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": this.apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs)
      }
    );
    const result = await response.json();
    if (!response.ok || result.error)
      throw new Error(result.error && result.error.message ? result.error.message : `Google AI request failed with status ${response.status}`);
    return result;
  }
}

function fallbackPlan(reminder, language) {
  if (language === "en") {
    const lines = [
      `1. Prepare everything needed for “${reminder.title}”.`,
      "2. Complete the task when the reminder arrives.",
      "3. Review the result and mark the reminder as done."
    ];
    if (reminder.notes)
      lines[0] = `1. Prepare everything needed and check this note: ${reminder.notes}`;
    return lines.join("\n");
  }
  const lines = [
    `1. “${reminder.title}” uchun kerakli narsalarni tayyorlang.`,
    "2. Eslatma vaqtida ishni bajaring.",
    "3. Natijani tekshirib, eslatmani “Bajarildi” deb belgilang."
  ];
  if (reminder.notes)
    lines[0] = `1. Kerakli narsalarni tayyorlang va shu izohni hisobga oling: ${reminder.notes}`;
  return lines.join("\n");
}

module.exports = { Planner, fallbackPlan };
