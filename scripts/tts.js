/**
 * Text-to-speech clients for every supported provider, sharing one engine: requests with a
 * timeout and backoff retries, failover across several API keys, an in-memory LRU cache and
 * explicit error classification.
 *
 * A provider is described entirely by its entry in PROVIDERS — endpoints, auth header,
 * request body and response shapes. The rest of this file is provider agnostic.
 */

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
const CACHE_LIMIT = 40;

/** Carries a localization key so the caller can show a translated notification. */
export class TtsError extends Error {
  constructor(i18nKey, { status = 0, detail = "" } = {}) {
    super(detail || i18nKey);
    this.name = "TtsError";
    this.i18nKey = i18nKey;
    this.status = status;
    this.detail = detail;
    this.retryAfterMs = 0;
  }
}

/**
 * Map an HTTP status and a provider's own error code onto a localization key.
 * @param {number} status
 * @param {string} [code] ElevenLabs reports a machine readable reason in `detail.status`.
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
 * Build the ElevenLabs `voice_settings` payload for a model.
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

/** Guess a container MIME type from an ElevenLabs style output format string. */
export function mimeFor(outputFormat) {
  if (outputFormat.startsWith("opus")) return "audio/ogg";
  if (outputFormat.startsWith("pcm")) return "audio/wav";
  if (outputFormat.startsWith("ulaw")) return "audio/basic";
  return "audio/mpeg";
}

/** Provider used for voice references that do not name one. */
export const DEFAULT_PROVIDER = "eleven";

