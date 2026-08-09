# Foundry TTS — ElevenLabs & Fish Audio Chat Voices

A FoundryVTT module that reads chat messages aloud with [ElevenLabs](https://elevenlabs.io) and [Fish Audio](https://fish.audio) text-to-speech. When a player writes in chat, every connected player hears the same audio, and each speaker can have their own voice.

Both services work at the same time. Give one speaker an ElevenLabs voice and another a Fish Audio voice, and the voice assigned to each decides which service synthesizes their lines.

Verified on **Foundry VTT v14** (minimum v13). System agnostic.

## Features

- **Automatic narration** — new chat messages are spoken as they arrive, no command needed.
- **Two services, side by side** — ElevenLabs and Fish Audio voices can be mixed freely across your cast, each billed to its own account.
- **Multi-voice** — assign a voice per actor, per user, or per speaker name from a table that lists every voice on both accounts. Anyone left unassigned is spread deterministically across a fallback pool, so a character keeps the same voice all campaign long.
- **Synthesized once, heard by all** — the active GM performs the API call and broadcasts the audio over the module socket. Ten players cost the same characters as one.
- **Trilingual** — interface localized in English, Ukrainian and Russian, with automatic language detection for the spoken text.
- **Message filtering** — separate toggles for IC, OOC, emotes, system messages, rolls and whispers. Whispered audio is delivered only to the whisper's recipients.
- **Per-player control** — every player sets their own volume, can mute narration entirely, or skip their own messages.
- **Cost control** — a character cap per message, a response cache for repeated lines, and a model choice per service (Eleven v3, multilingual v2, turbo, flash; Fish S2.1 Pro, S2 Pro, S1).
- **Robust error handling** — timeouts, retries with backoff on rate limits and server errors, and localized notifications for quota, auth and voice problems.

## Installation

**From a manifest URL** — in Foundry, go to *Add-on Modules → Install Module* and paste:

```
https://github.com/charlottewiltshire0/foundry-tts/releases/latest/download/module.json
```

**Manually** — download the release archive and extract it into `Data/modules/foundry-tts`, then restart Foundry.

## Setup

1. Get an API key from whichever service you want to use — or both:
   - ElevenLabs: <https://elevenlabs.io/app/settings/api-keys>
   - Fish Audio: <https://fish.audio/go-api/>
2. Enable the module in your world, then open *Configure Settings → Foundry TTS*.
3. Paste each key into its field, **ElevenLabs API keys** or **Fish Audio API keys**. Either may be left empty if you only use one service. You may list several keys per service, separated by commas — synthesis moves to the next key when one runs out of characters, which lets a table pool a few free accounts. Keys are stored client-side on the GM machine only, never in the world database.
4. Add at least one voice to **Fallback voice pool**, or assign voices explicitly (below).

Voices can be referred to by **name** as it appears in your account, not just by ID. The module loads both voice lists on startup and translates names to IDs. To see what's available, run this in the browser console (F12) as GM:

```js
game.modules.get("foundry-tts").api.listVoices();
```

## Assigning voices

**The voice table** — in *Configure Settings → Foundry TTS*, click **Open the voice table**. Each row pairs a speaker with a voice:

| Speaker | Voice |
| --- | --- |
| Gandalf | ElevenLabs ▸ Adam |
| Aragorn | Fish Audio ▸ Old Sailor |
| Bilbo | — enter an ID — `vX9k2mQpLr4TnB8w` |

The speaker box suggests the actors and users in your world, and the dropdown groups every voice under the service it comes from, so both accounts are in one list. *Refresh voices* re-reads both accounts, which is what you want after adding a key or cloning a new voice on either website. *— enter an ID —* reveals a text box for a voice that is not listed, such as a public Fish Audio model.

The table writes into the **Voice assignments** setting, which is still editable by hand — one per line, `speaker = voice`:

```
Gandalf = Adam
Aragorn = fish:Old Sailor
# an actor ID works too, and survives renames
vX9k2mQpLr4TnB8w = Rachel
```

Semicolons work as well, so the whole map fits Foundry's single-line input: `Gandalf = Adam; Aragorn = Josh`. A colon may replace the `=`, and `#` starts a comment. The left side matches an actor name, a user name, an actor ID or a user ID (case insensitive); the right side is a voice name or ID.

A voice may name its service — `fish:Old Sailor` or `eleven:Adam` — which only matters when the same name exists on both accounts. Without a prefix, whichever account has that voice name wins; an unrecognised value is treated as an ID belonging to the only service you configured.

**Game master voice** — a single voice for narration. It applies when a GM writes as themselves; when a GM speaks as an actor, that actor's voice wins.

**Fallback voice pool** — comma separated, for everyone left unassigned, and it may mix both services:

```
Adam, Rachel, fish:Old Sailor, Old Man
```

Each unassigned speaker is hashed onto one of these and always gets that same voice.

Resolution order: explicit assignment → GM voice (for GM narration) → fallback pool.

## Settings reference

| Setting | Scope | Default | Purpose |
| --- | --- | --- | --- |
| ElevenLabs API keys | Client | — | One or more credentials, tried in order. Set on the GM client. |
| Fish Audio API keys | Client | — | Same, for fish.audio. Either service may be left unconfigured. |
| Enable chat narration | World | on | Master switch. |
| ElevenLabs model | World | Multilingual v2 | Quality vs. speed and cost. Eleven v3, multilingual v2, flash v2.5, turbo v2.5. |
| Fish Audio model | World | S2.1 Pro | S2.1 Pro, its free developer tier, S2 Pro or S1. |
| Fish Audio proxy | World | — | Required for Fish Audio voices to speak; see [Fish Audio needs a proxy](#fish-audio-needs-a-proxy). Ignored by ElevenLabs. |
| Speech language | World | Auto | Force a language or detect it per message. |
| Fallback voice pool | World | — | Voices for unmapped speakers, from either service. |
| Voice assignments | World | — | Explicit speaker to voice mapping, edited through the voice table. |
| Character limit | World | 300 | Truncates long messages; both services bill by text length. |
| Stability / Similarity | World | 0.5 / 0.75 | ElevenLabs voice settings, ignored by Fish Audio. On Eleven v3 similarity is ignored and stability snaps to 0, 0.5 or 1. |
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

// Narrate arbitrary text with a chosen voice, from either service.
await api.speak("The door groans open.", { voiceId: "21m00Tcm4TlvDq8ikWAM" });
await api.speak("Land ho!", { voiceId: "fish:Old Sailor" });

// Narrate as a speaker, letting the usual voice resolution apply.
await api.speak("Who goes there?", { speaker: { name: "Gandalf" } });

// Utilities.
api.listVoices();                 // refresh both catalogs and log them
api.voices();                     // the loaded voices, grouped by service
api.sanitizeText("<p>Hello <b>there</b></p>"); // -> "Hello there"
api.resolveVoiceId({ name: "Gandalf" }, { voiceMap, voicePool, gmVoice });
```

`speak` must be called from the GM client, since that is where the API keys live.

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
resolve voice, and with it the service that owns it
        │
        ▼
ElevenLabs or Fish Audio  ──▶  base64 audio (cached)
        │
        ▼
game.socket.emit  ──▶  every client queues and plays the same clip
```

Requests are serialized so clips never overlap, and identical text with identical settings is served from an in-memory LRU cache rather than re-billed.

## Privacy and cost

- The text of narrated messages is sent to whichever service owns the speaker's voice. Whisper narration is off by default; when enabled, the whispered text is sent too, though the audio only reaches the whisper's recipients.
- The API keys stay in the GM browser's local storage and are never written to the world.
- Each narrated message is billed by the service that spoke it. Use the character limit, keep noisy message types off, and prefer a cheaper model such as Flash v2.5 to reduce spend.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Nothing is spoken | No GM is connected — synthesis needs an active GM. |
| "The API key was rejected" | Wrong key, or the key lacks text-to-speech permission. A key that fails this way is set aside and the next one is tried. |
| A voice name is not recognised | The catalog could not load. Press *Refresh voices* in the voice table, or use the voice ID instead. |
| The voice table lists only one service | The other service has no API key, or its key was rejected. Add the key, then press *Refresh voices*. |
| The wrong service speaks a line | The same voice name exists on both accounts. Prefix it, `fish:Old Sailor` or `eleven:Adam`. |
| "No voice is assigned" | Both the voice map and the fallback pool are empty. |
| Fish Audio voices list but never speak | The *Fish Audio proxy* setting is empty. See below. |

### Fish Audio needs a proxy

Fish Audio checks the `Authorization` header before it applies its CORS rules. The preflight a browser sends ahead of a cross-origin request deliberately carries no credentials, so Fish answers it `401` with no `access-control-allow-origin` header, and the browser drops the request before it is sent. Nothing in a Foundry module can change this: the credential is only accepted in that header, so the preflight cannot be avoided, and the WebSocket endpoint takes auth in a handshake header a browser cannot set either. Their voice listing is unaffected — that endpoint answers preflights correctly, which is why voices appear but never speak. ElevenLabs sends `access-control-allow-origin: *` and needs no proxy.

A proxy fixes it because server-to-server calls have no CORS. Any small forwarder works; a Cloudflare Worker is free and needs no machine of your own. Create a Worker, paste this, and put its address in *Fish Audio proxy*:

```js
export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") ?? "";
    // Only your Foundry server may use this proxy — it forwards your paid API key.
    const allowed = ["https://foundry.example.com", "http://localhost:30000"];
    const cors = allowed.includes(origin)
      ? { "access-control-allow-origin": origin, "access-control-allow-headers": "Authorization, Content-Type, model", "access-control-allow-methods": "GET, POST, OPTIONS", "vary": "Origin" }
      : null;
    if (!cors) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const upstream = await fetch(`https://api.fish.audio${url.pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" ? undefined : request.body
    });
    return new Response(upstream.body, { status: upstream.status, headers: { ...Object.fromEntries(upstream.headers), ...cors } });
  }
};
```

Replace `foundry.example.com` with your own address. The origin allowlist matters: without it, anyone who finds the Worker can spend your Fish Audio credit. The key still travels from the GM browser through the Worker, so use HTTPS for Foundry if it is reachable from the internet.
| Audio fails on first message | Browser autoplay policy; click anywhere in the window once. |
| Only the GM hears audio | Other clients have muted narration, or their volume is at zero. |

## Development

```bash
npm test    # pure-logic tests for text sanitizing and voice resolution
```

There is no build step — the module ships plain ES modules that Foundry loads directly.

```
module.json            manifest
scripts/main.js        hooks, socket broadcast, playback
scripts/tts.js         both API clients, retries, caching, error classification
scripts/speech.js      text sanitizing, language detection, voice resolution (pure)
scripts/settings.js    setting registration
scripts/voice-table.js the voice assignment table
templates/, styles/    table markup and styling
lang/                  en, uk, ru
test/                  Node test runner suite
```

## License

MIT — see [LICENSE](LICENSE).

Not affiliated with ElevenLabs, Fish Audio or Foundry Gaming LLC.
