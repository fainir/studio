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
// @ts-expect-error A plain script, without types.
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

  it('finds a section through related terms alone', () => {
    // "webfont" is not in the fonts section; its tokens reach it only through the section's expanded vector.
    const fonts = reference.documents.find((d) => d.name === 'fonts')!;
    const ids = new Set(scorer.encodeQuery('webfont').ids);
    expect(model.tokenizer.tokenize(textOf(fonts), null).some((id) => ids.has(id))).toBe(false);
    expect(scorer.search('webfont')[0].ref).toBe('fonts');
  });

  it('says how much of the query each section has, whatever other sections there are', () => {
    const text = 'import zebra';
    const { values } = scorer.encodeQuery(text);
    const total = values.reduce((a, b) => a + b, 0);
    const [weight] = scorer.encodeQuery('import').values;
    expect(values.length).toBeGreaterThan(1);
    const [hit] = scorer.search(text);
    expect(hit.ref).toBe('import-wordpress');
    // `zebra` is in no section, and still counts against one that only has `import`.
    expect(hit.coverage).toBeCloseTo(weight / total);
    expect(hit.strength).toBeCloseTo(hit.score / total);
    expect(scorer.search('import')[0].coverage).toBe(1);
    const both = scorer.encodeQuery('import wordpress').values.reduce((a, b) => a + b, 0);
    const more = scorer.encodeQuery('import wordpress zebra').values.reduce((a, b) => a + b, 0);
    expect(scorer.search('import wordpress zebra')[0].coverage).toBeCloseTo(both / more, 6);

    const document = reference.documents.find((d) => d.name === 'import-wordpress')!;
    const alone = loadShimmerScorer({ ...data, postings: compilePostings(model, [{ ref: document.name, text: textOf(document) }]) });
    expect(alone.search(text)).toEqual([hit]);
  });

  it('says how far each section rests on more than one word of the query, whole words and not their pieces', () => {
    const weight = (text: string) => scorer.encodeQuery(text).values.reduce((a, b) => a + b, 0);
    const support = (text: string) => scorer.search(text).find((h) => h.ref === 'import-wordpress')!.support;
    const [low, high] = [weight('import'), weight('wordpress')].sort((a, b) => a - b);
    expect(support('import wordpress')).toBeCloseTo(low / high, 6);
    expect(support('wordpress import')).toBeCloseTo(low / high, 6);
    // Not lowered by how much else was asked, nor raised by a word written twice or one no section has.
    expect(support('import wordpress zebra')).toBeCloseTo(low / high, 6);
    for (const one of ['import', 'import import', 'import zebra']) expect(support(one), one).toBe(0);
    // The two words that count most, wherever they are.
    const [, next, most] = ['posts', 'import', 'wordpress'].map(weight).sort((a, b) => a - b);
    for (const text of ['posts import wordpress', 'wordpress posts import', 'import wordpress posts'])
      expect(support(text), text).toBeCloseTo(next / most, 6);
    // A piece two words share counts for both, whichever comes first.
    const shared = (text: string) => scorer.search(text).find((h) => h.ref === 'publish-netlify')!.support;
    const [piece] = model.tokenizer.tokenize('netlify', null);
    expect(model.tokenizer.tokenize('net', null)).toEqual([piece]);
    expect(shared('net netlify')).toBeGreaterThan(0);
    expect(shared('netlify net')).toBe(shared('net netlify'));
    // One word in several pieces, each of which the section has.
    expect(model.tokenizer.tokenize('netlify', null).length).toBeGreaterThan(1);
    expect(scorer.search('netlify')[0]).toMatchObject({ ref: 'publish-netlify', coverage: 1, support: 0 });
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
    expect(() => first.sections).toThrow(/released/);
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

  it('reads an empty tensor of any shape', () => {
    const file = readSafetensors(rawFile('{"t":{"dtype":"F32","shape":[2,0],"data_offsets":[0,0]}}'), 'empty');
    expect(file.tensors.get('t')!.bytes.byteLength).toBe(0);
  });

  it('accepts the files it was given before they are changed', () => {
    expect(() => loadShimmerScorer({ ...data, queryData: queryFile({}), postings: postingsFile({}) })).not.toThrow();
  });

  /** A safetensors file from header text and data bytes, as written by hand. */
  const rawFile = (headerText: string, payload = new Uint8Array()) => {
    const text = new TextEncoder().encode(headerText);
    const out = new Uint8Array(8 + text.length + payload.length);
    new DataView(out.buffer).setBigUint64(0, BigInt(text.length), true);
    out.set(text, 8);
    out.set(payload, 8 + text.length);
    return out;
  };
  /** The first token whose postings start after others, so moving its end below its start breaks nothing before it. */
  const later = offsets.findIndex((start, token) => token < offsets.length - 1 && start >= 1);
  const swapped = sectionIds.slice();
  [swapped[offsets[shared]], swapped[offsets[shared] + 1]] = [swapped[offsets[shared] + 1], swapped[offsets[shared]]];

  it.each([
    ['a tokenizer that is not text', { tokenizer: undefined as unknown as string }, /text of tokenizer.json/],
    ['an empty file', { queryData: new Uint8Array() }, /too short/],
    ['a truncated file', { postings: data.postings.subarray(0, data.postings.length - 4) }, /outside the file/],
    [
      'a header longer than the file',
      {
        queryData: (() => {
          const b = data.queryData.slice();
          new DataView(b.buffer).setBigUint64(0, 10n ** 9n, true);
          return b;
        })()
      },
      /header longer than the file/
    ],
    ['a header that is not JSON', { queryData: header(data.queryData, '[not json') }, /not JSON/],
    ['a header with a byte order mark', { queryData: rawFile('\ufeff{}') }, /not JSON/],
    [
      'a shape whose product overflows before a zero',
      { queryData: rawFile('{"t":{"dtype":"F32","shape":[4294967296,4294967296,0],"data_offsets":[0,0]}}') },
      /shape whose size overflows/
    ],
    ['another format', { queryData: queryFile({ format: 'siteorigin-shimmer-postings' }) }, /not siteorigin-shimmer-query/],
    ['another format version', { postings: postingsFile({ version: '2' }) }, /version "2"/],
    ['data from other model files', { postings: postingsFile({ model_sha256: '0'.repeat(64) }) }, /different model files/],
    ['data from another revision', { postings: postingsFile({ revision: '0'.repeat(40) }) }, /compiled from Shimmer 0{40}/],
    ['another tokenizer', { tokenizer: `${tokenizerText()}\n` }, /another tokenizer/],
    ['an invalid max_length', { queryData: queryFile({ max_length: '-1' }) }, /max_length/],
    ['a non-finite query weight', { queryData: queryFile({}, changed(weights, 7, Number.NaN)) }, /negative or non-finite/],
    ['an infinite query weight', { queryData: queryFile({}, changed(weights, 7, Number.POSITIVE_INFINITY)) }, /negative or non-finite/],
    ['a negative query weight', { queryData: queryFile({}, changed(weights, 7, -1)) }, /negative or non-finite/],
    ['too few query weights', { queryData: queryFile({}, weights.subarray(1)) }, /29999 weights for 30000 tokens/],
    [
      'an unexpected tensor',
      {
        queryData: writeSafetensors(query.metadata, [
          { name: 'query_weights', dtype: 'F32', values: weights },
          { name: 'extra', dtype: 'F32', values: new Float32Array(1) }
        ])
      },
      /unexpected tensors extra/
    ],
    ['sections that repeat', { postings: postingsFile({ sections: '["a","a","b","c","d","e","f"]' }) }, /distinct/],
    ['sections that are not JSON', { postings: postingsFile({ sections: 'menus' }) }, /sections metadata is not JSON/],
    ['too few offsets', { postings: postingsFile({}, { offsets: offsets.subarray(1) }) }, /30000 offsets for 30000 tokens/],
    [
      'decreasing offsets',
      { postings: postingsFile({}, { offsets: changed(offsets, later + 1, offsets[later] - 1) }) },
      /must not decrease/
    ],
    ['a section out of range', { postings: postingsFile({}, { ids: changed(sectionIds, offsets[shared], 99) }) }, /out of range/],
    ['sections in descending order', { postings: postingsFile({}, { ids: swapped }) }, /increasing order/],
    [
      'a repeated section',
      { postings: postingsFile({}, { ids: changed(sectionIds, offsets[shared] + 1, sectionIds[offsets[shared]]) }) },
      /increasing order/
    ],
    [
      'a non-finite posting weight',
      { postings: postingsFile({}, { weights: changed(postingWeights, 3, Number.NaN) }) },
      /positive and finite/
    ],
    ['a zero posting weight', { postings: postingsFile({}, { weights: changed(postingWeights, 3, 0) }) }, /positive and finite/]
  ])('refuses %s', (_, change, message) => {
    expect(() => loadShimmerScorer({ ...data, ...change })).toThrow(ShimmerDataError);
    expect(() => loadShimmerScorer({ ...data, ...change })).toThrow(message);
  });
});
