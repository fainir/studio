/**
 * A WordPress export doesn't name the page that listed the site's latest posts, as its database does (`page_for_posts`),
 * so its review offers the author its published pages to name it from (#6127). The page named is treated as a
 * database's is: left out of the pages, its menu links and the links in the text sent to the collection's index, and
 * its old address kept for the index. No page is ever taken for it unasked, however empty.
 */
import { describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { wordpressSource, type WordPressSourceOptions } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { importedPageId } from '../../src/main/posts-import/source';
import { checkPlan, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { page, postsPageExport } from './fixtures/posts-import/wordpress-posts-page';

const fresh = () => createStarterState('business', 'Riverside Bakery', false);
const pagesOf = (state: ProjectState) => Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));

const source = (state: ProjectState, opts: Partial<WordPressSourceOptions> = {}) =>
  wordpressSource(readWxr(postsPageExport(), 'export.xml'), {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: pagesOf(state),
    withPages: true,
    readFrom: 'export',
    ...opts
  });

const linksOf = (body: unknown) => JSON.stringify(body).match(/"link":\{[^}]*\}/g);

describe('naming an export’s old posts page (#6127)', () => {
  it('offers its published pages but the front page and a draft, and takes none for the posts page unasked', async () => {
    const src = await source(fresh());
    expect(src.postsPageOffer).toEqual({
      pages: [
        { id: '2', title: 'About us', oldPath: '/about/' },
        { id: '23', title: 'Clay journal', oldPath: '/journal/' },
        { id: '24', title: 'Notes', oldPath: '/notes/' }
      ]
    });
    expect(src.postsPage).toBeUndefined();
    // Empty as it is, Clay journal comes in as a page, as Notes does.
    expect(src.pages?.map((p) => p.title)).toEqual(['About us', 'Home', 'Clay journal', 'Notes', 'Coming soon']);
    expect(src.menus?.[0].items.find((it) => it.id === '109')?.target).toMatchObject({ kind: 'page' });
    expect(src.menus?.[1].items.find((it) => it.id === '110')?.target).toMatchObject({ kind: 'page' });
    expect(postImportPreview('r', planPostImport(fresh(), src, '2026-12-14')).postsPage).toEqual({
      pages: [
        { id: '2', title: 'About us', path: '/about/' },
        { id: '23', title: 'Clay journal', path: '/journal/' },
        { id: '24', title: 'Notes', path: '/notes/' }
      ],
      chosen: null
    });
  });

  it('treats the page named as a database’s posts page: its menu link, links and old address go to the index', async () => {
    const state = fresh();
    const src = await source(state, { chosenPostsPage: '23' });
    expect(src.postsPage).toEqual({ id: '23', oldPath: '/journal/' });
    // Still offered, as the one chosen, so the author can choose again.
    expect(src.postsPageOffer?.chosen).toBe('23');
    expect(src.postsPageOffer?.pages.map((p) => p.id)).toEqual(['2', '23', '24']);
    expect(src.pages?.map((p) => p.title)).toEqual(['About us', 'Home', 'Notes', 'Coming soon']);
    expect(src.skipped).toContain('The page “Clay journal”: it listed the site’s latest posts, which the collection’s index lists here.');
    expect(src.menus?.[0].items.find((it) => it.id === '109')).toMatchObject({
      label: 'Clay journal',
      target: { kind: 'index', postType: 'post', postsPage: true }
    });
    // A custom link to its old address goes there too, not back to the old site.
    expect(src.menus?.[1].items.find((it) => it.id === '110')?.target).toEqual({ kind: 'index', postType: 'post', postsPage: true });

    const plan = planPostImport(state, src, '2026-12-14', { frontPage: 'replace' });
    expect(postImportPreview('r', plan).postsPage).toMatchObject({
      pages: [{ id: '2' }, { id: '23', title: 'Clay journal', path: '/journal/' }, { id: '24' }],
      chosen: '23'
    });
    const kiln = plan.posts.find((p) => p.title === 'Kiln day')!;
    expect(linksOf(kiln.body)).toEqual(['"link":{"type":"collection","target":"posts"}', '"link":{"type":"collection","target":"posts"}']);
    expect(plan.oldSiteLinks.some((l) => l.url.includes('journal') || l.url.includes('page_id'))).toBe(false);
    expect(plan.archiveRedirects).toContainEqual({ from: '/journal/', to: '/blog/' });

    const chosen = selectPlan(plan, 'skip');
    const menus = checkPlan(state, chosen);
    expect(chosen.problems).toEqual([]);
    expect(menus[0].preview.items.find((it) => it.label === 'Clay journal')).toEqual({ label: 'Clay journal', depth: 0, to: '/blog/' });
    expect(JSON.stringify(menus[0].rows.header?.links)).toContain('"link":{"type":"collection","target":"posts"}');
    const after = applyOperations(state, planOperations(chosen, new Map())).state;
    expect(Object.values(after.pages).map((p) => p.title)).not.toContain('Clay journal');
    expect(Object.values(after.pages).map((p) => p.title)).toContain('Notes');
    expect((after.site.redirects ?? []).find((r) => r.from === '/journal/')).toMatchObject({ to: '/blog/' });
  });

  it('takes no page it doesn’t offer: the front page, a post, a page in the trash or one an earlier import brought', async () => {
    for (const id of ['25', '26', '12', '3', '999', 'abc']) {
      const src = await source(fresh(), { chosenPostsPage: id });
      expect([id, src.postsPage, src.postsPageOffer?.chosen]).toEqual([id, undefined, undefined]);
    }
    expect((await source(fresh(), { chosenPostsPage: '25' })).pages?.find((p) => p.title === 'Home')?.frontPage).toBe(true);
    // Brought before as a page, Clay journal stays that page, updated as one: never offered, never taken.
    const state = fresh();
    const site = 'https://riverside.example';
    const here = { ...pagesOf(state), [importedPageId(site, '23')]: { id: 'pg_journal', route: '/journal/' } };
    const again = await source(state, { chosenPostsPage: '23', pages: here });
    expect(again.postsPage).toBeUndefined();
    expect(again.postsPageOffer?.pages.map((p) => p.id)).toEqual(['2', '24']);
    expect(again.pages?.map((p) => p.title)).toContain('Clay journal');
  });

  it('offers no page whose ID a post has, takes the first of two pages with one ID, and offers the one named past the most', async () => {
    const read = (extra: string, chosenPostsPage?: string) =>
      wordpressSource(readWxr(postsPageExport().replace('</channel>', `${extra}</channel>`), 'export.xml'), {
        label: 'export.xml',
        pictures: folderLookup('/nowhere', '/nowhere'),
        pages: pagesOf(fresh()),
        withPages: true,
        readFrom: 'export',
        ...(chosenPostsPage ? { chosenPostsPage } : {})
      });
    // Post 12 has the ID: a link by it goes to the post, so the page is never the index.
    const shared = await read(page(12, 'Workshop', 'https://riverside.example/workshop/'), '12');
    expect([shared.postsPageOffer?.pages.some((p) => p.id === '12'), shared.postsPage]).toEqual([false, undefined]);
    const twice = await read(page(23, 'Journal copy', 'https://riverside.example/journal-copy/'), '23');
    expect(twice.postsPage).toEqual({ id: '23', oldPath: '/journal/' });
    expect(twice.postsPageOffer?.pages.filter((p) => p.id === '23')).toEqual([{ id: '23', title: 'Clay journal', oldPath: '/journal/' }]);
    expect(twice.pages?.map((p) => p.title)).not.toContain('Journal copy');
    // The list stops at the most an import brings, but the page named stays in it.
    const many = Array.from({ length: 200 }, (_, i) => page(1000 + i, `Page ${i}`, `https://riverside.example/page-${i}/`)).join('');
    const last = await read(many, '1199');
    expect(last.postsPage?.id).toBe('1199');
    expect(last.postsPageOffer?.pages.length).toBe(201);
    expect(last.postsPageOffer?.pages.at(-1)?.id).toBe('1199');
    expect((await read(many)).postsPageOffer?.pages.length).toBe(200);
  });

  it('offers the choice only while the collection has an index to take the page’s place, or a page is named', async () => {
    const state = applyOperations(fresh(), [
      {
        type: 'collection.create',
        collectionId: 'news',
        name: 'News',
        kind: 'editorial',
        route: '/news/',
        pages: { detail: true, archive: false }
      }
    ]).state;
    const plan = (chosenPostsPage?: string) =>
      source(state, chosenPostsPage ? { chosenPostsPage } : {}).then((src) =>
        postImportPreview('r', planPostImport(state, src, '2026-12-14', { collectionId: 'news' }))
      );
    expect((await plan()).postsPage).toBeUndefined();
    expect((await plan()).problems).toEqual([]);
    // Named meanwhile, it is still offered, to be let go of, and the import waits for that rather than lose the page.
    const named = await plan('23');
    expect(named.postsPage?.chosen).toBe('23');
    expect(named.problems).toContain(
      '“Clay journal” is named as the old posts page, but News has no index page on the website to take its place. Choose None of these pages for it.'
    );
  });

  it('keeps the menu’s link to the page named when the posts aren’t chosen but the collection has its index', async () => {
    const state = applyOperations(fresh(), [
      {
        type: 'collection.create',
        collectionId: 'news',
        name: 'News',
        kind: 'editorial',
        route: '/news/',
        pages: { detail: true, archive: true }
      }
    ]).state;
    const src = await source(state, { chosenPostsPage: '23', postTypes: [] });
    expect(src.posts).toEqual([]);
    const plan = selectPlan(planPostImport(state, src, '2026-12-14', { collectionId: 'news' }), 'skip');
    const [main] = checkPlan(state, plan);
    expect(plan.problems).toEqual([]);
    expect(main.preview.items.find((it) => it.label === 'Clay journal')).toEqual({ label: 'Clay journal', depth: 0, to: '/news/' });
    expect(JSON.stringify(main.rows.header?.links)).toContain('"link":{"type":"collection","target":"news"}');
  });

  it('offers nothing without the pages, and nothing from a source whose database names its posts page', async () => {
    const posts = await source(fresh(), { withPages: false, chosenPostsPage: '23' });
    expect([posts.postsPageOffer, posts.postsPage]).toEqual([undefined, undefined]);
    // A database's own settings (#4102) say which page it is, or that there is none: the choice is never offered there.
    const site = readWxr(postsPageExport(), 'export.xml');
    const dumped = await wordpressSource(
      { ...site, options: new Map([['show_on_front', 'posts']]) },
      {
        label: 'site.sql',
        pictures: folderLookup('/nowhere', '/nowhere'),
        pages: pagesOf(fresh()),
        withPages: true,
        readFrom: 'dump',
        chosenPostsPage: '23'
      }
    );
    expect([dumped.postsPageOffer, dumped.postsPage]).toEqual([undefined, undefined]);
  });
});
