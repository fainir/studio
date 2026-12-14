/**
 * The Help relevance set (#5786, docs/help-search-relevance.md): the scoring fails rankings that are wrong in the ways
 * that matter, the questions and sample articles are big and varied enough to tell rankings apart, and keyword search
 * passes the questions it must. The full report is `npm run help:relevance`.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { helpLabelKey } from '@shared/help-docs/tokenize';
import { buildHelp } from '../../scripts/help-build';
import { runHelpRelevance } from '../../scripts/help-relevance';
import {
  changedInputs,
  compareToBaseline,
  describeResults,
  loadRelevanceSet,
  measure,
  needsOf,
  parseQuestions,
  RANKINGS,
  readBaseline,
  scoreQuestion,
  summarize,
  toBaseline,
  type Question
} from '../../scripts/help-search/relevance';

const set = loadRelevanceSet();
const sections = set.bundle.catalogue.sections.map((s) => s.ref);
const known = new Set(sections);
const keyword = await measure(set, await RANKINGS.keyword(set.bundle));
const heldOut = set.questions.filter((q) => q.split === 'held-out');

const question = (over: Partial<Question>): Question => ({ id: 'test', split: 'held-out', topic: 'wordpress', ask: 'test', ...over });
const FILES = 'importing.wordpress#file-types';
const PICTURES = 'importing.wordpress#pictures';
/** Sections that answer neither of the above, the same article's others first. */
const wrong = sections
  .filter((ref) => ref !== FILES && ref !== PICTURES)
  .sort((a, b) => Number(b.startsWith('importing.')) - Number(a.startsWith('importing.')));

describe('scoring a ranking', () => {
  it('misses the right article at the wrong heading', () => {
    const order = ['importing.wordpress', 'importing.wordpress#new-project', 'importing.wordpress#existing-project'];
    const result = scoreQuestion(question({ anyOf: [FILES], mustPass: 10 }), order, known);
    expect(result).toMatchObject({ firstHit: null, missed: [FILES], order });
    expect(result.failure).toContain(FILES);
  });

  it('counts a correct section at place ten and not at place eleven', () => {
    const q = question({ anyOf: [FILES] });
    expect(scoreQuestion(q, [...wrong.slice(0, 9), FILES], known)).toMatchObject({ firstHit: 10, missed: [] });
    const late = scoreQuestion(q, [...wrong.slice(0, 10), FILES], known);
    expect(late).toMatchObject({ firstHit: null, missed: [FILES] });
    expect(late.order).toHaveLength(10);
  });

  it('takes any of several valid sections, and the place of the first', () => {
    const q = question({ anyOf: [FILES, PICTURES] });
    expect(scoreQuestion(q, [wrong[0], PICTURES, FILES], known)).toMatchObject({ firstHit: 2, missed: [] });
    expect(scoreQuestion(q, wrong.slice(0, 3), known).missed).toEqual([`${FILES} or ${PICTURES}`]);
  });

  it('names the part a question with several is missing, which still counts as found', () => {
    const q = question({ allOf: [FILES, [PICTURES, wrong[5]]] });
    const half = scoreQuestion(q, [FILES], known);
    expect(half).toMatchObject({ firstHit: 1, missed: [`${PICTURES} or ${wrong[5]}`] });
    const whole = scoreQuestion(q, [FILES, wrong[5]], known);
    expect(whole.missed).toEqual([]);
    expect(summarize([half, whole])).toMatchObject({ answerable: 2, found: 2, complete: 1 });
  });

  it('fails a question that must pass when any part comes after its limit', () => {
    const q = question({ allOf: [FILES, PICTURES], mustPass: 2 });
    expect(scoreQuestion(q, [FILES, PICTURES], known).failure).toBeNull();
    expect(scoreQuestion(q, [FILES, wrong[0], PICTURES], known)).toMatchObject({ missed: [], failure: expect.stringContaining(PICTURES) });
  });

  it('fails anything found for no words, and only counts what is found for an unsupported question', () => {
    const empty = scoreQuestion(question({ empty: 'no words' }), [FILES], known);
    const unsupported = scoreQuestion(question({ unsupported: 'not in Studio' }), [FILES], known);
    expect(empty.failure).not.toBeNull();
    expect(unsupported.failure).toBeNull();
    expect(summarize([empty, unsupported])).toMatchObject({ answerable: 0, found: 0, unsupportedWithResults: 1, emptyWithResults: 1 });
  });

  it('refuses a list that repeats a section or names one that does not exist', () => {
    const q = question({ anyOf: [FILES] });
    expect(() => scoreQuestion(q, [FILES, FILES], known)).toThrow('twice');
    expect(() => scoreQuestion(q, ['importing.wordpress#gone'], known)).toThrow('importing.wordpress#gone');
  });
});

