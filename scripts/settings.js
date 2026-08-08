/** Module identity and every registered setting. */

import { clearCache } from "./elevenlabs.js";
import { parseVoiceMap } from "./speech.js";

export const MODULE_ID = "foundry-tts";
export const SOCKET_EVENT = `module.${MODULE_ID}`;

/** Short read helper: `setting("volume")`. */
export function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

/** Prefix a localization key with the module namespace. */
function t(key) {
  return `FOUNDRY_TTS.${key}`;
}

function register(key, data) {
  game.settings.register(MODULE_ID, key, {
    name: t(`Settings.${key}.Name`),
    hint: t(`Settings.${key}.Hint`),
    scope: "world",
    config: true,
    ...data
  });
}

export function registerSettings() {
  // Client scope keeps the key in this browser's local storage only, so it is never
  // written to the world database where every connected player could read it back.
  register("apiKey", { scope: "client", type: String, default: "" });

  register("enabled", { type: Boolean, default: true });

  register("modelId", {
    type: String,
    default: "eleven_multilingual_v2",
    choices: {
      eleven_v3: t("Models.V3"),
      eleven_multilingual_v2: t("Models.Multilingual"),
      eleven_flash_v2_5: t("Models.Flash"),
      eleven_turbo_v2_5: t("Models.Turbo")
    },
    onChange: clearCache
  });

  register("language", {
    type: String,
    default: "auto",
    choices: {
      auto: t("Languages.Auto"),
      en: t("Languages.En"),
      uk: t("Languages.Uk"),
      ru: t("Languages.Ru")
    },
    onChange: clearCache
  });

  register("voicePool", { type: String, default: "", onChange: clearCache });

  register("voiceMap", {
    type: String,
    default: "{}",
    onChange: (value) => {
      clearCache();
      const { error } = parseVoiceMap(value);
      if (error) {
        ui.notifications?.error(`${game.i18n.localize(t("Errors.VoiceMap"))} ${error}`);
      }
    }
  });

  // `range` renders a slider and clamps the value for us, no manual validation needed.
  register("maxChars", { type: Number, range: { min: 20, max: 2000, step: 10 }, default: 300 });
  register("stability", { type: Number, range: { min: 0, max: 1, step: 0.05 }, default: 0.5, onChange: clearCache });
  register("similarity", { type: Number, range: { min: 0, max: 1, step: 0.05 }, default: 0.75, onChange: clearCache });

  register("speakIC", { type: Boolean, default: true });
  register("speakOOC", { type: Boolean, default: true });
  register("speakEmote", { type: Boolean, default: false });
  register("speakOther", { type: Boolean, default: false });
  register("speakRolls", { type: Boolean, default: false });
  register("speakWhispers", { type: Boolean, default: false });

  // Per-user playback preferences.
  register("volume", { scope: "client", type: Number, range: { min: 0, max: 1, step: 0.05 }, default: 0.8 });
  register("mute", { scope: "client", type: Boolean, default: false });
  register("muteOwn", { scope: "client", type: Boolean, default: false });
}
