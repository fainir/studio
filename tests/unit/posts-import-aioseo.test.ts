/**
 * A WordPress import brings All in One SEO's search settings (#6156): from a database, its own table's (whether search
 * engines may list an item, its canonical address, its search title and description); from an export, the copies of the
 * title and description its meta carries, saying what an export can't bring.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateOperation } from '@shared/ops';
import { findEntry } from '@shared/collections';
import { entryMetadata, pageMetadata } from '@generator/seo-metadata';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import type { ParsedSource } from '../../src/main/posts-import/source';
import { keepSite, keptSite } from '../../src/main/posts-import/kept-site';
import type { WordPressSite } from '../../src/main/posts-import/wordpress-site';
import { dumpOfSite } from './wordpress-dump-fixture';

const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`;
const item = (id: number, type: 'post' | 'page', title: string, slug: string, ...metas: string[]) =>
  `<item><title>${title}</title><link>https://quay.example/${type === 'post' ? '2026/03/' : ''}${slug}/</link><dc:creator><![CDATA[ana]]></dc:creator><wp:post_id>${id}</wp:post_id><wp:post_name>${slug}</wp:post_name><wp:post_type>${type}</wp:post_type><wp:status>publish</wp:status><wp:post_date>2026-03-01 10:00:00</wp:post_date><wp:post_date_gmt>2026-03-01 10:00:00</wp:post_date_gmt><wp:post_modified>2026-03-02 10:00:00</wp:post_modified><wp:post_modified_gmt>2026-03-02 10:00:00</wp:post_modified_gmt><excerpt:encoded><![CDATA[]]></excerpt:encoded><content:encoded><![CDATA[<p>Text of ${title}.</p>]]></content:encoded>${metas.join('')}</item>`;
const exportOf = (...items: string[]) =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Quay Arts</title><link>https://quay.example</link><description>Arts by the water</description><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>https://quay.example</wp:base_site_url><wp:base_blog_url>https://quay.example</wp:base_blog_url><wp:author><wp:author_login><![CDATA[ana]]></wp:author_login><wp:author_display_name><![CDATA[Ana]]></wp:author_display_name></wp:author>${items.join('')}</channel></rss>`;

/** The site's items, as both its export and its database hold them: All in One SEO's copies of each title and description in meta. */
const ITEMS = [
  item(
    1,
    'post',
    'Return to the quay',
    'return-to-the-quay',
    meta('_aioseo_title', 'Back on the quay'),
    meta('_aioseo_description', 'The festival returns.'),
    meta('_aioseo_og_title', 'Back on the quay, shared')
  ),
  item(
    2,
    'page',
    'Reservation received',
    'reservation-received',
    meta('_aioseo_title', 'Your request has reached the team'),
    meta('_aioseo_description', 'Quay Arts will confirm your booking by email.')
  ),
  item(3, 'page', 'Visit', 'visit', meta('_aioseo_title', '#post_title #separator_sa #site_title'), meta('_aioseo_description', '')),
  item(4, 'page', 'Plain', 'plain')
];

/** All in One SEO's table of the site, by post ID: what only its database holds. */
/** Its sharing title and description, whether X uses them, and its X title and description. */
type AioseoSocial = [string, string, number, string, string];
/** Its noarchive, nosnippet and noimageindex, and its nofollow when not the same as its noindex. */
type AioseoUnkept = [number, number, number, number?];
type AioseoRow = [number, string, string, string, number, number, string, string, number?, AioseoSocial?, AioseoUnkept?];
const AIOSEO_ROWS: AioseoRow[] = [
  // post_id, title, description, canonical_url, robots_default, robots_noindex, og_image_type, og_image_custom_url, id, social
  [
    1,
    'Back on the quay',
    'The festival returns.',
    'https://press.example.test/features/return-to-the-quay/',
    1,
    0,
    'default',
    '',
    undefined,
    // Its sharing title newer than its copy in meta; its words for X its own.
    ['Back on the quay, as shared', '', 0, 'On the quay, for X', '']
  ],
  [
    2,
    'Your request has reached the team',
    'Quay Arts will confirm your booking by email.',
    '',
    0,
    1,
    'custom_image',
    'https://cdn.example/share.jpg',
    undefined,
    // X uses its sharing words, whatever it once had of its own.
    ['', '', 1, 'Stale words for X', '']
  ],
  // Its robots settings are the site's defaults, whatever the column says; its title is the plugin's default, its copy in meta stale.
  [3, '', '', '', 1, 1, 'featured', 'https://cdn.example/unused.jpg'],
  // Listed outright.
  [4, '', '', '', 0, 0, '', '']
];

