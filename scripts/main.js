/**
 * Foundry TTS — voices chat messages through ElevenLabs and Fish Audio.
 *
 * Flow: a message is created -> the single active GM decides whether it should be
 * spoken, synthesizes it once, and broadcasts the audio over the module socket ->
 * every client plays the same clip. Doing the API call exactly once per message
 * keeps the character cost equal to one playback no matter how many players are online.
 *
 * Both providers are live at once: the voice assigned to a speaker decides which one
 * synthesizes that line.
 */

import { MODULE_ID, SOCKET_EVENT, registerSettings, setting } from "./settings.js";
import { DEFAULT_PROVIDER, PROVIDERS, TtsError, listVoices, providerFor, synthesize } from "./tts.js";
import {
  detectLanguage,
  parseApiKeys,
  parseVoiceMap,
  parseVoicePool,
  resolveVoiceId,
  resolveVoiceRef,
  sanitizeText
} from "./speech.js";

/** Serializes synthesis (GM) and playback (everyone) so clips never overlap. */
let synthesisQueue = Promise.resolve();
let playbackQueue = Promise.resolve();

/** Per provider: the voices it offers, and lower cased voice name to voice ID. */
const voiceLists = {};
const voiceCatalogs = {};

/** Timestamp of the last notification per error key, used to throttle toast spam. */
const lastNotified = new Map();
const NOTIFY_COOLDOWN_MS = 15_000;

Hooks.once("init", () => {
  registerSettings();
  game.modules.get(MODULE_ID).api = {
    speak,
    listVoices: fetchVoices,
    voices: () => voiceLists,
    sanitizeText,
    resolveVoiceId
  };
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET_EVENT, onSocketMessage);
  console.log(`${MODULE_ID} | ready`);
  if (!game.users.activeGM?.isSelf) return;
  if (configuredProviders().length) refreshVoiceCatalog();
  else notify("info", "FOUNDRY_TTS.Errors.NoApiKey");
  // Fish voices list fine but cannot speak from a browser without a proxy, so a table set up
  // around them looks healthy until the first line fails. Say it once, up front, instead.
  if (apiKeys("fish").length && !proxyFor("fish")) notify("warn", "FOUNDRY_TTS.Errors.FishBlocked");
});

/** The API keys configured for one provider, in the order they should be tried. */
function apiKeys(provider) {
  return parseApiKeys(setting(providerFor(provider).keysSetting));
}

/** Providers holding at least one key, in declaration order. */
function configuredProviders() {
  return Object.keys(PROVIDERS).filter((provider) => apiKeys(provider).length);
}

/** The proxy configured for one provider, or "" for a direct call. */
function proxyFor(provider) {
  const { proxySetting } = providerFor(provider);
  return proxySetting ? setting(proxySetting) : "";
}

/**
 * Load every configured provider's voices, so settings can name a voice instead of quoting
 * its ID and the assignment table has something to list. A provider that fails is not
 * fatal: its names stay unresolved and its IDs keep working.
 *
 * @returns {Promise<Array<object>>} Every voice found, across providers.
 */
async function refreshVoiceCatalog() {
  const found = [];
  for (const provider of configuredProviders()) {
    try {
      const voices = await listVoices({
        provider,
        apiKey: apiKeys(provider),
        proxy: proxyFor(provider)
      });
      voiceLists[provider] = voices;
      voiceCatalogs[provider] = Object.fromEntries(
        voices.map((voice) => [voice.name.trim().toLowerCase(), voice.id])
      );
      found.push(...voices);
    } catch (err) {
      console.warn(`${MODULE_ID} | could not load the ${provider} voice catalog`, err);
    }
  }
  return found;
}

