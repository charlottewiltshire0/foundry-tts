/**
 * Foundry TTS — voices chat messages through ElevenLabs.
 *
 * Flow: a message is created -> the single active GM decides whether it should be
 * spoken, synthesizes it once, and broadcasts the audio over the module socket ->
 * every client plays the same clip. Doing the API call exactly once per message
 * keeps the character cost equal to one playback no matter how many players are online.
 */

import { MODULE_ID, SOCKET_EVENT, registerSettings, setting } from "./settings.js";
import { ElevenLabsError, listVoices, synthesize } from "./elevenlabs.js";
import { detectLanguage, parseVoiceMap, parseVoicePool, resolveVoiceId, sanitizeText } from "./speech.js";

/** Serializes synthesis (GM) and playback (everyone) so clips never overlap. */
let synthesisQueue = Promise.resolve();
let playbackQueue = Promise.resolve();

/** Timestamp of the last notification per error key, used to throttle toast spam. */
const lastNotified = new Map();
const NOTIFY_COOLDOWN_MS = 15_000;

Hooks.once("init", () => {
  registerSettings();
  game.modules.get(MODULE_ID).api = { speak, listVoices: fetchVoices, sanitizeText, resolveVoiceId };
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET_EVENT, onSocketMessage);
  if (game.user.isGM && !setting("apiKey")) notify("info", "FOUNDRY_TTS.Errors.NoApiKey");
  console.log(`${MODULE_ID} | ready`);
});

Hooks.on("createChatMessage", (message, _options, userId) => {
  // Only the designated GM synthesizes; every other client waits for the socket.
  if (!game.users.activeGM?.isSelf) return;
  if (!setting("enabled")) return;

  const text = messageToSpeech(message);
  if (!text) return;

  const speaker = {
    actorId: message.speaker?.actor ?? null,
    userId: message.author?.id ?? userId ?? null,
    name: message.alias ?? message.speaker?.alias ?? message.author?.name ?? ""
  };

  // Chain rather than await: the hook must stay synchronous for Foundry.
  synthesisQueue = synthesisQueue
    .then(() => speak(text, { speaker, sourceUserId: speaker.userId }))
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

  const text = sanitizeText(message.content);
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
 * @param {string} [options.voiceId] Overrides voice resolution entirely.
 * @param {string|null} [options.sourceUserId] Author, so listeners can honour "mute my own".
 * @returns {Promise<void>}
 */
export async function speak(text, { speaker = {}, voiceId = null, sourceUserId = null } = {}) {
  const clean = sanitizeText(text);
  if (!clean) throw new ElevenLabsError("FOUNDRY_TTS.Errors.EmptyText");

  const { map, error } = parseVoiceMap(setting("voiceMap"));
  if (error) notify("error", "FOUNDRY_TTS.Errors.VoiceMap", error);

  const voice = voiceId ?? resolveVoiceId(speaker, map, parseVoicePool(setting("voicePool")));
  if (!voice) throw new ElevenLabsError("FOUNDRY_TTS.Errors.NoVoice");

  const configured = setting("language");
  const audio = await synthesize({
    apiKey: setting("apiKey"),
    voiceId: voice,
    text: clean,
    modelId: setting("modelId"),
    languageCode: configured === "auto" ? detectLanguage(clean) : configured,
    stability: setting("stability"),
    similarityBoost: setting("similarity")
  });

  const payload = { type: "play", ...audio, sourceUserId };
  game.socket.emit(SOCKET_EVENT, payload);
  await playAudio(payload); // The emitter does not receive its own socket events.
}

/** Route an incoming socket payload; unknown types are ignored on purpose. */
function onSocketMessage(payload) {
  if (payload?.type !== "play") return;
  playAudio(payload).catch((err) => console.error(`${MODULE_ID} | playback failed`, err));
}

/**
 * Queue one clip for local playback, honouring this client's mute and volume settings.
 * @param {{base64: string, mime: string, sourceUserId: string|null}} payload
 * @returns {Promise<void>}
 */
function playAudio({ base64, mime, sourceUserId }) {
  if (setting("mute")) return Promise.resolve();
  if (setting("muteOwn") && sourceUserId && sourceUserId === game.user.id) return Promise.resolve();

  playbackQueue = playbackQueue.then(async () => {
    // Browsers block audio until the user interacts; Foundry resolves this promise then.
    await game.audio.unlock;

    const element = new Audio(`data:${mime};base64,${base64}`);
    element.volume = Math.clamp(
      setting("volume") * (game.settings.get("core", "globalInterfaceVolume") ?? 1),
      0,
      1
    );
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
 * Fetch the account's voices and log them as a table — the quickest way for a GM to
 * copy voice ids into the settings. Also returns them for macro use.
 * @returns {Promise<Array<{id: string, name: string, labels: object}>>}
 */
async function fetchVoices() {
  try {
    const voices = await listVoices({ apiKey: setting("apiKey") });
    console.table(voices.map(({ id, name }) => ({ id, name })));
    return voices;
  } catch (err) {
    reportError(err);
    return [];
  }
}

/** Turn any thrown value into a single localized, throttled notification. */
function reportError(err) {
  if (err instanceof ElevenLabsError) {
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
