/**
 * A WordPress post its Page Break blocks split into numbered pages (`/kitchen/long-table/2/`, #6222) comes in as one
 * post: its numbered pages are kept working for it, and a link to one, from another imported page or post, goes to it.
 * A numbered address the breaks don't make, or one another post or page has as its own, is left alone.
 */
import { describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { ProjectState } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { pageBreakParts, wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { knownPosts, planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { migrationBatch } from '../../src/main/posts-import/wordpress-migration';

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const SITE = 'https://ginger.example';
const BREAK = '\n\n<!-- wp:nextpage -->\n<!--nextpage-->\n<!-- /wp:nextpage -->\n\n';
const para = (text: string) => `<!-- wp:paragraph -->\n<p>${text}</p>\n<!-- /wp:paragraph -->`;

function item(id: number, type: 'post' | 'page', title: string, link: string, content: string): string {
  return [
    '<item>',
    `<title>${cdata(title)}</title>`,
    `<link>${link}</link>`,
    `<dc:creator>${cdata('june')}</dc:creator>`,
    `<content:encoded>${cdata(content)}</content:encoded>`,
    `<wp:post_id>${id}</wp:post_id>`,
    `<wp:post_date>${cdata('2026-11-02 09:00:00')}</wp:post_date>`,
    `<wp:post_name>${cdata(link.split('/').filter(Boolean).pop()!)}</wp:post_name>`,
    `<wp:status>${cdata('publish')}</wp:status>`,
    `<wp:post_type>${cdata(type)}</wp:post_type>`,
    '</item>'
  ].join('');
}

/** A menu that links to `url` as a custom link. */
const menuOf = (url: string) =>
  [
    `<wp:term><wp:term_id>30</wp:term_id><wp:term_taxonomy>${cdata('nav_menu')}</wp:term_taxonomy><wp:term_slug>${cdata('main')}</wp:term_slug><wp:term_name>${cdata('Main')}</wp:term_name></wp:term>`,
    '<item>',
    `<title>${cdata('Part two')}</title>`,
    '<wp:post_id>90</wp:post_id>',
    `<wp:status>${cdata('publish')}</wp:status>`,
    `<wp:post_type>${cdata('nav_menu_item')}</wp:post_type>`,
    '<wp:menu_order>1</wp:menu_order>',
    `<category domain="nav_menu" nicename="main">${cdata('Main')}</category>`,
    `<wp:postmeta><wp:meta_key>${cdata('_menu_item_type')}</wp:meta_key><wp:meta_value>${cdata('custom')}</wp:meta_value></wp:postmeta>`,
    `<wp:postmeta><wp:meta_key>${cdata('_menu_item_object')}</wp:meta_key><wp:meta_value>${cdata('custom')}</wp:meta_value></wp:postmeta>`,
    `<wp:postmeta><wp:meta_key>${cdata('_menu_item_url')}</wp:meta_key><wp:meta_value>${cdata(url)}</wp:meta_value></wp:postmeta>`,
    '</item>'
  ].join('');

function exportOf(items: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">',
    '<channel>',
    '<title>Ginger</title>',
    `<link>${SITE}</link>`,
    '<wp:wxr_version>1.2</wp:wxr_version>',
    `<wp:base_site_url>${SITE}</wp:base_site_url>`,
    `<wp:base_blog_url>${SITE}</wp:base_blog_url>`,
    `<wp:author><wp:author_id>1</wp:author_id><wp:author_login>${cdata('june')}</wp:author_login><wp:author_display_name>${cdata('June')}</wp:author_display_name></wp:author>`,
    ...items,
    '</channel>',
    '</rss>'
  ].join('\n');
}

const LONG_TABLE = item(
  12,
  'post',
  'Long table',
  `${SITE}/kitchen/long-table/`,
  [para('First part'), para('At the harbour'), para('A walk to the orchard. Ask June for the plum basket.')].join(BREAK)
);
const PLANNING = item(
  20,
  'page',
  'Planning',
  `${SITE}/planning/`,
  para(
    `Read <a href="${SITE}/kitchen/long-table/3/">part three</a>, <a href="/kitchen/long-table/2">part two</a> and <a href="${SITE}/kitchen/long-table/4/">a page there never was</a>.`
  )
);

const fresh = () => createStarterState('business', 'Ginger', false);
const pagesOf = (state: ProjectState) => Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const read = (state: ProjectState, items: string[], withPages = true) =>
  wordpressSource(readWxr(exportOf(items), 'export.xml'), {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: pagesOf(state),
    known: knownPosts(state),
    withPages,
    readFrom: 'export'
  });
const split = (id: number, title: string, link: string) =>
  item(id, 'post', title, link, [para('One'), para('Two'), para('Three')].join(BREAK));
const linksOf = (body: unknown) => JSON.stringify(body).match(/"link":\{[^}]*\}/g) ?? [];

describe('a WordPress post split by Page Break blocks (#6222)', () => {
  it('counts the pages WordPress shows, never one for a break at the very start', () => {
    expect(pageBreakParts('<p>One page.</p>')).toBe(1);
    expect(pageBreakParts(`<p>One</p>${BREAK}<p>Two</p>${BREAK}<p>Three</p>`)).toBe(3);
    expect(pageBreakParts('<p>One</p><!--nextpage--><p>Two</p>')).toBe(2);
    expect(pageBreakParts(`<!-- wp:nextpage -->\n<!--nextpage-->\n<!-- /wp:nextpage -->\n<p>Only</p>${BREAK}<p>Two</p>`)).toBe(2);
    expect(pageBreakParts('<!--nextpage--><p>Only</p>')).toBe(1);
    // A newline before the break at the start goes with it, as WordPress takes it.
    expect(pageBreakParts('\n<!--nextpage--><p>Only</p>')).toBe(1);
    expect(pageBreakParts('<p>One</p><!--nextpage-->')).toBe(2);
    expect(pageBreakParts(`<p>1</p>${BREAK}<p>2</p>${BREAK}<p>3</p>${BREAK}<p>4</p>`)).toBe(4);
  });

  it('keeps its numbered pages working for it and sends a link to one to the post', async () => {
    const state = fresh();
    const src = await read(state, [LONG_TABLE, PLANNING]);
    const post = src.posts.find((p) => p.title === 'Long table')!;
    expect(post.oldPath).toBe('/kitchen/long-table/');
    expect(post.oldAddresses).toEqual(['/kitchen/long-table/2/', '/kitchen/long-table/3/']);
    // All three parts are in the one post.
    expect(JSON.stringify(post.body)).toContain('Ask June for the plum basket');

    const page = src.pages!.find((p) => p.title === 'Planning')!;
    const links = linksOf(page.body);
    expect(links).toEqual([
      `"link":{"type":"entry","target":"post:${post.key}"}`,
      `"link":{"type":"entry","target":"post:${post.key}"}`,
      `"link":{"type":"url","target":"${SITE}/kitchen/long-table/4/"}`
    ]);
    expect(page.notes).toContain(
      `The link “${SITE}/kitchen/long-table/3/” goes to its post, which shows all its pages as one now: it opens at the top, not at page 3.`
    );

    const plan = planPostImport(state, src, '2026-12-14');
    const planned = plan.posts.find((p) => p.title === 'Long table')!;
    expect(planned.addressRedirects).toEqual(['/kitchen/long-table/2/', '/kitchen/long-table/3/']);
    // The old site's page three is no longer a link the website keeps to it.
    expect(plan.oldSiteLinks.map((l) => l.url)).not.toContain(`${SITE}/kitchen/long-table/3/`);

    const chosen = selectPlan(plan, 'skip');
    expect(chosen.problems).toEqual([]);
    const after = applyOperations(state, planOperations(chosen, new Map())).state;
    const redirects = after.site.redirects ?? [];
    // Each sends its visitors to the post's entry.
    for (const from of ['/kitchen/long-table/', '/kitchen/long-table/2/', '/kitchen/long-table/3/'])
      expect(redirects.find((r) => r.from === from)).toMatchObject({ entryId: planned.entryId });
    expect(redirects.map((r) => r.from)).not.toContain('/kitchen/long-table/4/');

    // The migration record names them with the post's own address.
    const batch = migrationBatch({
      id: 'wm_test1234',
      importedAt: '2026-12-14T10:00:00.000Z',
      plan: chosen,
      reviewed: plan,
      assetIds: new Map(),
      refused: [],
      before: state
    })!;
    // Each with the post's title, which names it once the project no longer has it (#6100).
    expect(batch.urls.filter((u) => u.from.startsWith('/kitchen/long-table/')).map((u) => [u.from, u.status, u.to, u.title])).toEqual([
      ['/kitchen/long-table/', 'redirect', planned.route, planned.title],
      ['/kitchen/long-table/2/', 'redirect', planned.route, planned.title],
      ['/kitchen/long-table/3/', 'redirect', planned.route, planned.title]
    ]);
    expect(planned.title).toBeTruthy();
  });

  it('never takes a numbered address another post has, however its accents are written, nor a page left out', async () => {
    const state = fresh();
    // The other post's address spells its accent apart (e and a combining acute), as WordPress may keep it.
    const cafe = split(40, 'Café', `${SITE}/kitchen/caf%C3%A9/`);
    const other = item(41, 'post', 'Café two', `${SITE}/kitchen/cafe%CC%81/2/`, para('A post of its own.'));
    const outPage = item(42, 'page', 'Three', `${SITE}/kitchen/caf%C3%A9/3/`, para('A page the import leaves out.'));
    const src = await read(state, [cafe, other, outPage], false);
    expect(src.pages ?? []).toEqual([]);
    expect(src.posts.find((p) => p.title === 'Café')!.oldAddresses).toBeUndefined();

    const plan = planPostImport(state, src, '2026-12-14');
    // The other post keeps its own address.
    expect(plan.posts.find((p) => p.title === 'Café two')!.redirectFrom).toBe('/kitchen/cafe\u0301/2/');
    expect(plan.posts.find((p) => p.title === 'Café')!.addressRedirects).toBeUndefined();
  });

  it('keeps the numbered pages of a post whose address has an accent, spelled as WordPress spelled them', async () => {
    const state = fresh();
    const src = await read(state, [split(50, 'Café', `${SITE}/kitchen/caf%C3%A9/`)]);
    const plan = planPostImport(state, src, '2026-12-14');
    const post = plan.posts[0];
    expect(post.redirectFrom).toBe('/kitchen/café/');
    expect(post.addressRedirects).toEqual(['/kitchen/café/2/', '/kitchen/café/3/']);
    expect(post.lostAddresses).toBeUndefined();
  });

  it('leaves a numbered address that is another post’s or page’s own, and a post with no breaks, alone', async () => {
    const state = fresh();
    const child = item(30, 'page', 'Two', `${SITE}/kitchen/long-table/2/`, para('A page of its own.'));
    const plain = item(31, 'post', 'Short note', `${SITE}/kitchen/short-note/`, para('Just one page.'));
    const third = item(33, 'post', 'Three', `${SITE}/kitchen/long-table/3/`, para('A post of its own.'));
    const linking = item(
      32,
      'page',
      'Links',
      `${SITE}/links/`,
      para(`<a href="${SITE}/kitchen/long-table/2/">two</a> <a href="${SITE}/kitchen/short-note/2/">note two</a>`)
    );
    const src = await read(state, [LONG_TABLE, plain, child, linking, third]);
    const post = src.posts.find((p) => p.title === 'Long table')!;
    // Page two is a page's own address and page three a post's.
    expect(post.oldAddresses).toBeUndefined();
    expect(src.posts.find((p) => p.title === 'Short note')!.oldAddresses).toBeUndefined();
    const two = src.pages!.find((p) => p.title === 'Two')!;
    const links = linksOf(src.pages!.find((p) => p.title === 'Links')!.body);
    expect(links[0]).toContain(`"target":"page:${two.key}"`);
    expect(links[1]).toBe(`"link":{"type":"url","target":"${SITE}/kitchen/short-note/2/"}`);

    const plan = planPostImport(state, src, '2026-12-14');
    expect(plan.posts.find((p) => p.title === 'Long table')!.addressRedirects).toBeUndefined();
    expect(plan.posts.find((p) => p.title === 'Three')!.redirectFrom).toBe('/kitchen/long-table/3/');
    expect(plan.pages.find((p) => p.title === 'Two')!.route).toBe('/kitchen/long-table/2/');
  });

  it('sends a menu’s custom link to a numbered page to the post, imported anew or again', async () => {
    const state = fresh();
    const menu = menuOf(`${SITE}/kitchen/long-table/2/`);
    const src = await read(state, [LONG_TABLE, menu]);
    const post = src.posts.find((p) => p.title === 'Long table')!;
    expect(src.menus?.[0].items[0].target).toMatchObject({ kind: 'post', key: post.key });

    const chosen = selectPlan(planPostImport(state, src, '2026-12-14'), 'skip');
    const after = applyOperations(state, planOperations(chosen, new Map())).state;
    // Imported again, the post keeps its numbered page, and the menu still leads to it.
    const again = await read(after, [LONG_TABLE, menu]);
    expect(again.menus?.[0].items[0].target).toMatchObject({ kind: 'post', key: post.key });
  });
});
