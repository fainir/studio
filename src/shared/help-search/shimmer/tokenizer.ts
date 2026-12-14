/**
 * Shimmer's WordPiece tokenizer in plain TypeScript (#5773): the BERT pipeline its `tokenizer.json` names, read and
 * checked against the pinned configuration, and the token IDs Model2Vec pools, so the query scorer and the build
 * encoder tokenize alike on every desktop target without a native runtime.
 *
 * It reproduces Hugging Face's `BertNormalizer` (clean text, space around CJK ideographs, NFD with nonspacing marks
 * dropped, then each code point lowercased alone), `BertPreTokenizer` (split on white space, every punctuation mark a
 * word of its own) and greedy longest-match WordPiece, with model2vec-rs 0.6.1's cuts on top: the text is first cut to
 * `maxLength × medianTokenLength` code points, the IDs to the first `maxLength`, and the unknown token is dropped.
 *
 * Which characters the normalizer removes or turns into a space, which marks it strips, and which characters the
 * pre-tokenizer treats as punctuation come from the reference's own tables (unicode-classes.json, exported by
 * scripts/help-search/shimmer-reference.py), since its Rust crates know an older Unicode than the JavaScript engine: a
 * mark or punctuation sign assigned since would otherwise split or drop a word the reference keeps whole. Decomposition and lowercasing are the engine's.
 * docs/help-search-shimmer.md has the tested scope.
 */
import classes from './unicode-classes.json';
import { ShimmerDataError } from './errors';

/** The `tokenizer.json` pipeline this module reproduces, field for field. Anything else is refused. */
const PINNED_NORMALIZER = { type: 'BertNormalizer', clean_text: true, handle_chinese_chars: true, strip_accents: null, lowercase: true };
const PINNED_PRE_TOKENIZER = { type: 'BertPreTokenizer' };
const PINNED_UNK = { content: '[UNK]', single_word: false, lstrip: false, rstrip: false, normalized: false, special: true };
const CONTINUATION = '##';

