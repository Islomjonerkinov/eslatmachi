"use strict";

class VoiceService {
  constructor(apiKey) {
    this.enabled = Boolean(apiKey);
    this.apiKey = apiKey;
    this.transcribeModel = process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe";
    this.speechModel = process.env.OPENAI_TTS_MODEL || "tts-1";
    this.voice = process.env.OPENAI_TTS_VOICE || "alloy";
  }

  async transcribe(audio) {
    if (!this.enabled)
      throw new Error("Voice transcription is not configured");
    const form = new FormData();
    form.append("file", new Blob([audio], { type: "audio/ogg" }), "voice.ogg");
    form.append("model", this.transcribeModel);
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(90000)
    });
    if (!response.ok)
      throw new Error(`Voice transcription failed with status ${response.status}`);
    const result = await response.json();
    return String(result.text || "").trim();
  }

  async speak(text) {
    if (!this.enabled)
      throw new Error("Voice replies are not configured");
    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: this.speechModel,
        voice: this.voice,
        input: text.slice(0, 3000),
        response_format: "opus"
      }),
      signal: AbortSignal.timeout(90000)
    });
    if (!response.ok)
      throw new Error(`Voice generation failed with status ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
}

module.exports = { VoiceService };
