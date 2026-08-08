/**
 * Node smoke tests for the pure logic in scripts/speech.js.
 * Run with: npm test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  detectLanguage,
  hashString,
  parseApiKeys,
  parseVoiceMap,
  parseVoicePool,
  resolveVoiceId,
  resolveVoiceRef,
  sanitizeText
} from "../scripts/speech.js";

test("sanitizeText strips markup but keeps content", () => {
  assert.equal(sanitizeText("<p>Hello <strong>world</strong>!</p>"), "Hello world!");
  assert.equal(sanitizeText("Line one<br>Line two"), "Line one. Line two");
  assert.equal(sanitizeText("<ul><li>one</li><li>two</li></ul>"), "one. two.");
  assert.equal(sanitizeText("<script>alert(1)</script>Safe"), "Safe");
  assert.equal(sanitizeText("Wait...<br>Now"), "Wait. Now");
});

test("sanitizeText resolves enrichers and inline rolls to their labels", () => {
  assert.equal(sanitizeText("@UUID[Actor.abc]{Bob} attacks"), "Bob attacks");
  assert.equal(sanitizeText("Rolling [[1d20+3]]{with advantage} now"), "Rolling with advantage now");
  assert.equal(sanitizeText("Rolling [[1d20]] now"), "Rolling now");
});

test("sanitizeText decodes entities", () => {
  assert.equal(sanitizeText("Tom &amp; Jerry &nbsp; 5 &#x27;wide&#x27;"), "Tom & Jerry 5 'wide'");
});

test("sanitizeText collapses whitespace and rejects junk", () => {
  assert.equal(sanitizeText("a    b\t c\n d"), "a b c d");
  assert.equal(sanitizeText("<div></div>"), "");
  assert.equal(sanitizeText(null), "");
  assert.equal(sanitizeText(""), "");
});

test("detectLanguage distinguishes uk, ru and en", () => {
  assert.equal(detectLanguage("Привіт, як справи?"), "uk");
  assert.equal(detectLanguage("Привет, как дела?"), "ru");
  assert.equal(detectLanguage("Hello, how are you?"), "en");
  assert.equal(detectLanguage(""), "en");
});

test("parseVoiceMap reads the speaker = voice format", () => {
  assert.deepEqual(parseVoiceMap(""), { map: {}, errors: [] });

  const { map, errors } = parseVoiceMap(`
    # party voices
    Gandalf = Adam
    Aragorn: 21m00Tcm4TlvDq8ikWAM

    Bilbo   =   Josh
  `);
  assert.deepEqual(errors, []);
  assert.deepEqual(map, { gandalf: "Adam", aragorn: "21m00Tcm4TlvDq8ikWAM", bilbo: "Josh" });
});

test("parseVoiceMap accepts semicolons so it fits a single-line input", () => {
  const { map, errors } = parseVoiceMap("Gandalf = Adam; Aragorn = Josh");
  assert.deepEqual(errors, []);
  assert.deepEqual(map, { gandalf: "Adam", aragorn: "Josh" });
});

test("parseVoiceMap reports unparsable records without losing the good ones", () => {
  const { map, errors } = parseVoiceMap("Gandalf = Adam\ngarbage\n= orphan\nBilbo =");
  assert.deepEqual(map, { gandalf: "Adam" });
  assert.equal(errors.length, 3);
  assert.match(errors[0], /garbage/);
});

test("parseVoicePool splits on separators and keeps multi-word voice names", () => {
  assert.deepEqual(parseVoicePool(" Adam ,Rachel;Josh\n Old Man "), ["Adam", "Rachel", "Josh", "Old Man"]);
  assert.deepEqual(parseVoicePool("# nothing but a comment"), []);
  assert.deepEqual(parseVoicePool(""), []);
});

test("parseApiKeys splits a key pool on any whitespace or punctuation", () => {
  assert.deepEqual(parseApiKeys("sk_one, sk_two\nsk_three; sk_four"), ["sk_one", "sk_two", "sk_three", "sk_four"]);
  assert.deepEqual(parseApiKeys("  "), []);
});

test("resolveVoiceRef turns a voice name into an ID and passes IDs through", () => {
  const catalog = { adam: "voice-adam", "old man": "voice-old" };
  assert.equal(resolveVoiceRef("Adam", catalog), "voice-adam");
  assert.equal(resolveVoiceRef("  OLD MAN ", catalog), "voice-old");
  assert.equal(resolveVoiceRef("21m00Tcm4TlvDq8ikWAM", catalog), "21m00Tcm4TlvDq8ikWAM");
  assert.equal(resolveVoiceRef("Adam", {}), "Adam");
});

test("resolveVoiceId prefers map entries over the pool", () => {
  const voiceMap = { "actor-1": "v1", "user-2": "v2", gandalf: "v3" };
  const options = { voiceMap, voicePool: ["pool"] };
  assert.equal(resolveVoiceId({ actorId: "actor-1" }, options), "v1");
  assert.equal(resolveVoiceId({ userId: "user-2" }, options), "v2");
  assert.equal(resolveVoiceId({ name: "Gandalf" }, options), "v3");
});

test("resolveVoiceId gives a GM the narrator voice only when speaking as themselves", () => {
  const options = { gmVoice: "narrator", voicePool: ["p1", "p2"] };
  assert.equal(resolveVoiceId({ isGM: true, userId: "gm-1", name: "Kate" }, options), "narrator");
  // Speaking as an actor means the actor's voice, not the narrator's.
  assert.notEqual(resolveVoiceId({ isGM: true, actorId: "goblin", name: "Goblin" }, options), "narrator");
  // An explicit assignment still outranks the narrator voice.
  assert.equal(resolveVoiceId({ isGM: true, name: "Kate" }, { ...options, voiceMap: { kate: "v9" } }), "v9");
  // Players are unaffected.
  assert.notEqual(resolveVoiceId({ userId: "user-1" }, options), "narrator");
});

test("resolveVoiceId is case-insensitive and falls back to a stable pool voice", () => {
  assert.equal(resolveVoiceId({ name: "GANDALF" }, { voiceMap: { gandalf: "v3" } }), "v3");
  assert.equal(resolveVoiceId({}, {}), null);
  assert.equal(resolveVoiceId({ name: "Bob" }, { voicePool: [] }), null);

  const voicePool = ["p1", "p2"];
  const first = resolveVoiceId({ name: "Bob", userId: "user-1" }, { voicePool });
  assert.ok(voicePool.includes(first));
  // Same speaker, different display name -> same pool voice.
  assert.equal(resolveVoiceId({ userId: "user-1" }, { voicePool }), first);
});

test("hashString is deterministic and spreads values", () => {
  assert.equal(hashString("alice"), hashString("alice"));
  const buckets = new Set(["alice", "bob", "carol", "dave"].map(hashString));
  assert.equal(buckets.size, 4);
});
