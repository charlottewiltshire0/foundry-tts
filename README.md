# Foundry TTS — ElevenLabs Chat Voices

A FoundryVTT module that reads chat messages aloud with [ElevenLabs](https://elevenlabs.io) text-to-speech. When a player writes in chat, every connected player hears the same audio, and each speaker can have their own voice.

Verified on **Foundry VTT v14** (minimum v13). System agnostic.

## Features

- **Automatic narration** — new chat messages are spoken as they arrive, no command needed.
- **Multi-voice** — assign a voice per actor, per user, or per speaker name. Anyone left unassigned is spread deterministically across a fallback pool, so a character keeps the same voice all campaign long.
- **Synthesized once, heard by all** — the active GM performs the API call and broadcasts the audio over the module socket. Ten players cost the same characters as one.
- **Trilingual** — interface localized in English, Ukrainian and Russian, with automatic language detection for the spoken text.
- **Message filtering** — separate toggles for IC, OOC, emotes, system messages, rolls and whispers. Whispered audio is delivered only to the whisper's recipients.
- **Per-player control** — every player sets their own volume, can mute narration entirely, or skip their own messages.
- **Cost control** — a character cap per message, a response cache for repeated lines, and a choice between the Eleven v3, multilingual v2, turbo and flash models.
- **Robust error handling** — timeouts, retries with backoff on rate limits and server errors, and localized notifications for quota, auth and voice problems.

## Installation

**From a manifest URL** — in Foundry, go to *Add-on Modules → Install Module* and paste:

```
https://github.com/charlottewiltshire0/foundry-tts/releases/latest/download/module.json
```

**Manually** — download the release archive and extract it into `Data/modules/foundry-tts`, then restart Foundry.

## Setup

1. Create an ElevenLabs API key at <https://elevenlabs.io/app/settings/api-keys>.
2. Enable the module in your world, then open *Configure Settings → Foundry TTS*.
3. Paste the key into **ElevenLabs API key**. The key is stored client-side on the GM machine only — it never enters the world database, so players cannot read it.
4. Add at least one voice ID to **Fallback voice pool**, or map voices explicitly (below).

To find your voice IDs, run this in the browser console (F12) as GM:

```js
game.modules.get("foundry-tts").api.listVoices();
```

It prints a table of every voice on your account with its ID.

## Assigning voices

**Fallback voice pool** — a comma separated list, e.g.

```
21m00Tcm4TlvDq8ikWAM, AZnzlk1XvdvUeBnXmlld, EXAVITQu4vr4xnSDxMaL
```

Any speaker without an explicit assignment is hashed onto one of these voices and always gets that same one.

**Voice assignments (JSON)** — for exact control. Keys may be an actor ID, a user ID, or a speaker's displayed name (case insensitive); the first match wins in that order:

```json
{
  "Gandalf": "21m00Tcm4TlvDq8ikWAM",
  "Aragorn": "AZnzlk1XvdvUeBnXmlld",
  "vX9k2mQpLr4TnB8w": "EXAVITQu4vr4xnSDxMaL"
}
```

An actor ID survives renames, so it is the most durable key. Names are the easiest to write.

## Settings reference

| Setting | Scope | Default | Purpose |
| --- | --- | --- | --- |
| ElevenLabs API key | Client | — | Credential used for synthesis. Set it on the GM client. |
| Enable chat narration | World | on | Master switch. |
| Model | World | Multilingual v2 | Quality vs. speed and cost. Eleven v3, multilingual v2, flash v2.5, turbo v2.5. |
| Speech language | World | Auto | Force a language or detect it per message. |
| Fallback voice pool | World | — | Voices for unmapped speakers. |
| Voice assignments | World | `{}` | Explicit speaker to voice mapping. |
| Character limit | World | 300 | Truncates long messages; ElevenLabs bills per character. |
| Stability / Similarity | World | 0.5 / 0.75 | ElevenLabs voice settings. On Eleven v3 similarity is ignored and stability snaps to 0, 0.5 or 1. |
| Speak IC / OOC / emotes / system | World | on / on / off / off | Which message styles get narrated. |
| Speak dice rolls | World | off | Reads the roll flavour and total. |
| Speak whispers | World | off | Audio for a whisper reaches only its recipients and the author. |
| Narration volume | Client | 0.8 | Applied on top of the interface volume. |
| Mute narration for me | Client | off | Silences playback on one client only. |
| Do not read my own messages | Client | off | Skips clips from your own messages. |

## Skipping a single message

Set a flag on a message to keep it silent:

```js
ChatMessage.create({
  content: "The trap resets silently.",
  flags: { "foundry-tts": { skip: true } }
});
```

## Macro API

Exposed on `game.modules.get("foundry-tts").api`:

```js
const api = game.modules.get("foundry-tts").api;

// Narrate arbitrary text with a chosen voice.
await api.speak("The door groans open.", { voiceId: "21m00Tcm4TlvDq8ikWAM" });

// Narrate as a speaker, letting the usual voice resolution apply.
await api.speak("Who goes there?", { speaker: { name: "Gandalf" } });

// Utilities.
api.listVoices();
api.sanitizeText("<p>Hello <b>there</b></p>"); // -> "Hello there"
api.resolveVoiceId({ name: "Gandalf" }, voiceMap, voicePool);
```

`speak` must be called from the GM client, since that is where the API key lives.

## How it works

```
player types in chat
        │
        ▼
createChatMessage hook (fires on every client)
        │
        │ only game.users.activeGM continues
        ▼
filter by message style, strip HTML / enrichers / inline rolls, truncate
        │
        ▼
resolve voice  ──▶  ElevenLabs /text-to-speech  ──▶  base64 audio (cached)
        │
        ▼
game.socket.emit  ──▶  every client queues and plays the same clip
```

Requests are serialized so clips never overlap, and identical text with identical settings is served from an in-memory LRU cache rather than re-billed.

## Privacy and cost

- The text of narrated messages is sent to ElevenLabs. Whisper narration is off by default; when enabled, the whispered text is sent to ElevenLabs too, though the audio only reaches the whisper's recipients.
- The API key stays in the GM browser's local storage and is never written to the world.
- Each narrated message costs characters against your ElevenLabs plan. Use the character limit, keep noisy message types off, and prefer Flash v2.5 to reduce spend.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Nothing is spoken | No GM is connected — synthesis needs an active GM. |
| "The API key was rejected" | Wrong key, or the key lacks text-to-speech permission. |
| "No voice is assigned" | Both the voice map and the fallback pool are empty. |
| Audio fails on first message | Browser autoplay policy; click anywhere in the window once. |
| Only the GM hears audio | Other clients have muted narration, or their volume is at zero. |

## Development

```bash
npm test    # pure-logic tests for text sanitizing and voice resolution
```

There is no build step — the module ships plain ES modules that Foundry loads directly.

```
module.json          manifest
scripts/main.js      hooks, socket broadcast, playback
scripts/elevenlabs.js API client, retries, caching, error classification
scripts/speech.js    text sanitizing, language detection, voice resolution (pure)
scripts/settings.js  setting registration
lang/                en, uk, ru
test/                Node test runner suite
```

## License

MIT — see [LICENSE](LICENSE).

Not affiliated with ElevenLabs or Foundry Gaming LLC.
