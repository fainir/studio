/**
 * A term's archive's old addresses (#5734): renaming a category or tag whose archive an export delivered keeps that
 * archive's old addresses working, leading to the term's archive at its new address, through later renames too, and
 * an author can keep one working by hand where no archive page is.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { generateProject } from '@generator/index';
import { liveRedirects, resolveRedirects, traceRedirect } from '@shared/redirects';
import { validateState } from '@pipeline/validate';
import { generateHostRedirects } from '@generator/host-redirects';
import { parseRedirectImport } from '@shared/redirect-import';
import { planRedirectImport } from '@engine/redirect-import';
import { publishedState } from '@engine/published-state';
import { withPublished } from '@shared/published';
import { deliveredEntries } from '@shared/collections';
import { deliveredArchives } from '@shared/archives';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
/** The project once the website has been exported as it is now: only addresses it delivered are kept when they move. */
function exported(s: ProjectState): ProjectState {
  const live = publishedState(s);
  return { ...s, published: withPublished(s.published, live, deliveredEntries(live), deliveredArchives(live)) ?? s.published };
}
const post = (entryId: string, title: string, publishedAt: string, terms: Record<string, string[]>, extra: Record<string, unknown> = {}) =>
  ({
    type: 'entry.create',
    collectionId: 'posts',
    entryId,
    title,
    publishedAt,
    draft: false,
    body: [`${title}.`],
    terms,
    ...extra
  }) as EditOperation;

/** A journal a post a page: two posts filed under the tag Reading and the category News, one draft under the tag Plans. */
function journal(): ProjectState {
  const start = createStarterState('business', 'Riverside Studio', false);
  return run(
    start,
    { type: 'site.update', baseUrl: 'https://example.com' } as EditOperation,
    {
      type: 'collection.create',
      collectionId: 'posts',
      route: '/journal/',
      pageSize: 1,
      taxonomies: {
        categories: { label: 'Categories', terms: { news: { label: 'News' } } },
        tags: { label: 'Tags', terms: { reading: { label: 'Reading' }, plans: { label: 'Plans' } } }
      }
    } as EditOperation,
    post('en_one', 'One', '2026-04-01', { categories: ['news'], tags: ['reading'] }),
    post('en_two', 'Two', '2026-04-02', { categories: ['news'], tags: ['reading'] }),
    post('en_plan', 'Plan', '2026-04-03', { tags: ['plans'] }, { draft: true })
  );
}
const renameTerm = (taxonomyId: string, termId: string, label: string): EditOperation =>
  ({ type: 'collection.renameTerm', collectionId: 'posts', taxonomyId, termId, label }) as EditOperation;
const sent = (s: ProjectState) => Object.fromEntries(liveRedirects(publishedState(s)).map((r) => [r.from, r.to]));
const page = (f: string) => `src/routes/${f.replace(/^\/|\/$/g, '')}/+page.svelte`;

