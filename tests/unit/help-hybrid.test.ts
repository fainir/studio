/**
 * Help's combined ranking (#5808): keyword search and the sections found by meaning, merged by section reference. The
 * meaning half is given by each test here, so what is checked is the merge: exact names first, every section once
 * whichever ranking or locale found it, an order that never changes, only sections with evidence, and the keyword
 * results untouched whenever meaning adds nothing or can't read the query. The real model is help-engine.test.ts's.
 */
import { describe, expect, it, vi } from 'vitest';
import { helpQueryHasMeaning, searchHelpByMeaning, type HelpMeaningMatch, type HelpMeaningSearch } from '@shared/help-docs/hybrid';
import { searchHelp } from '@shared/help-docs/search';
import type { HelpSearchQuery } from '@shared/help-docs/types';
import { HELP_BUNDLE } from './helpers/help-bundle';

const q = (text: string, extra: Partial<HelpSearchQuery> = {}): HelpSearchQuery => ({ text, locale: 'en', ...extra });
/** A ranking by meaning that gives `refs` in order, each with all the evidence there can be. */
const near =
  (...refs: Array<string | HelpMeaningMatch>): HelpMeaningSearch =>
  () =>
    refs.map((ref) => (typeof ref === 'string' ? { ref, coverage: 1, strength: 0.8 } : ref));
const search = (text: string, byMeaning: HelpMeaningSearch, extra?: Partial<HelpSearchQuery>) =>
  searchHelpByMeaning(HELP_BUNDLE, byMeaning, q(text, extra));
const refs = (...args: Parameters<typeof search>) => search(...args).map((h) => h.ref);
const keyword = (text: string) => searchHelp(HELP_BUNDLE, q(text)).map((h) => h.ref);

const NEW = 'importing.wordpress#new-project';
const EXISTING = 'importing.wordpress#existing-project';
const CROP = 'media.pictures#crop';
const RESTORE = 'history.versions#restore';
const FILES = 'importing.backups#plugin-files';

describe('merging the two rankings', () => {
  it('gives a section both found once, above one that either found alone, and keeps two tasks of one article', () => {
    // Two words that only the branch section has, and none of the words it is asked by here.
    expect(keyword('change separately')).toEqual(['history.versions#branch']);
    const hits = search('change separately', near(NEW, EXISTING, 'history.versions#branch'));
    expect(hits.map((h) => h.ref)).toEqual(['history.versions#branch', NEW, EXISTING]);
    expect(hits.map((h) => h.rank)).toEqual([1, 2, 3]);
    expect(hits[0].score).toBeCloseTo(1 / 61 + 1 / 63);
    expect(hits[1].score).toBeCloseTo(1 / 61);
    expect(hits[1]).toMatchObject({ article: 'importing.wordpress', anchor: 'new-project', articleTitle: 'Import a WordPress site' });
    expect(hits[1].excerpt).toMatch(/^Open Welcome/);
  });

  it('orders equal sections as keyword search does, and one only meaning found after one only it found', () => {
    expect(keyword('wordpress project')).toEqual([NEW, EXISTING]);
    // Each first in one ranking and second in the other.
    const swapped = search('wordpress project', near(EXISTING, NEW));
    expect(swapped.map((h) => h.ref)).toEqual([NEW, EXISTING]);
    expect(swapped[0].score).toBe(swapped[1].score);
    expect(refs('change separately', near(CROP))).toEqual(['history.versions#branch', CROP]);
  });

  it('gives the same results every time, scores falling with rank', () => {
    const byMeaning = near(CROP, NEW, FILES, EXISTING, RESTORE);
    for (const text of ['wordpress backup files', 'go back to a saved version', 'Saved versions', 'what reads .wpress files']) {
      const once = search(text, byMeaning);
      expect(search(text, byMeaning), text).toEqual(once);
      const scores = once.map((h) => h.score);
      expect(scores, text).toEqual([...scores].sort((a, b) => b - a));
      expect(new Set(once.map((h) => h.ref)).size, text).toBe(once.length);
    }
  });

  it('starts a shorter list as the longer one starts, and never returns more than ten', () => {
    const all = HELP_BUNDLE.catalogue.sections.map((s) => s.ref);
    const byMeaning = near(...all);
    const ten = search('wordpress backup files', byMeaning);
    expect(all.length).toBeGreaterThan(10);
    expect(ten).toHaveLength(10);
    for (const limit of [1, 3, 9]) expect(search('wordpress backup files', byMeaning, { limit })).toEqual(ten.slice(0, limit));
    expect(search('wordpress backup files', byMeaning, { limit: 50 })).toEqual(ten);
  });
});

