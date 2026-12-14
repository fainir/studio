/**
 * Categories and tags named in another script (#5733): a term called 京都 keeps its name and has an archive address
 * of its own (`/blog/tag/京都/`), spelled as a page's address in that script is, never a numbered `term-2` that only
 * its number tells apart.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import { validateOperation, type EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject } from '@generator/index';
import { publishedState } from '@engine/published-state';
import { archivePages, archivePathTail, termArchiveTail } from '@shared/archives';
import { entryRoute, isGroupingId, isTermId, termIdFor } from '@shared/collections';
import { archiveFile } from '@generator/archive';
import { linkFromTarget } from '@shared/richtext';
import { EngineError } from '@engine/tree';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const createTerm = (taxonomyId: string, label: string): EditOperation => ({
  type: 'collection.createTerm',
  collectionId: 'posts',
  taxonomyId,
  label
});

/** A journal: one Japanese post filed under three city tags and a category, and an English post beside it. */
function journal(): ProjectState {
  let s = run(createStarterState('business', 'Riverside Studio', false), {
    type: 'collection.create',
    collectionId: 'posts',
    taxonomies: { categories: { label: 'Categories', terms: {} }, tags: { label: 'Tags', terms: {} } }
  } as EditOperation);
  s = run(s, createTerm('tags', '京都'), createTerm('tags', '鎌倉'), createTerm('tags', '東京'), createTerm('categories', '台北の家'));
  return run(s, {
    type: 'entry.create',
    collectionId: 'posts',
    entryId: 'en_travel',
    title: '旅の記録',
    publishedAt: '2026-04-01',
    draft: false,
    body: ['京都から東京へ。'],
    terms: { tags: ['京都', '鎌倉', '東京'], categories: ['台北の家'] }
  } as EditOperation);
}

