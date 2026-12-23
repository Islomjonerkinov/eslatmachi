"use strict";

const { spawn } = require("node:child_process");
const ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;

class GoogleVoiceService {
  constructor(apiKey) {
    this.enabled = Boolean(apiKey);
    this.apiKey = apiKey;
    this.transcribeModel = process.env.GOOGLE_TRANSCRIBE_MODEL || "gemini-3.5-flash-lite";
    this.speechModel = process.env.GOOGLE_TTS_MODEL || "gemini-3.8-flash-tts";
    this.voice = process.env.GOOGLE_TTS_VOICE || "Kore";
  }

  async request(model, payload) {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": this.apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000)
      }
    );
    const result = await response.json();
    if (!response.ok || result.error) {
      const message = result.error && result.error.message
        ? result.error.message
        : `Google AI request failed with status ${response.status}`;
      throw new Error(message);
    }
    return result;
  }

  async requestTranscription(payload) {
    const models = [...new Set([
      this.transcribeModel,
      "gemini-3.1-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.6-flash"
    ])];
    let lastError;
    for (const model of models) {
      try {
        return await this.request(model, payload);
      } catch (error) {
        lastError = error;
        console.error(`Transcription model ${model} failed: ${error.message}`);
      }
    }
    throw lastError;
  }

  async transcribe(audio) {
    if (!this.enabled)
      throw new Error("Voice transcription is not configured");
    const result = await this.requestTranscription({
      contents: [{
        role: "user",
        parts: [
          { text: "Transcribe this voice message accurately in its original language. If the speech is Uzbek, write natural Uzbek Latin text. Return only the spoken text, without explanations or quotation marks." },
          {
            inline_data: {
              mime_type: "audio/ogg",
              data: audio.toString("base64")
            }
          }
        ]
      }],
      generationConfig: { temperature: 0 }
    });
    const parts = result.candidates && result.candidates[0] && result.candidates[0].content
      ? result.candidates[0].content.parts || []
      : [];
    return parts.filter((part) => typeof part.text === "string").map((part) => part.text).join("").trim();
  }

  async speak(text) {
    if (!this.enabled)
      throw new Error("Voice replies are not configured");
    const result = await this.request(this.speechModel, {
      contents: [{
        role: "user",
        parts: [{
          text: `Read this reminder aloud clearly and naturally. Preserve the language of the text and do not add any extra words:\n${text.slice(0, 3000)}`
        }]
      }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: this.voice }
          }
        }
      }
    });
    const parts = result.candidates && result.candidates[0] && result.candidates[0].content
      ? result.candidates[0].content.parts || []
      : [];
    for (const part of parts) {
      const audio = part.inlineData || part.inline_data;
      if (audio && audio.data) {
        const mimeType = audio.mimeType || audio.mime_type || "";
        const sampleRate = Number((mimeType.match(/rate=(\d+)/) || [])[1] || 24000);
        return pcmToOpus(Buffer.from(audio.data, "base64"), sampleRate);
      }
    }
    throw new Error("Google AI did not return audio");
  }
}

function pcmToOpus(pcm, sampleRate) {
  return new Promise((resolve, reject) => {
    const converter = spawn(ffmpegPath, [
      "-f", "s16le",
      "-ar", String(sampleRate),
      "-ac", "1",
      "-i", "pipe:0",
      "-c:a", "libopus",
      "-b:a", "48k",
      "-f", "ogg",
      "pipe:1"
    ], { windowsHide: true });
    const chunks = [];
    const errors = [];
    converter.stdout.on("data", (chunk) => chunks.push(chunk));
    converter.stderr.on("data", (chunk) => errors.push(chunk));
    converter.on("error", reject);
    converter.on("close", (code) => {
      if (code === 0)
        resolve(Buffer.concat(chunks));
      else
        reject(new Error(`Audio conversion failed: ${Buffer.concat(errors).toString("utf8").slice(-500)}`));
    });
    converter.stdin.on("error", reject);
    converter.stdin.end(pcm);
  });
}

module.exports = { GoogleVoiceService };
