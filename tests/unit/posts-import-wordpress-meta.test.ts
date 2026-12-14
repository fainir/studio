/** A WordPress item's meta is read as plain keys and values, wherever the item came from (#3690). */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWordPress, wxrPostMeta } from '../../src/main/posts-import/wxr';
import { footnotesOf, postMeta } from '../../src/main/posts-import/wordpress-meta';
import { wordpressSeo, wordpressSocialImages, type SeoItem } from '../../src/main/posts-import/wordpress-seo';
import { childElement, childElements, parseXml } from '../../src/main/posts-import/xml';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-meta-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const SHARE = 'https://old.example/wp-content/uploads/share.jpg';
const OWN = 'https://old.example/2019/03/counting/';

/** The rows a database dump keeps for one post, `wp_postmeta`'s `meta_key` and `meta_value`, two keys among them kept twice. */
const ROWS: Array<[string, string]> = [
  ['_yoast_wpseo_title', '%%title%% for %%category%% %%sep%% %%sitename%%'],
  ['_yoast_wpseo_metadesc', 'Grazing &amp; counting: %%excerpt%%'],
  ['_yoast_wpseo_meta-robots-noindex', ' 2 '],
  ['_yoast_wpseo_opengraph-image', ` ${SHARE} `],
  ['footnotes', JSON.stringify([{ id: 'fn-1', content: 'The first note.' }])],
  ['_yoast_wpseo_title', 'A later copy WordPress never reads'],
  ['footnotes', '[]']
];

const cdata = (v: string) => `<![CDATA[${v}]]>`;

