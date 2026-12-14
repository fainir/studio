/**
 * Shimmer's query scorer (#5773): query vectors and scores against the Model2Vec reference, loading only the
 * tokenizer and the compiled files, scoring with every network API gone, releasing its data, and refusing malformed,
 * incompatible or non-finite data.
 */
import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildQueryData, compilePostings, loadPinnedShimmerModel, writeSafetensors } from '../../scripts/help-search/shimmer-encoder';
import { importsOf } from '../../scripts/check-boundaries.mjs';
import { ShimmerDataError } from '../../src/shared/help-search/shimmer/errors';
import { readSafetensors } from '../../src/shared/help-search/shimmer/safetensors';
import { loadShimmerScorer, type ShimmerScorerData } from '../../src/shared/help-search/shimmer/scorer';
import { expectClose, expectVector, reference, SCORE_TOLERANCE, textOf, tokenizerText } from './helpers/shimmer-reference';

const model = loadPinnedShimmerModel();
const data: ShimmerScorerData = {
  tokenizer: tokenizerText(),
  queryData: buildQueryData(model),
  postings: compilePostings(
    model,
    reference.documents.map((d) => ({ ref: d.name, text: textOf(d) }))
  )
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the query scorer', () => {
  const scorer = loadShimmerScorer(data);

  it('names the revision and sections it was compiled with', () => {
    expect(scorer.revision).toBe(reference.source.revision);
    expect(scorer.sections).toEqual(reference.documents.map((d) => d.name));
  });

  it.each(reference.queries.map((q, i) => [q.name, q, i] as const))('gives the reference vector and scores for %s', (name, q, i) => {
    expectVector(scorer.encodeQuery(textOf(q)), q.vector, name);
    const hits = scorer.search(textOf(q), reference.documents.length);
    const expected = reference.documents.map((d, j) => ({ ref: d.name, score: reference.scores[i][j] })).filter((h) => h.score > 0);
    expect(hits.map((h) => h.ref).sort()).toEqual(expected.map((h) => h.ref).sort());
    for (const hit of hits) expectClose(hit.score, expected.find((h) => h.ref === hit.ref)!.score, SCORE_TOLERANCE, `${name} ${hit.ref}`);
    expect(hits.map((h) => h.score)).toEqual([...hits.map((h) => h.score)].sort((a, b) => b - a));
  });

  it('answers the help question with the WordPress import section first, and returns at most the limit', () => {
    expect(scorer.search('Hey, how do I import my old site from WordPress?')[0].ref).toBe('import-wordpress');
    expect(scorer.search('Hey, how do I import my old site from WordPress?', 1)).toHaveLength(1);
    expect(() => scorer.search('fonts', 0)).toThrow(RangeError);
  });

  it('scores with every network API gone', () => {
    const refuse = () => {
      throw new Error('network access');
    };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) vi.stubGlobal(name, refuse);
    const offline = loadShimmerScorer(data);
    expect(offline.search('publish to netlify')[0].ref).toBe('publish-netlify');
    offline.release();
  });

  it('loads from views into larger buffers', () => {
    const inside = (bytes: Uint8Array) => {
      const buffer = new Uint8Array(bytes.length + 7);
      buffer.set(bytes, 3);
      return buffer.subarray(3, 3 + bytes.length);
    };
    const scorer = loadShimmerScorer({ ...data, queryData: inside(data.queryData), postings: inside(data.postings) });
    expect(scorer.search('menu dropdown')[0].ref).toBe('menus');
  });

  it('scores an empty set of sections', () => {
    const empty = loadShimmerScorer({ ...data, postings: compilePostings(model, []) });
    expect(empty.sections).toEqual([]);
    expect(empty.search('anything at all')).toEqual([]);
  });

  it('releases its own data, independently of other scorers', () => {
    const first = loadShimmerScorer(data);
    const second = loadShimmerScorer(data);
    first.release();
    first.release();
    expect(() => first.search('fonts')).toThrow(/released/);
    expect(() => first.encodeQuery('fonts')).toThrow(/released/);
    expect(second.search('fonts')[0].ref).toBe('fonts');
  });

  it('imports no Node built-in, and neither the encoder nor the model', () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const { specifier } of importsOf(file, readFileSync(file, 'utf8'))) {
        expect(isBuiltin(specifier), `${file} imports ${specifier}`).toBe(false);
        expect(specifier.startsWith('.'), `${file} imports the package ${specifier}`).toBe(true);
        const target = resolve(dirname(file), specifier);
        visit(target.endsWith('.json') ? target : `${target}.ts`);
      }
    };
    visit(join(__dirname, '../../src/shared/help-search/shimmer/scorer.ts'));
    const files = [...seen].map((f) => f.slice(f.indexOf('src/shared/')));
    expect(files.every((f) => f.startsWith('src/shared/'))).toBe(true);
    expect(files.some((f) => /encoder|model\.safetensors/.test(f))).toBe(false);
  });
});

