/**
 * Node smoke tests for the pure logic in scripts/speech.js.
 * Run with: npm test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  detectLanguage,
  hashString,
  parseVoiceMap,
  parseVoicePool,
  resolveVoiceId,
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

test("parseVoiceMap validates shape and trims keys", () => {
  assert.deepEqual(parseVoiceMap(""), { map: {}, error: null });
  assert.ok(parseVoiceMap("not json").error); // Exact wording is engine specific.
  assert.equal(parseVoiceMap("[1,2]").error, 'Expected a JSON object of "speaker": "voiceId" pairs.');
  const { map, error } = parseVoiceMap('{ "  Bob ": " voice1 ", "ok": 5 }');
  assert.equal(error, null);
  assert.deepEqual(map, { bob: "voice1" });
});

test("parseVoicePool splits on separators", () => {
  assert.deepEqual(parseVoicePool(" a ,b;c\n d "), ["a", "b", "c", "d"]);
  assert.deepEqual(parseVoicePool(""), []);
});

test("resolveVoiceId prefers map entries over the pool", () => {
  const map = { "actor-1": "v1", "user-2": "v2", "gandalf": "v3" };
  assert.equal(resolveVoiceId({ actorId: "actor-1" }, map, ["pool"]), "v1");
  assert.equal(resolveVoiceId({ userId: "user-2" }, map, ["pool"]), "v2");
  assert.equal(resolveVoiceId({ name: "Gandalf" }, map, ["pool"]), "v3");
});

test("resolveVoiceId is case-insensitive and falls back to a stable pool voice", () => {
  const map = { gandalf: "v3" };
  assert.equal(resolveVoiceId({ name: "GANDALF" }, map, ["pool"]), "v3");
  assert.equal(resolveVoiceId({}, {}, []), null);

  const pool = ["p1", "p2"];
  const first = resolveVoiceId({ name: "Bob", userId: "user-1" }, {}, pool);
  assert.ok(pool.includes(first));
  // Same speaker, different display name -> same pool voice.
  assert.equal(resolveVoiceId({ userId: "user-1" }, {}, pool), first);
});

test("hashString is deterministic and spreads values", () => {
  assert.equal(hashString("alice"), hashString("alice"));
  const buckets = new Set(["alice", "bob", "carol", "dave"].map(hashString));
  assert.equal(buckets.size, 4);
});
