const assert = require("node:assert/strict");
const test = require("node:test");
const { extractSignEntries } = require("../src/extract");
const { formatTranslation } = require("../src/format");
const { OllamaError } = require("../src/ollama-translator");
const { processEntryWithPlayerPolicy } = require("../src/player-policy");
const {
  TranslationService,
  localLeaveUnchangedReason
} = require("../src/translation-service");

function decision(overrides = {}) {
  return {
    decision: "translate",
    source_language: "nl",
    confidence: 0.95,
    translation: "Can you help me with my shop?",
    reason_code: "foreign",
    ...overrides
  };
}

function activeService(ollama, options = {}) {
  return new TranslationService({
    mode: "active",
    ollama,
    targetLanguage: "en",
    minimumConfidence: 0.9,
    maxInputChars: 1_200,
    maxTranslations: 1,
    enableRiskFlag: false,
    ...options
  });
}

test("translates one-word sign labels at the existing confidence threshold", async () => {
  const service = activeService({
    async analyze({ text }) {
      return decision({
        source_language: "da",
        translation: text === "snebolde" ? "snowballs" : "weapons",
        confidence: text === "våben" ? 0.899 : 0.9
      });
    }
  });
  const signs = extractSignEntries({
    embeds: ["snebolde", "Våben", "våben"].map((label, index) => ({
      description: `Placed by \`Builder${index}\` : \`/tppos 1 2 3 world\`\n\`\`\`\n${label}\n\`\`\``
    }))
  });
  const results = await Promise.all(signs.map((entry) => service.translate(entry)));
  assert.deepEqual(results.map((result) => result?.translations ?? null), [
    ["snowballs"], ["weapons"], null
  ]);
});

test("keeps the existing local filters for chat and books, and skips obvious non-candidates on signs", async () => {
  let calls = 0;
  const service = activeService({
    async analyze() {
      calls += 1;
      return decision();
    },
    metricsSnapshot() {
      return {};
    }
  });

  const skippedEverywhere = [
    "hello there",
    "hello",
    "Netherite",
    "/warp shop",
    "https://example.invalid",
    "x: 123 y: 64 z: -42",
    "🎉 123"
  ];
  for (const text of skippedEverywhere) {
    assert.equal(await service.translate({ text, kind: "sign" }), null, text);
  }
  for (const text of ["%player%", "{item}", "<red>", "§a", "<:item:1234>"]) {
    assert.equal(await service.translate({ text, kind: "sign" }), null, text);
  }
  for (const text of [...skippedEverywhere, "FumbleHead", "bank", "snebolde", "våben", "武器"]) {
    for (const kind of ["direct-message", "reply", "action", "book-page"]) {
      assert.equal(await service.translate({ text, kind }), null, `${kind}: ${text}`);
    }
  }
  assert.equal(calls, 0);
});

test("does not prefilter no-space foreign sentences or formatting-heavy mixed text", () => {
  assert.equal(
    localLeaveUnchangedReason("このチェストにダイヤモンドを入れてください。"),
    null
  );
  assert.equal(
    localLeaveUnchangedReason("%player%, ga naar &a/warp shop!"),
    null
  );
  assert.equal(
    localLeaveUnchangedReason("https://example.invalid hola amigos"),
    null
  );
});

test("sends mixed Minecraft questions to the model while skipping obvious English", async () => {
  const service = activeService({
    analyze: async () => decision({
      translation: "Where is the warp for the shop?",
      reason_code: "mixed"
    })
  });
  const result = await service.translate({
    text: "Waar is de warp voor de shop?",
    kind: "direct-message"
  });
  assert.deepEqual(result?.translations, ["Where is the warp for the shop?"]);

  for (const text of [
    "Waar is de shop in spawn?",
    "Kan ik in de shop een diamond kopen?",
    "Wo ist der Warp zum Shop auf dem Server?",
    "Donde esta el warp de la shop del server?",
    "Ik spreek geen English op de server"
  ]) {
    assert.equal(localLeaveUnchangedReason(text), null, text);
  }
  for (const text of [
    "Where is the warp for the shop?",
    "Can I buy a diamond in the shop?",
    "The shop is closed for repairs",
    "I will doxx you"
  ]) {
    assert.equal(localLeaveUnchangedReason(text), "english", text);
  }
});

test("accepts Dutch and other foreign translations only at or above the threshold", async () => {
  const accepted = activeService({
    analyze: async () => decision({ confidence: 0.9 }),
    metricsSnapshot: () => ({})
  });
  const acceptedResult = await accepted.translate({
    text: "Kun je mij helpen met mijn winkel",
    kind: "direct-message"
  });
  assert.deepEqual(acceptedResult.translations, ["Can you help me with my shop?"]);
  assert.equal(acceptedResult.provider, "local-ai");

  const rejected = activeService({
    analyze: async () => decision({ confidence: 0.899 }),
    metricsSnapshot: () => ({})
  });
  assert.equal(
    await rejected.translate({
      text: "Kun je mij helpen met mijn winkel",
      kind: "direct-message"
    }),
    null
  );

  const contradictoryEnglish = activeService({
    analyze: async () =>
      decision({
        source_language: "en",
        confidence: 0.99,
        translation: "Invented English rewrite"
      }),
    metricsSnapshot: () => ({})
  });
  assert.equal(
    await contradictoryEnglish.translate({
      text: "Quartz bazaar restocking shortly",
      kind: "direct-message"
    }),
    null
  );

  const mixed = activeService({
    analyze: async () =>
      decision({
        source_language: "nl",
        confidence: 0.96,
        translation: "I will come later, okay",
        reason_code: "mixed"
      }),
    metricsSnapshot: () => ({})
  });
  assert.deepEqual(
    (
      await mixed.translate({
        text: "ik kom later, okay",
        kind: "direct-message"
      })
    ).translations,
    ["I will come later, okay"]
  );
});

