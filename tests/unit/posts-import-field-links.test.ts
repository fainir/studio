/**
 * A WordPress custom field's web address on the old site (#6136): one to a post or page the import brings, or one the
 * project has, goes to it on the new site, its query with it; one to anywhere else on the old site is listed with the
 * other links the import keeps to it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { normalizeLink } from '@engine/values';
import { resolveLink } from '@generator/index';
import { linkToTarget, MAX_LINK_QUERY } from '@shared/richtext';
import { sectionLinkShape } from '@engine/page-links';
import type { ProjectState } from '@shared/types';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { knownPosts, planOperations, planPostImport, readerPages, selectPlan } from '../../src/main/posts-import/plan';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-field-links-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Studio</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, type: string, title: string, slug: string, link: string, extra = '') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', link)}${field('wp:status', 'publish')}${field('wp:post_date', '2021-05-04 10:00:00')}<content:encoded><![CDATA[<p>${title} text.</p>]]></content:encoded>${extra}`;
const acfField = (id: number, key: string, label: string, name: string, type: string) =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', 'acf-field')}${field('title', label)}${field('wp:post_name', key)}${field('wp:status', 'publish')}${field('wp:post_parent', '900')}<excerpt:encoded><![CDATA[${name}]]></excerpt:encoded><content:encoded><![CDATA[a:2:{s:4:"type";s:${type.length}:"${type}";s:8:"required";i:0;}]]></content:encoded>`;
const viewing = (url: string) => meta('viewing_url', url) + meta('_viewing_url', 'field_viewing');
const property = (id: number, title: string, slug: string, url: string) =>
  item(id, 'property', title, slug, `https://old.example/property/${slug}/`, viewing(url));

const SITE = [
  item(10, 'page', 'Viewings', 'viewings', 'https://old.example/viewings/'),
  property(1, 'Harbour flat', 'harbour-flat', 'https://old.example/viewings/?ref=007140'),
  property(2, 'Garden house', 'garden-house', 'https://old.example/property/old-barn/?ref=2#rooms'),
  property(3, 'Mill cottage', 'mill-cottage', 'https://venue.example/viewings/?ref=3'),
  property(4, 'Old barn', 'old-barn', 'https://old.example/neighbourhood/'),
  acfField(901, 'field_viewing', 'Request a viewing', 'viewing_url', 'url')
];

/** The export as the app reads it into project `s`: its pages and posts known, with the site's pages or without. */
const read = (s: ProjectState, withPages = true, items = SITE) =>
  readWordPress(wxr(items), readerPages(s, true), undefined, knownPosts(s), withPages, ['property']);

