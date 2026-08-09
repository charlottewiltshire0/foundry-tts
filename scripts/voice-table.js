/**
 * The voice assignment table: one row per speaker, with a dropdown listing every voice from
 * every configured provider. Replaces hand-editing the `speaker = voice` records, which is
 * still the storage format so existing worlds keep working.
 */

import { MODULE_ID, setting } from "./settings.js";
import { PROVIDERS } from "./tts.js";
import { formatVoiceMap, parseVoiceMap, pickVoice, splitVoiceRef } from "./speech.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class VoiceAssignments extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "foundry-tts-voices",
    tag: "form",
    window: { title: "FOUNDRY_TTS.Table.Title", icon: "fa-solid fa-microphone-lines", resizable: true },
    position: { width: 720, height: 620 },
    form: { handler: this.#save, closeOnSubmit: true },
    actions: { add: this.#add, remove: this.#remove, refresh: this.#refresh }
  };

  // A getter, not a static field: settings.js imports this module, so at class-definition
  // time its MODULE_ID export is still in the temporal dead zone. Reading it lazily,
  // at render time, breaks the cycle.
  static get PARTS() {
    return {
      body: {
        template: `modules/${MODULE_ID}/templates/voice-assignments.hbs`,
        scrollable: [""]
      }
    };
  }

  /** Rows being edited. Held here rather than in the DOM so adding one keeps unsaved edits. */
  #rows = null;

  /** @returns {Array<{speaker: string, voice: string}>} */
  get rows() {
    if (!this.#rows) {
      this.#rows = Object.entries(parseVoiceMap(setting("voiceMap")).map)
        .map(([speaker, voice]) => ({ speaker, voice }));
    }
    return this.#rows;
  }

  async _prepareContext() {
    const { groups, known, byName } = await voiceChoices();

    // Options are marked per row rather than compared in the template: Handlebars cannot
    // reach a row's value from inside a doubly nested each without fragile `../../` paths.
    const rows = this.rows.map((row, index) => {
      const value = normalizeRef(row.voice, known, byName);
      // A legacy, public or offline reference that no catalog knows still has to round-trip,
      // so the row falls back to a free-text box holding it.
      const custom = value && !known.has(value) ? value : "";
      return {
        index,
        speaker: row.speaker,
        custom,
        isCustom: Boolean(custom),
        groups: groups.map((group) => ({
          label: group.label,
          options: group.options.map((option) => ({ ...option, selected: option.value === value }))
        }))
      };
    });

    return { rows, speakers: speakerSuggestions(), empty: !known.size };
  }

  /** Reveal the free-text box only while the row is set to a custom reference. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    for (const select of this.element.querySelectorAll("[name='voice']")) {
      select.addEventListener("change", () => {
        select.closest(".foundry-tts-row").querySelector("[name='custom']")
          .classList.toggle("hidden", select.value !== "custom");
      });
    }
  }

  /** Read the form back into #rows so a re-render keeps what the GM typed. */
  #capture() {
    const form = this.element;
    if (!form) return;
    this.#rows = [...form.querySelectorAll(".foundry-tts-row")].map((row) => ({
      speaker: row.querySelector("[name='speaker']")?.value ?? "",
      voice: pickVoice(
        row.querySelector("[name='voice']")?.value,
        row.querySelector("[name='custom']")?.value
      )
    }));
  }

  static async #add() {
    this.#capture();
    this.rows.push({ speaker: "", voice: "" });
    await this.render();
  }

  static async #remove(_event, target) {
    this.#capture();
    this.rows.splice(Number(target.dataset.index), 1);
    await this.render();
  }

  /** Re-fetch both catalogs, e.g. after adding a key or creating a voice on the website. */
  static async #refresh() {
    this.#capture();
    await game.modules.get(MODULE_ID).api.listVoices();
    await this.render();
  }

  static async #save() {
    this.#capture();
    await game.settings.set(MODULE_ID, "voiceMap", formatVoiceMap(this.rows));
  }
}

/**
 * Build the grouped `<select>` options: every voice of every provider that has voices,
 * labelled so two providers may share a voice name without ambiguity.
 * @returns {Promise<{groups: Array, known: Set<string>, byName: Map<string, string>}>}
 */
async function voiceChoices() {
  const catalog = game.modules.get(MODULE_ID).api.voices();
  const known = new Set();
  // Unqualified name or bare ID -> the qualified `provider:name` option that represents it,
  // so a map written before providers existed selects the right row instead of falling to free text.
  const byName = new Map();
  const groups = [];

  for (const [id, provider] of Object.entries(PROVIDERS)) {
    const voices = catalog[id] ?? [];
    if (!voices.length) continue;
    const options = voices
      .map((voice) => ({ value: `${id}:${voice.name}`, label: voice.name, id: voice.id }))
      .sort((a, b) => a.label.localeCompare(b.label));
    for (const option of options) {
      known.add(option.value);
      // First provider wins a shared name, matching how resolveVoiceRef picks one.
      for (const alias of [option.label.toLowerCase(), option.id]) {
        if (!byName.has(alias)) byName.set(alias, option.value);
      }
    }
    groups.push({ label: provider.label, options });
  }
  return { groups, known, byName };
}

/** Map a stored reference onto a catalog option when one matches it. */
function normalizeRef(reference, known, byName) {
  const value = String(reference ?? "").trim();
  if (!value || known.has(value)) return value;

  const { provider, voice } = splitVoiceRef(value, Object.keys(PROVIDERS));
  // A qualified reference may still be an ID; resolve it within its own provider only.
  if (provider) {
    const qualified = `${provider}:${voice}`;
    if (known.has(qualified)) return qualified;
    const match = byName.get(voice.toLowerCase()) ?? byName.get(voice);
    return match?.startsWith(`${provider}:`) ? match : value;
  }
  return byName.get(value.toLowerCase()) ?? byName.get(value) ?? value;
}

/** Actor and user names, so a speaker is picked from a list instead of typed from memory. */
function speakerSuggestions() {
  const names = new Set([
    ...game.actors.map((actor) => actor.name),
    ...game.users.map((user) => user.name)
  ]);
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}