describe('reporting and comparing', () => {
  const few = {
    ...set,
    questions: [question({ id: 'files', ask: 'which file', anyOf: [FILES] }), question({ id: 'both', allOf: [FILES, PICTURES] })]
  };
  const run = (orders: string[][]) => few.questions.map((q, i) => scoreQuestion(q, orders[i], known));

  it('reports counts with percentages, and each miss with its question, what was expected and the order found', () => {
    const report = describeResults('test', few, run([[wrong[0], wrong[1]], [PICTURES]]));
    expect(report).toContain('correct section in the first ten for 1 of 2 (50.0%)');
    expect(report).toContain(`"which file"\n      expected ${FILES}\n      found    1. ${wrong[0]}  2. ${wrong[1]}`);
    expect(report).toContain(`missing  ${FILES}\n`);
  });

  it('lists a gain and a loss that cancel out in the totals', () => {
    const before = run([[FILES], [wrong[0]]]);
    const after = run([[wrong[0]], [FILES]]);
    expect(summarize(after).found).toBe(summarize(before).found);
    const changes = compareToBaseline(toBaseline('test', few, before), few, after);
    expect(changes).toEqual([
      '[held-out] files: worse, place 1, now not found',
      expect.stringMatching(/^\[held-out\] both: better, not found, .* now place 1, missing importing\.wordpress#pictures$/)
    ]);
    expect(compareToBaseline(toBaseline('test', few, before), few, before)).toEqual([]);
  });
});

describe('the questions and sample articles', () => {
  it('are varied enough that no fixed ten sections answer most of them', () => {
    const answered = heldOut.filter((q) => needsOf(q).length);
    expect(answered.length).toBeGreaterThanOrEqual(30);
    expect(sections.length).toBeGreaterThanOrEqual(30);
    // Greedily the ten sections that answer the most questions, whatever is asked.
    const fixed: string[] = [];
    const found = (list: string[]) => answered.filter((q) => needsOf(q).some((need) => need.some((ref) => list.includes(ref)))).length;
    for (let i = 0; i < 10; i++)
      fixed.push(sections.reduce((best, ref) => (found([...fixed, ref]) > found([...fixed, best]) ? ref : best)));
    expect(found(fixed) / answered.length).toBeLessThan(0.8);
    for (const kind of ['empty', 'unsupported'] as const)
      expect(
        heldOut.some((q) => q[kind] !== undefined),
        kind
      ).toBe(true);
  });

  it('are never worded as an article is, names typed exactly aside', () => {
    const articles = set.bundle.content.locales.flatMap((l) => l.articles);
    const texts = articles.flatMap((a) => [a.title, a.summary, ...a.sections.flatMap((s) => [s.heading, s.text])]).map(helpLabelKey);
    const copied = (q: Question) => {
      const key = helpLabelKey(q.ask);
      return set.bundle.index.labels.includes(key) || texts.some((text) => ` ${text} `.includes(` ${key} `));
    };
    expect(set.questions.filter((q) => q.split !== 'exact' && needsOf(q).length && copied(q)).map((q) => q.id)).toEqual([]);
  });

  it('never reach the Help that ships', () => {
    const shipped = buildHelp().bundle.catalogue.sections.map((s) => s.ref);
    expect(shipped.filter((ref) => ref.startsWith('sample.'))).toEqual([]);
    expect(sections.filter((ref) => !shipped.includes(ref)).every((ref) => ref.startsWith('sample.'))).toBe(true);
  });

  it('name every problem in a questions file', () => {
    const yaml = `
- { id: one, split: held-out, topic: other, ask: a, anyOf: [importing.gone] }
- { id: one, split: held-out, topic: other, ask: b, empty: no words }
- { id: both, split: held-out, topic: other, ask: c, anyOf: [${FILES}], empty: no words }
- { id: typo, split: heldout, topic: other, ask: d, empty: no words }
- { id: must, split: held-out, topic: other, ask: e, empty: no words, mustPass: 1 }
`;
    expect(() => parseQuestions(yaml, known)).toThrow(
      /one: no section is importing\.gone\n.*one: the ID is already used\n.*both: needs exactly one[^\n]*\n.*typo: split [^\n]*\n.*must: can only have mustPass/
    );
  });
});

describe('keyword search', () => {
  it('passes the WordPress and history questions it must, and finds nothing for no words', () => {
    expect(keyword.filter((r) => r.failure).map((r) => `${r.question.ask}: ${r.failure}, found ${r.order.join(', ')}`)).toEqual([]);
    const must = new Set(keyword.filter((r) => r.question.mustPass).map((r) => r.question.topic));
    expect([...must].sort()).toEqual(['history', 'wordpress']);
  });

  // An edited article or question makes the baseline one of other inputs, which the command reports: it is not a fault.
  it.skipIf(changedInputs(readBaseline(), set).length > 0)('reproduces its recorded baseline', () => {
    const recorded = readBaseline();
    const hint = 'If the ranking was meant to change, record it: npm run help:relevance -- --record';
    expect(compareToBaseline(recorded, set, keyword), hint).toEqual([]);
    expect(toBaseline('keyword', set, keyword), hint).toEqual(recorded);
  });
});

describe('npm run help:relevance', () => {
  const dir = mkdtempSync(join(tmpdir(), 'help-relevance-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = async (args: string[], baselineFile: string) => {
    const lines: string[] = [];
    const code = await runHelpRelevance(args, { baselineFile, log: (line) => lines.push(line) });
    return { code, text: lines.join('\n') };
  };

  it('records a baseline, then checks it is reproduced', async () => {
    const file = join(dir, 'baseline.json');
    expect((await run(['--check'], file)).code).toBe(1);
    expect((await run(['--record'], file)).code).toBe(0);
    expect(await run(['--check'], file)).toMatchObject({ code: 0, text: expect.stringContaining('Same results as the keyword baseline') });

    const recorded = readBaseline(file);
    const id = keyword.find((r) => r.firstHit === 1)!.question.id;
    writeFileSync(file, JSON.stringify({ ...recorded, orders: { ...recorded.orders, [id]: [] } }));
    expect(await run([], file)).toMatchObject({ code: 0, text: expect.stringContaining(`${id}: better, not found, now place 1`) });
    expect((await run(['--check'], file)).code).toBe(1);

    writeFileSync(file, JSON.stringify({ ...recorded, inputs: { ...recorded.inputs, articles: 'other' } }));
    expect(await run([], file)).toMatchObject({ code: 0, text: expect.stringContaining('the articles changed') });
    expect((await run(['--check'], file)).code).toBe(1);
  });

  it('refuses a ranking it does not have, and recording anything but a plain keyword run', async () => {
    const file = join(dir, 'untouched.json');
    for (const args of [
      ['--ranking', 'nothing'],
      ['--record', '--check']
    ])
      expect((await run(args, file)).code, args.join(' ')).toBe(2);
    expect(existsSync(file)).toBe(false);
  });
});
