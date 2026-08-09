/** Module identity and every registered setting. */

import { clearCache } from "./tts.js";
import { parseVoiceMap } from "./speech.js";
import { VoiceAssignments } from "./voice-table.js";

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
  // Client scope keeps the keys in this browser's local storage only, so they are never
  // written to the world database where every connected player could read them back.
  // Several keys may be listed; synthesis fails over when one runs out of characters.
  register("apiKeys", { scope: "client", type: String, default: "", onChange: clearCache });
  register("fishApiKeys", { scope: "client", type: String, default: "", onChange: clearCache });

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

  register("fishModel", {
    type: String,
    default: "s2.1-pro",
    choices: {
      "s2.1-pro": t("Models.FishPro"),
      "s2.1-pro-free": t("Models.FishFree"),
      "s2-pro": t("Models.FishS2"),
      s1: t("Models.FishS1")
    },
    onChange: clearCache
  });

  // Fish Audio rejects the browser's CORS preflight on its synthesis endpoint, so its voices
  // can only speak through a proxy that calls it server to server. Empty means direct, which
  // works for the voice listing but not for synthesis. README has a Cloudflare Worker for it.
  register("fishProxy", { type: String, default: "", onChange: clearCache });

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

  // Voice for the GM's own narration, used when a GM speaks without an actor.
  register("gmVoice", { type: String, default: "", onChange: clearCache });

  register("voicePool", { type: String, default: "", onChange: clearCache });

  register("voiceMap", {
    type: String,
    default: "",
    onChange: (value) => {
      clearCache();
      const { errors } = parseVoiceMap(value);
      if (errors.length) {
        ui.notifications?.error(`${game.i18n.localize(t("Errors.VoiceMap"))} ${errors.join(" ")}`);
      }
    }
  });

  // The assignment table lives in a submenu so the settings form stays a list.
  game.settings.registerMenu(MODULE_ID, "voiceMapMenu", {
    name: t("Settings.voiceMapMenu.Name"),
    label: t("Settings.voiceMapMenu.Label"),
    hint: t("Settings.voiceMapMenu.Hint"),
    icon: "fa-solid fa-table-list",
    type: VoiceAssignments,
    restricted: true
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
