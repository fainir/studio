/**
 * Shimmer's build-side section encoder (#5773). It reads the pinned model (resources/help-search/shimmer/), encodes
 * Help sections as Model2Vec's `SparseStaticModel.encode_document` does, and compiles the two files the query scorer
 * loads (src/shared/help-search/shimmer/scorer.ts): a query weight per token, and the sections' postings grouped by
 * token. Only this side reads the model's codes; the app never does.
 *
 * The arithmetic follows model2vec-rs 0.6.1 (src/sparse.rs) step for step in float32, with token IDs in ascending
 * order and each code row in stored order, so the results match the reference fixtures to a few float32 units.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShimmerDataError } from '../../src/shared/help-search/shimmer/errors';
import {
  readSafetensors,
  tensorOf,
  float32Values,
  uint32Values,
  type SafetensorsTensor
} from '../../src/shared/help-search/shimmer/safetensors';
import {
  counted,
  SHIMMER_FORMAT_VERSION,
  SHIMMER_MAX_LENGTH,
  SHIMMER_POSTINGS_FORMAT,
  SHIMMER_QUERY_FORMAT,
  type ShimmerVector
} from '../../src/shared/help-search/shimmer/scorer';
import { readShimmerTokenizer, type ShimmerTokenizer } from '../../src/shared/help-search/shimmer/tokenizer';

/** The pinned model's folder. */
export const SHIMMER_ASSETS = join(dirname(fileURLToPath(import.meta.url)), '../../resources/help-search/shimmer');
/** The files of the pinned model the encoder reads, all listed with their size and hash in source.json. */
export const SHIMMER_FILES = ['config.json', 'model.safetensors', 'tokenizer.json'] as const;
/** The power a document's pooled codes are raised to: model2vec's `_POOL_EXPONENT`, which config.json does not hold. */
export const POOL_EXPONENT = 0.7;

export interface ShimmerSource {
  repo: string;
  revision: string;
  files: Record<string, { bytes: number; sha256: string }>;
}

export interface ShimmerModel {
  revision: string;
  tokenizer: ShimmerTokenizer;
  /** The text of `tokenizer.json`, which the app ships as it is. */
  tokenizerText: string;
  tokenizerSha256: string;
  /** SHA-256 over the three files' own, so data from another configuration differs even at the same revision. */
  modelSha256: string;
  maxLength: number | null;
  k1: number;
  normCoefficient: number;
  lengthExponent: number;
  /** The codes, a square CSR matrix with a row per token. */
  indptr: Uint32Array;
  indices: Uint32Array;
  data: Float32Array;
  /** Each token's own code value. */
  diagonal: Float32Array;
}

/** The model read from its pinned files, with the repository they came from. */
interface PinnedShimmerModel extends ShimmerModel {
  repo: string;
}

/** A section to compile: a unique reference and its text. */
export interface ShimmerSection {
  ref: string;
  text: string;
}

/**
 * Read the pinned model from `dir`, after checking every file against source.json's sizes and SHA-256 hashes, so a
 * build never encodes with assets other than the reviewed ones. A file that is missing or differs is named with its
 * path and how to put it back.
 */
export function loadPinnedShimmerModel(dir = SHIMMER_ASSETS): PinnedShimmerModel {
  const source = readSource(dir);
  const files = Object.fromEntries(
    SHIMMER_FILES.map((name) => {
      const bytes = readPinned(dir, name);
      const expected = source.files[name];
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (!expected || bytes.length !== expected.bytes || sha256 !== expected.sha256) {
        throw new ShimmerDataError(
          `${join(dir, name)} does not match source.json: it is ${bytes.length} bytes with SHA-256 ${sha256}, but source.json ` +
            `${expected ? `names ${expected.bytes} bytes with SHA-256 ${expected.sha256}` : 'does not list it'}. ${RESTORE}`
        );
      }
      return [name, bytes];
    })
  ) as Record<(typeof SHIMMER_FILES)[number], Buffer>;
  const model = readShimmerModel({
    revision: source.revision,
    tokenizer: files['tokenizer.json'].toString('utf8'),
    model: files['model.safetensors'],
    config: files['config.json'].toString('utf8')
  });
  return { ...model, repo: source.repo };
}

