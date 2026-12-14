/**
 * Shimmer's WordPiece tokenizer (#5773) against the Model2Vec reference: the IDs model2vec-rs pools and the raw IDs
 * Hugging Face `tokenizers` gives, for every fixture case, and the pinned-configuration check on `tokenizer.json`.
 */
import { describe, expect, it } from 'vitest';
import { ShimmerDataError } from '../../src/shared/help-search/shimmer/errors';
import { readShimmerTokenizer } from '../../src/shared/help-search/shimmer/tokenizer';
import { reference, textOf, tokenizerText } from './helpers/shimmer-reference';

const tokenizer = readShimmerTokenizer(tokenizerText());

describe('the Shimmer tokenizer', () => {
  it('reads the pinned vocabulary as the reference does', () => {
    expect(tokenizer.vocabSize).toBe(30000);
    expect(tokenizer.unkId).toBe(reference.unkId);
    expect(tokenizer.medianTokenLength).toBe(reference.medianTokenLength);
  });

  it.each(reference.tokens.map((c) => [c.name, c] as const))('gives the reference IDs for %s', (_, c) => {
    expect(tokenizer.tokenize(textOf(c), reference.maxLength)).toEqual(c.ids);
    if (c.rawIds) expect(tokenizer.encodeRaw(textOf(c))).toEqual(c.rawIds);
  });

  it('cuts by code points, then by IDs, before dropping unknown tokens', () => {
    // 12,288 code points (2,048 × 6) of rockets leave no room for the words after them, though the text is 24,576 UTF-16 units.
    expect(tokenizer.tokenize('🚀'.repeat(12283) + ' post page', 2048)).toEqual(tokenizer.tokenize('post', null));
    // Literal [UNK] tokens take IDs before they are dropped.
    expect(tokenizer.tokenize('[UNK] '.repeat(2047) + 'a b', 2048)).toEqual(tokenizer.tokenize('a', null));
    expect(tokenizer.tokenize('page '.repeat(10), 3)).toHaveLength(3);
    expect(tokenizer.tokenize('page '.repeat(10), null)).toHaveLength(10);
    expect(() => tokenizer.tokenize('page', -1)).toThrow(RangeError);
  });

  it('tells a token that starts a word from one that carries it on', () => {
    const ids = tokenizer.tokenize('webfont fonts', null);
    const starts = ids.filter((id) => tokenizer.startsWord(id));
    expect(ids.length).toBeGreaterThan(2);
    expect(starts).toHaveLength(2);
    expect(tokenizer.startsWord(ids[0])).toBe(true);
    expect(tokenizer.startsWord(ids[1])).toBe(false);
  });

  it('lowercases each code point alone and drops a lone surrogate', () => {
    // Final sigma: a whole-string lowercase would give ς, the reference lowercases Σ alone to σ.
    expect(tokenizer.encodeRaw('ΟΔΟΣ')).toEqual(tokenizer.encodeRaw('οδοσ'));
    expect(tokenizer.encodeRaw('wo\ud800rd')).toEqual(tokenizer.encodeRaw('word'));
  });
});

describe('the pinned tokenizer configuration', () => {
  const pinned = JSON.parse(tokenizerText());
  const variant = (change: (json: typeof pinned) => void) => {
    const json = structuredClone(pinned);
    change(json);
    return JSON.stringify(json);
  };

  it.each([
    ['text that is not JSON', '{"normalizer":'],
    ['another normalizer', variant((j) => (j.normalizer.lowercase = false))],
    ['accents kept', variant((j) => (j.normalizer.strip_accents = false))],
    ['another pre-tokenizer', variant((j) => (j.pre_tokenizer = { type: 'Whitespace' }))],
    ['a post-processor', variant((j) => (j.post_processor = { type: 'BertProcessing' }))],
    ['a BPE model', variant((j) => (j.model.type = 'BPE'))],
    ['another continuation prefix', variant((j) => (j.model.continuing_subword_prefix = '@@'))],
    ['another word limit', variant((j) => (j.model.max_input_chars_per_word = 0))],
    ['another unknown token', variant((j) => (j.model.unk_token = '<unk>'))],
    ['a gap in the vocabulary', variant((j) => (j.model.vocab.hello = 40000))],
    ['a repeated ID', variant((j) => (j.model.vocab.hello = 0))],
    ['another added token', variant((j) => j.added_tokens.push({ ...j.added_tokens[0], id: 1, content: '[CLS]' }))],
    ['a normalized added token', variant((j) => (j.added_tokens[0].normalized = true))]
  ])('refuses %s', (_, text) => {
    expect(() => readShimmerTokenizer(text)).toThrow(ShimmerDataError);
  });
});
