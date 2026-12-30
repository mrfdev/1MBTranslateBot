const COMMON_ENGLISH_WORDS = new Set([
  "a",
  "about",
  "all",
  "am",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "because",
  "but",
  "can",
  "come",
  "do",
  "does",
  "dont",
  "english",
  "for",
  "from",
  "get",
  "go",
  "good",
  "got",
  "have",
  "hello",
  "help",
  "here",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "just",
  "like",
  "me",
  "my",
  "no",
  "not",
  "now",
  "of",
  "ok",
  "on",
  "one",
  "or",
  "please",
  "so",
  "smaller",
  "that",
  "the",
  "then",
  "there",
  "this",
  "to",
  "up",
  "we",
  "what",
  "when",
  "where",
  "why",
  "will",
  "with",
  "yes",
  "you",
  "your"
]);

// Players use these words in many languages. Recognize them on English signs
// without treating them as evidence that the surrounding sentence is English.
const SHARED_GAME_WORDS = new Set([
  "book", "claim", "cobble", "diamond", "fish", "iron", "mayor", "myths",
  "plats", "player", "plots", "server", "shop", "sword", "totem", "town", "warp"
]);

const STRONG_SHORT_ENGLISH_WORDS = new Set([
  "bye",
  "hello",
  "help",
  "hey",
  "hi",
  "nope",
  "ok",
  "okay",
  "please",
  "sorry",
  "thanks",
  "welcome",
  "yes"
]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .match(/[a-z]+/g) || [];
}

function singleWord(text) {
  const words = text.match(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu);
  return words?.length === 1 ? words[0] : null;
}

function looksProbablyEnglish(text) {
  const value = String(text || "").trim();
  if (!value) {
    return false;
  }

  // Emoji and curly punctuation do not make an otherwise English message foreign.
  // Non-ASCII letters still indicate that local detection should defer to a provider.
  if ([...value].some((character) => character.codePointAt(0) > 127 && /\p{L}/u.test(character))) {
    return false;
  }

  const tokens = tokenize(value).filter((token) => token.length > 1 || token === "i" || token === "a");
  if (tokens.length === 0) {
    return false;
  }

  if (tokens.length === 1) {
    return STRONG_SHORT_ENGLISH_WORDS.has(tokens[0]);
  }

  const words = tokens.filter((token) => !SHARED_GAME_WORDS.has(token));
  if (tokens.length === 2) {
    return (
      words.every(
        (token) => COMMON_ENGLISH_WORDS.has(token) || STRONG_SHORT_ENGLISH_WORDS.has(token)
      ) && words.some((token) => STRONG_SHORT_ENGLISH_WORDS.has(token))
    );
  }

  const english = words.filter((token) => COMMON_ENGLISH_WORDS.has(token));
  if (english.length === words.length) {
    return true;
  }

  return new Set(english).size >= 3 && english.length >= words.length / 2;
}

module.exports = {
  looksProbablyEnglish,
  singleWord
};
