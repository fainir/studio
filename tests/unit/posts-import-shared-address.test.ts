/**
 * Two imported WordPress posts the old site had at the same address (#6223), as WP Recipe Maker's recipe card shares
 * its post's: which one keeps it is settled once, whatever their order in the export, and links to the address and the
 * address itself both go there. One the export says nothing of is picked the same way every time, and named.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { readWordPress, readWxr } from '../../src/main/posts-import/wxr';
import { planPostImport } from '../../src/main/posts-import/plan';
import { keptItem, wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { WORDPRESS_META_KEYS } from '../../src/main/posts-import/wordpress-dump';
import type { ParsedSource } from '../../src/main/posts-import/source';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-shared-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Bakery</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const entry = (id: number, type: string, title: string, slug: string, link: string, html: string, extra = '') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', link)}${field('wp:status', 'publish')}${field('wp:post_date', '2026-05-04 10:00:00')}<content:encoded><![CDATA[${html}]]></content:encoded>${extra}`;

const RYE = 'https://old.example/kitchen/rye/';
const POST = entry(20, 'post', 'Make Sunday bread', 'rye', RYE, '<p>Five ingredients and three steps.</p>');
const RECIPE = entry(
  10,
  'wprm_recipe',
  'Sunday rye soda bread',
  'wprm-sunday-rye-soda-bread',
  RYE,
  '<p>A summary.</p>',
  meta('wprm_parent_post_id', '20')
);
const LINKING = entry(
  30,
  'post',
  'Weekend baking',
  'weekend-baking',
  'https://old.example/kitchen/weekend/',
  '<p><a href="/kitchen/rye/">Make Sunday bread</a> and <a href="https://old.example/kitchen/rye/#loaf">the full loaf</a>.</p>'
);
const KITCHEN = entry(
  40,
  'page',
  'Kitchen',
  'kitchen',
  'https://old.example/kitchen/',
  '<p><a href="/kitchen/rye/">Make Sunday bread</a></p>'
);

/** The targets of every link in `body`, in order. */
const targets = (body: unknown): string[] => [...JSON.stringify(body).matchAll(/"target":"([^"]+)"/g)].map((m) => m[1]);

const read = (items: string[], types = ['post', 'wprm_recipe']) => readWordPress(wxr(items), {}, undefined, undefined, true, types);
const plan = (source: ParsedSource) => planPostImport(createStarterState('business', 'Bakery', false), source, '2026-12-14');

