/**
 * Shimmer's query scorer (#5773): the runtime half of semantic Help search. It holds only what scoring needs, the
 * tokenizer, a query weight per token and postings compiled at build time (scripts/help-search/shimmer-encoder.ts),
 * never the model's codes, and imports no Node built-in, so a plain JavaScript worker loads it on every desktop target
 * with no native runtime, download or network.
 *
 * Shimmer moves related-term expansion into indexing: a section's vector already spreads weight onto the neighbours
 * of its tokens, and a query is just its own tokens, each the square root of its count times that token's query
 * weight. A score is the dot product of the two, exactly Model2Vec's `encode_query(q) @ encode_document(d).T`.
 */
import { ShimmerDataError } from './errors';
import { float32Values, readSafetensors, tensorOf, uint32Values, type SafetensorsFile } from './safetensors';
import { sha256Hex } from '../../sha256';
import { readShimmerTokenizer, type ShimmerTokenizer } from './tokenizer';

/** The `format` metadata of the two runtime files, and the version both are written in. */
export const SHIMMER_QUERY_FORMAT = 'siteorigin-shimmer-query';
export const SHIMMER_POSTINGS_FORMAT = 'siteorigin-shimmer-postings';
export const SHIMMER_FORMAT_VERSION = '1';
/** The largest `max_length` the query data can hold. */
export const SHIMMER_MAX_LENGTH = 999_999_999;

export interface ShimmerScorerData {
  /** The text of the pinned `tokenizer.json`. */
  tokenizer: string;
  /** The query weights, as compiled by `buildQueryData`. */
  queryData: Uint8Array;
  /** The sections' postings, as compiled by `compilePostings`. */
  postings: Uint8Array;
}

/** A sparse vector over the vocabulary: ascending token IDs and their values. */
export interface ShimmerVector {
  ids: number[];
  values: number[];
}

export interface ShimmerHit {
  /** The section reference the postings were compiled with. */
  ref: string;
  score: number;
  /**
   * How much of what was asked the section holds, as shares of the query's own weights: `coverage` counts each token
   * it has at all, so a word no section knows lowers every hit's, and `strength` each by its weight there (the score
   * over the same total). `support` is how far it rests on more than one word: what the query's second word counts for
   * in its coverage, as a share of its first, and 0 when one word is all it has. None depends on the other sections,
   * so a floor on them means the same in any corpus, nor does `support` on how long the query is.
   */
  coverage: number;
  strength: number;
  support: number;
}

export interface ShimmerScorer {
  /** The Shimmer revision both data files were compiled from. */
  readonly revision: string;
  /** The digest of the model's files (configuration, codes and tokenizer) both data files were compiled from. */
  readonly modelSha256: string;
  /** The section references, in the order they were compiled. Throws once released. */
  readonly sections: readonly string[];
  /** A query's vector, as Model2Vec's `encode_query` gives it. */
  encodeQuery(text: string): ShimmerVector;
  /** The sections that share a token with the query, best first (equal scores in section order), at most `limit`. */
  search(text: string, limit?: number): ShimmerHit[];
  /** Drop the tokenizer, tables and section references. Later calls throw; releasing again does nothing. */
  release(): void;
}

interface Loaded {
  tokenizer: ShimmerTokenizer;
  maxLength: number | null;
  queryWeights: Float32Array;
  offsets: Uint32Array;
  sectionIds: Uint32Array;
  weights: Float32Array;
  sections: readonly string[];
}

/**
 * Load the scorer from its three pieces of data. Everything is checked before it is used: each file's format and
 * version, that both were compiled from the same Shimmer revision, the same model files and this exact tokenizer, every
 * shape, that weights are finite and non-negative, and that the postings are in range and ordered. Anything else
 * throws a {@link ShimmerDataError}.
 */