Hooks.on("createChatMessage", (message, _options, userId) => {
  // Only the designated GM synthesizes; every other client waits for the socket.
  if (!game.users.activeGM?.isSelf) return;
  if (!setting("enabled")) return;

  const text = messageToSpeech(message);
  if (!text) return;

  const speaker = {
    actorId: message.speaker?.actor ?? null,
    userId: message.author?.id ?? userId ?? null,
    name: message.alias ?? message.speaker?.alias ?? message.author?.name ?? "",
    isGM: message.author?.isGM ?? false
  };

  // A whispered line stays private: only its recipients (and the author) may hear the clip.
  const recipients = message.whisper?.length
    ? [...new Set([...message.whisper, speaker.userId].filter(Boolean))]
    : null;

  // Chain rather than await: the hook must stay synchronous for Foundry.
  synthesisQueue = synthesisQueue
    .then(() => speak(text, { speaker, sourceUserId: speaker.userId, recipients }))
    .catch((err) => reportError(err));
});

/**
 * Decide whether a chat message should be spoken and return its speakable text.
 * @param {ChatMessage} message
 * @returns {string} Empty string when the message must stay silent.
 */
function messageToSpeech(message) {
  if (message.getFlag(MODULE_ID, "skip")) return "";
  if (message.whisper?.length && !setting("speakWhispers")) return "";
  if ((message.rolls?.length || message.isRoll) && !setting("speakRolls")) return "";

  // `style` is the v12+ name for what older cores called `type`.
  const styles = CONST.CHAT_MESSAGE_STYLES ?? CONST.CHAT_MESSAGE_TYPES;
  const style = message.style ?? message.type;
  const allowed = {
    [styles.IC]: "speakIC",
    [styles.OOC]: "speakOOC",
    [styles.EMOTE]: "speakEmote",
    [styles.OTHER]: "speakOther"
  }[style];
  if (!allowed || !setting(allowed)) return "";

  // A roll renders as a formula table; the flavour plus the total reads far better aloud.
  const rolls = message.rolls ?? [];
  const raw = rolls.length
    ? [message.flavor, rolls.map((roll) => roll.total).join(", ")].filter(Boolean).join(": ")
    : message.content;

  const text = sanitizeText(raw);
  if (!text) return "";

  const limit = setting("maxChars");
  // Cut on a word boundary when one is near the limit, otherwise hard-truncate.
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const lastSpace = head.lastIndexOf(" ");
  return (lastSpace > limit * 0.6 ? head.slice(0, lastSpace) : head).trim();
}

/**
 * Synthesize a line and broadcast it to every connected client, including this one.
 * Exposed on the module API so macros can voice arbitrary text.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {{actorId?: string, userId?: string, name?: string}} [options.speaker]
 * @param {string} [options.voiceId] Overrides voice resolution entirely. May be provider
 *   qualified (`fish:Old Sailor`), otherwise the providers are searched by voice name.
 * @param {string|null} [options.sourceUserId] Author, so listeners can honour "mute my own".
 * @param {string[]|null} [options.recipients] User IDs allowed to hear it; null means everyone.
 * @returns {Promise<void>}
 */
export async function speak(text, { speaker = {}, voiceId = null, sourceUserId = null, recipients = null } = {}) {
  const clean = sanitizeText(text);
  if (!clean) throw new TtsError("FOUNDRY_TTS.Errors.EmptyText");

  const { map, errors } = parseVoiceMap(setting("voiceMap"));
  if (errors.length) notify("error", "FOUNDRY_TTS.Errors.VoiceMap", errors.join(" "));

  const reference = voiceId ?? resolveVoiceId(speaker, {
    voiceMap: map,
    voicePool: parseVoicePool(setting("voicePool")),
    gmVoice: setting("gmVoice")
  });
  if (!reference) throw new TtsError("FOUNDRY_TTS.Errors.NoVoice");

  // Settings may name a voice rather than quote its ID, and may name the provider along
  // with it; the catalogs map one to the other and decide who synthesizes this line.
  const { provider, voiceId: voice } = resolveVoiceRef(reference, voiceCatalogs, defaultProvider());

  const configured = setting("language");
  const audio = await synthesize({
    provider,
    apiKey: apiKeys(provider),
    voiceId: voice,
    text: clean,
    modelId: setting(providerFor(provider).modelSetting),
    languageCode: configured === "auto" ? detectLanguage(clean) : configured,
    stability: setting("stability"),
    similarityBoost: setting("similarity"),
    proxy: proxyFor(provider)
  });

  const payload = { type: "play", ...audio, sourceUserId, recipients };
  game.socket.emit(SOCKET_EVENT, payload);
  await playAudio(payload); // The emitter does not receive its own socket events.
}