/** What to do about a pinned file that is missing or changed. */
const RESTORE =
  'Restore resources/help-search/shimmer/ from Git, or run `node scripts/help-search/shimmer-assets.mjs --download`, ' +
  'then check it with `--check` (docs/help-search-shimmer.md).';

function readPinned(dir: string, name: string): Buffer {
  try {
    return readFileSync(join(dir, name));
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new ShimmerDataError(`${join(dir, name)} ${missing ? 'is missing' : `can't be read (${(error as Error).message})`}. ${RESTORE}`);
  }
}

function readSource(dir: string): ShimmerSource {
  const source = parseJson(readPinned(dir, 'source.json').toString('utf8')) as Partial<ShimmerSource> | null | undefined;
  if (
    !source ||
    typeof source.repo !== 'string' ||
    !/^[0-9a-f]{40}$/.test(String(source.revision)) ||
    typeof source.files !== 'object' ||
    !source.files
  )
    throw new ShimmerDataError(`${join(dir, 'source.json')} does not name the model's repository, revision and files. ${RESTORE}`);
  return source as ShimmerSource;
}

/** Read and check a Shimmer model from its files' contents. */
export function readShimmerModel(files: { revision: string; tokenizer: string; model: Uint8Array; config: string }): ShimmerModel {
  const tokenizer = readShimmerTokenizer(files.tokenizer);
  const config = readConfig(files.config);
  const st = readSafetensors(files.model, 'model.safetensors');
  const rows = tokenizer.vocabSize;
  const shape = st.metadata['embeddings.shape'];
  if (JSON.stringify(parseJson(shape ?? '')) !== JSON.stringify([rows, rows])) {
    throw new ShimmerDataError(`model.safetensors: embeddings.shape is ${shape}, not a square matrix of ${rows} tokens`);
  }
  const indptr = int64Offsets(tensorOf(st, 'embeddings.indptr', ['I64', 'I32'], 1, 'model.safetensors'));
  const indices = uint32Values(tensorOf(st, 'embeddings.indices', ['I32', 'U32'], 1, 'model.safetensors'), 'model.safetensors');
  const data = float32Values(tensorOf(st, 'embeddings.data', ['F32'], 1, 'model.safetensors'));
  if (indptr.length !== rows + 1) throw new ShimmerDataError(`model.safetensors: indptr has ${indptr.length} entries for ${rows} rows`);
  if (indptr[0] !== 0 || indptr[rows] !== indices.length || indices.length !== data.length) {
    throw new ShimmerDataError('model.safetensors: indptr must start at 0 and end at the number of codes');
  }
  const diagonal = new Float32Array(rows);
  for (let row = 0; row < rows; row++) {
    if (indptr[row + 1] < indptr[row]) throw new ShimmerDataError('model.safetensors: indptr must not decrease');
    for (let k = indptr[row]; k < indptr[row + 1]; k++) {
      if (indices[k] >= rows) throw new ShimmerDataError(`model.safetensors: column ${indices[k]} is outside the ${rows} tokens`);
      if (!(Number.isFinite(data[k]) && data[k] >= 0))
        throw new ShimmerDataError('model.safetensors: codes must be finite and non-negative');
      if (indices[k] === row) diagonal[row] += data[k];
    }
  }
  return {
    revision: files.revision,
    tokenizer,
    tokenizerText: files.tokenizer,
    tokenizerSha256: sha256(files.tokenizer),
    modelSha256: sha256([files.config, files.model, files.tokenizer].map(sha256).join('\n')),
    ...config,
    indptr,
    indices,
    data,
    diagonal
  };
}

function readConfig(text: string): Pick<ShimmerModel, 'maxLength' | 'k1' | 'normCoefficient' | 'lengthExponent'> {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch (error) {
    throw new ShimmerDataError(`config.json is not JSON: ${(error as Error).message}`);
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) throw new ShimmerDataError('config.json is not an object');
  return readConfigFields(config as Record<string, unknown>);
}

function readConfigFields(config: Record<string, unknown>): Pick<ShimmerModel, 'maxLength' | 'k1' | 'normCoefficient' | 'lengthExponent'> {
  const number = (key: string) => {
    const value = config[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
      throw new ShimmerDataError(`config.json: ${key} must be a finite number`);
    }
    return value;
  };
  const k1 = number('k1');
  if (!(k1 > 0)) throw new ShimmerDataError('config.json: k1 must be positive');
  if (config.embedding_dtype !== 'float32') throw new ShimmerDataError('config.json: the codes must be float32');
  if ('pool_exponent' in config) throw new ShimmerDataError('config.json: a pool_exponent is not supported');
  const maxLength = config.max_length ?? null;
  if (
    maxLength !== null &&
    (typeof maxLength !== 'number' || !Number.isInteger(maxLength) || maxLength < 1 || maxLength > SHIMMER_MAX_LENGTH)
  ) {
    throw new ShimmerDataError(`config.json: max_length must be an integer from 1 to ${SHIMMER_MAX_LENGTH}, or null`);
  }
  return { maxLength, k1, normCoefficient: number('norm_coefficient'), lengthExponent: number('length_exponent') };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function int64Offsets(tensor: SafetensorsTensor): Uint32Array {
  if (tensor.dtype === 'I32') return uint32Values(tensor, 'model.safetensors');
  const view = new DataView(tensor.bytes.buffer, tensor.bytes.byteOffset, tensor.bytes.byteLength);
  const out = new Uint32Array(tensor.bytes.byteLength / 8);
  for (let i = 0; i < out.length; i++) {
    const value = view.getBigInt64(i * 8, true);
    if (value < 0n || value > 0xffffffffn) throw new ShimmerDataError('model.safetensors: indptr has a value out of range');
    out[i] = Number(value);
  }
  return out;
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

const f32 = Math.fround;

/** A section's vector, as Model2Vec's `encode_document` gives it. */
export function encodeDocument(model: ShimmerModel, text: string): ShimmerVector {
  const k1 = f32(model.k1);
  const saturation = f32(k1 + 1);
  const negLengthExponent = -f32(model.lengthExponent);
  const pool = f32(POOL_EXPONENT);
  const sums = new Map<number, number>();
  let length = 0;
  for (const [id, count] of counted(model.tokenizer.tokenize(text, model.maxLength))) {
    // The count as float32, as model2vec-rs converts it: above 2^24 occurrences that rounds.
    const n = f32(count);
    length = f32(length + f32(n * model.diagonal[id]));
    for (let k = model.indptr[id]; k < model.indptr[id + 1]; k++) {
      const column = model.indices[k];
      sums.set(column, f32((sums.get(column) ?? 0) + f32(n * model.data[k])));
    }
  }
  const lengthNorm = f32(Math.pow(Math.max(length, 1), negLengthExponent));
  const ids: number[] = [];
  const values: number[] = [];
  for (const column of [...sums.keys()].sort((a, b) => a - b)) {
    const sum = sums.get(column)!;
    if (!(sum > 0)) continue;
    const weight = f32(f32(Math.pow(sum, pool)) * lengthNorm);
    if (!(weight > 0)) continue;
    const value = f32(saturation / f32(1 + f32(k1 / weight)));
    if (value > 0) {
      ids.push(column);
      values.push(value);
    }
  }
  return { ids, values };
}

/** Each token's query weight: its own code value to the power `norm_coefficient`, or 0 when that value is 0. */
export function queryWeights(model: ShimmerModel): Float32Array {
  const exponent = f32(model.normCoefficient);
  return model.diagonal.map((own) => (own > 0 ? f32(Math.pow(own, exponent)) : 0));
}

/** The scorer's query data: the query weights, with the revision, tokenizer hash and `max_length` they belong to. */
export function buildQueryData(model: ShimmerModel): Uint8Array {
  const weights = queryWeights(model);
  const token = weights.findIndex((w) => !Number.isFinite(w));
  if (token >= 0) {
    throw new ShimmerDataError(`norm_coefficient ${model.normCoefficient} overflows the query weight of token ${token} in float32`);
  }
  return writeSafetensors(
    { ...header(model, SHIMMER_QUERY_FORMAT), max_length: model.maxLength === null ? 'none' : String(model.maxLength) },
    [{ name: 'query_weights', dtype: 'F32', values: weights }]
  );
}

/**
 * The sections' postings: for every token, the sections whose vector has it, in section order, with that weight.
 * References must be distinct and non-empty; a section whose text has no known token has no postings. `metadata` is
 * written into the file's header beside its own, for what the sections were compiled from.
 */
export function compilePostings(
  model: ShimmerModel,
  sections: readonly ShimmerSection[],
  metadata: Record<string, string> = {}
): Uint8Array {
  const refs = sections.map((s) => s.ref);
  if (refs.some((ref) => typeof ref !== 'string' || ref === '') || new Set(refs).size !== refs.length) {
    throw new ShimmerDataError('section references must be distinct and non-empty');
  }
  const byToken: { section: number; weight: number }[][] = Array.from({ length: model.tokenizer.vocabSize }, () => []);
  sections.forEach((section, index) => {
    const { ids, values } = encodeDocument(model, section.text);
    ids.forEach((id, i) => byToken[id].push({ section: index, weight: values[i] }));
  });
  const offsets = new Uint32Array(byToken.length + 1);
  byToken.forEach((list, token) => (offsets[token + 1] = offsets[token] + list.length));
  const sectionIds = new Uint32Array(offsets[byToken.length]);
  const weights = new Float32Array(offsets[byToken.length]);
  byToken.forEach((list, token) =>
    list.forEach(({ section, weight }, i) => {
      sectionIds[offsets[token] + i] = section;
      weights[offsets[token] + i] = weight;
    })
  );
  return writeSafetensors({ ...metadata, ...header(model, SHIMMER_POSTINGS_FORMAT), sections: JSON.stringify(refs) }, [
    { name: 'offsets', dtype: 'U32', values: offsets },
    { name: 'section_ids', dtype: 'U32', values: sectionIds },
    { name: 'weights', dtype: 'F32', values: weights }
  ]);
}

function header(model: ShimmerModel, format: string): Record<string, string> {
  return {
    format,
    version: SHIMMER_FORMAT_VERSION,
    revision: model.revision,
    tokenizer_sha256: model.tokenizerSha256,
    model_sha256: model.modelSha256
  };
}

/**
 * A safetensors file of one-dimensional tensors in the given order, the header padded with spaces to a multiple of
 * eight bytes as the format recommends. Values are written little-endian.
 */
export function writeSafetensors(
  metadata: Record<string, string>,
  tensors: { name: string; dtype: 'F32' | 'U32'; values: Float32Array | Uint32Array }[]
): Uint8Array {
  // A null prototype, so no tensor name (`__proto__`) is taken for something else.
  const entries: Record<string, unknown> = Object.assign(Object.create(null), { __metadata__: metadata });
  let offset = 0;
  for (const t of tensors) {
    if (t.name in entries) throw new ShimmerDataError(`a tensor cannot be named ${JSON.stringify(t.name)} twice or after the metadata`);
    entries[t.name] = { dtype: t.dtype, shape: [t.values.length], data_offsets: [offset, offset + t.values.length * 4] };
    offset += t.values.length * 4;
  }
  let json = JSON.stringify(entries);
  json += ' '.repeat((8 - ((8 + Buffer.byteLength(json)) % 8)) % 8);
  const headerBytes = new TextEncoder().encode(json);
  const out = new Uint8Array(8 + headerBytes.length + offset);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, BigInt(headerBytes.length), true);
  out.set(headerBytes, 8);
  let at = 8 + headerBytes.length;
  for (const t of tensors) {
    for (const value of t.values) {
      if (t.dtype === 'F32') view.setFloat32(at, value, true);
      else view.setUint32(at, value, true);
      at += 4;
    }
  }
  return out;
}