/** A name as mysqldump quotes it. */
const q = (name: string) => `\`${name}\``;
/** The plugin's table's columns, in its order. */
const AIOSEO_COLUMNS = [
  'id bigint(20) unsigned NOT NULL AUTO_INCREMENT',
  'post_id bigint(20) unsigned NOT NULL',
  'title text',
  'description text',
  'keywords mediumtext',
  'canonical_url text',
  'og_image_type varchar(64) DEFAULT NULL',
  'og_image_custom_url text',
  'robots_default tinyint(1) NOT NULL DEFAULT 1',
  'robots_noindex tinyint(1) NOT NULL DEFAULT 0',
  'robots_nofollow tinyint(1) NOT NULL DEFAULT 0',
  'og_title text',
  'og_description text',
  'twitter_use_og tinyint(1) DEFAULT 0',
  'twitter_title text',
  'twitter_description text',
  'robots_noarchive tinyint(1) DEFAULT 0',
  'robots_nosnippet tinyint(1) DEFAULT 0',
  'robots_noimageindex tinyint(1) DEFAULT 0'
]
  .map((c) => c.replace(/^(\w+)/, (n) => q(n)))
  .join(', ');

const sql = (v: string | number) => (typeof v === 'number' ? String(v) : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);

/**
 * The site's database under `prefix`, gzipped as a backup's is: All in One SEO's table first, as mysqldump writes its
 * tables in order of their names, before the dump has shown which tables are WordPress's. `create: false` leaves out the
 * table's CREATE TABLE, so its rows come without their columns. A row's ninth value is its own ID, its place in the
 * table otherwise; `options` are more of the site's options (its active plugins), and `after` statements written after
 * its rows (`{table}` naming it).
 */
function database(
  rows: AioseoRow[] = AIOSEO_ROWS,
  { prefix = 'qa_', create = true, options = [] as Array<[string, string]>, items = ITEMS, after = '' } = {}
): Uint8Array {
  const dump = dumpOfSite(readWxr(exportOf(...items), 'export.xml'), { prefix, structure: '/%year%/%monthnum%/%postname%/', options });
  const table = [
    `DROP TABLE IF EXISTS ${q(`${prefix}aioseo_posts`)};`,
    create
      ? `CREATE TABLE ${q(`${prefix}aioseo_posts`)} (${AIOSEO_COLUMNS}, PRIMARY KEY (${q('id')})) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`
      : '',
    rows.length
      ? `INSERT INTO ${q(`${prefix}aioseo_posts`)} VALUES ${rows
          .map(
            (
              [
                post,
                title,
                description,
                canonical,
                robotsDefault,
                noindex,
                imageType,
                image,
                id,
                social = ['', '', 0, '', ''],
                unkept = [0, 0, 0]
              ],
              i
            ) => {
              const [noarchive, nosnippet, noimageindex, nofollow = noindex] = unkept;
              const values = [id ?? i + 1, post, title, description, '', canonical, imageType, image, robotsDefault, noindex, nofollow];
              return `(${[...values, ...social, noarchive, nosnippet, noimageindex].map(sql).join(',')})`;
            }
          )
          .join(',')};`
      : '',
    after.replaceAll('{table}', q(`${prefix}aioseo_posts`)),
    ''
  ].join('\n');
  const at = dump.indexOf('DROP TABLE');
  return gzipSync(Buffer.from(`${dump.slice(0, at)}${table}\n${dump.slice(at)}`, 'utf8'));
}

const chunks = (bytes: Uint8Array, size = 997) =>
  async function* (): AsyncGenerator<Uint8Array> {
    for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
  };

const SCRATCH = mkdtempSync(join(tmpdir(), 'posts-import-aioseo-'));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

const options = (readFrom: 'export' | 'dump' | 'backup') => ({
  label: 'quay',
  pictures: folderLookup(SCRATCH, SCRATCH),
  pages: {},
  withPages: true,
  readFrom
});

