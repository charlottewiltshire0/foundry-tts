/**
 * Minimal ElevenLabs REST client: one synthesis call, one voice listing call,
 * an in-memory LRU cache and explicit error classification.
 */

const API_ROOT = "https://api.elevenlabs.io/v1";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
const CACHE_LIMIT = 40;

/** Carries a localization key so the caller can show a translated notification. */
export class ElevenLabsError extends Error {
  constructor(i18nKey, { status = 0, detail = "" } = {}) {
    super(detail || i18nKey);
    this.name = "ElevenLabsError";
    this.i18nKey = i18nKey;
    this.status = status;
    this.detail = detail;
    this.retryAfterMs = 0;
  }
}

/**
 * Map an HTTP status and the ElevenLabs `detail.status` code onto a localization key.
 * @param {number} status
 * @param {string} [code]
 * @returns {string}
 */
export function errorKeyForStatus(status, code = "") {
  if (code === "quota_exceeded" || code === "max_character_limit_exceeded") {
    return "FOUNDRY_TTS.Errors.QuotaExceeded";
  }
  if (code === "voice_not_found" || code === "model_not_found") {
    return "FOUNDRY_TTS.Errors.VoiceNotFound";
  }
  if (code === "invalid_api_key" || code === "missing_permissions") {
    return "FOUNDRY_TTS.Errors.Unauthorized";
  }
  if (code === "payment_required" || code === "paid_plan_required") {
    return "FOUNDRY_TTS.Errors.PaidPlanRequired";
  }
  switch (status) {
    case 400:
    case 422:
      return "FOUNDRY_TTS.Errors.BadRequest";
    case 402:
      return "FOUNDRY_TTS.Errors.PaidPlanRequired";
    case 401:
    case 403:
      return "FOUNDRY_TTS.Errors.Unauthorized";
    case 404:
      return "FOUNDRY_TTS.Errors.VoiceNotFound";
    case 429:
      return "FOUNDRY_TTS.Errors.RateLimited";
    default:
      return status >= 500 ? "FOUNDRY_TTS.Errors.ServerError" : "FOUNDRY_TTS.Errors.Network";
  }
}

/**
 * Errors that mean "this key is finished, try another one" rather than "the request
 * was wrong". Rotating on these lets a table pool several free accounts.
 */
const KEY_EXHAUSTED = new Set([
  "FOUNDRY_TTS.Errors.QuotaExceeded",
  "FOUNDRY_TTS.Errors.Unauthorized",
  "FOUNDRY_TTS.Errors.PaidPlanRequired"
]);

const cache = new Map();

/** Keys already known to be spent, so later messages skip straight past them. */
const exhaustedKeys = new Set();

/** Drop every cached clip, used when a voice or model setting changes. */
export function clearCache() {
  cache.clear();
  exhaustedKeys.clear();
}

function readCache(key) {
  if (!cache.has(key)) return null;
  const value = cache.get(key);
  cache.delete(key);
  cache.set(key, value); // Re-insert to refresh LRU ordering.
  return value;
}

function writeCache(key, value) {
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
}

/**
 * Build the `voice_settings` payload for a model.
 *
 * Eleven v3 accepts only three discrete stability values and rejects the v2 similarity
 * knob, so the continuous slider is snapped to the nearest supported step there.
 *
 * @param {string} modelId
 * @param {number} stability
 * @param {number} similarityBoost
 * @returns {{stability: number, similarity_boost?: number}}
 */
export function voiceSettingsFor(modelId, stability, similarityBoost) {
  if (/_v3\b|_v3$/.test(modelId)) {
    const steps = [0, 0.5, 1];
    const snapped = steps.reduce((best, step) =>
      Math.abs(step - stability) < Math.abs(best - stability) ? step : best);
    return { stability: snapped };
  }
  return { stability, similarity_boost: similarityBoost };
}

/**
 * Order a key list so spent keys go last but are still retried eventually — a quota
 * resets each month, and an account may be topped up mid-session.
 * @param {string[]} keys
 * @returns {string[]}
 */
export function orderKeys(keys) {
  const live = keys.filter((key) => !exhaustedKeys.has(key));
  return live.length ? [...live, ...keys.filter((key) => exhaustedKeys.has(key))] : [...keys];
}

/**
 * Synthesize speech. Audio comes back base64 encoded so it can travel over the
 * Foundry socket to every client without a second API call.
 *
 * Several API keys may be supplied; each is tried in turn, and one that reports an
 * exhausted quota or bad credentials is set aside so later messages skip it.
 *
 * @param {object} options
 * @param {string|string[]} options.apiKey One key, or a pool to fail over between.
 * @param {string} options.voiceId
 * @param {string} options.text
 * @param {string} options.modelId
 * @param {string|null} [options.languageCode] Ignored by models that auto-detect.
 * @param {string} [options.outputFormat]
 * @param {number} [options.stability]
 * @param {number} [options.similarityBoost]
 * @returns {Promise<{base64: string, mime: string}>}
 * @throws {ElevenLabsError}
 */