describe("a renamed term's archive", () => {
  it('keeps the addresses an export delivered, every page of them, leading to the new archive', () => {
    const renamed = run(exported(journal()), renameTerm('tags', 'reading', 'Book reviews'));
    expect(Object.keys(renamed.collections.posts.settings.taxonomies!.tags.terms)).toContain('book-reviews');
    expect(renamed.site.redirects).toEqual([
      { from: '/journal/tag/reading/', to: '/journal/tag/book-reviews/', archiveOf: 'posts' },
      { from: '/journal/tag/reading/page/2/', to: '/journal/tag/book-reviews/page/2/', archiveOf: 'posts' }
    ]);
    expect(sent(renamed)).toEqual({
      '/journal/tag/reading/': '/journal/tag/book-reviews/',
      '/journal/tag/reading/page/2/': '/journal/tag/book-reviews/page/2/'
    });
    // Test an address follows it to the new archive, and the website has a page there sending visitors on.
    expect(traceRedirect(renamed, '/journal/tag/reading/')?.end).toMatchObject({ kind: 'archive', to: '/journal/tag/book-reviews/' });
    const out = generateProject(publishedState(renamed));
    expect(out.has(page('/journal/tag/book-reviews/'))).toBe(true);
    expect(out.get(page('/journal/tag/reading/'))).toContain('/journal/tag/book-reviews/');
    expect(generateHostRedirects(publishedState(renamed), 'netlify')).toContain('/journal/tag/reading/ /journal/tag/book-reviews/ 301');
    // The collection's own old address in its archive folders is no clash.
    expect(validateState(renamed).filter((d) => d.code === 'ARCHIVE_ADDRESS_TAKEN' || d.code.startsWith('REDIRECT'))).toEqual([]);
  });

  it('keeps none when no export delivered the archive, and none for a term without one', () => {
    expect(run(journal(), renameTerm('tags', 'reading', 'Book reviews')).site.redirects).toBeUndefined();
    expect(run(exported(journal()), renameTerm('tags', 'plans', 'Roadmap')).site.redirects).toBeUndefined();
    // A new name keeping the ID moves nothing.
    expect(
      run(exported(journal()), { ...renameTerm('tags', 'reading', 'Books'), newTermId: 'reading' } as EditOperation).site.redirects
    ).toBeUndefined();
  });

  it('sends the oldest address straight to the newest through a second rename, and gives the address back when renamed back', () => {
    const first = run(exported(journal()), renameTerm('tags', 'reading', 'Book reviews'));
    // Renamed again without an export between: the first address leads straight to the newest.
    expect(sent(run(first, renameTerm('tags', 'book-reviews', 'Reviews')))).toEqual({
      '/journal/tag/reading/': '/journal/tag/reviews/',
      '/journal/tag/reading/page/2/': '/journal/tag/reviews/page/2/'
    });
    // With one, the address between is kept too, and neither leads through the other.
    const again = run(exported(first), renameTerm('tags', 'book-reviews', 'Reviews'));
    expect(sent(again)).toEqual({
      '/journal/tag/reading/': '/journal/tag/reviews/',
      '/journal/tag/reading/page/2/': '/journal/tag/reviews/page/2/',
      '/journal/tag/book-reviews/': '/journal/tag/reviews/',
      '/journal/tag/book-reviews/page/2/': '/journal/tag/reviews/page/2/'
    });
    expect(traceRedirect(again, '/journal/tag/reading/')?.hops).toHaveLength(1);
    // Back to its first name, the archive has its address again; the one between leads to it.
    const back = run(exported(again), renameTerm('tags', 'reviews', 'Reading'));
    expect((back.site.redirects ?? []).some((r) => r.from.startsWith('/journal/tag/reading/'))).toBe(false);
    expect(sent(back)).toEqual({
      '/journal/tag/book-reviews/': '/journal/tag/reading/',
      '/journal/tag/book-reviews/page/2/': '/journal/tag/reading/page/2/',
      '/journal/tag/reviews/': '/journal/tag/reading/',
      '/journal/tag/reviews/page/2/': '/journal/tag/reading/page/2/'
    });
  });

  it('works for categories and a grouping of the collection’s own', () => {
    const s = run(
      journal(),
      {
        type: 'collection.update',
        collectionId: 'posts',
        taxonomies: {
          categories: { label: 'Categories', terms: { news: { label: 'News' } } },
          tags: { label: 'Tags', terms: { reading: { label: 'Reading' }, plans: { label: 'Plans' } } },
          topics: { label: 'Topics', terms: { craft: { label: 'Craft' } } }
        }
      } as EditOperation,
      {
        type: 'entry.update',
        collectionId: 'posts',
        entryId: 'en_one',
        terms: { categories: ['news'], topics: ['craft'] }
      } as EditOperation
    );
    const renamed = run(exported(s), renameTerm('categories', 'news', 'Studio news'), renameTerm('topics', 'craft', 'Making'));
    expect(sent(renamed)).toMatchObject({
      '/journal/category/news/': '/journal/category/studio-news/',
      '/journal/category/news/page/2/': '/journal/category/studio-news/page/2/',
      '/journal/topics/craft/': '/journal/topics/making/'
    });
  });

  it('waits, every page, while only drafts are filed under it, and works again once they are published', () => {
    const draft = (entryId: string, d: boolean) => ({ type: 'entry.update', collectionId: 'posts', entryId, draft: d }) as EditOperation;
    const drafted = run(exported(journal()), draft('en_one', true), draft('en_two', true), renameTerm('tags', 'reading', 'Book reviews'));
    expect(drafted.site.redirects).toEqual([
      { from: '/journal/tag/reading/', to: '/journal/tag/book-reviews/', archiveOf: 'posts' },
      { from: '/journal/tag/reading/page/2/', to: '/journal/tag/book-reviews/page/2/', archiveOf: 'posts' }
    ]);
    // Left out of the website meanwhile, with no warning.
    expect(sent(drafted)).toEqual({});
    expect(resolveRedirects(drafted, 'website').problems.map((p) => p.kind)).toEqual(['pending', 'pending']);
    expect(validateState(drafted).filter((d) => d.code.startsWith('REDIRECT'))).toEqual([]);
    const back = run(drafted, draft('en_one', false), draft('en_two', false));
    expect(sent(back)).toEqual({
      '/journal/tag/reading/': '/journal/tag/book-reviews/',
      '/journal/tag/reading/page/2/': '/journal/tag/book-reviews/page/2/'
    });
    // With one of them published, the archive has one page: its later page's old address is left.
    const one = run(exported(journal()), draft('en_two', true), renameTerm('tags', 'reading', 'Book reviews'));
    expect(one.site.redirects).toEqual([{ from: '/journal/tag/reading/', to: '/journal/tag/book-reviews/', archiveOf: 'posts' }]);
  });

  it('stays with the term that had it when the old name is used again, and gives way to a live archive there', () => {
    const renamed = run(exported(journal()), renameTerm('tags', 'reading', 'Book reviews'));
    // A new Reading with no published post: the old address still leads to Book reviews.
    const reused = run(renamed, {
      type: 'collection.createTerm',
      collectionId: 'posts',
      taxonomyId: 'tags',
      label: 'Reading'
    } as EditOperation);
    expect(reused.collections.posts.settings.taxonomies!.tags.terms.reading).toEqual({ label: 'Reading' });
    expect(sent(reused)['/journal/tag/reading/']).toBe('/journal/tag/book-reviews/');
    // Once a post filed under it is published, its archive is what the website has there.
    const live = run(reused, post('en_three', 'Three', '2026-04-04', { tags: ['reading'] }));
    expect(sent(live)['/journal/tag/reading/']).toBeUndefined();
    expect(traceRedirect(live, '/journal/tag/reading/')?.end).toMatchObject({ kind: 'archive', to: '/journal/tag/reading/' });
    expect(generateProject(publishedState(live)).get(page('/journal/tag/reading/'))).toContain('Three');
    expect(validateState(live).filter((d) => d.code === 'ARCHIVE_ADDRESS_TAKEN')).toEqual([]);
    // Renaming the new Reading leaves the address with the term visitors were first given it for.
    const moved = run(live, renameTerm('tags', 'reading', 'Novels'));
    expect(sent(moved)['/journal/tag/reading/']).toBe('/journal/tag/book-reviews/');
  });

  it('never leads two terms that swap IDs into each other', () => {
    const swapped = run(
      exported(journal()),
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_plan', draft: false } as EditOperation,
      renameTerm('tags', 'reading', 'Spare')
    );
    const s = run(exported(swapped), renameTerm('tags', 'plans', 'Reading'), renameTerm('tags', 'spare', 'Plans'));
    // Each first page has a live archive again, so only what the archive there no longer has is sent on: the
    // original Reading's second page, and the address it had in between, lead to it as Plans.
    expect(sent(s)).toEqual({
      '/journal/tag/reading/page/2/': '/journal/tag/plans/page/2/',
      '/journal/tag/spare/': '/journal/tag/plans/',
      '/journal/tag/spare/page/2/': '/journal/tag/plans/page/2/'
    });
    expect(resolveRedirects(s, 'website').problems.filter((p) => p.kind === 'loop')).toEqual([]);
    // Nor once every post is a draft and no archive is there to hide a loop.
    const drafted = run(
      s,
      ...['en_one', 'en_two', 'en_plan'].map(
        (id) => ({ type: 'entry.update', collectionId: 'posts', entryId: id, draft: true }) as EditOperation
      )
    );
    expect(resolveRedirects(drafted, 'website').problems.filter((p) => p.kind === 'loop' || p.kind === 'self')).toEqual([]);
  });

  it('follows the collection when it moves, and stays when it moves back', () => {
    const renamed = run(exported(journal()), renameTerm('tags', 'reading', 'Book reviews'));
    const moved = run(renamed, { type: 'collection.update', collectionId: 'posts', route: '/notes/' } as EditOperation);
    expect(sent(moved)).toMatchObject({ '/journal/tag/reading/': '/notes/tag/book-reviews/' });
    const back = run(moved, { type: 'collection.update', collectionId: 'posts', route: '/journal/' } as EditOperation);
    expect(sent(back)).toMatchObject({ '/journal/tag/reading/': '/journal/tag/book-reviews/' });
    // Turning its term archives off and on again, or adding a grouping, keeps it too.
    const toggled = run(
      back,
      { type: 'collection.update', collectionId: 'posts', termArchives: false } as EditOperation,
      { type: 'collection.update', collectionId: 'posts', termArchives: true } as EditOperation
    );
    expect(sent(toggled)).toMatchObject({ '/journal/tag/reading/': '/journal/tag/book-reviews/' });
  });

  it('leads to the new archive under a base path in Test an address', () => {
    const s = run(exported(journal()), { type: 'site.update', baseUrl: 'https://example.com/studio' } as EditOperation);
    const renamed = run(exported(s), renameTerm('tags', 'reading', 'Book reviews'));
    const trace = traceRedirect(renamed, 'https://example.com/studio/journal/tag/reading/');
    expect(trace?.end).toMatchObject({ kind: 'archive', to: '/journal/tag/book-reviews/' });
  });
});

