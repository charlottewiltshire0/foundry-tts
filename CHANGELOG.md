# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/charlottewiltshire0/foundry-tts/releases/tag/v0.1.0
