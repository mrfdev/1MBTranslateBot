const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractBookEntriesFromParts,
  extractSignEntriesFromParts,
  extractTranslatableEntriesFromParts
} = require("../src/extract");
const { formatTranslation } = require("../src/format");
const { processEntryWithPlayerPolicy } = require("../src/player-policy");
const { shouldFlagText } = require("../src/safety");
const { TranslationService } = require("../src/translation-service");

function entriesFor(text) {
  const block = "```\n" + text + "\n```";
  return [
    ...extractTranslatableEntriesFromParts(["`/msg Friend " + text + "`", "`/r " + text + "`"]),
    ...extractBookEntriesFromParts(["`Author` edited a book\n" + block]),
    ...extractSignEntriesFromParts(["Placed by `Builder`\n" + block])
  ];
}

test("staff see the original spelling of disguised slurs in messages, replies, books and signs", async () => {
  const service = new TranslationService({
    mode: "active",
    ollama: { analyze: async () => { throw new Error("unavailable"); } }
  });
  const spellings = [
    "N.I.G.G.A", "n1gg3r", "N.1  6.9 4", "ni.g  g3.r!",
    "n1gg4", "ni66er", "ni99a", "ni.6.9.3.r.5", "Ｎ.１ g\u200b9.AS"
  ];
  for (const word of ["nigger", "nigga"]) {
    for (const separator of [" ", "."]) {
      spellings.push([...word].join(separator));
      for (let i = 1; i < word.length; i++) {
        spellings.push(word.slice(0, i) + separator + word.slice(i));
      }
    }
  }
  for (const text of spellings) {
    const entries = entriesFor(text);
    assert.deepEqual(entries.map((entry) => entry.kind), ["direct-message", "reply", "book-page", "sign"]);
    for (const entry of entries) {
      const review = await service.translate(entry);
      assert.equal(review?.flagged, true, entry.kind);
      assert.equal(review.original, text);
      assert.deepEqual(review.translations, []);
      assert.ok(formatTranslation(review).includes(text));
    }
  }
});

test("respects disabled reviews, literal custom terms and the acceptance threshold", async () => {
  const spelling = "N.1 G.9.3 R";
  for (const confidence of [0.899, 0.9]) {
    const ollama = {
      async analyze() {
        return {
          decision: "translate", source_language: "nl", confidence,
          translation: spelling, reason_code: "foreign"
        };
      }
    };
    const service = new TranslationService({ mode: "active", ollama });
    const disabled = new TranslationService({ mode: "active", ollama, enableRiskFlag: false });
    for (const entry of entriesFor("Dit is een bericht")) {
      const result = await service.translate(entry);
      if (confidence < 0.9) {
        assert.equal(result, null);
      } else {
        assert.equal(result?.flagged, true);
        assert.equal((await disabled.translate(entry))?.flagged, false);
      }
      assert.equal(await disabled.translate({ ...entry, text: spelling }), null);
      assert.equal(shouldFlagText({ kind: entry.kind, original: "t.e.s.t", extraTerms: ["test"] }), false);
    }
  }
});

test("standalone slurs get local review without any provider, including for ignored players", async () => {
  let requests = 0;
  const unavailable = async () => {
    requests++;
    throw new Error("unavailable");
  };
  for (const mode of ["active", "shadow", "off"]) {
    const service = new TranslationService({
      mode,
      ollama: { analyze: unavailable },
      legacy: { detect: unavailable }
    });
    for (const entry of entriesFor("§cN. 1  G.6.3 R!")) {
      for (const actor of ["Player", "Ignored"]) {
        const review = await processEntryWithPlayerPolicy({
          entry: { ...entry, actor },
          ignoredPlayerNames: new Set(["ignored"]),
          translationService: service
        });
        assert.equal(review?.flagged, true);
        assert.equal(review.original, entry.text);
      }
    }
    await service.drainShadow();
  }
  assert.equal(requests, 0);
});

test("does not mistake ordinary words, spelled-out words, identifiers or numeric labels for slurs", () => {
  for (const original of [
    "Niger", "Nigeria", "N1g3r", "snigger", "sniggers", "niggardly", "sN1gg3r",
    "s.n.i.g.g.e.r", "s n i g g e r", "(s. n. i. g. g. e. r.)", "n i g g a r d l y",
    "N1gg3r_42", "Player_n1gg4", "n1gg3r123", "én1gg3r", "n1gg4猫",
    "N 1664", "N1994", "version N1.6.6.4", "x: 1964 y: 64 z: 1994",
    "the sign is 19.94", "in GG arena", "a big green area", "mining gear",
    "www.example.org", "1.21.11", "§aGinger", "n. i. g. e. r."
  ]) {
    for (const kind of ["direct-message", "reply", "book-page", "sign"]) {
      assert.equal(shouldFlagText({ original, kind }), false, original);
    }
  }
});

test("checks entire messages and pages without joining separate sources or changing translations", async () => {
  const original = "Hij zei: N .1.G 9.3 R!";
  const translated = "He said something!";
  const service = new TranslationService({
    mode: "active",
    ollama: {
      async analyze() {
        return {
          decision: "translate", source_language: "nl", confidence: 0.95,
          translation: translated, reason_code: "foreign"
        };
      }
    }
  });
  for (const entry of entriesFor(original)) {
    const result = await service.translate(entry);
    assert.equal(result?.flagged, true);
    assert.equal(result.original, original);
    assert.deepEqual(result.translations, [translated]);
    assert.equal(shouldFlagText({ kind: entry.kind, original: "ok", translated: ["safe", original] }), true);
    assert.equal(shouldFlagText({ kind: entry.kind, original: "n 1", translated: ["g . g", "er"] }), false);
  }
  for (const kind of ["book-page", "sign"]) {
    assert.equal(shouldFlagText({ kind, original: "Line 1\nN.1\nG.g 4\nEnd" }), true);
    assert.equal(shouldFlagText({ kind, original: "he's n i g g a" }), true);
    assert.equal(shouldFlagText({ kind, original: "he's n i g g e r" }), true);
    assert.equal(shouldFlagText({ kind, original: "a n.1.g.9.4. Rdy?" }), true);
    assert.equal(shouldFlagText({ kind, original: "N1994 and then n1gg3r" }), true);
  }
});

test("a long book preview includes the original flagged text even after formatting or invisible characters", async () => {
  const service = new TranslationService({
    mode: "active",
    ollama: { analyze: async () => { throw new Error("unavailable"); } }
  });
  for (const [prefix, spelling] of [
    ["Page content. ".repeat(60), "N 1.§ag G.3 r"],
    ["§aA\u200b ".repeat(180), "N 1.§ag G.3 r"],
    ["😀".repeat(200), "n1gg4"]
  ]) {
    const text = prefix + spelling + " followed by more text. ".repeat(18);
    const result = await service.translate({ text, kind: "book-page" });
    assert.equal(result?.original, text);
    const preview = formatTranslation(result, { maxOriginalLength: 80 });
    assert.ok(preview.isWellFormed());
    assert.ok(preview.includes(spelling));
    assert.ok(preview.includes("…"));
    assert.ok(preview.split("`")[1].length <= 80);
  }
});