/**
 * Provider for a voice that names neither a provider nor a known voice name — the only one
 * configured, so a Fish-only table never has its raw IDs sent to ElevenLabs.
 * @returns {string}
 */
function defaultProvider() {
  const configured = configuredProviders();
  return configured.length === 1 ? configured[0] : DEFAULT_PROVIDER;
}

/** Route an incoming socket payload; unknown types are ignored on purpose. */
function onSocketMessage(payload) {
  if (payload?.type !== "play") return;
  playAudio(payload).catch((err) => console.error(`${MODULE_ID} | playback failed`, err));
}

/**
 * Queue one clip for local playback, honouring this client's mute and volume settings.
 * Every path — socket delivery and the emitter's own playback — funnels through here, so
 * the recipient check lives here too.
 *
 * @param {{base64: string, mime: string, sourceUserId: string|null, recipients: string[]|null}} payload
 * @returns {Promise<void>}
 */
function playAudio({ base64, mime, sourceUserId, recipients }) {
  // A restricted clip is addressed to specific users; the rest of the table stays silent.
  if (recipients && !recipients.includes(game.user.id)) return Promise.resolve();
  if (setting("mute")) return Promise.resolve();
  if (setting("muteOwn") && sourceUserId && sourceUserId === game.user.id) return Promise.resolve();

  playbackQueue = playbackQueue.then(async () => {
    // Browsers block audio until the user interacts; Foundry resolves this promise then.
    await game.audio?.unlock;

    const element = new Audio(`data:${mime};base64,${base64}`);
    element.volume = Math.min(Math.max(setting("volume") * interfaceVolume(), 0), 1);
    try {
      await new Promise((resolve, reject) => {
        element.addEventListener("ended", resolve, { once: true });
        element.addEventListener("error", () => reject(element.error ?? new Error("decode failed")), { once: true });
        element.play().catch(reject);
      });
    } catch (err) {
      notify("warn", "FOUNDRY_TTS.Errors.Playback", err?.message);
    } finally {
      element.src = "";
    }
  }).catch((err) => console.error(`${MODULE_ID} | playback queue`, err));

  return playbackQueue;
}

/**
 * Read the core interface volume. Foundry moved it from a world setting to an audio bus
 * gain node, so try the bus first and fall back to the legacy setting.
 * @returns {number} A 0-1 multiplier, defaulting to 1 when neither source is available.
 */
function interfaceVolume() {
  const bus = game.audio?.interface?.gain?.value;
  if (Number.isFinite(bus)) return bus;
  try {
    const legacy = game.settings.get("core", "globalInterfaceVolume");
    return Number.isFinite(legacy) ? legacy : 1;
  } catch {
    return 1; // Setting not registered on this core version.
  }
}

/**
 * Refresh every provider's voices and log them as a table — the quickest way for a GM to see
 * what names they can use. The assignment table calls this to repopulate its dropdown.
 * @returns {Promise<Array<{id: string, name: string, provider: string, labels: object}>>}
 */
async function fetchVoices() {
  const voices = await refreshVoiceCatalog();
  console.table(voices.map(({ provider, name, id }) => ({ provider, name, id })));
  return voices;
}

/** Turn any thrown value into a single localized, throttled notification. */
function reportError(err) {
  if (err instanceof TtsError) {
    console.warn(`${MODULE_ID} | ${err.i18nKey}`, err.status, err.detail);
    notify("error", err.i18nKey, err.detail);
    return;
  }
  console.error(`${MODULE_ID} |`, err);
  notify("error", "FOUNDRY_TTS.Errors.Unexpected", err?.message);
}

/** Notify the local user, collapsing repeats of the same problem. */
function notify(level, i18nKey, detail = "") {
  const now = Date.now();
  if (now - (lastNotified.get(i18nKey) ?? 0) < NOTIFY_COOLDOWN_MS) return;
  lastNotified.set(i18nKey, now);
  const message = game.i18n.localize(i18nKey);
  ui.notifications?.[level](detail ? `${message} (${detail})` : message);
}
