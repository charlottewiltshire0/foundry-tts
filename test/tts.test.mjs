/**
 * Node smoke tests for the pure helpers in scripts/tts.js.
 * Run with: npm test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { PROVIDERS, errorKeyForStatus, mimeFor, providerFor, viaProxy, voiceSettingsFor } from "../scripts/tts.js";

test("voiceSettingsFor keeps both knobs for v2-family models", () => {
  assert.deepEqual(voiceSettingsFor("eleven_multilingual_v2", 0.3, 0.9), {
    stability: 0.3,
    similarity_boost: 0.9
  });
  assert.deepEqual(voiceSettingsFor("eleven_flash_v2_5", 0.42, 0.75), {
    stability: 0.42,
    similarity_boost: 0.75
  });
});

test("voiceSettingsFor snaps v3 stability and drops similarity", () => {
  // v3 rejects similarity_boost and only accepts 0.0 / 0.5 / 1.0.
  assert.deepEqual(voiceSettingsFor("eleven_v3", 0.5, 0.75), { stability: 0.5 });
  assert.deepEqual(voiceSettingsFor("eleven_v3", 0.1, 0.75), { stability: 0 });
  assert.deepEqual(voiceSettingsFor("eleven_v3", 0.85, 0.75), { stability: 1 });
  assert.deepEqual(voiceSettingsFor("eleven_v3", 0.4, 0.75), { stability: 0.5 });
});

test("errorKeyForStatus maps API status codes to localization keys", () => {
  assert.equal(errorKeyForStatus(401), "FOUNDRY_TTS.Errors.Unauthorized");
  assert.equal(errorKeyForStatus(402), "FOUNDRY_TTS.Errors.PaidPlanRequired");
  assert.equal(errorKeyForStatus(403), "FOUNDRY_TTS.Errors.Unauthorized");
  assert.equal(errorKeyForStatus(404), "FOUNDRY_TTS.Errors.VoiceNotFound");
  assert.equal(errorKeyForStatus(422), "FOUNDRY_TTS.Errors.BadRequest");
  assert.equal(errorKeyForStatus(429), "FOUNDRY_TTS.Errors.RateLimited");
  assert.equal(errorKeyForStatus(503), "FOUNDRY_TTS.Errors.ServerError");
  assert.equal(errorKeyForStatus(0), "FOUNDRY_TTS.Errors.Network");
});

test("errorKeyForStatus prefers the ElevenLabs detail code over the status", () => {
  assert.equal(errorKeyForStatus(401, "quota_exceeded"), "FOUNDRY_TTS.Errors.QuotaExceeded");
  assert.equal(errorKeyForStatus(400, "voice_not_found"), "FOUNDRY_TTS.Errors.VoiceNotFound");
  assert.equal(errorKeyForStatus(400, "invalid_api_key"), "FOUNDRY_TTS.Errors.Unauthorized");
  assert.equal(errorKeyForStatus(400, "paid_plan_required"), "FOUNDRY_TTS.Errors.PaidPlanRequired");
});

test("Fish Audio reads 'no payment' as an exhausted balance, not a plan limit", () => {
  assert.equal(PROVIDERS.fish.errorKey(402), "FOUNDRY_TTS.Errors.QuotaExceeded");
  assert.equal(PROVIDERS.fish.errorKey(401), "FOUNDRY_TTS.Errors.Unauthorized");
  assert.equal(PROVIDERS.fish.errorKey(429), "FOUNDRY_TTS.Errors.RateLimited");
});

test("providerFor falls back to ElevenLabs rather than throwing on an unknown id", () => {
  assert.equal(providerFor("fish"), PROVIDERS.fish);
  assert.equal(providerFor("nope"), PROVIDERS.eleven);
  assert.equal(providerFor(undefined), PROVIDERS.eleven);
});

test("each provider builds the request its API documents", () => {
  const call = {
    text: "Hello", voiceId: "v1", modelId: "eleven_flash_v2_5",
    languageCode: "uk", stability: 0.4, similarityBoost: 0.8
  };

  const eleven = PROVIDERS.eleven;
  assert.deepEqual(eleven.headers("secret"), { "xi-api-key": "secret" });
  assert.match(eleven.ttsUrl("v1", "mp3_22050_32"), /\/text-to-speech\/v1\?output_format=mp3_22050_32$/);
  assert.deepEqual(eleven.ttsBody(call), {
    text: "Hello",
    model_id: "eleven_flash_v2_5",
    voice_settings: { stability: 0.4, similarity_boost: 0.8 },
    language_code: "uk"
  });
  // Only turbo and flash accept an explicit language; the rest auto-detect and reject it.
  assert.equal("language_code" in eleven.ttsBody({ ...call, modelId: "eleven_multilingual_v2" }), false);

  const fish = PROVIDERS.fish;
  // Fish takes the model in a header and the voice as a reference ID in the body.
  assert.deepEqual(fish.headers("secret", "s2.1-pro"), {
    Authorization: "Bearer secret",
    model: "s2.1-pro"
  });
  assert.equal(fish.ttsUrl("v1", "mp3"), "https://api.fish.audio/v1/tts");
  assert.deepEqual(fish.ttsBody(call), {
    text: "Hello",
    reference_id: "v1",
    format: "mp3",
    mp3_bitrate: 64,
    normalize: true
  });
});

test("the Fish model header is omitted when no model applies", () => {
  // `model` is not in the CORS allow-list Fish returns, so sending it on the voice listing
  // fails the preflight and the catalog never loads. Only the synthesis call carries it.
  assert.deepEqual(PROVIDERS.fish.headers("secret", ""), { Authorization: "Bearer secret" });
  assert.deepEqual(PROVIDERS.fish.headers("secret", undefined), { Authorization: "Bearer secret" });
});

test("viaProxy swaps the origin and keeps the path and query", () => {
  const tts = "https://api.fish.audio/v1/tts";
  const list = "https://api.fish.audio/model?self=true&page_size=100";

  assert.equal(viaProxy(tts, "https://tts.example.workers.dev"), "https://tts.example.workers.dev/v1/tts");
  // A trailing slash is what a GM pastes out of a browser bar; it must not double up.
  assert.equal(viaProxy(tts, "https://tts.example.workers.dev/"), "https://tts.example.workers.dev/v1/tts");
  assert.equal(viaProxy(tts, "  https://tts.example.workers.dev  "), "https://tts.example.workers.dev/v1/tts");
  assert.equal(
    viaProxy(list, "https://tts.example.workers.dev"),
    "https://tts.example.workers.dev/model?self=true&page_size=100"
  );

  // No proxy configured means call the service directly, which is right for ElevenLabs.
  assert.equal(viaProxy(tts), tts);
  assert.equal(viaProxy(tts, ""), tts);
  assert.equal(viaProxy(tts, "   "), tts);
  assert.equal(viaProxy(tts, null), tts);
});

test("only Fish Audio declares a proxy setting, since ElevenLabs answers browsers itself", () => {
  assert.equal(PROVIDERS.fish.proxySetting, "fishProxy");
  assert.equal(PROVIDERS.eleven.proxySetting, undefined);
});

test("a transport failure names the provider's likely cause", () => {
  // Fish never reaches the network from a browser: its preflight is rejected. Reporting
  // "check your connection" there sends a GM chasing a network problem they do not have.
  assert.equal(PROVIDERS.fish.networkKey, "FOUNDRY_TTS.Errors.FishBlocked");
  assert.equal(PROVIDERS.eleven.networkKey, undefined);
});

test("each provider reads its own voice listing shape", () => {
  assert.deepEqual(
    PROVIDERS.eleven.readVoices({ voices: [{ voice_id: "a", name: "Adam", labels: { age: "old" } }] }),
    [{ id: "a", name: "Adam", labels: { age: "old" } }]
  );

  const fish = PROVIDERS.fish.readVoices({
    items: [
      { _id: "m1", type: "tts", title: "Old Sailor", languages: ["en", "ru"], tags: ["male"] },
      { _id: "m2", type: "svc", title: "A voice changer model" }
    ]
  });
  // Voice conversion models cannot synthesize from text, so they are not offered.
  assert.deepEqual(fish, [
    { id: "m1", name: "Old Sailor", labels: { languages: "en, ru", tags: "male" } }
  ]);
});

test("each provider classifies its own error body", () => {
  assert.deepEqual(PROVIDERS.eleven.failure({ detail: { status: "quota_exceeded", message: "spent" } }), {
    code: "quota_exceeded",
    detail: "spent"
  });
  // Fish reports {status, message} with no machine readable code.
  assert.deepEqual(PROVIDERS.fish.failure({ status: 402, message: "insufficient credit" }), {
    code: "",
    detail: "insufficient credit"
  });
});

test("mimeFor maps an output format onto a container type", () => {
  assert.equal(mimeFor("mp3_22050_32"), "audio/mpeg");
  assert.equal(mimeFor("opus_48000_32"), "audio/ogg");
  assert.equal(mimeFor("pcm_16000"), "audio/wav");
  assert.equal(PROVIDERS.fish.mime("mp3"), "audio/mpeg");
});