export function loadShimmerScorer(data: ShimmerScorerData): ShimmerScorer {
  if (typeof data?.tokenizer !== 'string') throw new ShimmerDataError('the tokenizer must be the text of tokenizer.json');
  const tokenizer = readShimmerTokenizer(data.tokenizer);
  const tokenizerSha256 = sha256Hex(data.tokenizer);
  const query = readSafetensors(data.queryData, 'query data');
  const postings = readSafetensors(data.postings, 'postings');
  const revision = checkHeader(query, 'query data', SHIMMER_QUERY_FORMAT, tokenizerSha256);
  if (checkHeader(postings, 'postings', SHIMMER_POSTINGS_FORMAT, tokenizerSha256) !== revision) {
    throw new ShimmerDataError(`postings were compiled from Shimmer ${postings.metadata.revision}, the query data from ${revision}`);
  }
  const modelSha256 = query.metadata.model_sha256;
  if (!modelSha256 || postings.metadata.model_sha256 !== modelSha256)
    throw new ShimmerDataError('postings and query data were compiled from different model files');
  onlyTensors(query, 'query data', ['query_weights']);
  onlyTensors(postings, 'postings', ['offsets', 'section_ids', 'weights']);

  const maxLength = readMaxLength(query.metadata.max_length);
  const queryWeights = float32Values(tensorOf(query, 'query_weights', ['F32'], 1, 'query data'));
  if (queryWeights.length !== tokenizer.vocabSize) {
    throw new ShimmerDataError(`query data has ${queryWeights.length} weights for ${tokenizer.vocabSize} tokens`);
  }
  if (!queryWeights.every((w) => Number.isFinite(w) && w >= 0))
    throw new ShimmerDataError('query data has a negative or non-finite weight');

  const sections = readSections(postings.metadata.sections);
  const offsets = uint32Values(tensorOf(postings, 'offsets', ['U32'], 1, 'postings'), 'postings');
  const sectionIds = uint32Values(tensorOf(postings, 'section_ids', ['U32'], 1, 'postings'), 'postings');
  const weights = float32Values(tensorOf(postings, 'weights', ['F32'], 1, 'postings'));
  if (offsets.length !== tokenizer.vocabSize + 1) {
    throw new ShimmerDataError(`postings have ${offsets.length} offsets for ${tokenizer.vocabSize} tokens`);
  }
  if (sectionIds.length !== weights.length) throw new ShimmerDataError('postings have a different number of sections and weights');
  if (offsets[0] !== 0 || offsets[offsets.length - 1] !== sectionIds.length) {
    throw new ShimmerDataError('postings offsets must start at 0 and end at the number of postings');
  }
  for (let token = 0; token < tokenizer.vocabSize; token++) {
    const start = offsets[token];
    const end = offsets[token + 1];
    if (end < start) throw new ShimmerDataError('postings offsets must not decrease');
    for (let k = start; k < end; k++) {
      if (sectionIds[k] >= sections.length) throw new ShimmerDataError(`postings of token ${token} name a section out of range`);
      if (k > start && sectionIds[k] <= sectionIds[k - 1]) {
        throw new ShimmerDataError(`postings of token ${token} must name sections in increasing order`);
      }
      if (!(Number.isFinite(weights[k]) && weights[k] > 0))
        throw new ShimmerDataError(`postings of token ${token} have a weight that is not positive and finite`);
    }
  }

  let loaded: Loaded | null = { tokenizer, maxLength, queryWeights, offsets, sectionIds, weights, sections };
  const use = (): Loaded => {
    if (!loaded) throw new Error('This Shimmer scorer was released');
    return loaded;
  };
  const encode = (tokens: readonly number[]): ShimmerVector => {
    const { queryWeights } = use();
    const ids: number[] = [];
    const values: number[] = [];
    for (const [id, count] of counted(tokens)) {
      // float32 throughout, as model2vec-rs computes it.
      const value = Math.fround(Math.fround(Math.sqrt(Math.fround(count))) * queryWeights[id]);
      if (value > 0) {
        ids.push(id);
        values.push(value);
      }
    }
    return { ids, values };
  };
  const tokenize = (text: string): number[] => {
    const { tokenizer, maxLength } = use();
    return tokenizer.tokenize(text, maxLength);
  };

  return {
    revision,
    modelSha256,
    get sections() {
      return use().sections;
    },
    encodeQuery: (text) => encode(tokenize(text)),
    search(text, limit = 10) {
      if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a positive integer, not ${limit}`);
      const { tokenizer, offsets, sectionIds, weights, sections } = use();
      const tokens = tokenize(text);
      const { ids, values } = encode(tokens);
      const scores = new Float64Array(sections.length);
      const covered = new Float64Array(sections.length);
      const total = values.reduce((sum, value) => sum + value, 0);
      for (let i = 0; i < ids.length; i++) {
        for (let k = offsets[ids[i]]; k < offsets[ids[i] + 1]; k++) {
          scores[sectionIds[k]] += values[i] * weights[k];
          covered[sectionIds[k]] += values[i];
        }
      }
      // What each section has of one word at a time, its pieces together, keeping the two that count most.
      const first = new Float64Array(sections.length);
      const second = new Float64Array(sections.length);
      const valueOf = new Map(ids.map((id, i) => [id, values[i]]));
      for (const word of wordsOf(tokens, tokenizer)) {
        const here = new Map<number, number>();
        for (const id of word) {
          const value = valueOf.get(id);
          if (value === undefined) continue;
          for (let k = offsets[id]; k < offsets[id + 1]; k++) here.set(sectionIds[k], (here.get(sectionIds[k]) ?? 0) + value);
        }
        for (const [s, value] of here) {
          second[s] = Math.max(second[s], Math.min(first[s], value));
          first[s] = Math.max(first[s], value);
        }
      }
      const hits: number[] = [];
      for (let s = 0; s < scores.length; s++) if (scores[s] > 0) hits.push(s);
      hits.sort((a, b) => scores[b] - scores[a] || a - b);
      return hits.slice(0, limit).map((s) => ({
        ref: sections[s],
        score: scores[s],
        coverage: covered[s] / total,
        strength: scores[s] / total,
        support: second[s] / first[s]
      }));
    },
    release() {
      loaded = null;
    }
  };
}

/** The query's words, each as its pieces. A piece already in an earlier word is left out, so a word repeated is one. */
function wordsOf(tokens: readonly number[], tokenizer: ShimmerTokenizer): number[][] {
  const seen = new Set<number>();
  const words: number[][] = [];
  for (const id of tokens) {
    if (!words.length || tokenizer.startsWord(id)) words.push([]);
    if (!seen.has(id)) words[words.length - 1].push(id);
    seen.add(id);
  }
  return words;
}

/** Distinct token IDs in ascending order, each with how often it occurs. */
export function counted(ids: readonly number[]): [number, number][] {
  const sorted = [...ids].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const id of sorted) {
    const last = out[out.length - 1];
    if (last && last[0] === id) last[1]++;
    else out.push([id, 1]);
  }
  return out;
}

function checkHeader(file: SafetensorsFile, name: string, format: string, tokenizerSha256: string): string {
  const { metadata } = file;
  if (metadata.format !== format) throw new ShimmerDataError(`${name}: is ${JSON.stringify(metadata.format)}, not ${format}`);
  if (metadata.version !== SHIMMER_FORMAT_VERSION) {
    throw new ShimmerDataError(`${name}: is version ${JSON.stringify(metadata.version)}, not ${SHIMMER_FORMAT_VERSION}`);
  }
  if (metadata.tokenizer_sha256 !== tokenizerSha256) throw new ShimmerDataError(`${name}: was compiled for another tokenizer`);
  if (!metadata.revision) throw new ShimmerDataError(`${name}: names no Shimmer revision`);
  return metadata.revision;
}

function onlyTensors(file: SafetensorsFile, name: string, expected: string[]): void {
  const extra = [...file.tensors.keys()].filter((key) => !expected.includes(key));
  if (extra.length) throw new ShimmerDataError(`${name}: has unexpected tensors ${extra.join(', ')}`);
}

function readMaxLength(value: string | undefined): number | null {
  if (value === 'none') return null;
  if (value && /^[1-9]\d{0,8}$/.test(value)) return Number(value);
  throw new ShimmerDataError(`query data: has an invalid max_length ${JSON.stringify(value)}`);
}

function readSections(value: string | undefined): readonly string[] {
  let sections: unknown;
  try {
    sections = JSON.parse(value ?? '');
  } catch {
    throw new ShimmerDataError('postings: sections metadata is not JSON');
  }
  if (!Array.isArray(sections) || sections.some((s) => typeof s !== 'string' || s === '') || new Set(sections).size !== sections.length) {
    throw new ShimmerDataError('postings: sections must be distinct, non-empty references');
  }
  return Object.freeze(sections as string[]);
}
