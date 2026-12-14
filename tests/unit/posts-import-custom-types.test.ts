/**
 * A WordPress export's custom post types (#2132): the reader offers each of the site's own types, reads those chosen as
 * posts (title, slug, text, featured picture, custom taxonomies, search settings, old address), and leaves WordPress's
 * internal types out.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { readFileSync } from 'node:fs';
import { isCustomPostType, readWordPress, readWxr } from '../../src/main/posts-import/wxr';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { planPostImport } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { readWordPressDump } from '../../src/main/posts-import/wordpress-dump';
import { dumpOfExport } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-types-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function wxr(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  mkdirSync(join(dir, 'uploads/2021/05'), { recursive: true });
  writeFileSync(join(dir, 'uploads/2021/05/bridge.jpg'), 'picture');
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Studio</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const field = (k: string, v: string) => `<${k}><![CDATA[${v}]]></${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const term = (domain: string, nicename: string, label: string) =>
  `<category domain="${domain}" nicename="${nicename}"><![CDATA[${label}]]></category>`;
const entry = (id: number, type: string, title: string, slug: string, link: string, extra = '', status = 'publish') =>
  `<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('title', title)}${field('wp:post_name', slug)}${field('link', link)}${field('wp:status', status)}${field('wp:post_date', '2021-05-04 10:00:00')}<content:encoded><![CDATA[<p>${title} text.</p>]]></content:encoded>${extra}`;

const EXPORT = [
  entry(1, 'post', 'Studio news', 'studio-news', 'https://old.example/2021/05/studio-news/', term('category', 'news', 'News')),
  entry(
    2,
    'jetpack-portfolio',
    'River bridge',
    'river-bridge',
    'https://old.example/portfolio/river-bridge/',
    term('jetpack-portfolio-type', 'bridges', 'Bridges') +
      term('jetpack-portfolio-tag', 'steel', 'Steel') +
      term('category', 'news', 'News') +
      term('post_format', 'post-format-gallery', 'Gallery') +
      meta('_thumbnail_id', '9') +
      meta('_yoast_wpseo_metadesc', 'A steel bridge over the river.')
  ),
  entry(
    3,
    'jetpack-portfolio',
    'Old tower',
    'old-tower',
    'https://old.example/portfolio/old-tower/',
    term('jetpack-portfolio-type', 'towers', 'News')
  ),
  entry(4, 'jetpack-portfolio', 'Binned', 'binned', 'https://old.example/portfolio/binned/', '', 'trash'),
  entry(5, 'tribe_events', 'Open day', 'open-day', 'https://old.example/event/open-day/'),
  `<wp:post_id>9</wp:post_id>${field('wp:post_type', 'attachment')}${field('title', 'Bridge')}${field('wp:attachment_url', 'https://old.example/wp-content/uploads/2021/05/bridge.jpg')}${field('wp:post_parent', '2')}${field('wp:status', 'inherit')}`,
  entry(6, 'wp_block', 'Call to action', 'cta', ''),
  entry(7, 'custom_css', 'theme', 'theme', ''),
  entry(8, 'acf-field-group', 'Fields', 'fields', ''),
  entry(10, 'nav_menu_item', '', '10', '')
];

describe('custom post types in a WordPress export (#2132)', () => {
  it('offers the site’s own post types, never WordPress’s, with how many of each there are to bring', async () => {
    const source = await readWordPress(wxr(EXPORT), {});
    expect(source.postTypes).toEqual([
      { type: 'post', count: 1, chosen: true },
      { type: 'jetpack-portfolio', count: 2, chosen: false },
      { type: 'tribe_events', count: 1, chosen: false }
    ]);
    // Posts by default, the rest named as not chosen.
    expect(source.posts.map((p) => p.title)).toEqual(['Studio news']);
    expect(source.skipped).toEqual([
      '2 “jetpack-portfolio” items (“River bridge” and “Old tower”): its type is not chosen for this import.',
      '1 “tribe_events” item (“Open day”): its type is not chosen for this import.',
      '1 pattern (“Call to action”): a pattern comes in only as part of a post or page brought that uses it.',
      '1 menu item: it is in no menu the import can bring.',
      // WordPress's and plugins' own data comes last, each kind named (#6125).
      '1 set of Additional CSS (“theme”): it is WordPress’s or a plugin’s own data, not a post or page.',
      // No post has a value in its fields, so nothing is said of them.
      '1 ACF field group (“Fields”): it is WordPress’s or a plugin’s own data, not a post or page.'
    ]);
    expect(['portfolio', 'jetpack-portfolio', 'tribe_events', 'case_study'].every(isCustomPostType)).toBe(true);
    expect(
      [
        'post',
        'page',
        'attachment',
        'revision',
        'nav_menu_item',
        'wp_block',
        'custom_css',
        'customize_changeset',
        'wp_template',
        'acf-field',
        'elementor-hf',
        'Not A Key'
      ].some(isCustomPostType)
    ).toBe(false);
    // Posts are offered first, wherever the export has them.
    const late = await readWordPress(wxr([...EXPORT.slice(1), EXPORT[0]]), {});
    expect(late.postTypes?.map((t) => t.type)).toEqual(['post', 'jetpack-portfolio', 'tribe_events']);
    // Nothing chosen brings nothing, where the default would bring posts.
    expect((await readWordPress(wxr(EXPORT), {}, undefined, undefined, false, [])).posts).toEqual([]);
  });

  it('names each kind left out, so no two lines read alike once their titles are dropped (#6125)', async () => {
    const source = await readWordPress(
      wxr([
        entry(1, 'post', 'Studio news', 'studio-news', 'https://old.example/2021/05/studio-news/'),
        ...['Zip code', 'Temperature', 'Opt in'].map((t, i) => entry(20 + i, 'acf-field', t, `field_${i}`, '')),
        entry(30, 'acf-field-group', 'Venue', 'group_1', ''),
        entry(31, 'wp_template', 'Single', 'single', ''),
        entry(32, 'wp_global_styles', 'Custom Styles', 'wp-global-styles', ''),
        entry(33, 'wp_global_styles', 'Custom Styles', 'wp-global-styles-2', ''),
        entry(34, 'wp_navigation', 'Single', 'header-navigation', ''),
        entry(35, 'wpcf7_contact_form', 'Single', 'contact-form-1', ''),
        entry(36, 'elementor_library', 'Single', 'default-kit', ''),
        entry(37, 'Not A Key', 'Single', 'odd-one', ''),
        entry(38, 'other', 'Single', 'other-one', ''),
        entry(39, '', 'Single', 'no-type', ''),
        entry(40, 'toString', 'Single', 'to-string', '')
      ]),
      {},
      undefined,
      undefined,
      true
    );
    expect(source.skipped).toEqual([
      '1 “Not A Key” item (“Single”): only posts and pages are imported.',
      '1 “other” item (“Single”): its type is not chosen for this import.',
      '1 item with no type (“Single”): only posts and pages are imported.',
      '1 “toString” item (“Single”): only posts and pages are imported.',
      // No post here has a value in the ACF fields, so their lines say only what they are (the values' line is in
      // posts-import-custom-fields.test.ts).
      '3 ACF fields (“Zip code”, “Temperature” and “Opt in”): they are WordPress’s or a plugin’s own data, not posts or pages.',
      '1 ACF field group (“Venue”): it is WordPress’s or a plugin’s own data, not a post or page.',
      '1 block theme template (“Single”): it is WordPress’s or a plugin’s own data, not a post or page.',
      '2 sets of global styles (“Custom Styles” and “Custom Styles”): they are WordPress’s or a plugin’s own data, not posts or pages.',
      '1 block theme navigation menu (“Single”): it is WordPress’s or a plugin’s own data, not a post or page.',
      '1 Contact Form 7 form (“Single”): it is WordPress’s or a plugin’s own data, not a post or page.',
      '1 Elementor template (“Single”): it is WordPress’s or a plugin’s own data, not a post or page.'
    ]);
    // The review drops the titles from a long list's summary: each line still says what it was, though every one is titled alike.
    const NAMES = / \((?:“[^”]*”|\d+ untitled)(?:,? (?:and )?(?:“[^”]*”|\d+ untitled))*\)/;
    const short = source.skipped.map((s) => s.replace(NAMES, ''));
    expect(new Set(short).size).toBe(short.length);
    expect(short.some((s) => /other items?\b/.test(s))).toBe(false);
  });

  it('reads a chosen custom type as posts: title, slug, text, featured picture, its own taxonomies, search settings and old address', async () => {
    const source = await readWordPress(wxr(EXPORT), {}, undefined, undefined, false, ['jetpack-portfolio']);
    expect(source.postTypes?.filter((t) => t.chosen).map((t) => t.type)).toEqual(['jetpack-portfolio']);
    const [bridge, tower] = source.posts;
    expect(source.posts).toHaveLength(2);
    expect([bridge.key, bridge.postId, bridge.title, bridge.slug, bridge.date, bridge.draft, bridge.oldPath]).toEqual([
      'wp:2',
      '2',
      'River bridge',
      'river-bridge',
      '2021-05-04',
      false,
      '/portfolio/river-bridge/'
    ]);
    expect(bridge.body).toEqual([{ type: 'p', spans: [{ text: 'River bridge text.' }] }]);
    expect(bridge.featured).toBeDefined();
    expect(source.media.find((m) => m.key === bridge.featured)?.path).toMatch(/bridge\.jpg$/);
    // Each of the site's own taxonomies files it apart from categories and tags (#6153); post formats never.
    expect(bridge.categories).toEqual([{ label: 'News', slug: 'news' }]);
    expect(bridge.tags).toEqual([]);
    expect(bridge.customTerms).toEqual({
      'jetpack-portfolio-type': [{ label: 'Bridges', slug: 'bridges' }],
      'jetpack-portfolio-tag': [{ label: 'Steel', slug: 'steel' }]
    });
    expect(tower.categories).toEqual([]);
    expect(tower.customTerms).toEqual({ 'jetpack-portfolio-type': [{ label: 'News', slug: 'towers' }] });
    // One item filed under the same name twice is filed under it once.
    const twice = await readWordPress(
      wxr([
        entry(
          2,
          'portfolio',
          'Mill',
          'mill',
          'https://old.example/portfolio/mill/',
          term('portfolio_category', 'news', 'News') + term('portfolio_type', 'news-2', 'news') + term('category', 'news', 'News')
        )
      ]),
      {}
    );
    expect(twice.posts[0].categories).toEqual([{ label: 'News', slug: 'news' }]);
    expect(twice.posts[0].customTerms).toEqual({
      portfolio_category: [{ label: 'News', slug: 'news' }],
      portfolio_type: [{ label: 'news', slug: 'news-2' }]
    });
    expect(bridge.seo).toEqual({ description: 'A steel bridge over the river.' });
    expect(source.skipped).toContain('1 post (“Studio news”): posts are not chosen for this import.');
    expect(source.skipped).toContain('1 post (“Binned”) in the trash or never started.');

    // Several at once, posts among them, each by its own ID.
    const both = await readWordPress(wxr(EXPORT), {}, undefined, undefined, false, ['post', 'jetpack-portfolio', 'tribe_events']);
    expect(both.posts.map((p) => p.key)).toEqual(['wp:1', 'wp:2', 'wp:3', 'wp:5']);
  });

  it('chooses an export’s one custom type when it has no posts, and none of several', async () => {
    const one = await readWordPress(wxr(EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i))), {});
    expect(one.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    // An import that brings the pages chooses it too when the export has no page to bring (#6143): a WordPress site
    // started from an export of that type alone imports it rather than refusing.
    const typeOnly = wxr(EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i)));
    const withPages = await readWordPress(typeOnly, {}, undefined, undefined, true);
    expect(withPages.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    expect(withPages.postTypes).toEqual([{ type: 'jetpack-portfolio', count: 2, chosen: true }]);
    const started = planPostImport(createStarterState('business', 'Studio', false), withPages, '2026-11-24');
    expect(started.problems).toEqual([]);
    expect(started.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    // A page in the trash is not one to bring.
    const binnedPage = await readWordPress(
      wxr([
        ...EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i)),
        entry(30, 'page', 'Gone', 'gone', 'https://old.example/gone/', '', 'trash')
      ]),
      {},
      undefined,
      undefined,
      true
    );
    expect(binnedPage.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    // One whose pages come with it keeps to posts: the type waits to be chosen.
    const intoPosts = await readWordPress(
      wxr([
        ...EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i)),
        entry(30, 'page', 'About', 'about', 'https://old.example/about/')
      ]),
      {},
      undefined,
      undefined,
      true
    );
    expect(intoPosts.posts).toEqual([]);
    expect(intoPosts.pages?.map((p) => p.title)).toEqual(['About']);
    // A site whose one page listed its posts brings that page as the collection's index, not as a page: the type is
    // still all there is to bring.
    const listing = readWxr(
      readFileSync(
        wxr([
          ...EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i)),
          entry(31, 'page', 'News', 'news', 'https://old.example/news/')
        ]),
        'utf8'
      ),
      'export.xml'
    );
    const read = (options: Array<[string, string]>) =>
      wordpressSource(
        { ...listing, items: [...listing.items], options: new Map(options) },
        { label: 'export.xml', pictures: folderLookup('/nowhere', '/nowhere'), pages: {}, withPages: true, readFrom: 'dump' }
      );
    const listed = await read([
      ['show_on_front', 'page'],
      ['page_on_front', '0'],
      ['page_for_posts', '31']
    ]);
    expect(listed.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    // The same page with no such setting is a page of its own to bring.
    expect((await read([])).posts).toEqual([]);
    // Posts all in the trash, or another type all in the trash, leave the one type with something to bring as the one
    // there is.
    const binned = await readWordPress(
      wxr([
        ...EXPORT.filter((i) => !/post_type><!\[CDATA\[(post|tribe_events)\]/.test(i)),
        entry(40, 'post', 'Old news', 'old-news', 'https://old.example/old-news/', '', 'trash'),
        entry(41, 'tribe_events', 'Gone fair', 'gone-fair', 'https://old.example/event/gone-fair/', '', 'trash')
      ]),
      {},
      undefined,
      undefined,
      true
    );
    expect(binned.posts.map((p) => p.title)).toEqual(['River bridge', 'Old tower']);
    expect(binned.postTypes).toEqual([
      { type: 'post', count: 0, chosen: false },
      { type: 'jetpack-portfolio', count: 2, chosen: true },
      { type: 'tribe_events', count: 0, chosen: false }
    ]);
    const several = await readWordPress(wxr(EXPORT.filter((i) => !/post_type><!\[CDATA\[post\]/.test(i))), {});
    expect(several.posts).toEqual([]);
    // Nothing chosen: the review says to choose.
    const plan = planPostImport(createStarterState('business', 'Studio', false), several, '2026-11-24');
    expect(plan.problems).toEqual(['Choose the post types to import from export.xml.']);
    // A choice the review offers, not a failure (#6143).
    expect(plan.chooseTypes).toBe(true);
    expect(postImportPreview('r', plan).chooseTypes).toBe(true);
    // Into a collection no longer there, that stops it first, and the review says so as the failure it is.
    const refused = planPostImport(createStarterState('business', 'Studio', false), several, '2026-11-24', { collectionId: 'gone' });
    expect(refused.problems).toEqual([
      'That collection is no longer in the project. Choose Import… in the collection to import into.',
      'Choose the post types to import from export.xml.'
    ]);
    expect(refused.chooseTypes).toBeUndefined();
    expect(postImportPreview('r', refused).chooseTypes).toBeUndefined();
    expect(postImportPreview('r', plan).postTypes).toEqual([
      { type: 'jetpack-portfolio', count: 2, chosen: false },
      { type: 'tribe_events', count: 1, chosen: false }
    ]);
  });

  it('keeps a custom item’s old address working, and builds no category archive from a custom taxonomy', async () => {
    const source = await readWordPress(wxr(EXPORT), {}, undefined, undefined, false, ['jetpack-portfolio']);
    const plan = planPostImport(createStarterState('business', 'Studio', false), source, '2026-11-24');
    expect(plan.problems).toEqual([]);
    const bridge = plan.posts.find((p) => p.title === 'River bridge')!;
    expect(bridge.redirectFrom).toBe('/portfolio/river-bridge/');
    // The category is a category; the portfolio's types and tags are groupings of their own (#6153).
    expect(plan.newTerms.categories).toEqual(['News']);
    expect(plan.newTerms['jetpack-portfolio-type']).toEqual(['Bridges', 'News']);
    expect(plan.newTerms['jetpack-portfolio-tag']).toEqual(['Steel']);
    // The one real WordPress category keeps its archive; where the export's own taxonomies' terms were isn't known.
    expect(plan.archiveRedirects.map((r) => r.from)).toEqual(['/category/news/']);
  });

  it('keeps a product the shop hid from its catalog or search a draft, filed under none of its visibility terms (#6178)', async () => {
    const product = (id: number, title: string, slug: string, extra = '', status = 'publish') =>
      entry(id, 'product', title, slug, `https://old.example/product/${slug}/`, term('product_cat', 'glazes', 'Glazes') + extra, status);
    const visibility = (slug: string) => term('product_visibility', slug, slug);
    const file = wxr([
      product(20, 'Stoneware mug', 'mug', term('product_type', 'simple', 'simple') + visibility('featured')),
      product(21, 'Seconds box', 'seconds', visibility('exclude-from-catalog') + visibility('exclude-from-search')),
      product(22, 'Sample pack', 'samples', visibility('exclude-from-catalog')),
      product(23, 'Gift card', 'gift-card', visibility('exclude-from-search')),
      product(24, 'Kiln shelf', 'kiln-shelf', visibility('exclude-from-catalog'), 'draft')
    ]);
    // The export and a database backup of the same shop, each read by its own reader.
    const dump = join(dirname(file), 'shop.sql');
    writeFileSync(dump, dumpOfExport(file));
    const fromDump = await readWordPressDump(dump, {}, undefined, undefined, false, ['product']);
    if ('sites' in fromDump) throw new Error('read for its sites');
    for (const source of [await readWordPress(file, {}, undefined, undefined, false, ['product']), fromDump]) {
      expect(source.posts).toHaveLength(5);
      const by = Object.fromEntries(source.posts.map((p) => [p.title, p]));
      // WooCommerce's own taxonomies are how it lists a product, never a grouping of the author's; its product
      // categories are a grouping of their own (#6153).
      for (const p of source.posts) {
        expect(p.categories).toEqual([]);
        expect(p.customTerms).toEqual({ product_cat: [{ label: 'Glazes', slug: 'glazes' }] });
      }
      expect(source.posts.every((p) => !p.tags?.length)).toBe(true);
      expect([by['Stoneware mug'].draft, by['Stoneware mug'].draftReason]).toEqual([false, undefined]);
      expect(by['Seconds box']).toMatchObject({
        draft: true,
        wasLive: true,
        draftReason: 'the shop kept it out of its catalog and its search results'
      });
      expect(by['Sample pack']).toMatchObject({ draft: true, wasLive: true, draftReason: 'the shop kept it out of its catalog' });
      expect(by['Gift card']).toMatchObject({
        draft: true,
        wasLive: true,
        draftReason: 'the shop kept it out of its search results'
      });
      // A draft on the old site is one here already, with nothing more to say.
      expect([by['Kiln shelf'].draft, by['Kiln shelf'].draftReason, by['Kiln shelf'].wasLive]).toEqual([true, undefined, undefined]);

      const plan = planPostImport(createStarterState('business', 'Studio', false), source, '2026-11-24');
      expect(plan.newTerms['product-cat']).toEqual(['Glazes']);
      expect(plan.posts.map((p) => p.terms['product-cat'])).toEqual(plan.posts.map(() => [plan.newTermIds['product-cat'][0]]));
      expect(plan.taxonomies?.['product-cat']).toMatchObject({ label: 'Product categories', wordpressTaxonomy: 'product_cat' });
      const preview = postImportPreview('r', plan);
      expect(preview.posts.filter((p) => p.draft && p.wasLive).map((p) => p.title)).toEqual(['Seconds box', 'Sample pack', 'Gift card']);
    }
  });
});