test("leaves input unchanged on uncertain decisions and every Ollama failure", async () => {
  const uncertain = activeService({
    analyze: async () =>
      decision({
        decision: "uncertain",
        source_language: "und",
        confidence: 0.6,
        translation: null,
        reason_code: "uncertain"
      }),
    metricsSnapshot: () => ({})
  });
  assert.equal(
    await uncertain.translate({ text: "to może być coś", kind: "sign" }),
    null
  );

  let legacyCalls = 0;
  const unavailable = activeService(
    {
      analyze: async () => {
        throw new OllamaError("service-unavailable");
      },
      metricsSnapshot: () => ({})
    },
    {
      legacy: {
        detect: async () => {
          legacyCalls += 1;
        }
      }
    }
  );
  assert.equal(
    await unavailable.translate({
      text: "een duidelijke Nederlandse boodschap",
      kind: "direct-message"
    }),
    null
  );
  assert.equal(legacyCalls, 0, "active mode must never fall back to the legacy provider");
});

test("off mode preserves the explicit local legacy path", async () => {
  let detected = 0;
  let translated = 0;
  const service = new TranslationService({
    mode: "off",
    legacy: {
      async detect() {
        detected += 1;
        return { language: "nl", confidence: 0.99 };
      },
      async translate() {
        translated += 1;
        return ["Can you help me?"];
      }
    },
    targetLanguage: "en",
    minimumDetectionConfidence: 0.5,
    enableRiskFlag: false
  });

  const result = await service.translate({
    text: "Kun je mij alsjeblieft helpen",
    kind: "direct-message"
  });
  assert.deepEqual(result.translations, ["Can you help me?"]);
  assert.equal(result.provider, "local-dictionary");
  assert.equal(detected, 1);
  assert.equal(translated, 1);
});

test("shadow mode returns legacy output without waiting for or applying Ollama", async () => {
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  let ollamaCalls = 0;
  let shadowSignal;
  let trackedShadow;
  const service = new TranslationService({
    mode: "shadow",
    ollama: {
      async analyze(_entry, _context, options) {
        ollamaCalls += 1;
        shadowSignal = options.signal;
        await blocked;
        return decision({ translation: "Different model output" });
      },
      metricsSnapshot: () => ({})
    },
    legacy: {
      detect: async () => ({ language: "nl", confidence: 0.99 }),
      translate: async () => ["Visible legacy output"]
    },
    targetLanguage: "en",
    minimumConfidence: 0.9,
    minimumDetectionConfidence: 0.5,
    enableRiskFlag: false
  });

  const controller = new AbortController();
  const visible = await service.translate(
    {
      text: "Dit is een lange Nederlandse boodschap",
      kind: "direct-message"
    },
    [],
    {
      signal: controller.signal,
      trackBackgroundTask(task) {
        trackedShadow = task;
      }
    }
  );
  assert.deepEqual(visible.translations, ["Visible legacy output"]);
  assert.equal(visible.provider, "local-dictionary");
  assert.equal(ollamaCalls, 1);
  assert.equal(shadowSignal, controller.signal);
  assert.ok(trackedShadow instanceof Promise);
  release();
  await service.drainShadow();
  assert.equal(service.metricsSnapshot().shadow_completed, 1);
});

test("does not count an event-cancelled shadow request as a provider failure", async () => {
  const controller = new AbortController();
  const service = new TranslationService({
    mode: "shadow",
    ollama: {
      async analyze(_entry, _context, options) {
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener(
            "abort",
            () => reject(options.signal.reason),
            { once: true }
          );
        });
      },
      metricsSnapshot: () => ({})
    },
    legacy: {
      detect: async () => ({ language: "nl", confidence: 0.99 }),
      translate: async () => ["Visible legacy output"]
    },
    targetLanguage: "en",
    minimumConfidence: 0.9,
    minimumDetectionConfidence: 0.5,
    enableRiskFlag: false
  });

  await service.translate(
    { text: "Dit is een lange Nederlandse boodschap", kind: "direct-message" },
    [],
    { signal: controller.signal }
  );
  controller.abort(new Error("message-time-budget"));
  await service.drainShadow();
  const metrics = service.metricsSnapshot();
  assert.equal(metrics.failures, 0);
  assert.equal(metrics.shadow_failures, 0);
  assert.equal(metrics.shadow_completed, 0);
});

