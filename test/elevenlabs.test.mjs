/**
 * Node smoke tests for the pure helpers in scripts/elevenlabs.js.
 * Run with: npm test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { errorKeyForStatus, voiceSettingsFor } from "../scripts/elevenlabs.js";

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