const fromExport = () => wordpressSource(readWxr(exportOf(...ITEMS), 'export.xml'), options('export'));
const fromDump = async (rows = AIOSEO_ROWS, at: Parameters<typeof database>[1] = {}) =>
  wordpressSource(await readDumpSite(chunks(database(rows, at))), options('backup'));

/** `site` as a review keeps it between the author's choices, read back. */
async function replayed(site: WordPressSite): Promise<WordPressSite> {
  const file = join(SCRATCH, `kept-${Math.random().toString(36).slice(2)}`);
  return keptSite({ file, ...(await keepSite(site, file)) });
}

const EXPORT_LINE =
  'All in One SEO’s settings for whether search engines may list each post and page, and their canonical addresses: the plugin keeps them in a table of its own, which a WordPress export leaves out, so they were not brought. Import a database backup of the site to bring them, or check Search & sharing before launch.';

const site = (): ProjectState => createStarterState('business', 'Quay Arts', false);

function commit(state: ProjectState, source: ParsedSource) {
  const plan = selectPlan(planPostImport(state, source, '2026-12-14'), 'skip');
  expect(plan.problems).toEqual([]);
  const ops = planOperations(plan, new Map());
  for (const op of ops) expect(validateOperation(op)).toMatchObject({ ok: true });
  return { plan, after: applyOperations(state, ops).state };
}

const seoOf = (source: ParsedSource) => [...source.posts, ...(source.pages ?? [])].map((p) => [p.title, p.seo]);

