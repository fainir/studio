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
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport } from '../../src/main/posts-import/plan';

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
  property(2, 'Garden house', 'garden-house', 'https://old.example/property/harbour-flat/?ref=2#rooms'),
  property(3, 'Mill cottage', 'mill-cottage', 'https://venue.example/viewings/?ref=3'),
  property(4, 'Old barn', 'old-barn', 'https://old.example/neighbourhood/'),
  acfField(901, 'field_viewing', 'Request a viewing', 'viewing_url', 'url')
];

const read = (items = SITE) => readWordPress(wxr(items), {}, undefined, undefined, true, ['property']);

describe('a custom field’s link to the old site (#6136)', () => {
  it('goes to the page or post the import brings, keeps its query, and lists one it can’t carry', async () => {
    const state = createStarterState('business', 'Studio', false);
    const plan = planPostImport(state, await read(), '2026-12-14', { customFields: ['viewing_url'] });
    expect(plan.problems).toEqual([]);
    const after = applyOperations(state, planOperations(plan, new Map())).state;
    const entries = Object.values(after.collections.posts.entries);
    const byTitle = (t: string) => entries.find((e) => e.title === t)!;
    const viewings = Object.values(after.pages).find((p) => p.title === 'Viewings')!;
    expect(byTitle('Harbour flat').values.viewingUrl).toEqual({ type: 'page', target: viewings.id, query: '?ref=007140' });
    expect(byTitle('Garden house').values.viewingUrl).toEqual({ type: 'entry', target: byTitle('Harbour flat').id, query: '?ref=2' });
    // An entry has no sections to go to: the post says so.
    expect(plan.posts.find((p) => p.title === 'Garden house')!.notes.join('\n')).toContain('#rooms');
    // Another site's address is kept as it is.
    expect(byTitle('Mill cottage').values.viewingUrl).toEqual({ type: 'url', target: 'https://venue.example/viewings/?ref=3' });
    // An address on the old site that nothing here has stays, and the review lists it with the others the posts keep.
    expect(byTitle('Old barn').values.viewingUrl).toEqual({ type: 'url', target: 'https://old.example/neighbourhood/' });
    expect(plan.oldSiteLinks.map((l) => l.url)).toContain('https://old.example/neighbourhood/');
  });
});
