/**
 * The Help relevance set (#5786, docs/help-search-relevance.md): the scoring fails rankings that are wrong in the ways
 * that matter, the questions and sample articles are big and varied enough to tell rankings apart, keyword search and
 * the hybrid ranking the app uses (#5808) each pass the questions they must, and the hybrid one earns the model's cost.
 * The full report, and the comparison with the baseline, is `npm run help:relevance`.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildHelp, HELP_SOURCE_DIR } from '../../scripts/help-build';
import { runHelpRelevance } from '../../scripts/help-relevance';
import {
  compareToBaseline,
  copiedQuestions,
  describeResults,
  loadRelevanceSet,
  measure,
  needsOf,
  parseQuestions,
  RANKINGS,
  readBaseline,
  RELEVANCE_DIR,
  scoreQuestion,
  summarize,
  toBaseline,
  type Question
} from '../../scripts/help-search/relevance';

const set = loadRelevanceSet();
const sections = set.bundle.catalogue.sections.map((s) => s.ref);
const known = new Set(sections);
const keyword = await measure(set, await RANKINGS.keyword(set));
const hybrid = await measure(set, await RANKINGS.hybrid(set));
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
    const first = question({ split: 'exact', anyOf: [FILES], mustPass: 1 });
    expect(scoreQuestion(first, [FILES], known).failure).toBeNull();
    expect(scoreQuestion(first, [wrong[0], FILES], known)).toMatchObject({ firstHit: 2, failure: expect.stringContaining('first 1') });
    expect(scoreQuestion({ ...first, mustPass: 3 }, [wrong[0], wrong[1], FILES], known).failure).toBeNull();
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
    const exact = scoreQuestion(question({ id: 'name', split: 'exact', anyOf: [FILES] }), [FILES], known);
    const third = scoreQuestion(question({ id: 'third', topic: 'history', anyOf: [FILES] }), wrong.slice(0, 1), known);
    const none = scoreQuestion(question({ id: 'none', ask: 'fly', topic: 'no answer', unsupported: 'no wings' }), [FILES], known);
    const lines = describeResults('test', few, [
      ...run([
        [wrong[0], wrong[1]],
        [wrong[0], PICTURES]
      ]),
      third,
      exact,
      none
    ]).split('\n');
    const heldOutLines = lines.slice(lines.indexOf('held-out questions'), lines.indexOf('exact questions'));
    expect(heldOutLines).toEqual([
      'held-out questions',
      '  correct section in the first ten: 1 of 3 (33.3%)',
      '    wordpress: 1 of 2 (50.0%)',
      '    history: 0 of 1 (0.0%)',
      '    other: 0 of 0',
      '  everything needed in the first ten: 0 of 3 (0.0%)',
      '    questions with several parts: 0 of 1 (0.0%)',
      '  first correct section at place 2: 1 of 3 (33.3%)',
      '  unsupported, something found: 1 of 1 (100.0%)',
      ''
    ]);
    const report = lines.join('\n');
    expect(report).toContain('exact questions\n  correct section in the first ten: 1 of 1 (100.0%)');
    expect(report).toContain(`"which file"\n      expected ${FILES}\n      found    1. ${wrong[0]}  2. ${wrong[1]}`);
    expect(report).toContain(`expected ${FILES}, and ${PICTURES}\n      missing  ${FILES}\n      found    1. ${wrong[0]}  2. ${PICTURES}`);
    expect(report).toContain(`"fly"\n      no answer: no wings\n      found    1. ${FILES}`);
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

  it('calls a later place worse, an earlier one better, and one missing part traded for another neither', () => {
    const change = (before: string[][], after: string[][]) => compareToBaseline(toBaseline('test', few, run(before)), few, run(after));
    const both = [FILES, PICTURES];
    expect(change([[FILES], both], [[wrong[0], FILES], both])).toEqual(['[held-out] files: worse, place 1, now place 2']);
    expect(change([[wrong[0], FILES], both], [[FILES], both])).toEqual(['[held-out] files: better, place 2, now place 1']);
    expect(change([[FILES], [FILES]], [[FILES], [PICTURES]])).toEqual([
      `[held-out] both: changed, place 1, missing ${PICTURES}, now place 1, missing ${FILES}`
    ]);
    // An earlier first place does not make up for a part lost.
    expect(change([[FILES], [wrong[0], ...both]], [[FILES], [FILES]])[0]).toContain('both: worse');
    expect(change([[FILES, wrong[0]], both], [[FILES, wrong[1]], both])).toEqual([
      '[held-out] files: same first correct place, other sections moved'
    ]);
  });
});

describe('the questions and sample articles', () => {
  it('are many and varied enough that a fixed ten sections fall well short', () => {
    const answered = heldOut.filter((q) => needsOf(q).length);
    expect(answered.length).toBeGreaterThanOrEqual(30);
    expect(sections.length).toBeGreaterThanOrEqual(30);
    // Ten sections picked one by one for how many more questions each answers, whatever is asked.
    const fixed: string[] = [];
    const found = (list: string[]) => answered.filter((q) => needsOf(q).some((need) => need.some((ref) => list.includes(ref)))).length;
    for (let i = 0; i < 10; i++)
      fixed.push(sections.reduce((best, ref) => (found([...fixed, ref]) > found([...fixed, best]) ? ref : best)));
    expect(found(fixed) / answered.length).toBeLessThan(0.8);
    for (const kind of ['empty', 'unsupported'] as const)
      expect(heldOut.filter((q) => q[kind] !== undefined).length, kind).toBeGreaterThanOrEqual(3);
  });

  it('are reported when worded as an article is, names typed exactly aside', () => {
    const ask = (id: string, text: string, over: Partial<Question> = {}) => question({ id, ask: text, anyOf: [FILES], ...over });
    const questions = [
      ask('alias', 'Blog entries'),
      ask('prose', "the blog's list page shows the newest first"),
      ask('own-words', 'bring my old blog'),
      ask('exact', 'Blog entries', { split: 'exact' }),
      question({ id: 'empty', ask: '', empty: 'no words' })
    ];
    expect(copiedQuestions({ ...set, questions }).map((q) => q.id)).toEqual(['alias', 'prose']);
  });

  it('never reach the Help that ships', () => {
    const shipped = buildHelp().bundle.catalogue.sections.map((s) => s.ref);
    expect(shipped.filter((ref) => ref.startsWith('sample.'))).toEqual([]);
    expect(sections).toContain('sample.posts#write');
    expect(sections.filter((ref) => !ref.startsWith('sample.'))).toEqual(shipped);
  });

  it('are fingerprinted by what search reads, drafts and file names aside', () => {
    const dir = mkdtempSync(join(tmpdir(), 'help-relevance-'));
    try {
      const shipped = join(dir, 'shipped');
      const samples = join(dir, 'samples');
      cpSync(join(HELP_SOURCE_DIR, 'en'), join(shipped, 'en'), { recursive: true });
      cpSync(RELEVANCE_DIR, samples, { recursive: true });
      expect(loadRelevanceSet(shipped, samples).inputs).toEqual(set.inputs);
      // A draft at the same path as a sample article must not hide that article's edits.
      mkdirSync(join(shipped, 'en'), { recursive: true });
      writeFileSync(
        join(shipped, 'en', 'backups.md'),
        '---\nid: draft.backups\ntitle: Draft\nsummary: Later.\ndraft: true\n---\n\nLater.\n'
      );
      expect(loadRelevanceSet(shipped, samples).inputs).toEqual(set.inputs);
      const article = join(samples, 'en', 'backups.md');
      writeFileSync(article, `${readFileSync(article, 'utf8')}\nMore.\n`);
      const edited = loadRelevanceSet(shipped, samples).inputs;
      expect(edited.articles).not.toBe(set.inputs.articles);
      expect(edited.questions).toBe(set.inputs.questions);
      const file = join(samples, 'questions.yaml');
      writeFileSync(file, readFileSync(file, 'utf8').replace('ask: WXR\n', 'ask: WXR file\n'));
      expect(loadRelevanceSet(shipped, samples).inputs).toEqual({
        articles: edited.articles,
        questions: expect.not.stringMatching(set.inputs.questions)
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

describe.each([
  ['keyword search', keyword],
  ['the hybrid ranking', hybrid]
])('%s', (_, results) => {
  it('passes the WordPress and history questions it must, and finds nothing for no words', () => {
    expect(results.filter((r) => r.failure).map((r) => `${r.question.ask}: ${r.failure}, found ${r.order.join(', ')}`)).toEqual([]);
    const must = (topic: string) => results.filter((r) => r.question.mustPass && r.question.topic === topic).length;
    expect(must('wordpress')).toBeGreaterThanOrEqual(3);
    expect(must('history')).toBeGreaterThanOrEqual(3);
  });
});

describe('what searching by meaning adds', () => {
  const of = (results: typeof keyword, split: string) => summarize(results.filter((r) => r.question.split === split));

  it('finds many more held-out answers than keyword search, and loses none it found', () => {
    const before = of(keyword, 'held-out');
    const after = of(hybrid, 'held-out');
    // 10 and 24 of 32 when it was added: well clear of chance, and of the next article edit.
    expect(after.found - before.found).toBeGreaterThanOrEqual(10);
    expect(after.firstHits[0]).toBeGreaterThan(before.firstHits[0]);
    const lost = hybrid.flatMap((r, i) =>
      r.missed.filter((need) => !keyword[i].missed.includes(need)).map((need) => `${r.question.id}: ${need}`)
    );
    expect(lost).toEqual([]);
    const blog = hybrid.find((r) => r.question.ask === 'bring across my old blog')!;
    expect(blog.missed).toEqual([]);
  });

  it('keeps every name typed exactly where keyword search puts it', () => {
    const places = (results: typeof keyword) =>
      results.filter((r) => r.question.split === 'exact').map((r) => [r.question.ask, r.firstHit] as const);
    expect(places(hybrid)).toEqual(places(keyword));
    expect(places(hybrid).length).toBeGreaterThanOrEqual(10);
    expect(places(hybrid).filter(([, at]) => !at)).toEqual([]);
  });

  it('finds nothing for questions about something else entirely', () => {
    // The last shares a word with Saved versions: restoring returns to a point.
    const asks = [
      'weather in Cape Town tomorrow',
      'recipe for banana bread',
      'who won the football last night',
      'when is my tax return due'
    ];
    const other = hybrid.filter((r) => asks.includes(r.question.ask) && r.question.unsupported);
    expect(other.map((r) => r.order)).toEqual([[], [], [], []]);
  });
});

describe('npm run help:relevance', () => {
  let dir: string;
  beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), 'help-relevance-'))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = async (args: string[], baselineFile: string, rankings?: typeof RANKINGS) => {
    const lines: string[] = [];
    const code = await runHelpRelevance(args, { baselineFile, rankings, log: (line) => lines.push(line) });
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

    // A question left out of the file reads as one that found nothing, which is not the same as reproducing it.
    const nothing = keyword.find((r) => !r.order.length)!.question.id;
    const { [nothing]: _left, ...orders } = recorded.orders;
    writeFileSync(file, JSON.stringify({ ...recorded, orders }));
    expect(await run(['--check'], file)).toMatchObject({ code: 1, text: expect.stringContaining('The baseline file is incomplete') });

    writeFileSync(file, '{}');
    await expect(run([], file)).rejects.toThrow('is not a recorded baseline');

    writeFileSync(file, JSON.stringify({ ...recorded, inputs: { ...recorded.inputs, articles: 'other' } }));
    expect(await run([], file)).toMatchObject({ code: 0, text: expect.stringContaining('the articles changed') });
    expect((await run(['--check'], file)).code).toBe(1);
  });

  it('fails when a question that must pass fails, and then records nothing', async () => {
    const file = join(dir, 'kept.json');
    await run(['--record'], file);
    const kept = readFileSync(file, 'utf8');
    const broken = { keyword: () => () => [] };
    expect(await run([], file, broken)).toMatchObject({ code: 1, text: expect.stringContaining('Failures\n  [held-out] wxr-what') });
    expect((await run(['--check'], file, broken)).code).toBe(1);
    expect((await run(['--record'], file, broken)).code).toBe(1);
    expect(readFileSync(file, 'utf8')).toBe(kept);
  });

  it('shows only the tuning questions when asked, so adjusting a ranking does not read the held-out ones', async () => {
    const file = join(dir, 'tuning.json');
    await run(['--record'], file);
    const asked: string[] = [];
    const spy = { keyword: () => (text: string) => (asked.push(text), []) };
    const { code, text } = await run(['--tuning'], file, spy);
    expect(code).toBe(0);
    expect(text).toContain('tuning questions');
    expect(text).not.toContain('held-out');
    expect(asked).toEqual(set.questions.filter((q) => q.split === 'tuning').map((q) => q.ask));
  });

  it('refuses a ranking it does not have, and recording anything but a plain keyword run', async () => {
    const file = join(dir, 'untouched.json');
    for (const args of [
      ['--ranking', 'nothing'],
      ['--ranking', 'constructor'],
      ['--record', '--check'],
      ['--record', '--tuning'],
      ['--check', '--tuning']
    ])
      expect((await run(args, file)).code, args.join(' ')).toBe(2);
    const other = { ...RANKINGS, other: RANKINGS.keyword };
    expect((await run(['--ranking', 'other'], file, other)).code).toBe(0);
    expect((await run(['--ranking', 'other', '--record'], file, other)).code).toBe(2);
    expect(existsSync(file)).toBe(false);
  });
});