export async function synthesize({
  apiKey,
  voiceId,
  text,
  modelId = "eleven_multilingual_v2",
  languageCode = null,
  outputFormat = "mp3_22050_32",
  stability = 0.5,
  similarityBoost = 0.75
}) {
  const keys = orderKeys((Array.isArray(apiKey) ? apiKey : [apiKey]).filter(Boolean));
  if (!keys.length) throw new ElevenLabsError("FOUNDRY_TTS.Errors.NoApiKey");
  if (!voiceId) throw new ElevenLabsError("FOUNDRY_TTS.Errors.NoVoice");
  if (!text) throw new ElevenLabsError("FOUNDRY_TTS.Errors.EmptyText");

  const key = JSON.stringify([voiceId, modelId, languageCode, outputFormat, stability, similarityBoost, text]);
  const cached = readCache(key);
  if (cached) return cached;

  const body = {
    text,
    model_id: modelId,
    voice_settings: voiceSettingsFor(modelId, stability, similarityBoost)
  };
  // Only the turbo/flash models accept an explicit language code; v2 auto-detects.
  if (languageCode && /turbo|flash/.test(modelId)) body.language_code = languageCode;

  const url = `${API_ROOT}/text-to-speech/${encodeURIComponent(voiceId)}`
    + `?output_format=${encodeURIComponent(outputFormat)}`;

  let lastError = null;
  for (const currentKey of keys) {
    try {
      const audio = await withRetries(() => send(url, currentKey, { method: "POST", accept: "audio/mpeg", body })
        .then(async (response) => ({ base64: toBase64(await response.arrayBuffer()), mime: mimeFor(outputFormat) })));
      exhaustedKeys.delete(currentKey); // It worked, so any earlier verdict is stale.
      writeCache(key, audio);
      return audio;
    } catch (err) {
      lastError = err;
      if (!(err instanceof ElevenLabsError) || !KEY_EXHAUSTED.has(err.i18nKey)) throw err;
      exhaustedKeys.add(currentKey);
    }
  }
  throw lastError ?? new ElevenLabsError("FOUNDRY_TTS.Errors.Network");
}

/** Retry transient failures — rate limits, server errors and dropped connections. */
async function withRetries(operation) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      const retryable = err instanceof ElevenLabsError
        && (err.status === 429 || err.status >= 500 || err.status === 0);
      if (!retryable || attempt === MAX_ATTEMPTS) throw err;
      await sleep(err.retryAfterMs || 500 * 2 ** (attempt - 1));
    }
  }
}

/**
 * List the voices reachable from the configured keys, so a GM can look them up without
 * leaving Foundry and so voice names can be used in place of IDs. Voices from every key
 * are merged; a key that fails is skipped rather than failing the whole listing.
 *
 * @param {{apiKey: string|string[]}} options
 * @returns {Promise<Array<{id: string, name: string, labels: object}>>}
 * @throws {ElevenLabsError} Only when no key returned anything.
 */
export async function listVoices({ apiKey }) {
  const keys = orderKeys((Array.isArray(apiKey) ? apiKey : [apiKey]).filter(Boolean));
  if (!keys.length) throw new ElevenLabsError("FOUNDRY_TTS.Errors.NoApiKey");

  const byId = new Map();
  let lastError = null;
  for (const key of keys) {
    try {
      const response = await send(`${API_ROOT}/voices`, key, { method: "GET", accept: "application/json" });
      const payload = await response.json();
      for (const voice of payload?.voices ?? []) {
        byId.set(voice.voice_id, { id: voice.voice_id, name: voice.name, labels: voice.labels ?? {} });
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (!byId.size && lastError) throw lastError;
  return [...byId.values()];
}

/** Perform one HTTP call, converting transport and HTTP failures into ElevenLabsError. */
async function send(url, apiKey, { method, accept, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        "xi-api-key": apiKey,
        Accept: accept,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    if (!response.ok) throw await describeFailure(response);
    return response;
  } catch (err) {
    if (err instanceof ElevenLabsError) throw err;
    const key = err?.name === "AbortError"
      ? "FOUNDRY_TTS.Errors.Timeout"
      : "FOUNDRY_TTS.Errors.Network";
    throw new ElevenLabsError(key, { detail: err?.message ?? String(err) });
  } finally {
    clearTimeout(timer);
  }
}

/** Build a classified error from a failed response; ElevenLabs puts the reason in `detail`. */
async function describeFailure(response) {
  let code = "";
  let detail = "";
  try {
    const payload = await response.json();
    code = payload?.detail?.status ?? "";
    detail = payload?.detail?.message ?? payload?.detail ?? payload?.message ?? "";
    if (typeof detail !== "string") detail = JSON.stringify(detail);
  } catch {
    // A non-JSON error body is normal for gateway failures; the status alone has to do.
  }
  const error = new ElevenLabsError(errorKeyForStatus(response.status, code), {
    status: response.status,
    detail: detail || `HTTP ${response.status}`
  });
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    error.retryAfterMs = Math.min(retryAfter * 1000, 10_000);
  }
  return error;
}

/** Chunked so a large clip cannot blow the argument limit of String.fromCharCode. */
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

function mimeFor(outputFormat) {
  if (outputFormat.startsWith("opus")) return "audio/ogg";
  if (outputFormat.startsWith("pcm")) return "audio/wav";
  if (outputFormat.startsWith("ulaw")) return "audio/basic";
  return "audio/mpeg";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
