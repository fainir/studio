/**
 * Two WordPress terms of one taxonomy that share a name (#6282): child categories called Field notes under Waterfront
 * and under Neighbourhoods, each with a slug, an archive and posts of its own. They stay two terms here, each named so
 * an author can tell them apart, each post filed under its own, and each old archive address going to its own archive,
 * from an export and from a database alike; a menu's link to one reaches that one, and importing again adds neither.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { checkPlan, planOperations, planPostImport, selectPlan, type PostImportPlan } from '../../src/main/posts-import/plan';
import { MAX_TERMS } from '@engine/collections';
import { namesakeLabel, namesakeLabels, namesakeNumbered, type ParsedSource } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-shared-names-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const field = (k: string, v: string) => `<${k}>${cdata(v)}</${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`;
const filed = (domain: string, nicename: string, label: string) =>
  `<category domain="${domain}" nicename="${nicename}">${cdata(label)}</category>`;
const category = (id: number, slug: string, name: string, parent = '') =>
  `<wp:category><wp:term_id>${id}</wp:term_id>${field('wp:category_nicename', slug)}${field('wp:category_parent', parent)}${field('wp:cat_name', name)}</wp:category>`;
const post = (id: number, title: string, slug: string, terms: string) =>
  `<item>${field('title', title)}${field('link', `https://dispatch.example/${slug}/`)}<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'post')}${field('wp:post_name', slug)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-11-02 10:00:00')}${field('wp:post_date_gmt', '2026-11-02 10:00:00')}<content:encoded>${cdata('<p>Text.</p>')}</content:encoded>${terms}</item>`;
const menuItem = (id: number, objectId: number) =>
  `<item>${field('title', '')}<wp:post_id>${id}</wp:post_id>${field('wp:status', 'publish')}${field('wp:post_type', 'nav_menu_item')}<wp:menu_order>1</wp:menu_order>${filed('nav_menu', 'header', 'Header')}${meta('_menu_item_type', 'taxonomy')}${meta('_menu_item_menu_item_parent', '0')}${meta('_menu_item_object_id', String(objectId))}${meta('_menu_item_object', 'category')}${meta('_menu_item_target', '')}${meta('_menu_item_url', '')}</item>`;

const DISPATCH = `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Dispatch</title><link>https://dispatch.example</link><wp:base_site_url>https://dispatch.example</wp:base_site_url><wp:base_blog_url>https://dispatch.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
  category(2, 'waterfront', 'Waterfront'),
  category(3, 'neighbourhoods', 'Neighbourhoods'),
  category(4, 'field-notes-waterfront', 'Field notes', 'waterfront'),
  category(5, 'field-notes-neighbourhoods', 'Field notes', 'neighbourhoods'),
  `<wp:term><wp:term_id>9</wp:term_id>${field('wp:term_taxonomy', 'nav_menu')}${field('wp:term_slug', 'header')}${field('wp:term_name', 'Header')}</wp:term>`,
  post(11, 'Harbour wall repairs', 'harbour-wall-repairs', filed('category', 'field-notes-waterfront', 'Field notes')),
  post(12, 'A new bakery on Long Street', 'new-bakery', filed('category', 'field-notes-neighbourhoods', 'Field notes')),
  menuItem(20, 5)
].join('')}</channel></rss>`;

const state = createStarterState('business', 'Dispatch', false);
const pages = Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const lookup = () => {
  const dir = mkdtempSync(join(scratch, 'pictures-'));
  return folderLookup(dir, realpathSync(dir));
};

async function readExport(text: string): Promise<ParsedSource> {
  return wordpressSource(readWxr(text, 'export.xml'), { label: 'export.xml', pictures: lookup(), pages, readFrom: 'export' });
}

async function fromExport(): Promise<ParsedSource> {
  return wordpressSource(readWxr(DISPATCH, 'export.xml'), { label: 'export.xml', pictures: lookup(), pages, readFrom: 'export' });
}

/** The site read again from its database's dump, with its category base `desk`. */
async function fromDump(): Promise<ParsedSource> {
  const bytes = Buffer.from(
    dumpOfSite(readWxr(DISPATCH, 'export.xml'), { structure: '/%postname%/', options: [['category_base', 'desk']] }),
    'utf8'
  );
  const site = await readDumpSite(() =>
    (async function* () {
      yield new Uint8Array(bytes);
    })()
  );
  return wordpressSource(site, { label: 'dump.sql', pictures: lookup(), pages, readFrom: 'dump' });
}

