/**
 * Node smoke tests for the pure logic in scripts/speech.js.
 * Run with: npm test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  detectLanguage,
  formatVoiceMap,
  hashString,
  parseApiKeys,
  parseVoiceMap,
  parseVoicePool,
  pickVoice,
  resolveVoiceId,
  resolveVoiceRef,
  sanitizeText,
  splitVoiceRef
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

test("parseVoiceMap keeps the colon of a provider-qualified voice", () => {
  const { map, errors } = parseVoiceMap("Gandalf = fish:Old Sailor\nAragorn: eleven:Adam");
  assert.deepEqual(errors, []);
  // `=` splits the record, so the voice keeps its own prefix; `:` still works alone.
  assert.deepEqual(map, { gandalf: "fish:Old Sailor", aragorn: "eleven:Adam" });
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

test("splitVoiceRef only strips a prefix that names a known provider", () => {
  assert.deepEqual(splitVoiceRef("fish:Old Sailor"), { provider: "fish", voice: "Old Sailor" });
  assert.deepEqual(splitVoiceRef(" ELEVEN : Adam "), { provider: "eleven", voice: "Adam" });
  // A voice whose own name contains a colon must survive intact.
  assert.deepEqual(splitVoiceRef("Narrator: deep"), { provider: null, voice: "Narrator: deep" });
  assert.deepEqual(splitVoiceRef("21m00Tcm4TlvDq8ikWAM"), { provider: null, voice: "21m00Tcm4TlvDq8ikWAM" });
  assert.deepEqual(splitVoiceRef(""), { provider: null, voice: "" });
});

test("resolveVoiceRef resolves a name to an ID within the provider it names", () => {
  const catalogs = {
    eleven: { adam: "voice-adam", "old man": "voice-old" },
    fish: { adam: "fish-adam", "old sailor": "fish-sailor" }
  };
  assert.deepEqual(resolveVoiceRef("fish:Old Sailor", catalogs), { provider: "fish", voiceId: "fish-sailor" });
  assert.deepEqual(resolveVoiceRef("eleven:Adam", catalogs), { provider: "eleven", voiceId: "voice-adam" });
  // A shared name goes to the provider it was qualified with, not the first catalog.
  assert.deepEqual(resolveVoiceRef("fish:Adam", catalogs), { provider: "fish", voiceId: "fish-adam" });
  // A qualified reference that is already an ID is passed through to that provider.
  assert.deepEqual(resolveVoiceRef("fish:abc123", catalogs), { provider: "fish", voiceId: "abc123" });
});

test("resolveVoiceRef searches every provider when none is named", () => {
  const catalogs = {
    eleven: { adam: "voice-adam" },
    fish: { "old sailor": "fish-sailor" }
  };
  assert.deepEqual(resolveVoiceRef("  OLD SAILOR ", catalogs), { provider: "fish", voiceId: "fish-sailor" });
  assert.deepEqual(resolveVoiceRef("Adam", catalogs), { provider: "eleven", voiceId: "voice-adam" });
  // An unknown reference is left to the fallback provider as a raw ID.
  assert.deepEqual(resolveVoiceRef("21m00Tcm4TlvDq8ikWAM", catalogs), {
    provider: "eleven",
    voiceId: "21m00Tcm4TlvDq8ikWAM"
  });
  assert.deepEqual(resolveVoiceRef("abc123", catalogs, "fish"), { provider: "fish", voiceId: "abc123" });
  assert.deepEqual(resolveVoiceRef("Adam", {}), { provider: "eleven", voiceId: "Adam" });
});

test("pickVoice takes the free-text box only when the dropdown says custom", () => {
  assert.equal(pickVoice("fish:Old Sailor", "ignored"), "fish:Old Sailor");
  assert.equal(pickVoice("custom", "  abc123 "), "abc123");
  // "None" and an empty custom box both clear the assignment.
  assert.equal(pickVoice("", "ignored"), "");
  assert.equal(pickVoice("custom", ""), "");
  assert.equal(pickVoice(undefined, undefined), "");
});

test("formatVoiceMap round-trips through parseVoiceMap", () => {
  const rows = [
    { speaker: "Gandalf", voice: "eleven:Adam" },
    { speaker: " Aragorn ", voice: " fish:Old Sailor " },
    { speaker: "", voice: "orphan" },
    { speaker: "Bilbo", voice: "  " }
  ];
  const raw = formatVoiceMap(rows);
  assert.equal(raw, "Gandalf = eleven:Adam\nAragorn = fish:Old Sailor");
  assert.deepEqual(parseVoiceMap(raw).map, { gandalf: "eleven:Adam", aragorn: "fish:Old Sailor" });
  assert.equal(formatVoiceMap([]), "");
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