describe('terms named in another script', () => {
  it('take their names as their IDs, so each archive has an address of its own', () => {
    const s = journal();
    const { tags, categories } = s.collections.posts.settings.taxonomies;
    expect(tags.terms).toEqual({ 京都: { label: '京都' }, 鎌倉: { label: '鎌倉' }, 東京: { label: '東京' } });
    expect(categories.terms).toEqual({ 台北の家: { label: '台北の家' } });
    const prefix = s.collections.posts.settings.route!;
    const routes = archivePages(publishedState(s))
      .filter((p) => p.term && p.page === 1)
      .map((p) => p.route);
    expect(routes).toEqual([`${prefix}category/台北の家/`, `${prefix}tag/京都/`, `${prefix}tag/鎌倉/`, `${prefix}tag/東京/`]);
  });

  it('are numbered only when two names would share an address, and fall back to "term" only with nothing to keep', () => {
    // Half-width and full-width katakana are two names but one address.
    expect(termIdFor({ カフェ: {} }, 'ｶﾌｪ')).toBe('カフェ-2');
    expect(termIdFor({}, 'Кофе и чай')).toBe('кофе-и-чай');
    expect(termIdFor({}, '東京 Tokyo')).toBe('東京-tokyo');
    expect(termIdFor({}, '★☆')).toBe('term');
    // Latin names keep the plain addresses they always had.
    expect(termIdFor({}, 'Arts & Crafts')).toBe('arts-and-crafts');
    expect(termIdFor({}, 'Café')).toBe('cafe');
    // The ID being renamed stays free to it.
    expect(termIdFor({ 京都: {} }, '京都', '京都')).toBe('京都');
  });

  it('are spelled one way, as an address part, and groupings keep plain IDs', () => {
    expect(isTermId('京都')).toBe(true);
    expect(isTermId('кофе-и-чай')).toBe(true);
    // Not as an address can't spell it: upper case, compatibility forms, Latin accents, punctuation.
    for (const id of ['Кофе', 'ｶﾌｪ', 'café', '京都!', '-京都', '京 都', 'a/b', '']) expect(isTermId(id)).toBe(false);
    expect(isTermId('京'.repeat(41))).toBe(false);
    expect(isGroupingId('京都')).toBe(false);
    expect(isGroupingId('tags')).toBe(true);
    const s = journal();
    expect(() =>
      run(s, { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Kyoto', termId: 'Кофе' } as EditOperation)
    ).toThrow(EngineError);
    expect(
      applyOperations(s, [
        {
          type: 'collection.createTerm',
          collectionId: 'posts',
          taxonomyId: 'tags',
          label: 'Kyoto trip',
          termId: '京都-旅'
        } as EditOperation
      ]).results[0]
    ).toMatchObject({ termId: '京都-旅' });
  });

  it('can be renamed and deleted whatever their characters take in UTF-16', () => {
    // 46 characters and 91 bytes: a valid address part, though 61 UTF-16 units.
    const label = `${'a'.repeat(31)}${'𠮷'.repeat(15)}`;
    let s = run(journal(), createTerm('tags', label));
    const id = Object.keys(s.collections.posts.settings.taxonomies.tags.terms).find((t) => t.includes('𠮷'))!;
    expect(id.length).toBeGreaterThan(60);
    expect(isTermId(id)).toBe(true);
    // Every operation naming it passes its schema, as the manager and the agent send them.
    const valid = (op: unknown) => {
      const v = validateOperation(op);
      expect(v.ok, v.ok ? '' : v.message).toBe(true);
      return op as EditOperation;
    };
    const search = { taxonomyId: 'tags', termId: id, noindex: true };
    s = run(s, valid({ type: 'collection.update', collectionId: 'posts', termSearch: search }));
    s = run(s, valid({ type: 'collection.renameTerm', collectionId: 'posts', taxonomyId: 'tags', termId: id, label: `${label} b` }));
    const renamed = Object.keys(s.collections.posts.settings.taxonomies.tags.terms).find((t) => t.includes('𠮷'))!;
    expect(renamed).toBe(`${id}-b`);
    expect(s.collections.posts.settings.taxonomies.tags.terms[renamed]).toMatchObject({ label: `${label} b` });
    s = run(s, valid({ type: 'collection.removeTerm', collectionId: 'posts', taxonomyId: 'tags', termId: renamed }));
    expect(Object.keys(s.collections.posts.settings.taxonomies.tags.terms).some((t) => t.includes('𠮷'))).toBe(false);
  });

  it('are linked to from the post and have archive pages in the export', () => {
    const s = journal();
    const prefix = s.collections.posts.settings.route!;
    const out = generateProject(publishedState(s));
    for (const term of ['tag/京都', 'tag/鎌倉', 'tag/東京', 'category/台北の家'])
      expect(out.has(archiveFile(`${prefix}${term}/`))).toBe(true);
    expect(out.get(archiveFile(`${prefix}tag/京都/`))).toContain('{"京都"}</h1>');
    // The post's own page links each of its terms to that term's archive.
    const entry = entryRoute(s.collections.posts, s.collections.posts.entries.en_travel)!;
    const postFile = [...out.keys()].find(
      (f) => f.startsWith('src/routes/') && f.endsWith('+page.svelte') && f.includes(entry.slice(1, -1))
    )!;
    const post = out.get(postFile) ?? '';
    for (const term of ['京都', '鎌倉', '東京']) expect(post).toContain(`"href":"${prefix}tag/${term}/"`);
    expect(post).not.toMatch(/\/(?:tag|category)\/term/);
    expect([...out.keys()].some((f) => /\/(?:tag|category)\/term(?:-\d+)?\//.test(f))).toBe(false);
  });

  it('are read back from archive addresses and from links naming them', () => {
    expect(termArchiveTail('/blog/', '/blog/tag/京都/page/2/', 'tags')).toEqual({ id: '京都', page: 2 });
    expect(termArchiveTail('/blog/', '/blog/tag/京都!/', 'tags')).toBeNull();
    expect(archivePathTail('/blog/', '/blog/category/台北の家/')).toBe('category/台北の家/');
    expect(linkFromTarget('collection:posts/tags/京都', {})).toEqual({
      type: 'collection',
      target: 'posts',
      term: { taxonomy: 'tags', id: '京都' }
    });
    expect(linkFromTarget(`collection:posts/tags/${encodeURIComponent('京都')}`, {})).toMatchObject({
      term: { taxonomy: 'tags', id: '京都' }
    });
    expect(linkFromTarget('collection:posts/タグ/京都', {})).toBeNull();
  });
});