describe('a custom field’s link to the old site (#6136)', () => {
  it('goes to the page or post the import brings, keeps its query, and lists one it can’t carry', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(state), '2026-12-14', { customFields: ['viewing_url'] });
    expect(plan.problems).toEqual([]);
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const entries = Object.values(after.collections.posts.entries);
    const byTitle = (t: string) => entries.find((e) => e.title === t)!;
    const viewings = Object.values(after.pages).find((p) => p.title === 'Viewings')!;
    expect(byTitle('Harbour flat').values.viewingUrl).toEqual({ type: 'page', target: viewings.id, query: '?ref=007140' });
    // A post read after the one linking to it, its query kept: an entry has no sections to go to, and the post says so.
    expect(byTitle('Garden house').values.viewingUrl).toEqual({ type: 'entry', target: byTitle('Old barn').id, query: '?ref=2' });
    expect(plan.posts.find((p) => p.title === 'Garden house')!.notes).toContain(
      'Its Request a viewing link “https://old.example/property/old-barn/?ref=2#rooms” opens its post at the top: an imported post has no section “#rooms” to go to.'
    );
    // Another site's address is kept as it is.
    expect(byTitle('Mill cottage').values.viewingUrl).toEqual({ type: 'url', target: 'https://venue.example/viewings/?ref=3' });
    // An address on the old site that nothing here has stays, and the review lists it with the others the posts keep.
    expect(byTitle('Old barn').values.viewingUrl).toEqual({ type: 'url', target: 'https://old.example/neighbourhood/' });
    expect(plan.oldSiteLinks.map((l) => l.url)).toContain('https://old.example/neighbourhood/');
  });

  it('sends a field’s address of a category’s archive to the archive, and lists it no more', async () => {
    const state = createStarterState('business', 'Studio', false);
    const filed = property(1, 'Harbour flat', 'harbour-flat', 'https://old.example/category/coast/').replace(
      '<content:encoded>',
      '<category domain="category" nicename="coast"><![CDATA[Coast]]></category><content:encoded>'
    );
    const plan = planPostImport(state, await read(state, true, [filed, SITE[SITE.length - 1]]), '2026-12-14', {
      customFields: ['viewing_url']
    });
    expect(plan.problems).toEqual([]);
    const coast = plan.newTermIds.categories[plan.newTerms.categories.indexOf('Coast')];
    expect(coast).toBeTruthy();
    expect(plan.posts[0].values?.viewingUrl).toEqual({ type: 'collection', target: 'posts', term: { taxonomy: 'categories', id: coast } });
    expect(plan.oldSiteLinks.map((l) => l.url)).not.toContain('https://old.example/category/coast/');
  });

  it('sends a field to the index instead when updating leaves its archive with no published post', async () => {
    const filed = (id: number, title: string, slug: string, url: string, status = 'publish') =>
      property(id, title, slug, url)
        .replace('<content:encoded>', '<category domain="category" nicename="coast"><![CDATA[Coast]]></category><content:encoded>')
        .replace('<![CDATA[publish]]>', `<![CDATA[${status}]]>`);
    const acf = SITE[SITE.length - 1];
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const first = planPostImport(
      state,
      await read(state, true, [filed(1, 'Harbour flat', 'harbour-flat', 'https://venue.example/')]),
      '2026-12-14'
    );
    state = applyOperations(state, planOperations(first, new Map())).state;
    // The only post filed under Coast is a draft at the source now; a new one's field names Coast's archive.
    const items = [
      filed(1, 'Harbour flat', 'harbour-flat', 'https://venue.example/', 'draft'),
      property(2, 'Garden house', 'garden-house', 'https://old.example/category/coast/'),
      acf
    ];
    const plan = planPostImport(state, await read(state, true, items), '2026-12-14', { customFields: ['viewing_url'] });
    expect(plan.problems).toEqual([]);
    const value = (choice: 'skip' | 'update') => selectPlan(plan, choice).posts.find((p) => p.title === 'Garden house')!.values?.viewingUrl;
    expect(value('skip')).toMatchObject({ type: 'collection', target: 'posts', term: { taxonomy: 'categories' } });
    expect(value('update')).toEqual({ type: 'collection', target: 'posts' });
  });

  it('tells a published post its link field goes to a page that arrives as a draft, as a link in its text would', async () => {
    const state = createStarterState('business', 'Studio', false);
    const draft = item(11, 'page', 'Private tour', 'private-tour', 'https://old.example/private-tour/').replace(
      '<![CDATA[publish]]>',
      '<![CDATA[draft]]>'
    );
    const items = [draft, property(1, 'Harbour flat', 'harbour-flat', 'https://old.example/private-tour/'), SITE[SITE.length - 1]];
    const plan = planPostImport(state, await read(state, true, items), '2026-12-14', { customFields: ['viewing_url'] });
    expect(plan.posts[0].notes).toContain(
      'It links to the page “Private tour”, which arrives as a draft: publish that page, or change the link, before the website is exported.'
    );
    // Without the field chosen, nothing links there.
    const unticked = planPostImport(state, await read(state, true, items), '2026-12-14');
    expect(unticked.posts[0].notes.some((n) => n.includes('Private tour'))).toBe(false);
  });

  it('goes to the same page and post when the import updates them, wherever the page is now', async () => {
    let state: ProjectState = createStarterState('business', 'Studio', false);
    const first = planPostImport(state, await read(state), '2026-12-14', { customFields: ['viewing_url'] });
    state = applyOperations(state, planOperations(first, new Map())).state;
    const viewings = Object.values(state.pages).find((p) => p.title === 'Viewings')!;
    // The author moves the page.
    state = applyOperations(state, [{ type: 'page.update', pageId: viewings.id, route: '/book-a-viewing/' }]).state;
    const entry = (s: ProjectState, t: string) => Object.values(s.collections.posts.entries).find((e) => e.title === t)!;

    const again = planPostImport(state, await read(state), '2026-12-14', { customFields: ['viewing_url'] });
    expect(again.problems).toEqual([]);
    const updated = applyOperations(state, planOperations(selectPlan(again, 'update'), new Map())).state;
    expect(Object.values(updated.collections.posts.entries)).toHaveLength(4);
    const flat = entry(updated, 'Harbour flat');
    expect(flat.values.viewingUrl).toEqual({ type: 'page', target: viewings.id, query: '?ref=007140' });
    expect(entry(updated, 'Garden house').values.viewingUrl).toEqual({
      type: 'entry',
      target: entry(updated, 'Old barn').id,
      query: '?ref=2'
    });
    // The website sends visitors to the page where it is now, the listing's reference with them.
    expect(resolveLink(flat.values.viewingUrl as never, { state: updated })).toEqual({ href: '/book-a-viewing/?ref=007140' });

    // Posts alone, the page left out of the export: the page that moved from that address still takes the link, as
    // the page the project has at it would.
    // Only a WordPress export's reader is given the page's old address: a folder's posts come before any page's.
    expect(Object.keys(readerPages(updated)).some((k) => k.startsWith('moved:'))).toBe(false);
    // (The link is set aside first, so only this update can put it back.)
    const cleared = applyOperations(updated, [
      { type: 'entry.update', collectionId: 'posts', entryId: flat.id, values: { viewingUrl: { type: 'none', target: '' } } }
    ]).state;
    const postsOnly = planPostImport(cleared, await read(cleared, false), '2026-12-14', { customFields: ['viewing_url'] });
    const after = applyOperations(cleared, planOperations(selectPlan(postsOnly, 'update'), new Map())).state;
    expect(entry(after, 'Harbour flat').values.viewingUrl).toEqual({ type: 'page', target: viewings.id, query: '?ref=007140' });
    const back = applyOperations(after, [{ type: 'page.update', pageId: viewings.id, route: '/viewings/' }]).state;
    const again2 = planPostImport(back, await read(back, false), '2026-12-14', { customFields: ['viewing_url'] });
    const last = applyOperations(back, planOperations(selectPlan(again2, 'update'), new Map())).state;
    expect(entry(last, 'Harbour flat').values.viewingUrl).toEqual({ type: 'page', target: viewings.id, query: '?ref=007140' });
  });
});