describe('the data the scorer refuses', () => {
  const query = readSafetensors(data.queryData, 'query data');
  const postings = readSafetensors(data.postings, 'postings');
  const f32 = (bytes: Uint8Array) => new Float32Array(bytes.slice().buffer);
  const u32 = (bytes: Uint8Array) => new Uint32Array(bytes.slice().buffer);
  const weights = f32(query.tensors.get('query_weights')!.bytes);
  const offsets = u32(postings.tensors.get('offsets')!.bytes);
  const sectionIds = u32(postings.tensors.get('section_ids')!.bytes);
  const postingWeights = f32(postings.tensors.get('weights')!.bytes);
  const queryFile = (metadata: Record<string, string>, values = weights) =>
    writeSafetensors({ ...query.metadata, ...metadata }, [{ name: 'query_weights', dtype: 'F32', values }]);
  const postingsFile = (
    metadata: Record<string, string>,
    change: { offsets?: Uint32Array; ids?: Uint32Array; weights?: Float32Array } = {}
  ) =>
    writeSafetensors({ ...postings.metadata, ...metadata }, [
      { name: 'offsets', dtype: 'U32', values: change.offsets ?? offsets },
      { name: 'section_ids', dtype: 'U32', values: change.ids ?? sectionIds },
      { name: 'weights', dtype: 'F32', values: change.weights ?? postingWeights }
    ]);
  const changed = <T extends Float32Array | Uint32Array>(array: T, index: number, value: number): T => {
    const copy = array.slice() as T;
    copy[index] = value;
    return copy;
  };
  /** The first token with at least two postings. */
  const shared = offsets.findIndex((start, token) => token < offsets.length - 1 && offsets[token + 1] - start >= 2);
  const header = (bytes: Uint8Array, text: string) => {
    const out = bytes.slice();
    out.set(new TextEncoder().encode(text), 8);
    return out;
  };

  it('accepts the files it was given before they are changed', () => {
    expect(() => loadShimmerScorer({ ...data, queryData: queryFile({}), postings: postingsFile({}) })).not.toThrow();
  });

  it.each([
    ['a tokenizer that is not text', { tokenizer: undefined as unknown as string }],
    ['an empty file', { queryData: new Uint8Array() }],
    ['a truncated file', { postings: data.postings.subarray(0, data.postings.length - 4) }],
    [
      'a header longer than the file',
      {
        queryData: (() => {
          const b = data.queryData.slice();
          new DataView(b.buffer).setBigUint64(0, 10n ** 9n, true);
          return b;
        })()
      }
    ],
    ['a header that is not JSON', { queryData: header(data.queryData, '[not json') }],
    ['another format', { queryData: queryFile({ format: 'siteorigin-shimmer-postings' }) }],
    ['another format version', { postings: postingsFile({ version: '2' }) }],
    ['data from another revision', { postings: postingsFile({ revision: '0'.repeat(40) }) }],
    ['another tokenizer', { tokenizer: `${tokenizerText()}\n` }],
    ['an invalid max_length', { queryData: queryFile({ max_length: '-1' }) }],
    ['a non-finite query weight', { queryData: queryFile({}, changed(weights, 7, Number.NaN)) }],
    ['an infinite query weight', { queryData: queryFile({}, changed(weights, 7, Number.POSITIVE_INFINITY)) }],
    ['a negative query weight', { queryData: queryFile({}, changed(weights, 7, -1)) }],
    ['too few query weights', { queryData: queryFile({}, weights.subarray(1)) }],
    [
      'an unexpected tensor',
      {
        queryData: writeSafetensors(query.metadata, [
          { name: 'query_weights', dtype: 'F32', values: weights },
          { name: 'extra', dtype: 'F32', values: new Float32Array(1) }
        ])
      }
    ],
    ['sections that repeat', { postings: postingsFile({ sections: '["a","a","b","c","d","e","f"]' }) }],
    ['sections that are not JSON', { postings: postingsFile({ sections: 'menus' }) }],
    ['too few offsets', { postings: postingsFile({}, { offsets: offsets.subarray(1) }) }],
    ['decreasing offsets', { postings: postingsFile({}, { offsets: changed(offsets, shared + 1, offsets[shared + 2] + 1) }) }],
    ['a section out of range', { postings: postingsFile({}, { ids: changed(sectionIds, offsets[shared], 99) }) }],
    [
      'sections out of order',
      { postings: postingsFile({}, { ids: changed(sectionIds, offsets[shared] + 1, sectionIds[offsets[shared]]) }) }
    ],
    ['a non-finite posting weight', { postings: postingsFile({}, { weights: changed(postingWeights, 3, Number.NaN) }) }],
    ['a zero posting weight', { postings: postingsFile({}, { weights: changed(postingWeights, 3, 0) }) }]
  ])('refuses %s', (_, change) => {
    expect(() => loadShimmerScorer({ ...data, ...change })).toThrow(ShimmerDataError);
  });
});
