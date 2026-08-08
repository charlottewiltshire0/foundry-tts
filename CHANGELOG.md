# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] — 2026-08-08

Initial release.

### Added
- Automatic narration of new chat messages through the ElevenLabs text-to-speech API.
- Multi-voice support: explicit assignments by actor, user or speaker name in a plain
  `speaker = voice` format, a dedicated voice for GM narration, and a deterministic
  fallback pool so unmapped speakers keep a consistent voice. Voices may be referred to
  by name or ID.
- Support for several API keys: synthesis fails over to the next key when one runs out
  of characters, so a table can pool multiple (free) accounts.
- Single synthesis per message on the active GM client, broadcast to every player over the
  module socket.
- Localization in English, Ukrainian and Russian, with automatic language detection of the
  spoken text.
- Per-message-style toggles for in-character, out-of-character, emote, system, roll and
  whisper messages. Whispered audio is delivered only to the whisper's recipients and author,
  and roll messages are read as flavour plus total rather than as a formula table.
- Client-side volume, mute, and "skip my own messages" preferences.
- Cost controls: per-message character limit, in-memory LRU response cache, and a choice of
  the Eleven v3, multilingual v2, turbo and flash models. Voice settings are adapted per
  model, since v3 rejects the similarity knob and only accepts discrete stability steps.
- Error handling with request timeouts, backoff retries on rate limits and server errors, and
  localized notifications for quota, authentication and voice failures.
- Macro API on `game.modules.get("foundry-tts").api` and a `foundry-tts.skip` message flag.

[Unreleased]: https://github.com/charlottewiltshire0/foundry-tts/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/charlottewiltshire0/foundry-tts/releases/tag/v0.1.0
