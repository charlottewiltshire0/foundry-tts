/**
 * Text preparation and voice selection.
 *
 * Everything in this file is a pure function with no Foundry globals, so it can be
 * unit tested with plain Node (see test/speech.test.mjs).
 */

import { DEFAULT_PROVIDER, PROVIDERS } from "./tts.js";

/** Known provider keys, so a `provider:voice` prefix is recognised before any catalog loads. */
const PROVIDER_IDS = Object.keys(PROVIDERS);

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
 * Parse the speaker-to-voice assignments. One assignment per record, `speaker = voice`,
 * which is far easier to hand-edit than JSON. Records are separated by a newline or a
 * semicolon, so the whole map still fits Foundry's single-line settings input:
 *
 *     Gandalf = Adam; Aragorn = fish:Old Sailor
 *     Gandalf: 21m00Tcm4TlvDq8ikWAM
 *     # a comment
 *
 * `=` separates the pair, a bare `:` is accepted as well, blank records and `#` comments
 * are ignored, and the voice may be a voice ID or a voice name from the account (resolved
 * later against the catalog). A voice may name its provider: `fish:Old Sailor`.
 * Speaker keys are lower cased so lookups are case insensitive.
 *
 * @param {string} raw
 * @returns {{map: Record<string, string>, errors: string[]}} `errors` lists unparsable records.
 */
export function parseVoiceMap(raw) {
  const map = {};
  const errors = [];

  for (const record of String(raw ?? "").split(/[\n;]+/)) {
    const line = record.trim();
    if (!line || line.startsWith("#")) continue;

    // `=` wins over `:` so a provider-qualified voice keeps its own colon: `Gandalf = fish:Sam`.
    const separator = line.includes("=") ? line.indexOf("=") : line.indexOf(":");
    const speaker = separator > 0 ? line.slice(0, separator).trim().toLowerCase() : "";
    const voice = separator > 0 ? line.slice(separator + 1).trim() : "";
    if (!speaker || !voice) {
      errors.push(`"${line}" — expected "speaker = voice".`);
      continue;
    }
    map[speaker] = voice;
  }
  return { map, errors };
}

/**
 * Serialize assignment rows back into the record format the setting stores.
 * Rows missing a speaker or a voice are dropped — the table always has a blank row at hand.
 *
 * @param {Array<{speaker: string, voice: string}>} rows
 * @returns {string}
 */
export function formatVoiceMap(rows) {
  return rows
    .map(({ speaker, voice }) => [String(speaker ?? "").trim(), String(voice ?? "").trim()])
    .filter(([speaker, voice]) => speaker && voice)
    .map(([speaker, voice]) => `${speaker} = ${voice}`)
    .join("\n");
}

/**
 * Choose between a table row's dropdown and its free-text box. The box only counts when the
 * dropdown sits on "custom", which is how an unknown or hand-written reference survives a
 * round trip through the table.
 *
 * @param {string} selected Dropdown value, or "custom".
 * @param {string} custom Free-text value.
 * @returns {string}
 */
export function pickVoice(selected, custom) {
  const choice = String(selected ?? "").trim();
  return choice === "custom" ? String(custom ?? "").trim() : choice;
}

/**
 * Split a comma, semicolon or newline separated voice list into a clean pool.
 * Entries may be voice IDs or voice names, each optionally provider-qualified.
 * @param {string} raw
 * @returns {string[]}
 */
export function parseVoicePool(raw) {
  return String(raw ?? "")
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry && !entry.startsWith("#"));
}

/**
 * Split a list of API keys. Several keys let a table spread synthesis across accounts and
 * survive one of them running out of characters.
 * @param {string} raw
 * @returns {string[]}
 */
export function parseApiKeys(raw) {
  return String(raw ?? "")
    .split(/[\s,;]+/)
    .map((key) => key.trim())
    .filter((key) => key && !key.startsWith("#"));
}

/**
 * Split a `provider:voice` reference. The prefix is optional and only recognised when it
 * names a known provider, so an unprefixed ElevenLabs ID and a voice name containing a
 * colon both survive unchanged.
 *
 * @param {string} reference
 * @param {string[]} [providers] Known provider keys.
 * @returns {{provider: string|null, voice: string}} `provider` is null when unqualified.
 */
export function splitVoiceRef(reference, providers = PROVIDER_IDS) {
  const value = String(reference ?? "").trim();
  const colon = value.indexOf(":");
  if (colon <= 0) return { provider: null, voice: value };

  const prefix = value.slice(0, colon).trim().toLowerCase();
  if (!providers.includes(prefix)) return { provider: null, voice: value };
  return { provider: prefix, voice: value.slice(colon + 1).trim() };
}

/**
 * Turn a configured voice reference into a real provider and voice ID. Users may write the
 * ID or the voice's name as shown in their account, optionally prefixed with the provider
 * (`fish:Old Sailor`). Without a prefix, the name is looked up across every catalog and an
 * unrecognised value is left to the fallback provider.
 *
 * A prefix is honoured even when that provider's catalog never loaded, so a failed listing
 * cannot silently send a Fish Audio voice to ElevenLabs.
 *
 * @param {string} reference
 * @param {Record<string, Record<string, string>>} [catalogs] Provider to lower cased name → ID.
 * @param {string} [fallbackProvider] Provider for references that name none.
 * @returns {{provider: string, voiceId: string}}
 */
export function resolveVoiceRef(reference, catalogs = {}, fallbackProvider = DEFAULT_PROVIDER) {
  const { provider, voice } = splitVoiceRef(reference);
  const name = voice.toLowerCase();

  if (provider) return { provider, voiceId: catalogs[provider]?.[name] ?? voice };
  // Unqualified: whichever provider knows this voice name owns it, default order first.
  for (const key of PROVIDER_IDS) {
    const id = catalogs[key]?.[name];
    if (id) return { provider: key, voiceId: id };
  }
  return { provider: fallbackProvider, voiceId: voice };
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
 * Pick the voice for a speaker, in order of decreasing specificity:
 *   1. an explicit assignment for the actor ID, the user ID, or the displayed name
 *   2. the dedicated narrator voice, when a GM speaks without a character
 *   3. a deterministic slot in the fallback pool
 *
 * @param {object} speaker
 * @param {string|null} [speaker.actorId]
 * @param {string|null} [speaker.userId]
 * @param {string|null} [speaker.name]
 * @param {boolean} [speaker.isGM] Whether the author is a game master.
 * @param {object} [options]
 * @param {Record<string, string>} [options.voiceMap]
 * @param {string[]} [options.voicePool]
 * @param {string} [options.gmVoice] Voice for GM narration.
 * @returns {string|null} A voice reference, or null when nothing is configured.
 */
export function resolveVoiceId(speaker, { voiceMap = {}, voicePool = [], gmVoice = "" } = {}) {
  const keys = [speaker?.actorId, speaker?.userId, speaker?.name]
    .filter(Boolean)
    .map((key) => String(key).trim().toLowerCase())
    .filter(Boolean);

  for (const key of keys) {
    if (voiceMap[key]) return voiceMap[key];
  }
  // A GM speaking in their own voice is the narrator; speaking as an actor is not.
  if (speaker?.isGM && !speaker?.actorId && gmVoice) return gmVoice;
  if (!voicePool.length) return null;
  // Seed on the most stable identity available so re-naming a token keeps the voice.
  return voicePool[hashString(keys[0] ?? "") % voicePool.length];
}
