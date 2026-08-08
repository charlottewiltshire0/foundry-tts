/**
 * Text preparation and voice selection.
 *
 * Everything in this file is a pure function with no Foundry globals, so it can be
 * unit tested with plain Node (see test/speech.test.mjs).
 */

const NAMED_ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " "
};

/**
 * Convert raw ChatMessage content into plain text suitable for speech synthesis.
 * Strips HTML, Foundry enrichers (`@UUID[...]{Label}`) and inline rolls (`[[1d20]]`).
 *
 * Tag removal is regex based on purpose: the result is sent to an HTTP API as text and
 * never re-inserted into the DOM, so there is no markup to preserve and no XSS surface.
 *
 * @param {string} raw Raw `ChatMessage#content`.
 * @returns {string} Collapsed plain text, or an empty string when nothing speakable remains.
 */
export function sanitizeText(raw) {
  if (typeof raw !== "string") return "";
  return raw
    // Script and style bodies are markup, not speech: drop element and contents together.
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    // Inline rolls: keep the flavour label when the author wrote one, drop the formula.
    .replace(/\[\[[^\]]*\]\]\s*\{([^}]*)\}/g, "$1")
    .replace(/\[\[[^\]]*\]\]/g, " ")
    // Enrichers: `@UUID[Actor.abc]{Bob}` -> `Bob`, `@Compendium[a.b.c]` -> the reference.
    .replace(/@\w+\[[^\]]*\]\s*\{([^}]*)\}/g, "$1")
    .replace(/@\w+\[([^\]]*)\]/g, "$1")
    // Block boundaries become sentence breaks so the engine pauses instead of running on.
    .replace(/<\s*\/?\s*(?:br|p|div|li|ul|ol|h[1-6]|table|tr|td|th|blockquote|section|article)\b[^>]*>/gi, ". ")
    // Inline tags carry no spoken meaning and no spacing: drop them outright.
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec) => safeCodePoint(Number(dec)))
    .replace(/&[a-z]+;/gi, (match) => NAMED_ENTITIES[match.toLowerCase()] ?? " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    // A block break landing straight after real punctuation is redundant.
    .replace(/([,!?;:])\.(?=\s|$)/g, "$1")
    .replace(/(?:\.\s*){2,}/g, ". ")
    .replace(/^[.\s]+/, "")
    .trim();
}

/** Guard against malformed numeric entities producing a RangeError. */
function safeCodePoint(code) {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
}

// `і ї є ґ` exist in Ukrainian but not in Russian, which is enough to tell the two apart.
const UKRAINIAN_ONLY = /[іїєґІЇЄҐ]/;
const CYRILLIC = /[Ѐ-ӿ]/;

/**
 * Best effort language detection across the three supported locales.
 * @param {string} text
 * @returns {"uk"|"ru"|"en"}
 */
export function detectLanguage(text) {
  const value = String(text ?? "");
  if (UKRAINIAN_ONLY.test(value)) return "uk";
  if (CYRILLIC.test(value)) return "ru";
  return "en";
}

/**
 * Parse the JSON voice map held in settings. Keys are lower cased so lookups by
 * speaker name are case insensitive; a bad document yields an empty map plus a reason.
 *
 * @param {string} raw
 * @returns {{map: Record<string, string>, error: string|null}}
 */
export function parseVoiceMap(raw) {
  const source = String(raw ?? "").trim();
  if (!source) return { map: {}, error: null };
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (err) {
    return { map: {}, error: err.message };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { map: {}, error: "Expected a JSON object of \"speaker\": \"voiceId\" pairs." };
  }
  const map = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string" || !value.trim()) continue;
    map[key.trim().toLowerCase()] = value.trim();
  }
  return { map, error: null };
}

/**
 * Split a comma, semicolon or newline separated voice id list into a clean pool.
 * @param {string} raw
 * @returns {string[]}
 */
export function parseVoicePool(raw) {
  return String(raw ?? "")
    .split(/[\s,;]+/)
    .filter(Boolean);
}

/**
 * Stable 32 bit FNV-1a hash, so a speaker always lands on the same pool voice
 * across clients, sessions and world reloads.
 * @param {string} value
 * @returns {number}
 */
export function hashString(value) {
  let hash = 0x811c9dc5;
  const source = String(value ?? "");
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Pick the voice for a speaker. Explicit map entries win, checked from the most
 * specific identity to the least: actor id, then user id, then displayed name.
 * Unmapped speakers are spread deterministically across the fallback pool.
 *
 * @param {{actorId?: string|null, userId?: string|null, name?: string|null}} speaker
 * @param {Record<string, string>} voiceMap
 * @param {string[]} voicePool
 * @returns {string|null} An ElevenLabs voice id, or null when nothing is configured.
 */
export function resolveVoiceId(speaker, voiceMap = {}, voicePool = []) {
  const keys = [speaker?.actorId, speaker?.userId, speaker?.name]
    .filter(Boolean)
    .map((key) => String(key).trim().toLowerCase())
    .filter(Boolean);

  for (const key of keys) {
    if (voiceMap[key]) return voiceMap[key];
  }
  if (!voicePool.length) return null;
  // Seed on the most stable identity available so re-naming a token keeps the voice.
  return voicePool[hashString(keys[0] ?? "") % voicePool.length];
}
