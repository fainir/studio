/**
 * Shimmer's build-side section encoder (#5773): the pinned assets it reads, the document vectors it gives against the
 * Model2Vec reference, and the model files it refuses.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildQueryData,
  compilePostings,
  encodeDocument,
  loadPinnedShimmerModel,
  readShimmerModel,
  SHIMMER_FILES,
  writeSafetensors
} from '../../scripts/help-search/shimmer-encoder';
import { ShimmerDataError } from '../../src/shared/help-search/shimmer/errors';
import { readSafetensors } from '../../src/shared/help-search/shimmer/safetensors';
import classes from '../../src/shared/help-search/shimmer/unicode-classes.json';
import { ASSETS, expectVector, reference, textOf, tokenizerText } from './helpers/shimmer-reference';

const source = JSON.parse(readFileSync(join(ASSETS, 'source.json'), 'utf8'));
const model = loadPinnedShimmerModel();

describe('the pinned Shimmer assets', () => {
  it('are the reviewed revision, byte for byte', () => {
    expect(source.revision).toMatch(/^[0-9a-f]{40}$/);
    for (const name of SHIMMER_FILES) {
      const bytes = readFileSync(join(ASSETS, name));
      expect(bytes.length, name).toBe(source.files[name].bytes);
      expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(source.files[name].sha256);
    }
  });

  it('carry their licence and attribution, and the derived data names the same revision', () => {
    const notice = readFileSync(join(ASSETS, 'NOTICE'), 'utf8');
    expect(notice).toContain(source.revision);
    expect(notice).toContain('MIT License');
    expect(notice).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
    expect(reference.source.revision).toBe(source.revision);
    expect(classes.source.revision).toBe(source.revision);
  });

  it('are read with the configuration the reference used', () => {
    expect(model.revision).toBe(source.revision);
    expect(model.maxLength).toBe(reference.maxLength);
    expect([model.k1, model.normCoefficient, model.lengthExponent]).toEqual([0.2, 2, 0.4]);
    expect(model.data).toHaveLength(76292);
  });
});

describe('the section encoder', () => {
  it.each(reference.documents.map((d) => [d.name, d] as const))('gives the reference vector for %s', (name, d) => {
    expectVector(encodeDocument(model, textOf(d)), d.vector, name);
  });

  it('compiles query data and postings of the recorded sizes', () => {
    const queryData = buildQueryData(model);
    const weights = readSafetensors(queryData, 'query data').tensors.get('query_weights')!;
    // 30,000 float32 weights; the header is a few hundred bytes.
    expect(weights.bytes.byteLength).toBe(120_000);
    expect(queryData.byteLength).toBeLessThan(120_512);
    const postings = readSafetensors(compilePostings(model, []), 'postings');
    // 30,001 uint32 offsets, then 8 bytes per posting.
    expect(postings.tensors.get('offsets')!.bytes.byteLength).toBe(120_004);
    expect(postings.tensors.get('weights')!.bytes.byteLength).toBe(0);
  });

  it('refuses sections without distinct references', () => {
    expect(() =>
      compilePostings(model, [
        { ref: 'a', text: 'x' },
        { ref: 'a', text: 'y' }
      ])
    ).toThrow(ShimmerDataError);
    expect(() => compilePostings(model, [{ ref: '', text: 'x' }])).toThrow(ShimmerDataError);
  });
});

describe('the model files the encoder refuses', () => {
  const files = {
    revision: source.revision,
    tokenizer: tokenizerText(),
    model: new Uint8Array(readFileSync(join(ASSETS, 'model.safetensors'))),
    config: readFileSync(join(ASSETS, 'config.json'), 'utf8')
  };
  const config = JSON.parse(files.config);
  /** The model file with float32 code `index` replaced. */
  const withCode = (index: number, value: number) => {
    const bytes = files.model.slice();
    const data = readSafetensors(bytes, 'model').tensors.get('embeddings.data')!;
    new DataView(data.bytes.buffer, data.bytes.byteOffset).setFloat32(index * 4, value, true);
    return bytes;
  };

  it('reads the pinned files', () => {
    expect(readShimmerModel(files).diagonal).toHaveLength(30000);
  });

  it.each([
    ['a non-finite code', { model: withCode(5, Number.NaN) }, /codes must be finite/],
    ['an infinite code', { model: withCode(5, Number.POSITIVE_INFINITY) }, /codes must be finite/],
    ['a negative code', { model: withCode(5, -1) }, /non-negative/],
    ['a truncated file', { model: files.model.subarray(0, files.model.length - 4) }, /outside the file/],
    ['a k1 of zero', { config: JSON.stringify({ ...config, k1: 0 }) }, /k1 must be positive/],
    ['a k1 beyond float32', { config: JSON.stringify({ ...config, k1: 1e39 }) }, /k1 must be a finite number/],
    ['a missing norm coefficient', { config: JSON.stringify({ ...config, norm_coefficient: undefined }) }, /norm_coefficient/],
    ['float16 codes', { config: JSON.stringify({ ...config, embedding_dtype: 'float16' }) }, /float32/],
    ['a max_length the query data cannot hold', { config: JSON.stringify({ ...config, max_length: 1e9 }) }, /max_length/],
    ['config that is not JSON', { config: '{' }, /not JSON/],
    ['config that is not an object', { config: 'null' }, /not an object/],
    [
      'a vocabulary larger than the codes',
      { tokenizer: tokenizerText().replace('"[UNK]":0,', '"[UNK]":0,"zzzextra":30000,') },
      /embeddings.shape/
    ]
  ])('refuses %s', (_, change, message) => {
    expect(() => readShimmerModel({ ...files, ...change })).toThrow(ShimmerDataError);
    expect(() => readShimmerModel({ ...files, ...change })).toThrow(message);
  });

  it('refuses query weights that overflow float32', () => {
    const model = readShimmerModel({ ...files, config: JSON.stringify({ ...config, norm_coefficient: -100 }) });
    expect(() => buildQueryData(model)).toThrow(/overflows the query weight/);
  });

  it('writes no tensor name twice or in place of the metadata', () => {
    const values = new Float32Array([1]);
    expect(() => writeSafetensors({}, [{ name: '__metadata__', dtype: 'F32', values }])).toThrow(ShimmerDataError);
    expect(() =>
      writeSafetensors({}, [
        { name: 'a', dtype: 'F32', values },
        { name: 'a', dtype: 'F32', values }
      ])
    ).toThrow(ShimmerDataError);
    const proto = readSafetensors(writeSafetensors({}, [{ name: '__proto__', dtype: 'F32', values }]), 'proto');
    expect([...proto.tensors.keys()]).toEqual(['__proto__']);
  });

  it('refuses assets that differ from source.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shimmer-assets-'));
    try {
      for (const name of [...SHIMMER_FILES, 'source.json']) copyFileSync(join(ASSETS, name), join(dir, name));
      // The same number of bytes, so the hash and not the size is what differs.
      writeFileSync(join(dir, 'config.json'), files.config.replace('"k1": 0.2', '"k1": 0.3'));
      expect(() => loadPinnedShimmerModel(dir)).toThrow(/config.json does not match source.json/);
      rmSync(join(dir, 'config.json'));
      expect(() => loadPinnedShimmerModel(dir)).toThrow(ShimmerDataError);
      expect(() => loadPinnedShimmerModel(dir)).toThrow(/config.json is missing\. Restore resources\/help-search\/shimmer\/ from Git/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