describe('a link field’s link to a page with a query (#6136)', () => {
  const state = createStarterState('business', 'Studio', false);
  const about = Object.values(state.pages).find((p) => p.route !== '/')!;

  it('keeps the query, writes it in the link’s text form, and reads it back from there', () => {
    const link = normalizeLink({ type: 'page', target: about.id, query: '?ref=007140&b=1', anchor: 'team' }, state, 'Link');
    expect(link).toEqual({ type: 'page', target: about.id, query: '?ref=007140&b=1', anchor: 'team' });
    expect(resolveLink(link, { state })).toEqual({ href: `${about.route}?ref=007140&b=1#team` });
    const text = linkToTarget(link, state.pages);
    expect(text).toBe(`${about.route}?ref=007140&b=1#team`);
    expect(normalizeLink(text, state, 'Link')).toEqual(link);
    // A page link written as its route keeps the query field beside it.
    expect(normalizeLink({ type: 'page', target: about.route, query: '?ref=1' }, state, 'Link')).toEqual({
      type: 'page',
      target: about.id,
      query: '?ref=1'
    });
  });

  it('writes a query as an address holds it, with or without a section', () => {
    const link = normalizeLink({ type: 'page', target: about.id, query: '?q=a b' }, state, 'Link');
    expect(link).toEqual({ type: 'page', target: about.id, query: '?q=a%20b' });
    expect(resolveLink(link, { state })).toEqual({ href: `${about.route}?q=a%20b` });
    expect(linkToTarget(link, state.pages)).toBe(`${about.route}?q=a%20b`);
    // Kept wherever a link to a section is looked for, so renaming the section moves it too.
    expect(sectionLinkShape({ ...link, anchor: 'team' })).toBe(true);
  });

  it('refuses a query that isn’t one, and an address with a query that is no page’s', () => {
    expect(() => normalizeLink({ type: 'page', target: about.id, query: `?${'a'.repeat(MAX_LINK_QUERY)}` }, state, 'Link')).toThrow(
      /a page link's query is at most/
    );
    const longest = `?${'a'.repeat(MAX_LINK_QUERY - 1)}`;
    expect(normalizeLink({ type: 'page', target: about.id, query: longest }, state, 'Link')).toMatchObject({ query: longest });
    expect(() => normalizeLink({ type: 'page', target: about.id, query: 'ref=1' }, state, 'Link')).toThrow(/a page link's query/);
    expect(() => normalizeLink({ type: 'page', target: about.id, query: '?a#b' }, state, 'Link')).toThrow(/a page link's query/);
    expect(() => normalizeLink('/no-such-page/?ref=1', state, 'Link')).toThrow(/is not a page ID/);
    // A query on any other kind of link is let go, as it always was.
    expect(normalizeLink({ type: 'url', target: 'https://example.com/', query: '?x=1' } as never, state, 'Link')).toEqual({
      type: 'url',
      target: 'https://example.com/'
    });
  });
});