test("flags explicit threats in skipped originals and accepted translations only when enabled", async () => {
  const ollama = {
    analyze: async () => decision({ translation: "I will hurt you" })
  };
  const service = activeService(ollama, { enableRiskFlag: true });
  const threat = { text: "I will doxx you", kind: "direct-message" };
  const review = await service.translate(threat);
  assert.equal(review?.flagged, true);
  assert.deepEqual(review.translations, []);

  const foreign = { text: "Ik ga je pijn doen", kind: "direct-message" };
  const translated = await service.translate(foreign);
  assert.equal(translated.flagged, true);
  assert.deepEqual(translated.translations, ["I will hurt you"]);

  const disabled = activeService(ollama, { enableRiskFlag: false });
  assert.equal(await disabled.translate(threat), null);
  assert.equal((await disabled.translate(foreign)).flagged, false);
  assert.equal(await service.translate({ text: "I will find you at the shop" }), null);
});

test("checks each dictionary alternative independently for explicit threats", async () => {
  const service = new TranslationService({
    mode: "off",
    maxTranslations: 2,
    legacy: {
      detect: async () => ({ language: "nl", confidence: 0.99 }),
      translate: async (text) => text === "Ik zal je pijn doen"
        ? ["I might hurt you", "I will hurt you"]
        : ["I will", "hurt you"]
    }
  });
  assert.equal((await service.translate({ text: "Ik zal" })).flagged, false);
  assert.equal((await service.translate({ text: "Ik zal je pijn doen" })).flagged, true);
});

test("keeps a review flag for the original threat if the local translator is unavailable", async () => {
  const unavailable = async () => {
    throw new Error("unavailable");
  };
  for (const mode of ["active", "off", "shadow"]) {
    const service = new TranslationService({
      mode,
      ollama: { analyze: unavailable },
      legacy: { detect: unavailable }
    });
    const result = await service.translate({ text: "Mañana I will doxx you", kind: "sign" });
    assert.equal(result?.flagged, true, mode);
    assert.deepEqual(result.translations, []);
    await service.drainShadow();
  }
});

test("keeps deterministic risk flags independent from translation availability", async () => {
  const service = activeService(
    {
      analyze: async () => {
        throw new OllamaError("timeout");
      },
      metricsSnapshot: () => ({})
    },
    { enableRiskFlag: true }
  );

  const result = await service.translate({
    text: "this server is fucking broken",
    kind: "sign"
  });
  assert.equal(result.flagged, true);
  assert.deepEqual(result.translations, []);
});

test("flags standalone English profanity and slurs on signs locally, even for ignored placers", async () => {
  let requests = 0;
  const service = activeService({
    async analyze() {
      requests += 1;
      throw new OllamaError("timeout");
    }
  }, { enableRiskFlag: true });

  for (const actor of ["Builder", "Ignored"]) {
    for (const text of [
      "FUCK!", "NiGGeR", "nigga", "§cFAGGOT", "  \n&4niggers!\n",
      "§a§lFUCK", "nig\u200bga", "ＦＵＣＫ", "n§aigga", "F§dU§aC§bK", "KYS"
    ]) {
      const result = await processEntryWithPlayerPolicy({
        entry: { kind: "sign", actor, text },
        ignoredPlayerNames: new Set(["ignored"]),
        translationService: service
      });
      assert.equal(result?.flagged, true);
      assert.deepEqual(result.translations, []);
      assert.match(formatTranslation(result), /:triangular_flag_on_post:.*flagged for staff review/su);
    }
  }
  assert.equal(requests, 0);
});

test("reviews racial slurs in chat, replies, books and signs without changing action or other sign rules", async () => {
  const ollama = {
    analyze: async () => decision({
      decision: "uncertain", source_language: "und", translation: null, reason_code: "uncertain"
    })
  };
  const service = activeService(ollama, { enableRiskFlag: true });
  for (const text of ["snigger", "sniggers", "niggardly", "bank", "Dine", "FumbleHead"]) {
    assert.equal(await service.translate({ text, kind: "sign" }), null);
  }
  for (const kind of ["direct-message", "reply", "sign", "book-page"]) {
    assert.equal((await service.translate({ text: "nigga", kind }))?.flagged, true);
    assert.equal((await service.translate({ text: "fuck", kind }))?.flagged, true);
  }
  assert.equal(await service.translate({ text: "nigga", kind: "action" }), null);
  assert.equal(await service.translate({ text: "faggot", kind: "direct-message" }), null);
  const disabled = activeService(ollama, { enableRiskFlag: false });
  assert.equal(await disabled.translate({ text: "nigga", kind: "sign" }), null);
});

test("reviews an accepted sign translation without exposing a rejected translation", async () => {
  const sign = { kind: "sign", text: "Beleidigung" };
  for (const confidence of [0.899, 0.9]) {
    const service = activeService({
      analyze: async () => decision({ source_language: "de", translation: "nigga", confidence })
    }, { enableRiskFlag: true });
    const result = await service.translate(sign);
    if (confidence < 0.9) {
      assert.equal(result, null);
    } else {
      assert.equal(result?.flagged, true);
    }
  }
});
