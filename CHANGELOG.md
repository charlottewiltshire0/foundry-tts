# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.2] — 2026-08-09

### Added
- A **Fish Audio proxy** setting, and with it Fish Audio narration that actually plays. Fish
  checks the `Authorization` header before it applies its CORS rules, so the credential-free
  preflight a browser sends ahead of a cross-origin request comes back `401` with no
  allow-origin header, and the synthesis request never leaves the browser. No module code can
  avoid this: the key is accepted in that header alone, so the preflight cannot be skipped,
  and the WebSocket endpoint authenticates in a handshake header a browser cannot set either.
  Pointing the setting at a forwarder routes synthesis server to server, where CORS does not
  apply; the README carries a Cloudflare Worker that needs no machine of your own. ElevenLabs
  sends `access-control-allow-origin: *` and is still called directly.

### Fixed
- The Fish Audio voice catalog never loaded, so its voices could be missing from the
  assignment table even with a valid key. Every Fish request carried the `model` header,
  including the voice listing, which has no model to name and so sent the header empty —
  and `model` is absent from the allow-list Fish returns, which fails the preflight and makes
  the browser drop the request. The header now goes only with the synthesis call that needs it.
- A blocked Fish Audio request reported "could not reach the speech service, check your
  connection", sending a GM after a network fault they do not have: at the `fetch` layer a
  rejected preflight is indistinguishable from a dropped connection. Fish transport failures
  now name the proxy as the likely cause, and a GM who has a Fish key but no proxy is told
  once at startup rather than after the first line fails to speak.

## [0.2.1] — 2026-08-09

### Fixed
- The voice table did not open: clicking its button in the settings did nothing at all.
  An ApplicationV2 template part must render exactly one top-level element, and the table
  rendered four, so rendering threw inside the render promise and the window never
  appeared. Everything now sits in one container.
- The dropdown listener that reveals the free-text box moved from a `render()` override to
  `_onRender`, the documented hook, and the scrollable region is the part root rather than
  a `<tbody>`, which cannot scroll on its own.

## [0.2.0] — 2026-08-09

### Added
- Fish Audio (fish.audio) as a second speech service. Both services run at the same time:
  the voice assigned to a speaker decides which one synthesizes their lines, so an
  ElevenLabs voice and a Fish Audio voice can sit side by side in the same scene. Keys go
  in the new **Fish Audio API keys** setting, pooled and failed over like the ElevenLabs
  ones.
- A **Fish Audio model** setting: S2.1 Pro, its free developer tier, S2 Pro or S1.
- A voice assignment table, opened from a button in the module settings. Each row pairs a
  speaker with a voice chosen from a dropdown of every voice on both accounts, grouped by
  service, with the world's actor and user names suggested for the speaker. Rows can be
  added and removed, both accounts re-read on demand, and a voice that is not listed can
  still be typed in by ID.
- A voice may name its service, `fish:Old Sailor` or `eleven:Adam`, which settles the case
  where the same voice name exists on both accounts. Unprefixed names are looked up across
  both, so existing assignments keep working untouched.
- `api.voices()`, returning the loaded voices grouped by service.

### Changed
- `scripts/elevenlabs.js` became `scripts/tts.js`, holding the shared request engine —
  timeouts, backoff retries, key failover and the response cache — plus a table describing
  each service's endpoints, request body and error shape. `ElevenLabsError` is now
  `TtsError`.
- Voice assignment records split on `=` before `:`, so a voice may carry its own
  `service:name` prefix. A record separated only by a colon still parses as before.
- Error messages that named ElevenLabs now name the service that failed, or none.

## [0.1.1] — 2026-08-08

### Added
- The Eleven v3 model. Voice settings are now built per model, since v3 rejects the
  similarity knob and accepts only discrete stability steps.
- Support for several API keys. Keys are tried in order, and one that reports an exhausted
  quota, bad credentials or a plan limit is set aside so later messages skip it — a table
  can pool multiple accounts. A key that succeeds again clears its own verdict.
- A dedicated game master voice, used when a GM writes as themselves. Speaking as an actor
  still resolves to that actor's voice.
- Voices may be referred to by their ElevenLabs name instead of their ID. The account's
  voice list is loaded on startup and used as a name-to-ID catalog.

### Changed
- Voice assignments moved from a JSON object to plain `speaker = voice` records separated
  by newlines or semicolons, so the map is writable in Foundry's single-line settings
  input. `:` is accepted in place of `=`, and `#` starts a comment.
- The `apiKey` setting was renamed to `apiKeys` to hold the pool. Since 0.1.0 was never
  published there is no migration; re-enter the key if you installed from source.

## [0.1.0] — 2026-08-08

Initial release.

### Added
- Automatic narration of new chat messages through the ElevenLabs text-to-speech API.
- Multi-voice support: explicit assignments by actor, user or speaker name, plus a
  deterministic fallback pool so unmapped speakers keep a consistent voice.
- Single synthesis per message on the active GM client, broadcast to every player over the
  module socket.
- Localization in English, Ukrainian and Russian, with automatic language detection of the
  spoken text.
- Per-message-style toggles for in-character, out-of-character, emote, system, roll and
  whisper messages. Whispered audio is delivered only to the whisper's recipients and author,
  and roll messages are read as flavour plus total rather than as a formula table.
- Client-side volume, mute, and "skip my own messages" preferences.
- Cost controls: per-message character limit, in-memory LRU response cache, and a choice of
  the multilingual v2, turbo and flash models.
- Error handling with request timeouts, backoff retries on rate limits and server errors, and
  localized notifications for quota, authentication and voice failures.
- Macro API on `game.modules.get("foundry-tts").api` and a `foundry-tts.skip` message flag.

[Unreleased]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/charlottewiltshire0/foundry-tts/releases/tag/v0.1.0