describe('exact names', () => {
  it('keep their keyword place above anything meaning prefers', () => {
    // A bold control label, an alias and a whole heading.
    for (const text of ['Saved versions', 'WXR export', 'move from WordPress', 'Crop a picture']) {
      const [named] = keyword(text);
      expect(refs(text, near(FILES, 'history.versions#new-chat', 'media.pictures'))[0], text).toBe(named);
    }
  });

  it('include a file type named in a longer question, which meaning only reads in pieces', () => {
    const asked = 'read a .sql.gz file';
    expect(keyword(asked).slice(0, 2)).toEqual([FILES, 'importing.wordpress']);
    // Second in one ranking and first in the other beats first in one, without the name.
    const other = near('importing.wordpress', CROP, NEW);
    expect(refs('sql export file', other).slice(0, 2)).toEqual(['importing.wordpress', FILES]);
    expect(refs(asked, other).slice(0, 2)).toEqual([FILES, 'importing.wordpress']);
    expect(refs(asked, other, { limit: 1 })).toEqual([FILES]);
  });

  it('do not include a label that is only part of a longer question', () => {
    // `Saved versions` is a label of the section keyword search puts first here, but the question is not it.
    expect(keyword('project saved versions')[0]).toBe(RESTORE);
    expect(refs('project saved versions', near('history.versions', NEW))[0]).toBe('history.versions');
  });
});

describe('evidence', () => {
  const weak = (over: Partial<HelpMeaningMatch>) => near({ ref: CROP, coverage: 1, strength: 0.8, ...over });

  it('leaves out a section with too little of what was asked, however few others there are', () => {
    expect(refs('tidy the edges', weak({}))).toEqual([CROP]);
    expect(refs('tidy the edges', weak({ coverage: 0.33 }))).toEqual([]);
    expect(refs('tidy the edges', weak({ strength: 0.19 }))).toEqual([]);
    expect(refs('tidy the edges', weak({ coverage: 0.34, strength: 0.2 }))).toEqual([CROP]);
  });

  it('gives the keyword results exactly when meaning has nothing to add, and nothing when neither finds anything', () => {
    for (const byMeaning of [near(), weak({ coverage: 0.1 })]) {
      for (const text of ['wordpress backup files', 'Saved versions', 'go back to the page'])
        expect(search(text, byMeaning), text).toEqual(searchHelp(HELP_BUNDLE, q(text)));
      expect(search('weather tomorrow', byMeaning)).toEqual([]);
    }
  });

  it('never gives a section the catalogue does not have, nor another in its place', () => {
    // An article with no opening has no section of its own reference, though a reader opens it at its first.
    expect(refs('tidy the edges', near('importing.gone#files', 'importing.backups', 'media.pictures#gone', CROP))).toEqual([CROP]);
    expect(refs('tidy the edges', near('importing.gone#files'))).toEqual([]);
  });
});

describe('what is searched by meaning', () => {
  it.each([
    ['bring across my old blog', true],
    ['.sql.gz backup', true],
    ['Café photos', true],
    ['WXR', false],
    ['.wpress', false],
    ['wp-content', false],
    ['how do I import', false],
    ['publish published', false],
    ['how do I', false],
    ['???', false],
    ['استيراد موقع ووردبريس', false],
    ['导入 WordPress 图片', false],
    ['WordPress импорт pictures', false]
  ])('%s: %s', (text, expected) => {
    expect(helpQueryHasMeaning(text)).toBe(expected);
    const byMeaning = vi.fn(near(CROP));
    search(text, byMeaning);
    expect(byMeaning).toHaveBeenCalledTimes(expected ? 1 : 0);
    if (expected) expect(byMeaning).toHaveBeenCalledWith(text);
  });

  it('is asked in English in any locale, and answered in the locale’s own words, each section once', () => {
    const hits = search('bring posts wordpress', near(EXISTING, 'importing.wordpress', CROP), { locale: 'ar' });
    const found = hits.map((h) => h.ref);
    expect(new Set(found).size).toBe(found.length);
    expect(hits.find((h) => h.ref === EXISTING)).toMatchObject({ locale: 'ar', heading: 'الاستيراد إلى هذا المشروع' });
    expect(hits.find((h) => h.ref === CROP)).toMatchObject({ locale: 'en', heading: 'Crop a picture' });
  });

  it('leaves a translated title or heading to keyword search, which finds it first', () => {
    for (const [text, ref] of [
      ['استيراد موقع ووردبريس', 'importing.wordpress'],
      ['الاستيراد إلى هذا المشروع', EXISTING]
    ]) {
      const hits = search(text, near(CROP, NEW), { locale: 'ar' });
      expect(hits).toEqual(searchHelp(HELP_BUNDLE, q(text, { locale: 'ar' })));
      expect(hits[0]).toMatchObject({ ref, locale: 'ar' });
    }
  });
});