function imported(at: ProjectState, plan: PostImportPlan): ProjectState {
  expect(plan.problems).toEqual([]);
  checkPlan(at, plan);
  expect(plan.problems).toEqual([]);
  return applyOperations(at, planOperations(plan, new Map(plan.media.map((m) => [m.key, m.key])), [], { site: at.site })).state;
}

/** Each post of the Blog by its title, with the categories it is filed under. */
const filedUnder = (at: ProjectState) =>
  Object.fromEntries(
    Object.values(at.collections)
      .flatMap((c) => Object.values(c.entries))
      .map((e) => [e.title, e.terms?.categories ?? []])
  );

/** The project with the import's Blog and no posts in it, its categories `terms`, as an author may have made them. */
async function blogWithin(): Promise<ProjectState> {
  return imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
}
let blogBase: ProjectState | undefined;
const blogWith = (terms: Record<string, { label: string }>) => {
  const at = structuredClone(blogBase!);
  const blog = Object.values(at.collections)[0];
  blog.entries = {};
  blog.settings.taxonomies!.categories.terms = terms;
  return at;
};

/** A term's WordPress term as the import records it: the site and the slug. */
const wp = (slug: string) => `https://dispatch.example ${slug}`;

const TERMS = {
  'field-notes-waterfront': { label: 'Field notes (Waterfront)', wordpressSlug: wp('field-notes-waterfront') },
  'field-notes-neighbourhoods': { label: 'Field notes (Neighbourhoods)', wordpressSlug: wp('field-notes-neighbourhoods') }
};
/** The categories they are under, each post filed under its own's parent too (#6285). */
const PARENTS = {
  waterfront: { label: 'Waterfront', wordpressSlug: wp('waterfront') },
  neighbourhoods: { label: 'Neighbourhoods', wordpressSlug: wp('neighbourhoods') }
};