describe('All in One SEO’s search settings (#6156)', () => {
  it('brings each item’s noindex and canonical address from the plugin’s table in a database, and its title and description', async () => {
    const source = await fromDump();
    expect(seoOf(source)).toEqual([
      [
        'Return to the quay',
        {
          title: 'Back on the quay',
          description: 'The festival returns.',
          // The table's, newer than its copy.
          socialTitle: 'Back on the quay, as shared',
          canonical: 'https://press.example.test/features/return-to-the-quay/'
        }
      ],
      [
        'Reservation received',
        // Its nofollow beside its noindex, both its own.
        {
          title: 'Your request has reached the team',
          description: 'Quay Arts will confirm your booking by email.',
          noindex: true,
          nofollow: true
        }
      ],
      // The plugin's default title is the page's own, and its robots settings the site's: nothing of its own to bring.
      ['Visit', undefined],
      ['Plain', { noindex: false, nofollow: false }]
    ]);
    expect(source.posts[0].migration?.seo).toEqual({ title: 'aioseo', description: 'aioseo', socialTitle: 'aioseo', canonical: 'aioseo' });
    expect(source.pages![0].migration?.social).toEqual({ [source.pages![0].socialImages![0]]: 'aioseo' });
    // Its own words for X are said, with no home here; the page's X uses its sharing words, so its stale ones are not.
    expect(source.posts[0].notes).toEqual([
      'Its title for X differs, and one sharing title is used for every network. It read: “On the quay, for X”'
    ]);
    expect(source.pages![0].notes).toEqual([]);
    // A database holds the table: nothing is said to be missing.
    expect(source.skipped.filter((s) => s.includes('All in One SEO'))).toEqual([]);
  });

  it('keeps a page the plugin hides from search engines hidden, and a deliberate canonical address on its post', async () => {
    const source = await fromDump();
    const { plan, after } = commit(site(), source);
    const post = entryMetadata(after, plan.collection.id, plan.posts[0].entryId)!;
    expect([post.title, post.canonical, post.noindex]).toEqual([
      'Back on the quay',
      'https://press.example.test/features/return-to-the-quay/',
      false
    ]);
    expect(findEntry(after, plan.posts[0].entryId)!.entry.seo?.canonical).toBe('https://press.example.test/features/return-to-the-quay/');
    const reserved = pageMetadata(
      after,
      Object.values(after.pages).find((p) => p.title === 'Reservation received')!
    )!;
    expect([reserved.title, reserved.noindex]).toEqual(['Your request has reached the team', true]);
  });

  it('reads the table under any prefix, and the same again from what a review keeps', async () => {
    const site = await readDumpSite(chunks(database(AIOSEO_ROWS, { prefix: 'wp_' })));
    const again = await wordpressSource(await replayed(site), options('backup'));
    expect(seoOf(again)).toEqual(seoOf(await fromDump()));
    expect(again.pages![1].seo).toBeUndefined();
  });

  it('never lists explicitly an item whose own robots setting the table doesn’t give as a 0 or 1', async () => {
    const source = await fromDump([[4, '', '', '', 0, '' as unknown as number, '', '']]);
    expect(source.pages!.find((p) => p.title === 'Plain')!.seo).toBeUndefined();
  });

  it('reads the database without the plugin’s table when its rows can’t be read, and says what that leaves unknown', async () => {
    const source = await fromDump(AIOSEO_ROWS, { create: false });
    // The copies in meta still give each title and description.
    expect(seoOf(source)).toEqual([
      ['Return to the quay', { title: 'Back on the quay', description: 'The festival returns.', socialTitle: 'Back on the quay, shared' }],
      [
        'Reservation received',
        { title: 'Your request has reached the team', description: 'Quay Arts will confirm your booking by email.' }
      ],
      ['Visit', undefined],
      ['Plain', undefined]
    ]);
    const said = [
      'All in One SEO’s table of search settings: some of its rows could not be read from the database, so none of it was imported, and whether search engines may list each post and page and their canonical addresses were not brought. Check them in Search & sharing before launch.'
    ];
    expect(source.skipped).toEqual(said);
    const site = await readDumpSite(chunks(database(AIOSEO_ROWS, { create: false })));
    expect((await wordpressSource(await replayed(site), options('backup'))).skipped).toEqual(said);
    // Rows read before one that can't be are let go of too: what the table says is never taken in part.
    const partly = await fromDump(AIOSEO_ROWS, { after: 'INSERT INTO {table} SET `id` = 9, `post_id` = 4, `robots_default` = 0;' });
    expect([seoOf(partly), partly.skipped]).toEqual([seoOf(source), said]);
  });

  it('reads the table over the plugin’s copies in meta, and the copies where the table has no row', async () => {
    // Without a row, the stale copy of Visit's default title is still only the default.
    const source = await fromDump([[2, '', 'From the table.', '', 1, 0, '', '']]);
    expect(seoOf(source)).toEqual([
      ['Return to the quay', { title: 'Back on the quay', description: 'The festival returns.', socialTitle: 'Back on the quay, shared' }],
      ['Reservation received', { description: 'From the table.' }],
      ['Visit', undefined],
      ['Plain', undefined]
    ]);
  });

  it('reads only the SEO plugins a database says are active, so one left behind never speaks over All in One SEO', async () => {
    // A page the site once set up in Yoast SEO: listed, its own address canonical, a title of its own.
    const left = item(
      2,
      'page',
      'Reservation received',
      'reservation-received',
      meta('_yoast_wpseo_meta-robots-noindex', '2'),
      meta('_yoast_wpseo_canonical', 'https://quay.example/reservation-received/'),
      meta('_yoast_wpseo_title', 'Booked'),
      meta('_yoast_wpseo_opengraph-image', 'https://quay.example/old-share.jpg'),
      meta('_aioseo_title', 'Your request has reached the team')
    );
    const items = [ITEMS[0], left];
    const rows: AioseoRow[] = [
      [2, '', 'Quay Arts will confirm your booking by email.', 'https://press.example.test/booked/', 0, 1, '', '']
    ];
    const read = async (active: string[], again = false) => {
      const options_ = active.length
        ? [['active_plugins', `a:${active.length}:{${active.map((a, i) => `i:${i};s:${a.length}:"${a}";`).join('')}}`] as [string, string]]
        : [];
      const site = await readDumpSite(chunks(database(rows, { items, options: options_ })));
      return (await wordpressSource(again ? await replayed(site) : site, options('backup'))).pages![0];
    };
    // Only All in One SEO active: none of Yoast's, its sharing picture included, and the same from what a review keeps.
    for (const again of [false, true]) {
      const page = await read(['all-in-one-seo-pack/all_in_one_seo_pack.php'], again);
      expect([page.seo, page.socialImages, page.notes]).toEqual([
        {
          description: 'Quay Arts will confirm your booking by email.',
          canonical: 'https://press.example.test/booked/',
          noindex: true,
          nofollow: true
        },
        undefined,
        []
      ]);
    }
    // Both active, or a database that names neither: every plugin is read, the first kept and the disagreements said.
    for (const active of [['wordpress-seo/wp-seo.php', 'all-in-one-seo-pack-pro/all_in_one_seo_pack.php'], []]) {
      const page = await read(active);
      // Only All in One SEO says whether to follow its links: that stands.
      expect(page.seo).toEqual({
        title: 'Booked',
        description: 'Quay Arts will confirm your booking by email.',
        canonical: '',
        nofollow: true
      });
      expect(page.socialImages).toHaveLength(1);
      expect(page.notes).toEqual([
        'Its SEO plugins disagree on its canonical address, so its page gives its own new address: check it in Search & sharing.',
        'Its SEO plugins disagree on whether search engines may list it, so it is listed as the site’s other posts are: check Search & sharing.'
      ]);
    }
  });

  it('reads every plugin of a database naming no SEO plugin active, or of a network’s site', async () => {
    const ser = (list: string[]) => `a:${list.length}:{${list.map((a, i) => `i:${i};s:${a.length}:"${a}";`).join('')}}`;
    // The site's own list names no SEO plugin: every plugin is read, as from a source that doesn't say.
    const none = await fromDump(AIOSEO_ROWS, { options: [['active_plugins', ser(['woocommerce/woocommerce.php'])]] });
    expect(seoOf(none)).toEqual(seoOf(await fromDump()));
    // A network's site, Yoast SEO active on it and All in One SEO, which its list can't name, perhaps on the network,
    // with both plugins' settings on its page: every plugin is read, their disagreement said, never one silently taken.
    const left = item(2, 'page', 'Reservation received', 'reservation-received', meta('_yoast_wpseo_meta-robots-noindex', '2'));
    const network = (prefix: string) =>
      database([[2, '', '', '', 0, 1, '', '']], {
        prefix,
        items: [left],
        options: [['active_plugins', ser(['wordpress-seo/wp-seo.php'])]],
        after: 'CREATE TABLE `wp_blogs` (`blog_id` int, `deleted` int, `spam` int);'
      });
    // Only All in One SEO says whether to follow its links.
    const disagree = {
      seo: { nofollow: true },
      notes: [
        'Its SEO plugins disagree on whether search engines may list it, so it is listed as the site’s other posts are: check Search & sharing.'
      ]
    };
    const page = async (prefix: string, place?: { network: { id: string; main: boolean; base: string } }) => {
      const site = await readDumpSite(chunks(network(prefix)), { prefix, ...place });
      const { seo, notes } = (await wordpressSource(site, options('backup'))).pages![0];
      return { seo, notes };
    };
    expect(await page('wp_2_', { network: { id: '2', main: false, base: 'wp_' } })).toEqual(disagree);
    // The network's main site, read as a site of its own, the same.
    expect(await page('wp_')).toEqual(disagree);
    // A single site with the same list reads only Yoast SEO's.
    expect(await page('qa_')).toEqual({ seo: { noindex: false }, notes: [] });
  });

  it('brings its sharing and X words, the table’s over its copies, and only an active plugin’s', async () => {
    const shared = item(
      1,
      'post',
      'Return to the quay',
      'return-to-the-quay',
      meta('_aioseo_og_description', 'Stale shared words.'),
      meta('_aioseo_twitter_title', 'Stale X title'),
      meta('_aioseo_twitter_description', 'Copied X words.'),
      meta('_yoast_wpseo_twitter-title', 'Yoast’s old X title')
    );
    const rows: AioseoRow[] = [[1, '', '', '', 1, 0, '', '', undefined, ['', 'Shared words.', 0, '', 'X words.']]];
    const read = async (active?: string[]) => {
      const options_ = active
        ? { options: [['active_plugins', `a:1:{i:0;s:${active[0].length}:"${active[0]}";}`] as [string, string]] }
        : {};
      const site = await readDumpSite(chunks(database(rows, { items: [shared], ...options_ })));
      const { seo, notes } = (await wordpressSource(site, options('backup'))).posts[0];
      const again = (await wordpressSource(await replayed(site), options('backup'))).posts[0];
      expect([again.seo, again.notes]).toEqual([seo, notes]);
      return { seo, notes };
    };
    const x = (what: string, words: string) =>
      `Its ${what} for X differs, and one sharing ${what} is used for every network. It read: “${words}”`;
    // The table's sharing description over its copy; its empty X title over the stale copy; its X description its own.
    expect(await read(['all-in-one-seo-pack/all_in_one_seo_pack.php'])).toEqual({
      seo: { socialDescription: 'Shared words.' },
      notes: [x('description', 'X words.')]
    });
    // With no plugin named active, Yoast SEO's X title, first read, is said too.
    expect((await read()).notes).toEqual([x('title', 'Yoast’s old X title'), x('description', 'X words.')]);
    // Its own X title is said as Yoast SEO's would be.
    const own = exportOf(item(1, 'post', 'Return to the quay', 'return-to-the-quay', meta('_aioseo_twitter_title', 'Own X title')));
    expect((await wordpressSource(readWxr(own, 'export.xml'), options('export'))).posts[0].notes).toEqual([x('title', 'Own X title')]);
    // An export has only the copies.
    const exported = (await wordpressSource(readWxr(exportOf(shared), 'export.xml'), options('export'))).posts[0];
    expect([exported.seo, exported.notes]).toEqual([
      { socialDescription: 'Stale shared words.' },
      [x('title', 'Yoast’s old X title'), x('description', 'Copied X words.')]
    ]);
  });

  it('tells the posts page’s sharing words from the SEO plugins the site has active only', async () => {
    const listing = item(2, 'page', 'News', 'news', meta('_yoast_wpseo_opengraph-title', 'Yoast’s old sharing title'));
    const source = await fromDump([[2, '', '', '', 1, 0, '', '', undefined, ['News from the quay', '', 0, '', '']]], {
      items: [ITEMS[0], listing, ITEMS[3]],
      options: [
        ['show_on_front', 'page'],
        ['page_on_front', '4'],
        ['page_for_posts', '2'],
        ['active_plugins', 'a:1:{i:0;s:43:"all-in-one-seo-pack/all_in_one_seo_pack.php";}']
      ]
    });
    expect(source.skipped.filter((s) => s.startsWith('The page “News”: its sharing'))).toEqual([
      'The page “News”: its sharing title read: “News from the quay”'
    ]);
  });

  it('says which of its robots settings no page here has, only when they are the item’s own', async () => {
    const note = 'Its SEO plugin’s “noarchive” and “nosnippet” robots settings were left out: pages here have no setting for them.';
    // Listed, its links not followed: each from its own column.
    const own = await fromDump([[4, '', '', '', 0, 0, '', '', undefined, undefined, [1, 1, 0, 1]]]);
    const plain = own.pages!.find((p) => p.title === 'Plain')!;
    expect([plain.seo, plain.notes]).toEqual([{ noindex: false, nofollow: true }, [note]]);
    // The site's defaults, whatever the columns say: nothing of its own.
    const site = await fromDump([[4, '', '', '', 1, 0, '', '', undefined, undefined, [1, 1, 1]]]);
    expect(site.pages!.find((p) => p.title === 'Plain')!.notes).toEqual([]);
  });

  it('takes All in One SEO’s Lite and Pro editions as the one plugin a backup’s record names', async () => {
    const both = 'a:2:{i:0;s:43:"all-in-one-seo-pack/all_in_one_seo_pack.php";i:1;s:47:"all-in-one-seo-pack-pro/all_in_one_seo_pack.php";}';
    const site = await readDumpSite(chunks(database(AIOSEO_ROWS, { options: [['active_plugins', both]] })), {
      active: { plugins: ['all-in-one-seo-pack-pro/all_in_one_seo_pack.php'] }
    });
    expect(site.seoPlugin).toBe('aioseo');
  });

  it('still tells a dump with the site’s tables in a second database as more than one, its plugin’s table read first', async () => {
    const other = "INSERT INTO `other`.`qa_postmeta` (`post_id`, `meta_key`, `meta_value`) VALUES (1,'_aioseo_title','Elsewhere');";
    const dump = gzipSync(Buffer.concat([gunzipSync(database()), Buffer.from(`\n${other}\n`)]));
    await expect(readDumpSite(chunks(dump))).rejects.toThrow(/more than one database/);
  });

  it('takes the row the plugin made first when the table holds two for one item, wherever the dump writes it', async () => {
    const rows: AioseoRow[] = [
      // By number, never as text: 10 comes after 9.
      [1, 'Later', '', 'https://press.example.test/later/', 0, 0, '', '', 10],
      [1, 'First', '', 'https://press.example.test/first/', 0, 1, '', '', 9]
    ];
    const first = { title: 'First', canonical: 'https://press.example.test/first/', noindex: true, nofollow: true };
    expect((await fromDump(rows)).posts[0].seo).toEqual(first);
    expect((await fromDump([...rows].reverse())).posts[0].seo).toEqual(first);
  });

  it('brings the title and description an export carries, and says the export can’t carry whether to list each one or its canonical address', async () => {
    const source = await fromExport();
    expect(seoOf(source)).toEqual([
      ['Return to the quay', { title: 'Back on the quay', description: 'The festival returns.', socialTitle: 'Back on the quay, shared' }],
      [
        'Reservation received',
        { title: 'Your request has reached the team', description: 'Quay Arts will confirm your booking by email.' }
      ],
      ['Visit', undefined],
      ['Plain', undefined]
    ]);
    expect(source.posts[0].migration?.seo).toEqual({ title: 'aioseo', description: 'aioseo', socialTitle: 'aioseo' });
    expect(source.skipped).toEqual([EXPORT_LINE]);
    // Said of an export whose only trace of the plugin is a sharing title, and again from what a review keeps of it.
    const marked = exportOf(item(5, 'page', 'Shared', 'shared', meta('_aioseo_og_title', 'Come by')), ITEMS[3]);
    expect((await wordpressSource(readWxr(marked, 'export.xml'), options('export'))).skipped).toEqual([EXPORT_LINE]);
    expect((await wordpressSource(await replayed(readWxr(marked, 'export.xml')), options('export'))).skipped).toEqual([EXPORT_LINE]);
    // An export's meta never stands in for the plugin's table, whatever its keys are named.
    const posing = exportOf(
      item(
        6,
        'page',
        'Posing',
        'posing',
        meta('aioseo_posts:robots_noindex', '1'),
        meta('aioseo_posts:canonical_url', 'https://x.example/')
      )
    );
    expect((await wordpressSource(readWxr(posing, 'export.xml'), options('export'))).pages![0].seo).toBeUndefined();
    // Never of an export without it.
    expect((await wordpressSource(readWxr(exportOf(ITEMS[3]), 'export.xml'), options('export'))).skipped).toEqual([]);
  });

  it('fills the plugin’s smart tags, leaves a # before any other word as text, and leaves out a title with a tag it can’t fill', async () => {
    const one = (title: string) =>
      wordpressSource(
        readWxr(exportOf(item(1, 'post', 'Quay news', 'quay-news', meta('_aioseo_title', title))), 'export.xml'),
        options('export')
      );
    expect((await one('#post_title #separator_sa #site_title #1 #quaylife'))?.posts[0].seo).toEqual({
      title: 'Quay news - Quay Arts #1 #quaylife'
    });
    expect((await one('#post_titles by #author_name'))?.posts[0].seo).toEqual({ title: '#post_titles by Ana' });
    expect((await one('#Post_Title: #TAGLINE'))?.posts[0].seo).toEqual({ title: 'Quay news: Arts by the water' });
    expect((await one('#post_title, #site_description (#post_modified_date)'))?.posts[0].seo).toEqual({
      title: 'Quay news, Arts by the water (March 2, 2026)'
    });
    // A tag with digits in its name is one tag, never a shorter one and text.
    expect((await one('#post_title #post_date_w3c'))?.posts[0].notes).toEqual([
      'Its search title was left out: it uses the SEO plugin’s “post_date_w3c” placeholder, which the import can’t fill in.'
    ]);
    const dated = await one('#post_title on #current_date');
    expect(dated.posts[0].seo).toBeUndefined();
    expect(dated.posts[0].notes).toEqual([
      'Its search title was left out: it uses the SEO plugin’s “current_date” placeholder, which the import can’t fill in.'
    ]);
  });
});