export interface ShimmerTokenizer {
  /** Number of token IDs: the vocabulary, whose IDs run from 0 without a gap. */
  readonly vocabSize: number;
  /** The ID of `[UNK]`, which Model2Vec leaves out of what it pools. */
  readonly unkId: number;
  /** The median length of the vocabulary's tokens in code points (`##` included), rounded down, as Model2Vec has it. */
  readonly medianTokenLength: number;
  /** WordPiece IDs of a text, unknown words included and nothing cut, as `tokenizers` encodes without special tokens. */
  encodeRaw(text: string): number[];
  /**
   * The IDs Model2Vec pools for a text: with a `maxLength`, the text cut to `maxLength × medianTokenLength` code points
   * and its IDs to the first `maxLength`; then every unknown ID dropped.
   */
  tokenize(text: string, maxLength: number | null): number[];
  /** Whether a token starts a word, rather than carrying on the one before it (`##`). */
  startsWord(id: number): boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function sameFields(actual: unknown, expected: Record<string, unknown>): boolean {
  if (!isRecord(actual)) return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length && keys.every((key) => Object.is(actual[key], expected[key]));
}

/**
 * Read a `tokenizer.json` (its text or parsed value) and check it is the pinned pipeline: the exact normalizer and
 * pre-tokenizer, a WordPiece model with `[UNK]` and `##`, a gap-free vocabulary, no post-processor, and no added token
 * outside the vocabulary. Throws a {@link ShimmerDataError} naming the first thing that differs.
 */
export function readShimmerTokenizer(source: string | unknown): ShimmerTokenizer {
  let json: unknown = source;
  if (typeof source === 'string') {
    try {
      json = JSON.parse(source);
    } catch (error) {
      throw new ShimmerDataError(`tokenizer.json is not JSON: ${(error as Error).message}`);
    }
  }
  if (!isRecord(json)) throw new ShimmerDataError('tokenizer.json is not an object');
  if (!sameFields(json.normalizer, PINNED_NORMALIZER)) {
    throw new ShimmerDataError(`tokenizer.json has an unsupported normalizer: ${JSON.stringify(json.normalizer)}`);
  }
  if (!sameFields(json.pre_tokenizer, PINNED_PRE_TOKENIZER)) {
    throw new ShimmerDataError(`tokenizer.json has an unsupported pre-tokenizer: ${JSON.stringify(json.pre_tokenizer)}`);
  }
  if (json.post_processor !== null && json.post_processor !== undefined) {
    throw new ShimmerDataError('tokenizer.json has a post-processor, which Shimmer does not use');
  }
  const model = json.model;
  if (!isRecord(model) || model.type !== 'WordPiece') throw new ShimmerDataError('tokenizer.json is not a WordPiece model');
  if (model.continuing_subword_prefix !== CONTINUATION) {
    throw new ShimmerDataError(`tokenizer.json continues words with ${JSON.stringify(model.continuing_subword_prefix)}, not "##"`);
  }
  const maxWordChars = model.max_input_chars_per_word;
  if (typeof maxWordChars !== 'number' || !Number.isInteger(maxWordChars) || maxWordChars < 1) {
    throw new ShimmerDataError('tokenizer.json has no valid max_input_chars_per_word');
  }
  if (!isRecord(model.vocab)) throw new ShimmerDataError('tokenizer.json has no vocabulary');

  const entries = Object.entries(model.vocab);
  const byToken = new Map<string, number>();
  const seen = new Uint8Array(entries.length);
  for (const [token, id] of entries) {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= entries.length || seen[id]) {
      throw new ShimmerDataError(`tokenizer.json vocabulary IDs must run from 0 without a gap or repeat (${JSON.stringify(token)}: ${id})`);
    }
    if (token === '') throw new ShimmerDataError('tokenizer.json vocabulary has an empty token');
    seen[id] = 1;
    byToken.set(token, id);
  }
  if (model.unk_token !== PINNED_UNK.content || !byToken.has(PINNED_UNK.content)) {
    throw new ShimmerDataError(
      `tokenizer.json names ${JSON.stringify(model.unk_token)} as its unknown token, not "[UNK]" in its vocabulary`
    );
  }
  const unkId = byToken.get(PINNED_UNK.content)!;
  const continues = new Uint8Array(entries.length);
  for (const [token, id] of byToken) if (token.startsWith(CONTINUATION) && token !== CONTINUATION) continues[id] = 1;
  // Added tokens are matched in the raw text before normalization. Only `[UNK]` may be one, exactly as published:
  // case-sensitive anywhere in the text, so a literal "[UNK]" in a query is one unknown token, as in the reference.
  const added = json.added_tokens;
  if (!Array.isArray(added) || added.length !== 1 || !sameFields(added[0], { id: unkId, ...PINNED_UNK })) {
    throw new ShimmerDataError(`tokenizer.json adds tokens this tokenizer cannot match: ${JSON.stringify(added)}`);
  }

  const lengths = entries.map(([token]) => codePointLength(token)).sort((a, b) => a - b);
  const mid = lengths.length >> 1;
  const medianTokenLength = lengths.length % 2 === 1 ? lengths[mid] : Math.floor((lengths[mid - 1] + lengths[mid]) / 2);
  const longestToken = lengths[lengths.length - 1];

  const wordIds = (word: string, out: number[]) => {
    const chars = Array.from(word);
    if (chars.length > maxWordChars) {
      out.push(unkId);
      return;
    }
    const mark = out.length;
    let start = 0;
    while (start < chars.length) {
      let found = -1;
      // No piece longer than the vocabulary's longest token can match, so longer candidates are never tried.
      let end = Math.min(chars.length, start + longestToken);
      for (; end > start; end--) {
        const piece = (start > 0 ? CONTINUATION : '') + chars.slice(start, end).join('');
        const id = byToken.get(piece);
        if (id !== undefined) {
          found = id;
          break;
        }
      }
      if (found < 0) {
        out.length = mark;
        out.push(unkId);
        return;
      }
      out.push(found);
      start = end;
    }
  };

  const encodeRaw = (text: string): number[] => {
    const out: number[] = [];
    const parts = text.split(PINNED_UNK.content);
    parts.forEach((part, i) => {
      if (i > 0) out.push(unkId);
      for (const word of preTokenize(normalize(part))) wordIds(word, out);
    });
    return out;
  };

