const ENGLISH_FLAG_PATTERNS = [
  /\b(?:kys|kill\s+yourself|suicide|rape|rapist)\b/i,
  /\b(?:nazi|hitler|heil\s+hitler)\b/i,
  /\b(?:fuck|fucking|shit|shitter|bitch|cunt|asshole|dickhead)\b/i
];

const SIGN_FLAG_PATTERNS = [
  ...ENGLISH_FLAG_PATTERNS,
  /(?<![\p{L}\p{M}\p{N}_])faggots?(?![\p{L}\p{M}\p{N}_])/iu
];

const SLUR_REVIEW_KINDS = new Set(["direct-message", "reply", "book-page", "sign"]);

// Allow separators and digit substitutions only at the expected positions.
// Keep Unicode word boundaries so names and longer words stay intact.
const RACIAL_SLUR = /(?<![\p{L}\p{M}\p{N}_])n[\s.]*[i1][\s.]*[g69][\s.]*[g69][\s.]*(?:[e3][\s.]*r|[a4])(?:[\s.]*[s5])?(?![\p{L}\p{M}\p{N}_])/giu;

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

function normalizeForReview(value) {
  // Match the visible text without changing the original displayed to staff.
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/§[0-9A-FK-ORX]|&(?:#[0-9A-F]{6}|[0-9A-FK-OR])|\p{Cf}/giu, "");
}

function followsSeparateS(text, start) {
  // Look back only across this gap, even on a page of repeated near matches.
  let index = start - 1;
  while (index >= 0 && /[\s.]/u.test(text[index])) {
    index--;
  }
  return (
    (text[index] === "s" || text[index] === "S") &&
    (index === 0 || !/[\p{L}\p{M}\p{N}_'’]/u.test(text[index - 1]))
  );
}

function findRacialSlur(value) {
  const text = normalizeForReview(value);
  for (const match of text.matchAll(RACIAL_SLUR)) {
    const word = match[0];
    // An N followed by a number or version can be a map label or identifier.
    if (/^n\s*\d+(?:\.\d+)*$/iu.test(word)) {
      continue;
    }
    // Spelling out "snigger" or "niggardly" introduces false word boundaries.
    if (/r(?:[\s.]*[s5])?$/iu.test(word) && followsSeparateS(text, match.index)) {
      continue;
    }
    if (
      /[a4]$/iu.test(word) &&
      /^[\s.]+r[\s.]*d(?:[\s.]*l[\s.]*y|[\s.]*s)?(?![\p{L}\p{M}\p{N}_])/iu.test(
        text.slice(match.index + word.length)
      )
    ) {
      continue;
    }
    return match;
  }
  return null;
}

function isStandaloneRacialSlur(value, kind) {
  const match = SLUR_REVIEW_KINDS.has(kind) && findRacialSlur(value);
  if (!match) {
    return false;
  }
  // Leave surrounding text available for ordinary translation.
  const before = match.input.slice(0, match.index);
  const after = match.input.slice(match.index + match[0].length);
  return !/[\p{L}\p{M}\p{N}_]/u.test(before + after);
}

// Only needed when a flagged original is too long to show in full. Find the
// matching prefix in the original, since color codes can shift its offsets.
function reviewMatchEnd(original) {
  const match = findRacialSlur(original);
  if (!match) {
    return 0;
  }
  const end = match.index + match[0].length;
  if (match.input === original) {
    return end;
  }
  const prefix = match.input.slice(0, end);
  let low = 0;
  let high = original.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (normalizeForReview(original.slice(0, mid)).startsWith(prefix)) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

function containsEnglishSignAbuse(value) {
  const text = normalizeForReview(value);
  return SIGN_FLAG_PATTERNS.some((pattern) => pattern.test(text));
}

function shouldFlagText(input) {
  const texts = [input.original].concat(input.translated || []);
  return (
    shouldFlagCriticalRisk(input) ||
    matchesAnyText(DEFAULT_FLAG_PATTERNS, input) ||
    (SLUR_REVIEW_KINDS.has(input.kind) && texts.some(findRacialSlur)) ||
    (input.kind === "sign" && texts.some(containsEnglishSignAbuse)) ||
    shouldFlagExtraTerms(input)
  );
}

module.exports = {
  containsEnglishSignAbuse,
  isStandaloneRacialSlur,
  normalizeForReview,
  reviewMatchEnd,
  shouldFlagCriticalRisk,
  shouldFlagExtraTerms,
  shouldFlagReviewCandidate,
  shouldFlagText
};
