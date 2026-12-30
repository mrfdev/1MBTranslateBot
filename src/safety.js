const ENGLISH_FLAG_PATTERNS = [
  /\b(?:kys|kill\s+yourself|suicide|rape|rapist)\b/i,
  /\b(?:nazi|hitler|heil\s+hitler)\b/i,
  /\b(?:fuck|fucking|shit|shitter|bitch|cunt|asshole|dickhead)\b/i
];

const SIGN_FLAG_PATTERNS = [
  ...ENGLISH_FLAG_PATTERNS,
  /(?<![\p{L}\p{M}\p{N}_])(?:nigg(?:er|a)s?|faggots?)(?![\p{L}\p{M}\p{N}_])/iu
];

const DEFAULT_FLAG_PATTERNS = [
  ...ENGLISH_FLAG_PATTERNS,
  /(?<![\p{L}\p{N}_])(?:kurwa|pierdol\p{L}*|jebac|jeba[cć]|chuj|suka|blyat|блять|сука|хуй)(?![\p{L}\p{N}_])/iu,
  /\b(?:kanker|tering|kut|lul|hoer)\b/i
];

const CRITICAL_RISK_PATTERNS = [
  /(?:^|[.!?]\s*)(?:go\s+|you\s+should\s+)?(?:kys|kill\s+yourself)(?:[.!?]|$)/i,
  /\bi(?:['’]m| am|['’]ll| will)\s+(?:going\s+to\s+)?(?:kill|hurt|doxx)\s+you\b/i
];

const CONTEXTUAL_REVIEW_PATTERNS = [
  /\b(?:i(?:'m| am|'ll| will)?\s+(?:going\s+to\s+)?find\s+you|watch\s+your\s+back|(?:kill|hurt|doxx)\s+you|you(?:'re| are)\s+dead)\b/i
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isUnicodeWord(character) {
  return /[\p{L}\p{N}_]/u.test(character || "");
}

function buildExtraPatterns(terms) {
  return terms.map((term) => {
    const characters = [...term];
    const prefix = isUnicodeWord(characters[0]) ? "(?<![\\p{L}\\p{N}_])" : "";
    const suffix = isUnicodeWord(characters.at(-1)) ? "(?![\\p{L}\\p{N}_])" : "";
    return new RegExp(`${prefix}${escapeRegex(term)}${suffix}`, "iu");
  });
}

function matchesAnyText(patterns, { original, translated }) {
  const texts = [original || ""].concat(translated || []);
  return patterns.some((pattern) => texts.some((text) => pattern.test(text)));
}

function shouldFlagExtraTerms(input) {
  return matchesAnyText(buildExtraPatterns(input.extraTerms || []), input);
}

function shouldFlagCriticalRisk(input) {
  return matchesAnyText(CRITICAL_RISK_PATTERNS, input);
}

function shouldFlagReviewCandidate(input) {
  return shouldFlagText(input) || matchesAnyText(CONTEXTUAL_REVIEW_PATTERNS, input);
}

function normalizeSignForReview(value) {
  // Match the visible text without changing the original displayed to staff.
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/§[0-9A-FK-ORX]|&(?:#[0-9A-F]{6}|[0-9A-FK-OR])|\p{Cf}/giu, "");
}

function containsEnglishSignAbuse(value) {
  const text = normalizeSignForReview(value);
  return SIGN_FLAG_PATTERNS.some((pattern) => pattern.test(text));
}

function shouldFlagText(input) {
  return (
    shouldFlagCriticalRisk(input) ||
    matchesAnyText(DEFAULT_FLAG_PATTERNS, input) ||
    (input.kind === "sign" &&
      [input.original].concat(input.translated || []).some(containsEnglishSignAbuse)) ||
    shouldFlagExtraTerms(input)
  );
}

module.exports = {
  containsEnglishSignAbuse,
  normalizeSignForReview,
  shouldFlagCriticalRisk,
  shouldFlagExtraTerms,
  shouldFlagReviewCandidate,
  shouldFlagText
};