  return {
    vocabSize: entries.length,
    unkId,
    medianTokenLength,
    encodeRaw,
    tokenize(text, maxLength) {
      if (maxLength !== null && (!Number.isInteger(maxLength) || maxLength < 0)) {
        throw new RangeError(`maxLength must be a non-negative integer or null, not ${maxLength}`);
      }
      let ids = encodeRaw(maxLength === null ? text : firstCodePoints(text, maxLength * medianTokenLength));
      if (maxLength !== null && ids.length > maxLength) ids = ids.slice(0, maxLength);
      return ids.filter((id) => id !== unkId);
    },
    startsWord: (id) => continues[id] === 0
  };
}

function codePointLength(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/** The first `count` code points of a text, as Rust's `char_indices().nth(count)` cuts it. */
function firstCodePoints(text: string, count: number): string {
  if (text.length <= count) return text;
  let seen = 0;
  let at = 0;
  for (const ch of text) {
    if (seen === count) return text.slice(0, at);
    seen++;
    at += ch.length;
  }
  return text;
}

/** Sorted inclusive `[start, end, start, end, …]` code point ranges of one class, as a membership test. */
function rangeSet(flat: readonly number[], name: string): (cp: number) => boolean {
  if (flat.length % 2 !== 0 || flat.some((v, i) => !Number.isInteger(v) || v < 0 || v > 0x10ffff || (i > 0 && v < flat[i - 1]))) {
    throw new ShimmerDataError(`unicode-classes.json ${name} is not a sorted list of code point ranges`);
  }
  return (cp) => {
    let lo = 0;
    let hi = flat.length / 2 - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cp < flat[mid * 2]) hi = mid - 1;
      else if (cp > flat[mid * 2 + 1]) lo = mid + 1;
      else return true;
    }
    return false;
  };
}

/** What the reference's clean text drops: controls, format and private-use characters, NUL and U+FFFD. */
const isRemoved = rangeSet(classes.removed, 'removed');
/** What it turns into a space: white space, tab, line feed and carriage return. */
const isSpace = rangeSet(classes.space, 'space');
/** What its accent stripping drops after NFD: the nonspacing marks of the reference's Unicode tables. */
const isMark = rangeSet(classes.marks, 'marks');
/**
 * Code points whose decomposition is only marks NFD reorders (a nonzero combining class) and accent stripping drops,
 * which can be dropped before NFD.
 */
const isSortedMark = rangeSet(classes.sortedMarks, 'sortedMarks');
/** What the pre-tokenizer isolates: ASCII punctuation and symbols, and the reference's Unicode punctuation. */
const isPunctuation = rangeSet(classes.punctuation, 'punctuation');

/** CJK ideograph blocks `BertNormalizer` pads with spaces (Hugging Face `tokenizers`, `is_chinese_char`). */
function isChineseChar(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b920 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

/**
 * `BertNormalizer` with clean text, CJK padding, accent stripping and lowercasing, in that order, as the reference
 * applies them: NFD runs over the whole staged text, so marks are reordered exactly as there. A lone UTF-16 surrogate,
 * which a Rust string cannot hold, is dropped as the U+FFFD it would become.
 */
function normalize(text: string): string {
  let staged = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    // A sorted mark goes before NFD rather than after: the marks left keep their order, and NFD has no long run of
    // marks to sort, which costs quadratic time.
    if ((cp >= 0xd800 && cp <= 0xdfff) || isRemoved(cp) || isSortedMark(cp)) continue;
    if (isSpace(cp)) staged += ' ';
    // CJK padding comes before NFD, which maps a compatibility ideograph to its unified one inside the spaces.
    else if (isChineseChar(cp)) staged += ` ${ch} `;
    else staged += ch;
  }
  let out = '';
  for (const ch of staged.normalize('NFD')) {
    if (isMark(ch.codePointAt(0)!)) continue;
    // Each code point alone, as Rust's `char::to_lowercase`: a whole-string lowercase would apply the final-sigma rule.
    out += ch.toLowerCase();
  }
  return out;
}

/** `BertPreTokenizer` on normalized text, where every space character is already a plain space. */
function preTokenize(text: string): string[] {
  const words: string[] = [];
  let word = '';
  for (const ch of text) {
    if (ch === ' ') {
      if (word) words.push(word);
      word = '';
    } else if (isPunctuation(ch.codePointAt(0)!)) {
      if (word) words.push(word);
      words.push(ch);
      word = '';
    } else {
      word += ch;
    }
  }
  if (word) words.push(word);
  return words;
}