describe("an old address in a collection's archive folders, kept by hand", () => {
  const add = (from: string, to: string, extra: Record<string, unknown> = {}) =>
    ({ type: 'redirect.add', from, to, ...extra }) as EditOperation;
  // Renamed before the first export: nothing kept it, so the author does.
  const renamed = () => run(journal(), renameTerm('tags', 'reading', 'Book reviews'));

  it('can lead from where no archive page is to one of the collection’s archive pages, which it then keeps', () => {
    const s = run(renamed(), add('/journal/tag/reading/', '/journal/tag/book-reviews/'));
    expect(s.site.redirects).toEqual([
      { from: '/journal/tag/reading/', custom: true, to: '/journal/tag/book-reviews/', archiveOf: 'posts' }
    ]);
    expect(sent(s)).toEqual({ '/journal/tag/reading/': '/journal/tag/book-reviews/' });
    expect(traceRedirect(s, '/journal/tag/reading/')?.end).toMatchObject({ kind: 'archive', to: '/journal/tag/book-reviews/' });
    expect(validateState(s).filter((d) => d.code === 'ARCHIVE_ADDRESS_TAKEN' || d.code.startsWith('REDIRECT'))).toEqual([]);
    // A later page, and the collection's index.
    const more = run(s, add('/journal/tag/reading/page/2/', '/journal/tag/book-reviews/page/2/'), add('/journal/tag/gone/', '/journal/'));
    expect(sent(more)).toMatchObject({
      '/journal/tag/reading/page/2/': '/journal/tag/book-reviews/page/2/',
      '/journal/tag/gone/': '/journal/'
    });
    // It follows the collection when it moves.
    const moved = run(s, { type: 'collection.update', collectionId: 'posts', route: '/notes/' } as EditOperation);
    expect(sent(moved)).toMatchObject({ '/journal/tag/reading/': '/notes/tag/book-reviews/' });
  });

  it('is refused where an archive page is, or will be, and anywhere but the collection’s archive', () => {
    const s = renamed();
    expect(() => run(s, add('/journal/tag/book-reviews/', '/journal/'))).toThrow(/archive pages\. Choose another address/);
    expect(() => run(s, add('/journal/tag/book-reviews/page/2/', '/journal/'))).toThrow(/archive pages\. Choose another address/);
    // A term only drafts are filed under will have its archive there.
    expect(() => run(s, add('/journal/tag/plans/', '/journal/'))).toThrow(/archive pages\. Choose another address/);
    expect(() => run(s, add('/journal/tag/reading/', '/about/'))).toThrow(/can only lead to one of them, such as \/journal\//);
    expect(() => run(s, add('/journal/tag/reading/', '/journal/tag/nothing/'))).toThrow(/can only lead to one of them/);
    expect(() => run(s, add('/journal/tag/reading/', 'https://elsewhere.example/'))).toThrow(/can only lead to one of them/);
  });

  it('can be pasted into Import redirects, and is added as the preview says', () => {
    const s = renamed();
    const plan = planRedirectImport(
      s,
      parseRedirectImport('/journal/tag/reading/ /journal/tag/book-reviews/\n/journal/tag/book-reviews/ /journal/')
    );
    expect(plan.rows.map((r) => ('problem' in r ? r.problem : undefined))).toEqual([
      undefined,
      expect.stringMatching(/archive pages\. Choose another address/)
    ]);
    const added = run(s, ...(plan.ops as EditOperation[]));
    expect(sent(added)).toEqual({ '/journal/tag/reading/': '/journal/tag/book-reviews/' });
  });
});