/** The same post as a WXR export holds it. */
function exportFile(): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  // A row the export wrote with no value comes first: its key reads as empty, never as the later row's value.
  const metas = `<wp:postmeta><wp:meta_key>panels_data</wp:meta_key></wp:postmeta>${ROWS.map(([k, v]) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value>${cdata(v)}</wp:meta_value></wp:postmeta>`).join('')}<wp:postmeta><wp:meta_key>panels_data</wp:meta_key><wp:meta_value>${cdata('a:0:{}')}</wp:meta_value></wp:postmeta>`;
  const body =
    '<!-- wp:paragraph --><p>Text<sup data-fn="fn-1" class="fn"><a href="#fn-1" id="fn-1-link">1</a></sup>.</p><!-- /wp:paragraph -->\n<!-- wp:footnotes /-->';
  const item = `<item><title>Counting</title><link>${OWN}</link><wp:post_id>7</wp:post_id><wp:post_name>counting</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status><wp:post_date>2019-03-01 10:00:00</wp:post_date><category domain="category" nicename="fields">${cdata('Fields')}</category><excerpt:encoded>${cdata('Herds, tallied.')}</excerpt:encoded><content:encoded>${cdata(body)}</content:encoded>${metas}</item>`;
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Old Grazing</title><link>https://old.example</link><language>en-US</language><wp:wxr_version>1.2</wp:wxr_version>${item}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

/** What the post's own fields say of it, however its source holds them. */
const about: SeoItem = {
  title: 'Counting',
  site: 'Old Grazing',
  tagline: '',
  excerpt: 'Herds, tallied.',
  protected: false,
  categories: [{ slug: 'fields', label: 'Fields' }],
  tags: [],
  categorySlugs: new Map(),
  listedSlugs: new Set(),
  date: '2019-03-01',
  modified: null,
  author: '',
  language: 'en-US'
};

describe('WordPress post meta as plain keys and values (#3690)', () => {
  it('gives the same search title, description, robots, sharing picture and footnotes as the matching WXR item', async () => {
    const meta = postMeta(ROWS);
    const fromRows = wordpressSeo(meta, about, OWN, 'https://old.example');
    expect(fromRows).toEqual({
      seo: { title: 'Counting for Fields - Old Grazing', description: 'Grazing & counting: Herds, tallied.', noindex: false },
      // The plugin each came from, for the migration record (#5770).
      sources: { title: 'yoast', description: 'yoast' },
      notes: []
    });
    expect(wordpressSocialImages(meta)).toEqual([{ id: '', url: SHARE, plugin: 'yoast' }]);
    expect(footnotesOf(meta)).toEqual([{ id: 'fn-1', content: 'The first note.' }]);

    const file = exportFile();
    const source = await readWordPress(file, {});
    const [post] = source.posts;
    expect(post.seo).toEqual(fromRows.seo);
    expect(post.migration?.seo).toEqual(fromRows.sources);
    expect(Object.values(post.migration?.social ?? {})).toEqual(['yoast']);
    expect(post.socialImages?.map((key) => source.media.find((m) => m.key === key)?.ref)).toEqual([SHARE]);
    expect(JSON.stringify(post.body)).toContain('The first note.');
    expect(post.notes).toEqual(['Its footnote is under a Footnotes heading, and its number no longer links to it.']);

    // The export's item, read as meta, is the same meta.
    const channel = childElement(parseXml(readFileSync(file, 'utf8')), 'channel')!;
    expect([...wxrPostMeta(childElements(channel, 'item')[0])]).toEqual([['panels_data', ''], ...meta]);
  });

  it('reads a key kept twice as its first value, even an empty one, and a missing key as absent', () => {
    const meta = postMeta([
      ['_elementor_data', ''],
      ['_elementor_data', '[{"elType":"container"}]'],
      ['_thumbnail_id', '12']
    ]);
    expect(meta.get('_elementor_data')).toBe('');
    expect(meta.get('_thumbnail_id')).toBe('12');
    expect(meta.get('panels_data')).toBeUndefined();
    expect(footnotesOf(postMeta([['footnotes', '[{"id":']]))).toEqual([]);
    expect(wordpressSeo(postMeta([]), about, '', undefined)).toEqual({ notes: [] });
    // A database dump can keep a NUL byte after a serialized value, which PHP reads past, and so does the import (#6158).
    expect(wordpressSeo(postMeta([['rank_math_robots', 'a:1:{i:0;s:7:"noindex";}\0\0']]), about, '', undefined).seo).toEqual({
      noindex: true,
      nofollow: false
    });
    // Read as PHP reads it: its words whatever else it holds or whatever their keys, and nothing from one PHP can't read.
    const rank = (value: string) => wordpressSeo(postMeta([['rank_math_robots', value]]), about, '', undefined).seo;
    expect(rank('a:3:{i:0;s:7:"noindex";i:1;b:0;i:2;s:8:"nofollow";}')).toEqual({ noindex: true, nofollow: true });
    expect(rank('a:1:{s:7:"primary";s:7:"noindex";}')).toEqual({ noindex: true, nofollow: false });
    expect(rank('a:1:{i:0;s:1:"nofollow";}')).toBeUndefined();
    expect(rank('a:2:{i:0;s:8:"nofollow";}')).toBeUndefined();
  });
});

describe('which SEO plugin each search setting came from (#5770)', () => {
  it('names the plugin of each value kept, field by field, and none for a value left out or the item’s own address', () => {
    const mixed = wordpressSeo(
      postMeta([
        ['rank_math_title', 'Counting fields'],
        ['_seopress_titles_desc', 'Tallies of the herd.'],
        ['rank_math_canonical_url', 'https://elsewhere.example/counting/']
      ]),
      about,
      OWN,
      'https://old.example'
    );
    expect(mixed.sources).toEqual({ title: 'rank-math', description: 'seopress', canonical: 'rank-math' });
    // The first plugin's value is the one kept, and only its plugin is named.
    const both = wordpressSeo(
      postMeta([
        ['_yoast_wpseo_title', 'Counting fields'],
        ['rank_math_title', 'Counting fields']
      ]),
      about,
      OWN,
      'https://old.example'
    );
    expect(both.sources).toEqual({ title: 'yoast' });
    // A placeholder it can't fill leaves the title out, and the next plugin's is the one kept; a canonical naming the
    // item's own address gives no address of its own.
    const refused = wordpressSeo(
      postMeta([
        ['_yoast_wpseo_title', '%%cf_mystery%% counting'],
        ['_seopress_titles_title', 'Counting, by SEOPress'],
        ['_yoast_wpseo_canonical', OWN]
      ]),
      about,
      OWN,
      'https://old.example'
    );
    expect(refused.seo).toMatchObject({ title: 'Counting, by SEOPress', canonical: '' });
    expect(refused.sources).toEqual({ title: 'seopress' });
    expect(
      wordpressSocialImages(
        postMeta([
          ['rank_math_facebook_image_id', '12'],
          ['_seopress_social_fb_img', SHARE]
        ])
      )
    ).toEqual([
      { id: '12', url: '', plugin: 'rank-math' },
      { id: '', url: SHARE, plugin: 'seopress' }
    ]);
  });
});

describe('the words an SEO plugin gave a post for social media (#6162)', () => {
  const meta = postMeta([
    ['_yoast_wpseo_title', 'Pottery by the sea %%sep%% %%sitename%%'],
    ['_yoast_wpseo_metadesc', 'Throw a bowl in Kalk Bay.'],
    ['_yoast_wpseo_opengraph-title', 'Pottery on the False Bay coast'],
    ['_yoast_wpseo_opengraph-description', 'Come and meet our potters in the old harbour shed.']
  ]);

  it('are kept apart from its search words', () => {
    const read = wordpressSeo(meta, about, '', undefined);
    expect(read.seo).toEqual({
      title: 'Pottery by the sea - Old Grazing',
      description: 'Throw a bowl in Kalk Bay.',
      socialTitle: 'Pottery on the False Bay coast',
      socialDescription: 'Come and meet our potters in the old harbour shed.'
    });
    expect(read.sources).toMatchObject({ socialTitle: 'yoast', socialDescription: 'yoast' });
    expect(read.notes).toEqual([]);
  });
});

describe('sharing words an import can’t carry as they are (#6162)', () => {
  it('names the field and keeps the old wording, for a placeholder nothing fills and for words for X alone', () => {
    const read = wordpressSeo(
      postMeta([
        ['_yoast_wpseo_opengraph-title', '%%cf_venue%% open day'],
        ['_yoast_wpseo_twitter-description', 'Only on X.']
      ]),
      about,
      '',
      undefined
    );
    expect(read.seo).toBeUndefined();
    expect(read.notes).toEqual([
      'Its sharing title was left out: it uses the SEO plugin’s “cf_venue” placeholder, which the import can’t fill in. It read: “%%cf_venue%% open day”',
      'Its description for X differs, and one sharing description is used for every network. It read: “Only on X.”'
    ]);
  });

  it('keeps a stock-looking sharing title, and reads Rank Math’s X words only when it uses them', () => {
    const rows: Array<[string, string]> = [
      ['rank_math_facebook_title', '%title% %sep% %sitename%'],
      ['rank_math_twitter_title', 'Another for X']
    ];
    const read = wordpressSeo(postMeta(rows), about, '', undefined);
    expect(read.seo).toEqual({ socialTitle: 'Counting - Old Grazing' });
    expect(read.notes).toEqual([]);
    const off = wordpressSeo(postMeta([...rows, ['rank_math_twitter_use_facebook', 'off']]), about, '', undefined);
    expect(off.notes).toEqual(['Its title for X differs, and one sharing title is used for every network. It read: “Another for X”']);
  });
});

describe('which sharing words stand, and what is said of the rest (#6162)', () => {
  it('says whose words were dropped when another plugin’s stand instead, and reads a placeholder with a hyphen', () => {
    const read = wordpressSeo(
      postMeta([
        ['_yoast_wpseo_opengraph-title', '%%cf_studio-name%% open day'],
        ['rank_math_facebook_title', 'Winter sale']
      ]),
      about,
      '',
      undefined
    );
    expect(read.seo).toEqual({ socialTitle: 'Winter sale' });
    expect(read.notes).toEqual([
      'Its sharing title from Yoast SEO couldn’t be filled in, so Rank Math’s was kept. It read: “%%cf_studio-name%% open day”'
    ]);
  });

  it('says nothing of words for X that are the ones carried, and tells them when nothing is carried', () => {
    const same = wordpressSeo(
      postMeta([
        ['_yoast_wpseo_opengraph-title', 'Open day'],
        ['_yoast_wpseo_twitter-title', 'Open day'],
        ['rank_math_twitter_title', 'Ignored'],
        ['rank_math_twitter_use_facebook', 'on']
      ]),
      about,
      '',
      undefined
    );
    expect(same.notes).toEqual([]);
    const alone = wordpressSeo(postMeta([['_yoast_wpseo_twitter-title', 'Counting']]), about, '', undefined);
    expect(alone.notes).toEqual(['Its title for X differs, and one sharing title is used for every network. It read: “Counting”']);
  });
});