describe('WordPress terms that share a name (#6282)', () => {
  beforeAll(async () => {
    blogBase = await blogWithin();
  });

  it('reads the name of the term each is under', async () => {
    const [harbour, bakery] = (await fromExport()).posts;
    expect(harbour.categories).toEqual([
      { label: 'Field notes', slug: 'field-notes-waterfront', parent: 'Waterfront', namesake: true },
      { label: 'Waterfront', slug: 'waterfront', inherited: true }
    ]);
    expect(bakery.categories).toEqual([
      { label: 'Field notes', slug: 'field-notes-neighbourhoods', parent: 'Neighbourhoods', namesake: true },
      { label: 'Neighbourhoods', slug: 'neighbourhoods', inherited: true }
    ]);
  });

  it.each([
    ['an export', fromExport, '/category'],
    ['a database', fromDump, '/desk']
  ])('keeps them two terms, each post under its own and each archive address going to its own, from %s', async (_, read, base) => {
    const plan = planPostImport(state, await read(), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies!.categories.terms).toEqual({ ...TERMS, ...PARENTS });
    const terms = Object.fromEntries(plan.posts.map((p) => [p.title, p.terms.categories]));
    expect(terms).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
    // Each at its parent's address, going to its own archive.
    const redirects = plan.archiveRedirects.map((r) => [r.from, r.to]);
    expect(redirects).toContainEqual([`${base}/waterfront/field-notes-waterfront/`, '/blog/category/field-notes-waterfront/']);
    expect(redirects).toContainEqual([`${base}/neighbourhoods/field-notes-neighbourhoods/`, '/blog/category/field-notes-neighbourhoods/']);
  });

  it('sends a menu’s link to the second to the second', async () => {
    const plan = planPostImport(state, await fromExport(), '2026-12-14');
    expect(plan.menus?.[0]?.items[0]).toMatchObject({
      link: { type: 'collection', term: { taxonomy: 'categories', id: 'field-notes-neighbourhoods' } }
    });
  });

  it('files the posts under the same two terms when imported again, adding none', async () => {
    const source = await fromExport();
    const once = imported(state, planPostImport(state, source, '2026-12-14'));
    const again = planPostImport(once, await fromExport(), '2026-12-15');
    expect(again.problems).toEqual([]);
    // The collection's groupings are left as they are.
    expect(again.taxonomies).toBeNull();
    expect(once.collections[again.collection.id].settings.taxonomies?.categories.terms).toEqual({ ...TERMS, ...PARENTS });
    expect(Object.fromEntries(again.posts.map((p) => [p.title, p.terms.categories]))).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
    // Updating the posts already here leaves each under its own.
    const twice = imported(once, selectPlan(again, 'update'));
    expect(filedUnder(twice)).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
  });

  it('keeps each post under its own when a later import brings the posts of only one of them', async () => {
    const once = imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
    // The site still defines both: the export of one's posts names the other among its categories.
    const harbourOnly = DISPATCH.replace(/<item><title><!\[CDATA\[A new bakery[\s\S]*?<\/item>/, '');
    const source = await wordpressSource(readWxr(harbourOnly, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    const plan = planPostImport(once, source, '2026-12-15');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies).toBeNull();
    expect(plan.posts.map((p) => [p.title, p.terms.categories])).toEqual([
      ['Harbour wall repairs', ['field-notes-waterfront', 'waterfront']]
    ]);
    expect(filedUnder(imported(once, selectPlan(plan, 'update')))).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
  });

  it('keeps a post under its own when an export of it alone no longer names the other', async () => {
    const once = imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
    const scoped = DISPATCH.replace(category(5, 'field-notes-neighbourhoods', 'Field notes', 'neighbourhoods'), '')
      .replace(/<item><title><!\[CDATA\[A new bakery[\s\S]*?<\/item>/, '')
      .replace(menuItem(20, 5), '');
    const plan = planPostImport(once, await readExport(scoped), '2026-12-15');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies).toBeNull();
    expect(plan.posts.map((p) => [p.title, p.terms.categories])).toEqual([
      ['Harbour wall repairs', ['field-notes-waterfront', 'waterfront']]
    ]);
  });

  it('moves a post to the other when the site moved it there', async () => {
    const once = imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
    const moved = DISPATCH.replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'field-notes-neighbourhoods', 'Field notes')
    );
    const plan = planPostImport(once, await readExport(moved), '2026-12-15');
    expect(plan.problems).toEqual([]);
    expect(filedUnder(imported(once, selectPlan(plan, 'update')))).toEqual({
      'Harbour wall repairs': ['field-notes-neighbourhoods', 'neighbourhoods'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
    expect(plan.menus?.[0]?.items[0]).toMatchObject({
      link: { type: 'collection', term: { taxonomy: 'categories', id: 'field-notes-neighbourhoods' } }
    });
  });

  it('keeps them apart when imported in two batches, though their parents share a name too', async () => {
    const centres = DISPATCH.replace(category(2, 'waterfront', 'Waterfront'), category(2, 'waterfront', 'Centre')).replace(
      category(3, 'neighbourhoods', 'Neighbourhoods'),
      category(3, 'neighbourhoods', 'Centre')
    );
    const only = (title: string) =>
      centres.replace(new RegExp(`<item><title><!\\[CDATA\\[${title}[\\s\\S]*?<\\/item>`), '').replace(menuItem(20, 5), '');
    const first = imported(state, planPostImport(state, await readExport(only('A new bakery')), '2026-12-14'));
    const plan = planPostImport(first, await readExport(only('Harbour wall')), '2026-12-15');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies!.categories.terms).toEqual({
      'field-notes-waterfront': { label: 'Field notes (Centre)', wordpressSlug: wp('field-notes-waterfront') },
      'field-notes-neighbourhoods': { label: 'Field notes (field-notes-neighbourhoods)', wordpressSlug: wp('field-notes-neighbourhoods') }
    });
    expect(filedUnder(imported(first, plan))).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods']
    });
  });

  it('keeps them apart when two exports each name only their own', async () => {
    const without = (title: string, cat: string) =>
      DISPATCH.replace(new RegExp(`<item><title><!\\[CDATA\\[${title}[\\s\\S]*?<\\/item>`), '')
        .replace(cat, '')
        .replace(menuItem(20, 5), '');
    const first = imported(
      state,
      planPostImport(
        state,
        await readExport(without('A new bakery', category(5, 'field-notes-neighbourhoods', 'Field notes', 'neighbourhoods'))),
        '2026-12-14'
      )
    );
    const plan = planPostImport(
      first,
      await readExport(without('Harbour wall', category(4, 'field-notes-waterfront', 'Field notes', 'waterfront'))),
      '2026-12-15'
    );
    expect(plan.problems).toEqual([]);
    expect(filedUnder(imported(first, plan))).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
  });

  it('never files another site’s posts under a term of the same slug', async () => {
    const once = imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
    const other = DISPATCH.replaceAll('https://dispatch.example', 'https://harbour.example')
      .replace(filed('category', 'field-notes-waterfront', 'Field notes'), filed('category', 'field-notes-waterfront', 'Quay diary'))
      .replace(
        category(4, 'field-notes-waterfront', 'Field notes', 'waterfront'),
        category(4, 'field-notes-waterfront', 'Quay diary', 'waterfront')
      );
    const plan = planPostImport(once, await readExport(other), '2026-12-15');
    const harbour = plan.posts.find((p) => p.title === 'Harbour wall repairs')!;
    expect(harbour.terms.categories).not.toContain('field-notes-waterfront');
    expect(plan.taxonomies!.categories.terms[harbour.terms.categories![0]].label).toBe('Quay diary');
  });

  it('keeps the WordPress term a term was made of through an edit that leaves it out', async () => {
    const once = imported(state, planPostImport(state, await fromExport(), '2026-12-14'));
    const blog = Object.values(once.collections)[0];
    const renamed = applyOperations(once, [
      {
        type: 'collection.update',
        collectionId: blog.settings.id,
        taxonomies: {
          ...blog.settings.taxonomies,
          categories: {
            label: 'Categories',
            terms: {
              ...PARENTS,
              'field-notes-waterfront': { label: 'Harbour notes' },
              'field-notes-neighbourhoods': { label: 'Street notes' }
            }
          }
        }
      } as EditOperation
    ]).state;
    expect(Object.values(renamed.collections)[0].settings.taxonomies!.categories.terms).toEqual({
      ...PARENTS,
      'field-notes-waterfront': { label: 'Harbour notes', wordpressSlug: wp('field-notes-waterfront') },
      'field-notes-neighbourhoods': { label: 'Street notes', wordpressSlug: wp('field-notes-neighbourhoods') }
    });
    // Imported again, each post stays under its own, whatever it is called now.
    const again = planPostImport(renamed, await fromExport(), '2026-12-15');
    expect(again.taxonomies).toBeNull();
    expect(Object.fromEntries(again.posts.map((p) => [p.title, p.terms.categories]))).toEqual({
      'Harbour wall repairs': ['field-notes-waterfront', 'waterfront'],
      'A new bakery on Long Street': ['field-notes-neighbourhoods', 'neighbourhoods']
    });
  });

  it('never fills a term made by hand whose ID is a slug but whose name is another’s', async () => {
    const byHand = blogWith({ 'field-notes-waterfront': { label: 'Harbour' } });
    const plan = planPostImport(byHand, await fromExport(), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies!.categories.terms).toEqual({
      'field-notes-waterfront': { label: 'Harbour' },
      'field-notes-waterfront-2': { label: 'Field notes (Waterfront)', wordpressSlug: wp('field-notes-waterfront') },
      'field-notes-neighbourhoods': { label: 'Field notes (Neighbourhoods)', wordpressSlug: wp('field-notes-neighbourhoods') },
      ...PARENTS
    });
    expect(plan.posts.find((p) => p.title === 'Harbour wall repairs')?.terms.categories).toEqual([
      'field-notes-waterfront-2',
      'waterfront'
    ]);
  });

  it('never files a site’s posts under the terms of a site at its address in another case', async () => {
    const source = await fromExport();
    const at = (path: string): ParsedSource => ({ ...source, siteKey: `https://dispatch.example/${path}` });
    const once = imported(state, planPostImport(state, at('News'), '2026-12-14'));
    const plan = planPostImport(once, at('news'), '2026-12-15');
    expect(plan.posts.find((p) => p.title === 'Harbour wall repairs')?.terms.categories).not.toContain('field-notes-waterfront');
  });

  it('keeps a parent whose name is the one the import gave a namesake', async () => {
    const logged = DISPATCH.replace(
      category(4, 'field-notes-waterfront', 'Field notes', 'waterfront'),
      category(4, 'field-notes-waterfront', 'Field notes', 'waterfront') +
        category(8, 'harbour-log', 'Field notes (Waterfront)') +
        category(9, 'quay', 'Quay', 'harbour-log')
    ).replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'field-notes-waterfront', 'Field notes') + filed('category', 'quay', 'Quay')
    );
    const plan = planPostImport(state, await readExport(logged), '2026-12-14');
    expect(plan.problems).toEqual([]);
    const harbour = plan.posts.find((p) => p.title === 'Harbour wall repairs')!.terms.categories!;
    expect(harbour.map((id) => plan.taxonomies!.categories.terms[id].label)).toEqual([
      'Field notes (Waterfront)',
      'Quay',
      'Waterfront',
      'Field notes (Waterfront) (harbour-log)'
    ]);
  });

  it('numbers a namesake by a slug of any script, always keeping the number', () => {
    const slug = `${'\u{20000}'.repeat(10)}abcdefghijklmnopqrst`;
    const names = namesakeLabels('Notes', undefined, slug);
    expect(new Set(names).size).toBe(names.length);
    expect(namesakeLabel('Notes', namesakeNumbered(slug, 10))).not.toBe(namesakeLabel('Notes', namesakeNumbered(slug, 11)));
  });

  it('says a menu’s link goes to a term past the most a grouping takes, by its slug', async () => {
    const full = blogWith(Object.fromEntries(Array.from({ length: MAX_TERMS }, (_, i) => [`t${i}`, { label: `Term ${i}` }])));
    const plan = planPostImport(full, await fromExport(), '2026-12-14');
    expect(plan.menus?.[0]?.items[0]).toMatchObject({ why: 'its category (Field notes) is one its grouping has no room for' });
  });

  it('files an ordinary term under the term of its very name, never one of its slug whose name only starts with it', async () => {
    const withNews = DISPATCH.replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'field-notes-waterfront', 'Field notes') + filed('category', 'news', 'News')
    );
    const byHand = blogWith({ news: { label: 'News (Local)' }, 'general-news': { label: 'News' } });
    const plan = planPostImport(byHand, await readExport(withNews), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.posts.find((p) => p.title === 'Harbour wall repairs')?.terms.categories).toEqual([
      'field-notes-waterfront',
      'general-news',
      'waterfront'
    ]);
  });

  it('never sends a menu’s link to one of them to the other’s archive when no post brings either', async () => {
    const neither = DISPATCH.replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'waterfront', 'Waterfront')
    ).replace(filed('category', 'field-notes-neighbourhoods', 'Field notes'), filed('category', 'neighbourhoods', 'Neighbourhoods'));
    const plan = planPostImport(blogWith({ 'field-notes-waterfront': { label: 'Field notes' } }), await readExport(neither), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.menus?.[0]?.items[0]).toMatchObject({ why: 'its category (Field notes) comes with no imported post' });
  });

  it('keeps two terms apart whose slugs differ only as Unicode composes them', async () => {
    const cafes = DISPATCH.replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'caf%c3%a9', 'Café')
    ).replace(filed('category', 'field-notes-neighbourhoods', 'Field notes'), filed('category', 'cafe%cc%81', 'Cafés'));
    const plan = planPostImport(state, await readExport(cafes), '2026-12-14');
    const [harbour, bakery] = ['Harbour wall repairs', 'A new bakery on Long Street'].map(
      (title) => plan.posts.find((p) => p.title === title)!.terms.categories!
    );
    expect(harbour).toHaveLength(1);
    expect(bakery).toHaveLength(1);
    expect(harbour[0]).not.toBe(bakery[0]);
    expect(plan.taxonomies!.categories.terms[harbour[0]].label).toBe('Café');
    expect(plan.taxonomies!.categories.terms[bakery[0]].label).toBe('Cafés');
  });

  it('keeps a name only one term has as it is, and a post under both of one name under both', async () => {
    const both = DISPATCH.replace(
      filed('category', 'field-notes-waterfront', 'Field notes'),
      filed('category', 'field-notes-waterfront', 'Field notes') +
        filed('category', 'field-notes-neighbourhoods', 'Field notes') +
        filed('category', 'waterfront', 'Waterfront')
    );
    const source = await wordpressSource(readWxr(both, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.taxonomies!.categories.terms).toEqual({ ...TERMS, ...PARENTS });
    expect(plan.posts.find((p) => p.title === 'Harbour wall repairs')?.terms.categories).toEqual([
      'field-notes-waterfront',
      'field-notes-neighbourhoods',
      'waterfront',
      'neighbourhoods'
    ]);
  });
});