describe('WordPress posts the old site had at one address (#6223)', () => {
  it('sends links and the old address to the post a recipe card belongs to, whichever comes first in the export', async () => {
    for (const order of [
      [POST, RECIPE, LINKING, KITCHEN],
      [RECIPE, POST, LINKING, KITCHEN],
      [LINKING, KITCHEN, RECIPE, POST]
    ]) {
      const source = await read(order);
      const weekend = source.posts.find((p) => p.key === 'wp:30')!;
      expect(targets(weekend.body)).toEqual(['post:wp:20', 'post:wp:20']);
      expect(targets(source.pages!.find((p) => p.key === 'wp:40')!.body)).toEqual(['post:wp:20']);
      const recipe = source.posts.find((p) => p.key === 'wp:10')!;
      expect(recipe.addressKeptBy).toBe('wp:20');
      // Read without the address, so nothing of the import has it claim it.
      expect(recipe.oldPath).toBeUndefined();
      expect(recipe.notes).toContain(
        'Its old address (/kitchen/rye/) is left to “Make Sunday bread”, the post it belongs to, and links to the address go there.'
      );
      // The export says which keeps it: nothing to check.
      expect(source.posts.find((p) => p.key === 'wp:20')!.addressKeptBy).toBeUndefined();
      expect(JSON.stringify(source.posts)).not.toContain('one of 2 imported posts');

      const planned = plan(source);
      const bread = planned.posts.find((p) => p.key === 'wp:20')!;
      expect(bread.redirectFrom).toBe('/kitchen/rye/');
      const card = planned.posts.find((p) => p.key === 'wp:10')!;
      expect(card.redirectFrom).toBeUndefined();
      expect(card.lostAddress).toBeUndefined();
      expect(planned.postAddresses['/kitchen/rye/']).toMatchObject({ to: bread.route, entryId: bread.entryId });
    }
  });

  it('knows the post an item belongs to by WordPress’s own parent too, and gives it a slug they share first', async () => {
    // A post under the post, with its very slug: of the same type and a lower ID, only its parent says which keeps it.
    const child = entry(11, 'post', 'Rye card', 'rye', RYE, '<p>A card.</p>', field('wp:post_parent', '20'));
    const routes = new Set<string>();
    for (const order of [
      [child, POST, LINKING],
      [POST, LINKING, child]
    ]) {
      const source = await read(order);
      expect(targets(source.posts.find((p) => p.key === 'wp:30')!.body)).toEqual(['post:wp:20', 'post:wp:20']);
      expect(source.posts.find((p) => p.key === 'wp:11')!.addressKeptBy).toBe('wp:20');
      const planned = plan(source);
      const bread = planned.posts.find((p) => p.key === 'wp:20')!;
      expect(bread.redirectFrom).toBe('/kitchen/rye/');
      routes.add(`${bread.route} ${planned.posts.find((p) => p.key === 'wp:11')!.route}`);
    }
    expect([...routes]).toEqual(['/blog/rye/ /blog/rye-2/']);
  });

  it('leaves an item its address, and the links to it, when the post at the same path is on another host or spelled apart', async () => {
    const elsewhere = entry(20, 'post', 'Make Sunday bread', 'rye', 'https://other.example/kitchen/rye/', '<p>Bread.</p>');
    for (const order of [
      [RECIPE, elsewhere, LINKING],
      [elsewhere, LINKING, RECIPE]
    ]) {
      const source = await read(order);
      const recipe = source.posts.find((p) => p.key === 'wp:10')!;
      expect(recipe.oldPath).toBe('/kitchen/rye/');
      expect(recipe.addressKeptBy).toBeUndefined();
      // A link on this site means the item this site had there.
      expect(targets(source.posts.find((p) => p.key === 'wp:30')!.body)).toEqual(['post:wp:10', 'post:wp:10']);
      expect(plan(source).posts.find((p) => p.key === 'wp:10')!.redirectFrom).toBe('/kitchen/rye/');
    }
    // Another spelling of the address is the item's own to keep where it can be.
    const spelled = entry(
      10,
      'wprm_recipe',
      'Sunday rye soda bread',
      'soda',
      'https://old.example/Kitchen/Rye/',
      '<p>A summary.</p>',
      meta('wprm_parent_post_id', '20')
    );
    const linkSpelled = entry(
      30,
      'post',
      'Weekend baking',
      'weekend-baking',
      'https://old.example/kitchen/weekend/',
      '<p><a href="/Kitchen/Rye/">Card</a> <a href="/kitchen/rye/">Bread</a></p>'
    );
    for (const order of [
      [spelled, POST, linkSpelled],
      [POST, linkSpelled, spelled]
    ]) {
      const source = await read(order);
      expect(source.posts.find((p) => p.key === 'wp:10')!.oldPath).toBe('/Kitchen/Rye/');
      // Each spelling's links go to the post the old site had at it.
      expect(targets(source.posts.find((p) => p.key === 'wp:30')!.body)).toEqual(['post:wp:10', 'post:wp:20']);
    }
    // One on another host is told nothing of an address it never had here.
    expect((await read([RECIPE, elsewhere])).posts.find((p) => p.key === 'wp:20')!.notes.join(' ')).not.toContain('/kitchen/rye/');
  });

  it('picks one the export says nothing of the same way every time, and names it and each link to it', async () => {
    // Two posts of no relation: WordPress's own type keeps it, before a custom type's item of a lower ID.
    const other = entry(5, 'jetpack-portfolio', 'Rye in pictures', 'rye-pictures', RYE, '<p>Pictures.</p>');
    const seen = new Set<string>();
    for (const order of [
      [POST, other, LINKING],
      [other, LINKING, POST]
    ]) {
      const source = await read(order, ['post', 'jetpack-portfolio']);
      const weekend = source.posts.find((p) => p.key === 'wp:30')!;
      expect(targets(weekend.body)).toEqual(['post:wp:20', 'post:wp:20']);
      for (const href of ['/kitchen/rye/', 'https://old.example/kitchen/rye/#loaf'])
        expect(weekend.notes).toContain(
          `The link “${href}” goes to “Make Sunday bread”, one of 2 imported posts the old site had at that address: check it is the one meant.`
        );
      expect(source.posts.find((p) => p.key === 'wp:5')!.addressKeptBy).toBe('wp:20');
      expect(source.posts.find((p) => p.key === 'wp:20')!.notes).toContain(
        'The old site had “Rye in pictures” at its old address (/kitchen/rye/) too: the address is left to this post, and links to it come here. Check it is the one they should reach.'
      );
      const planned = plan(source);
      seen.add(planned.posts.find((p) => p.redirectFrom === '/kitchen/rye/')!.key);
    }
    expect([...seen]).toEqual(['wp:20']);
    // Of one type, the lowest ID.
    const later = entry(7, 'jetpack-portfolio', 'Rye later', 'rye-later', RYE, '<p>Later.</p>');
    const source = await read([later, other], ['jetpack-portfolio']);
    expect(source.posts.find((p) => p.key === 'wp:7')!.addressKeptBy).toBe('wp:5');
  });

  it('knows the post a recipe card belongs to from what a review keeps of the export, and from a database dump', async () => {
    const listing = readWxr(readFileSync(wxr([RECIPE, LINKING, POST]), 'utf8'), 'export.xml');
    const source = await wordpressSource(
      { ...listing, items: listing.items.map((i) => keptItem(i)) },
      {
        label: 'export.xml',
        pictures: folderLookup('/nowhere', '/nowhere'),
        pages: {},
        postTypes: ['post', 'wprm_recipe'],
        readFrom: 'export'
      }
    );
    expect(targets(source.posts.find((p) => p.key === 'wp:30')!.body)).toEqual(['post:wp:20', 'post:wp:20']);
    expect(source.posts.find((p) => p.key === 'wp:10')!.addressKeptBy).toBe('wp:20');
    // Known as the post it belongs to, by the meta kept, not by the post's type alone.
    expect(source.posts.find((p) => p.key === 'wp:10')!.notes).toContain(
      'Its old address (/kitchen/rye/) is left to “Make Sunday bread”, the post it belongs to, and links to the address go there.'
    );
    // A dump keeps the meta that says so as its rows are read.
    expect(WORDPRESS_META_KEYS.has('wprm_parent_post_id')).toBe(true);
  });
});