export const PROVIDERS = {
  eleven: {
    label: "ElevenLabs",
    keysSetting: "apiKeys",
    modelSetting: "modelId",
    defaultFormat: "mp3_22050_32",
    headers: (key) => ({ "xi-api-key": key }),
    ttsUrl: (voiceId, outputFormat) =>
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`
      + `?output_format=${encodeURIComponent(outputFormat)}`,
    ttsBody: ({ text, modelId, languageCode, stability, similarityBoost }) => {
      const body = {
        text,
        model_id: modelId,
        voice_settings: voiceSettingsFor(modelId, stability, similarityBoost)
      };
      // Only the turbo/flash models accept an explicit language code; v2 and v3 auto-detect.
      if (languageCode && /turbo|flash/.test(modelId)) body.language_code = languageCode;
      return body;
    },
    voicesUrl: () => "https://api.elevenlabs.io/v1/voices",
    readVoices: (payload) => (payload?.voices ?? []).map((voice) => ({
      id: voice.voice_id,
      name: voice.name,
      labels: voice.labels ?? {}
    })),
    failure: (payload) => ({
      code: payload?.detail?.status ?? "",
      detail: payload?.detail?.message ?? payload?.detail ?? payload?.message ?? ""
    }),
    mime: mimeFor
  },

  fish: {
    label: "Fish Audio",
    keysSetting: "fishApiKeys",
    modelSetting: "fishModel",
    // Only Fish needs one: ElevenLabs answers browser requests itself. See viaProxy.
    proxySetting: "fishProxy",
    defaultFormat: "mp3",
    // The model is chosen per request through a header rather than in the body. It is sent
    // only when there is one: `model` is absent from the CORS allow-list Fish returns, so
    // putting it on the voice listing fails the preflight and blocks the whole catalog.
    headers: (key, modelId) => ({
      Authorization: `Bearer ${key}`,
      ...(modelId ? { model: modelId } : {})
    }),
    ttsUrl: () => "https://api.fish.audio/v1/tts",
    ttsBody: ({ text, voiceId }) => ({
      text,
      reference_id: voiceId,
      format: "mp3",
      // The lowest bitrate on offer: narration is speech, and every clip crosses the socket.
      mp3_bitrate: 64,
      normalize: true
    }),
    // ponytail: first 100 workspace models, paginate if a table ever outgrows that.
    voicesUrl: () => "https://api.fish.audio/model?self=true&page_size=100&sort_by=created_at",
    readVoices: (payload) => (payload?.items ?? [])
      .filter((model) => model.type !== "svc")
      .map((model) => ({
        id: model._id,
        name: model.title,
        labels: { languages: (model.languages ?? []).join(", "), tags: (model.tags ?? []).join(", ") }
      })),
    failure: (payload) => ({ code: "", detail: payload?.message ?? "" }),
    // Fish spends credit rather than characters, so "no payment" is an exhausted balance.
    errorKey: (status, code) =>
      status === 402 ? "FOUNDRY_TTS.Errors.QuotaExceeded" : errorKeyForStatus(status, code),
    // Fish checks the Authorization header before it applies its CORS rules, so the
    // credential-free preflight the browser sends to /v1/tts comes back 401 with no
    // allow-origin header and the request never leaves the browser. At the fetch layer that
    // is indistinguishable from a dropped connection, so name the likely cause instead of
    // telling a GM with a working connection to check it.
    networkKey: "FOUNDRY_TTS.Errors.FishBlocked",
    mime: () => "audio/mpeg"
  }
};

/**
 * Point a provider URL at a proxy, keeping the path and query so one proxy serves every
 * endpoint. Fish Audio needs this: it checks the Authorization header before applying its
 * CORS rules, so the credential-free preflight the browser sends to /v1/tts comes back 401
 * with no allow-origin header and the request never leaves the browser. A proxy calls Fish
 * server to server, where CORS does not apply, and answers the browser with the headers it
 * wants. See README for a Cloudflare Worker that does exactly this.
 *
 * @param {string} url Provider URL.
 * @param {string} [proxy] Proxy origin, with or without a trailing slash. Empty means direct.
 * @returns {string}
 */
export function viaProxy(url, proxy = "") {
  const base = String(proxy ?? "").trim().replace(/\/+$/, "");
  if (!base) return url;
  const { pathname, search } = new URL(url);
  return `${base}${pathname}${search}`;
}

/** Resolve a provider id to its descriptor, falling back rather than throwing. */
export function providerFor(id) {
  return PROVIDERS[id] ?? PROVIDERS[DEFAULT_PROVIDER];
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
 * @param {string} [options.provider] Key of PROVIDERS; defaults to ElevenLabs.
 * @param {string|string[]} options.apiKey One key, or a pool to fail over between.
 * @param {string} options.voiceId Voice ID for ElevenLabs, model reference ID for Fish Audio.
 * @param {string} options.text
 * @param {string} options.modelId
 * @param {string|null} [options.languageCode] Ignored by providers and models that auto-detect.
 * @param {string} [options.outputFormat]
 * @param {number} [options.stability]
 * @param {number} [options.similarityBoost]
 * @returns {Promise<{base64: string, mime: string}>}
 * @throws {TtsError}
 */
export async function synthesize({
  provider = DEFAULT_PROVIDER,
  apiKey,
  voiceId,
  text,
  modelId,
  languageCode = null,
  outputFormat = null,
  stability = 0.5,
  similarityBoost = 0.75,
  proxy = ""
}) {
  const api = providerFor(provider);
  const keys = orderKeys((Array.isArray(apiKey) ? apiKey : [apiKey]).filter(Boolean));
  if (!keys.length) throw new TtsError("FOUNDRY_TTS.Errors.NoApiKey");
  if (!voiceId) throw new TtsError("FOUNDRY_TTS.Errors.NoVoice");
  if (!text) throw new TtsError("FOUNDRY_TTS.Errors.EmptyText");

  const format = outputFormat ?? api.defaultFormat;
  const cacheKey = JSON.stringify([
    provider, voiceId, modelId, languageCode, format, stability, similarityBoost, text
  ]);
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const url = viaProxy(api.ttsUrl(voiceId, format), proxy);
  const body = api.ttsBody({
    text, voiceId, modelId, languageCode, outputFormat: format, stability, similarityBoost
  });
  const mime = api.mime(format);

  let lastError = null;
  for (const currentKey of keys) {
    try {
      const audio = await withRetries(() =>
        send(api, url, currentKey, modelId, { method: "POST", accept: "audio/mpeg", body })
          .then(async (response) => ({ base64: toBase64(await response.arrayBuffer()), mime })));
      exhaustedKeys.delete(currentKey); // It worked, so any earlier verdict is stale.
      writeCache(cacheKey, audio);
      return audio;
    } catch (err) {
      lastError = err;
      if (!(err instanceof TtsError) || !KEY_EXHAUSTED.has(err.i18nKey)) throw err;
      exhaustedKeys.add(currentKey);
    }
  }
  throw lastError ?? new TtsError("FOUNDRY_TTS.Errors.Network");
}

/** Retry transient failures — rate limits, server errors and dropped connections. */
async function withRetries(operation) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      const retryable = err instanceof TtsError
        && (err.status === 429 || err.status >= 500 || err.status === 0);
      if (!retryable || attempt === MAX_ATTEMPTS) throw err;
      await sleep(err.retryAfterMs || 500 * 2 ** (attempt - 1));
    }
  }
}

/**
 * List the voices reachable from the configured keys, so a GM can pick one from the
 * assignment table and so voice names can be used in place of IDs. Voices from every key
 * are merged; a key that fails is skipped rather than failing the whole listing.
 *
 * @param {{provider?: string, apiKey: string|string[]}} options
 * @returns {Promise<Array<{id: string, name: string, provider: string, labels: object}>>}
 * @throws {TtsError} Only when no key returned anything.
 */
export async function listVoices({ provider = DEFAULT_PROVIDER, apiKey, proxy = "" }) {
  const api = providerFor(provider);
  const keys = orderKeys((Array.isArray(apiKey) ? apiKey : [apiKey]).filter(Boolean));
  if (!keys.length) throw new TtsError("FOUNDRY_TTS.Errors.NoApiKey");

  // The listing endpoint already answers browsers directly (its CORS headers are fine); a
  // configured proxy is only exercised here if it also forwards GET, but routing both calls
  // the same way keeps one proxy from behaving differently per endpoint for no clear reason.
  const url = viaProxy(api.voicesUrl(), proxy);
  const byId = new Map();
  let lastError = null;
  for (const key of keys) {
    try {
      const response = await send(api, url, key, "", {
        method: "GET",
        accept: "application/json"
      });
      for (const voice of api.readVoices(await response.json())) {
        if (voice.id && voice.name) byId.set(voice.id, { ...voice, provider });
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (!byId.size && lastError) throw lastError;
  return [...byId.values()];
}

/** Perform one HTTP call, converting transport and HTTP failures into TtsError. */
async function send(api, url, apiKey, modelId, { method, accept, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        ...api.headers(apiKey, modelId),
        Accept: accept,
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    if (!response.ok) throw await describeFailure(api, response);
    return response;
  } catch (err) {
    if (err instanceof TtsError) throw err;
    const key = err?.name === "AbortError"
      ? "FOUNDRY_TTS.Errors.Timeout"
      : api.networkKey ?? "FOUNDRY_TTS.Errors.Network";
    throw new TtsError(key, { detail: err?.message ?? String(err) });
  } finally {
    clearTimeout(timer);
  }
}

/** Build a classified error from a failed response, using the provider's error shape. */
async function describeFailure(api, response) {
  let code = "";
  let detail = "";
  try {
    const parsed = api.failure(await response.json());
    code = parsed.code ?? "";
    detail = parsed.detail ?? "";
    if (typeof detail !== "string") detail = JSON.stringify(detail);
  } catch {
    // A non-JSON error body is normal for gateway failures; the status alone has to do.
  }
  const toKey = api.errorKey ?? errorKeyForStatus;
  const error = new TtsError(toKey(response.status, code), {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
