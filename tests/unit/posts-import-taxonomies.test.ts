/**
 * A WordPress site's own taxonomies (#6153): each one's terms fill a grouping of their own, never Categories, so a
 * neighbourhood and an amenity, or two taxonomies' terms of one name, stay apart; the grouping is called what the site
 * registered the taxonomy as; and its terms' old archive addresses keep working, and the texts' and menus' links to them
 * reach their archives here, only where the site says where it served them (a database's rewrite rules). An export,
 * which never says, has them flagged in the review instead of guessed from a taxonomy's key.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { LinkValue, ProjectState, RichBlock } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import {
  checkPlan,
  MAX_IMPORT_REDIRECTS,
  planOperations,
  planPostImport,
  selectPlan,
  type PostImportPlan
} from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { registeredLabels, rewriteArchives, taxonomyLabel, termPaths } from '../../src/main/posts-import/wordpress-taxonomies';
import type { ParsedSource } from '../../src/main/posts-import/source';
import type { WordPressItem, WordPressTerm } from '../../src/main/posts-import/wordpress-site';
import { postMeta } from '../../src/main/posts-import/wordpress-meta';
import { WORDPRESS_MIGRATION_URL } from '@shared/wordpress-migration';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-taxonomies-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A value as PHP's serialize() writes it: lengths in bytes. */
function ser(v: unknown): string {
  if (v === null || v === undefined) return 'N;';
  if (typeof v === 'boolean') return `b:${v ? 1 : 0};`;
  if (typeof v === 'number') return `i:${v};`;
  if (typeof v === 'string') return `s:${Buffer.byteLength(v, 'utf8')}:"${v}";`;
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, x]) => `${typeof k === 'number' ? `i:${k};` : ser(k)}${ser(x)}`).join('')}}`;
}

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const field = (k: string, v: string) => `<${k}>${cdata(v)}</${k}>`;
const meta = (key: string, value: string) =>
  `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`;
const filed = (domain: string, nicename: string, label: string) =>
  `<category domain="${domain}" nicename="${nicename}">${cdata(label)}</category>`;
const defined = (id: number, taxonomy: string, slug: string, name: string, parent = '') =>
  `<wp:term><wp:term_id>${id}</wp:term_id>${field('wp:term_taxonomy', taxonomy)}${field('wp:term_slug', slug)}${parent ? field('wp:term_parent', parent) : ''}${field('wp:term_name', name)}</wp:term>`;
const item = (id: number, type: string, title: string, slug: string, link: string, body: string, extra = '', status = 'publish') =>
  `<item>${field('title', title)}${field('link', link)}<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('wp:post_name', slug)}${field('wp:status', status)}${field('wp:post_date', '2026-11-02 10:00:00')}${field('wp:post_date_gmt', '2026-11-02 10:00:00')}<content:encoded>${cdata(body)}</content:encoded>${extra}</item>`;
const menuItem = (id: number, order: number, object: string, objectId: number) =>
  `<item>${field('title', '')}<wp:post_id>${id}</wp:post_id>${field('wp:status', 'publish')}${field('wp:post_type', 'nav_menu_item')}<wp:menu_order>${order}</wp:menu_order>${filed('nav_menu', 'header', 'Header')}${meta('_menu_item_type', 'taxonomy')}${meta('_menu_item_menu_item_parent', '0')}${meta('_menu_item_object_id', String(objectId))}${meta('_menu_item_object', object)}${meta('_menu_item_target', '')}${meta('_menu_item_url', '')}</item>`;
const exportOf = (home: string, parts: string[]) =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Haven</title><link>${home}</link><wp:base_site_url>${home}</wp:base_site_url><wp:base_blog_url>${home}</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${parts.join('')}</channel></rss>`;

/** ACF's record of a taxonomy it registers (6.1+): its settings, serialized, with its key and names. */
const acfTaxonomy = (id: number, key: string, name: string) =>
  item(id, 'acf-taxonomy', name, `taxonomy_${key}`, '', ser({ taxonomy: key, labels: { name, singular_name: name }, active: true }));

/**
 * The first site (SiteOrigin Vantage, ACF): properties in a neighbourhood with amenities, ACF's names for those two
 * taxonomies, a third (`feature`) with a term named as an amenity is, an ordinary post filed under a neighbourhood that
 * links to its archive, and a header menu linking to that neighbourhood.
 */
const HAVEN = exportOf('https://haven.example', [
  // Another taxonomy's term of a parent's slug, first, which a parent is never looked for in.
  defined(3, 'feature', 'cape-town', 'Cape Town'),
  defined(4, 'neighbourhood', 'cape-town', 'Cape Town'),
  defined(5, 'neighbourhood', 'kalk-bay', 'Kalk Bay', 'cape-town'),
  defined(6, 'neighbourhood', 'muizenberg', 'Muizenberg', 'cape-town'),
  defined(7, 'amenity', 'garage', 'Garage'),
  defined(8, 'amenity', 'garden', 'Garden'),
  defined(9, 'feature', 'garden', 'Garden'),
  defined(10, 'nav_menu', 'header', 'Header'),
  `<wp:category><wp:term_id>2</wp:term_id>${field('wp:category_nicename', 'news')}${field('wp:category_parent', '')}${field('wp:cat_name', 'News')}</wp:category>`,
  item(
    11,
    'property',
    'Seaside cottage',
    'seaside-cottage',
    'https://haven.example/property/seaside-cottage/',
    '<p>Near the harbour.</p>',
    filed('neighbourhood', 'kalk-bay', 'Kalk Bay') +
      filed('amenity', 'garage', 'Garage') +
      filed('amenity', 'garden', 'Garden') +
      filed('feature', 'garden', 'Garden')
  ),
  item(
    12,
    'property',
    'Harbour flat',
    'harbour-flat',
    'https://haven.example/property/harbour-flat/',
    '<p>Above the station.</p>',
    filed('neighbourhood', 'muizenberg', 'Muizenberg') + filed('amenity', 'garden', 'Garden')
  ),
  item(
    13,
    'post',
    'A local guide',
    'a-local-guide',
    'https://haven.example/a-local-guide/',
    '<p>Walk around <a href="https://haven.example/neighbourhood/kalk-bay/">Kalk Bay</a>.</p>',
    filed('category', 'news', 'News') + filed('neighbourhood', 'kalk-bay', 'Kalk Bay')
  ),
  acfTaxonomy(20, 'neighbourhood', 'Neighbourhoods'),
  acfTaxonomy(21, 'amenity', 'Amenities'),
  menuItem(30, 1, 'neighbourhood', 5),
  // And another after it: the parent is the one of the term's own taxonomy, whichever comes first or last.
  defined(16, 'amenity', 'cape-town', 'Cape Town')
]);

const state = createStarterState('business', 'Haven', false);
const pages = Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const lookup = () => {
  const dir = mkdtempSync(join(scratch, 'pictures-'));
  return folderLookup(dir, realpathSync(dir));
};

async function fromExport(text: string, postTypes: string[]): Promise<ParsedSource> {
  return wordpressSource(readWxr(text, 'export.xml'), { label: 'export.xml', pictures: lookup(), pages, postTypes, readFrom: 'export' });
}

/** The site of export `text` read again from its database's dump, with `options` beside its own (`rewrite_rules`). */
async function fromDump(
  text: string,
  postTypes: string[],
  options: Array<[string, string]>,
  structure = '/%postname%/'
): Promise<ParsedSource> {
  const bytes = Buffer.from(dumpOfSite(readWxr(text, 'export.xml'), { structure, options }), 'utf8');
  const site = await readDumpSite(() =>
    (async function* () {
      yield new Uint8Array(bytes);
    })()
  );
  return wordpressSource(site, { label: 'dump.sql', pictures: lookup(), pages, postTypes, readFrom: 'dump' });
}

/** `state` with `plan` imported, as committing it does. */
function imported(at: ProjectState, plan: PostImportPlan): ProjectState {
  expect(plan.problems).toEqual([]);
  checkPlan(at, plan);
  expect(plan.problems).toEqual([]);
  return applyOperations(at, planOperations(plan, new Map(plan.media.map((m) => [m.key, m.key])), [], { site: at.site })).state;
}

const links = (blocks: RichBlock[]): LinkValue[] =>
  blocks.flatMap((b) => ('spans' in b ? (b.spans ?? []).flatMap((s) => (s.link ? [s.link] : [])) : []));

describe('a WordPress site’s own taxonomies (#6153)', () => {
  it('reads each taxonomy’s terms apart on every post, its terms’ parents, and the names ACF registered them with', async () => {
    const site = readWxr(HAVEN, 'export.xml');
    // A term's parent within its own taxonomy, by the slug the export names it by.
    const kalk = site.terms.find((t) => t.taxonomy === 'neighbourhood' && t.slug === 'kalk-bay')!;
    expect(site.terms.find((t) => t.id === kalk.parent)).toMatchObject({ taxonomy: 'neighbourhood', slug: 'cape-town' });
    expect(site.taxonomies).toEqual([
      { key: 'amenity', label: 'Amenities' },
      { key: 'feature' },
      { key: 'neighbourhood', label: 'Neighbourhoods' }
    ]);
    const source = await fromExport(HAVEN, ['post', 'property']);
    const [cottage, flat, guide] = source.posts;
    expect(cottage.categories).toEqual([]);
    expect(cottage.customTerms).toEqual({
      neighbourhood: [{ label: 'Kalk Bay', slug: 'kalk-bay' }],
      amenity: [
        { label: 'Garage', slug: 'garage' },
        { label: 'Garden', slug: 'garden' }
      ],
      feature: [{ label: 'Garden', slug: 'garden' }]
    });
    expect(flat.customTerms).toEqual({
      neighbourhood: [{ label: 'Muizenberg', slug: 'muizenberg' }],
      amenity: [{ label: 'Garden', slug: 'garden' }]
    });
    // An ordinary post's own taxonomies are read too.
    expect(guide.categories).toEqual([{ label: 'News', slug: 'news' }]);
    expect(guide.customTerms).toEqual({ neighbourhood: [{ label: 'Kalk Bay', slug: 'kalk-bay' }] });
    // A name made from its key where none was registered; and no folder, which an export never says.
    expect(source.taxonomies).toEqual([
      { key: 'amenity', label: 'Amenities', unknown: 'the export doesn’t say where the old site served them' },
      { key: 'feature', label: 'Feature', unknown: 'the export doesn’t say where the old site served them' },
      { key: 'neighbourhood', label: 'Neighbourhoods', unknown: 'the export doesn’t say where the old site served them' }
    ]);
  });

  it('fills a grouping of its own from each taxonomy, two of one term name apart, and flags the archives an export can’t place', async () => {
    const source = await fromExport(HAVEN, ['post', 'property']);
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies).toEqual({
      categories: { label: 'Categories', terms: { news: { label: 'News' } } },
      tags: { label: 'Tags', terms: {} },
      amenity: { label: 'Amenities', wordpressTaxonomy: 'amenity', terms: { garage: { label: 'Garage' }, garden: { label: 'Garden' } } },
      feature: { label: 'Feature', wordpressTaxonomy: 'feature', terms: { garden: { label: 'Garden' } } },
      neighbourhood: {
        label: 'Neighbourhoods',
        wordpressTaxonomy: 'neighbourhood',
        terms: { 'kalk-bay': { label: 'Kalk Bay' }, muizenberg: { label: 'Muizenberg' } }
      }
    });
    const cottage = plan.posts.find((p) => p.title === 'Seaside cottage')!;
    expect(cottage.terms).toEqual({ amenity: ['garage', 'garden'], feature: ['garden'], neighbourhood: ['kalk-bay'] });
    // No address is guessed from a key: the review says why they can't keep working.
    expect(plan.archiveRedirects.map((r) => r.from)).toEqual(['/category/news/']);
    const preview = postImportPreview('r', plan);
    expect(preview.archiveRedirects.unknown).toEqual([
      { label: 'Amenities', terms: 2, reason: 'the export doesn’t say where the old site served them' },
      { label: 'Feature', terms: 1, reason: 'the export doesn’t say where the old site served them' },
      { label: 'Neighbourhoods', terms: 2, reason: 'the export doesn’t say where the old site served them' }
    ]);
    expect(preview.newTerms).toEqual({
      categories: ['News'],
      tags: [],
      groupings: [
        { label: 'Amenities', terms: ['Garage', 'Garden'] },
        { label: 'Feature', terms: ['Garden'] },
        { label: 'Neighbourhoods', terms: ['Kalk Bay', 'Muizenberg'] }
      ]
    });
    expect(preview.posts.find((p) => p.title === 'Seaside cottage')?.groupings).toEqual([
      { label: 'Amenities', terms: ['Garage', 'Garden'] },
      { label: 'Feature', terms: ['Garden'] },
      { label: 'Neighbourhoods', terms: ['Kalk Bay'] }
    ]);
    // The guide's link to the neighbourhood stays the old site's: where its archive was isn't known.
    const guide = plan.posts.find((p) => p.title === 'A local guide')!;
    expect(links(guide.body)).toEqual([{ type: 'url', target: 'https://haven.example/neighbourhood/kalk-bay/' }]);
    // The header menu's link to the neighbourhood reaches its archive here, whatever its old address.
    expect(plan.menus![0].items[0].link).toEqual({
      type: 'collection',
      target: 'posts',
      term: { taxonomy: 'neighbourhood', id: 'kalk-bay' }
    });
    // Imported, the collection has the groupings, each remembering its taxonomy, and the archives of their terms.
    const after = imported(state, plan);
    expect(after.collections.posts.settings.taxonomies?.neighbourhood).toMatchObject({
      label: 'Neighbourhoods',
      wordpressTaxonomy: 'neighbourhood'
    });
    const entries = Object.values(after.collections.posts.entries);
    expect(entries.find((e) => e.title === 'Harbour flat')?.terms).toEqual({ amenity: ['garden'], neighbourhood: ['muizenberg'] });
    expect(entries.find((e) => e.title === 'Seaside cottage')?.terms).toEqual({
      amenity: ['garage', 'garden'],
      feature: ['garden'],
      neighbourhood: ['kalk-bay']
    });
  });

  it('keeps the old archive addresses a database’s rewrite rules place, and sends the texts’ links to them to the terms here', async () => {
    // The second site (Astra, Easy Property Listings): `location` served at /suburb/, `tax_feature` at /feature/, each
    // with a term named Garden; CPT UI's name for one of them.
    const EPL = exportOf('https://estate.example', [
      defined(4, 'location', 'millfield', 'Millfield'),
      defined(5, 'location', 'garden', 'Garden'),
      defined(6, 'tax_feature', 'garden', 'Garden'),
      item(
        11,
        'property',
        'Millfield house',
        'millfield-house',
        'https://estate.example/property/millfield-house/',
        '<p>See <a href="https://estate.example/suburb/millfield/">Millfield</a> and <a href="https://estate.example/feature/garden/">gardens</a>.</p>',
        filed('location', 'millfield', 'Millfield') + filed('tax_feature', 'garden', 'Garden')
      ),
      item(
        12,
        'property',
        'Garden villa',
        'garden-villa',
        'https://estate.example/property/garden-villa/',
        '<p>Quiet.</p>',
        filed('location', 'garden', 'Garden')
      ),
      item(
        13,
        'post',
        'Area guide',
        'area-guide',
        'https://estate.example/area-guide/',
        '<p>Visit <a href="https://estate.example/suburb/millfield/">Millfield</a>.</p>'
      )
    ]);
    const rules = ser({
      'property/([^/]+)/?$': 'index.php?property=$matches[1]',
      'suburb/([^/]+)/feed/(feed|rdf|rss|rss2|atom)/?$': 'index.php?location=$matches[1]&feed=$matches[2]',
      'suburb/([^/]+)/page/?([0-9]{1,})/?$': 'index.php?location=$matches[1]&paged=$matches[2]',
      'suburb/([^/]+)/?$': 'index.php?location=$matches[1]',
      'feature/([^/]+)/?$': 'index.php?tax_feature=$matches[1]',
      '(.?.+?)/?$': 'index.php?pagename=$matches[1]'
    });
    const cptui = ser({ tax_feature: { name: 'tax_feature', label: 'Features', singular_label: 'Feature' } });
    const source = await fromDump(
      EPL,
      ['property'],
      [
        ['rewrite_rules', rules],
        ['cptui_taxonomies', cptui]
      ]
    );
    expect(source.taxonomies).toEqual([
      { key: 'location', label: 'Location', folder: 'suburb' },
      { key: 'tax_feature', label: 'Features', folder: 'feature' }
    ]);
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.problems).toEqual([]);
    // `tax_feature` as an ID spells it; each Garden in its own grouping, at its own old address.
    expect(Object.keys(plan.taxonomies ?? {})).toEqual(['categories', 'tags', 'location', 'tax-feature']);
    expect(plan.archiveRedirects).toEqual([
      { from: '/suburb/millfield/', to: '/blog/location/millfield/' },
      { from: '/suburb/garden/', to: '/blog/location/garden/' },
      { from: '/feature/garden/', to: '/blog/tax-feature/garden/' }
    ]);
    expect(plan.archiveUnknown).toBeUndefined();
    expect(postImportPreview('r', plan).archiveRedirects.unknown).toBeUndefined();
    const house = plan.posts.find((p) => p.title === 'Millfield house')!;
    expect(links(house.body)).toEqual([
      { type: 'collection', target: 'posts', term: { taxonomy: 'location', id: 'millfield' } },
      { type: 'collection', target: 'posts', term: { taxonomy: 'tax-feature', id: 'garden' } }
    ]);
    // The migration record names each as a term's archive.
    expect(plan.archiveSeen?.filter((a) => a.kind === 'term').map((a) => [a.address, a.taxonomy, a.termId, a.status])).toEqual([
      ['/suburb/millfield/', 'location', 'millfield', 'redirect'],
      ['/suburb/garden/', 'location', 'garden', 'redirect'],
      ['/feature/garden/', 'tax-feature', 'garden', 'redirect']
    ]);
    // The record a migration batch keeps of it holds.
    const millfield = plan.archiveSeen!.find((a) => a.address === '/suburb/millfield/')!;
    expect(
      WORDPRESS_MIGRATION_URL.safeParse({
        kind: millfield.kind,
        from: millfield.address,
        status: millfield.status,
        to: millfield.to,
        target: { kind: 'collection', collectionId: 'posts', taxonomy: millfield.taxonomy, termId: millfield.termId }
      }).success
    ).toBe(true);
    // Imported, the site sends each old address to its term's archive.
    const after = imported(state, plan);
    expect(after.site.redirects?.map((r) => r.from)).toEqual(
      expect.arrayContaining(['/suburb/millfield/', '/suburb/garden/', '/feature/garden/'])
    );
    // A later import of the site's posts alone, none filed under a suburb: its link reaches the suburb imported before.
    const later = planPostImport(after, await fromDump(EPL, ['post'], [['rewrite_rules', rules]]), '2026-12-14');
    expect(later.problems).toEqual([]);
    expect(later.posts.map((p) => p.title)).toEqual(['Area guide']);
    expect(later.taxonomies).toBeNull();
    expect(links(later.posts[0].body)).toEqual([{ type: 'collection', target: 'posts', term: { taxonomy: 'location', id: 'millfield' } }]);
  });

  it('keeps a term’s address under its parents where the site’s addresses named them, and its own beside it', async () => {
    const NESTED = exportOf('https://estate.example', [
      defined(4, 'location', 'western-cape', 'Western Cape'),
      defined(5, 'location', 'millfield', 'Millfield', 'western-cape'),
      item(
        11,
        'property',
        'Millfield house',
        'millfield-house',
        'https://estate.example/property/millfield-house/',
        '<p>Hi.</p>',
        filed('location', 'millfield', 'Millfield')
      )
    ]);
    const source = await fromDump(NESTED, ['property'], [['rewrite_rules', ser({ 'suburb/(.+?)/?$': 'index.php?location=$matches[1]' })]]);
    expect(source.taxonomies).toEqual([
      { key: 'location', label: 'Location', folder: 'suburb', hierarchical: true, paths: { millfield: 'western-cape/millfield' } }
    ]);
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.archiveRedirects).toEqual([
      { from: '/suburb/western-cape/millfield/', to: '/blog/location/millfield/' },
      { from: '/suburb/millfield/', to: '/blog/location/millfield/' }
    ]);
  });

  it('fills the same groupings again on a later import, a hand-made one of the ID too, and never one another taxonomy filled', async () => {
    const source = await fromExport(HAVEN, ['post', 'property']);
    const once = imported(state, planPostImport(state, source, '2026-12-14'));
    // Again: the same groupings, nothing new.
    const again = planPostImport(once, await fromExport(HAVEN, ['post', 'property']), '2026-12-14');
    expect(again.problems).toEqual([]);
    expect(again.taxonomies).toBeNull();
    expect(again.posts.find((p) => p.title === 'Seaside cottage')?.terms).toMatchObject({
      neighbourhood: ['kalk-bay'],
      feature: ['garden']
    });

    // A grouping of the ID `feature` makes that another taxonomy filled (`feature_`) is never shared: the next number is its.
    const clash = structuredClone(once);
    clash.collections.posts.settings.taxonomies!.feature.wordpressTaxonomy = 'feature_';
    const numbered = planPostImport(clash, source, '2026-12-14');
    expect(numbered.taxonomies?.['feature-2']).toMatchObject({
      label: 'Feature',
      wordpressTaxonomy: 'feature',
      terms: { garden: { label: 'Garden' } }
    });
    // Never filed under the other taxonomy's grouping, which the update leaves as it is: the site has no such taxonomy.
    expect(numbered.posts.find((p) => p.title === 'Seaside cottage')?.terms.feature).toBeUndefined();
    expect(numbered.posts.find((p) => p.title === 'Seaside cottage')?.terms['feature-2']).toEqual(['garden']);

    // One made by hand of the ID a key makes is filled, keeping its name, and remembers the taxonomy from now on.
    const byHand = structuredClone(once);
    const t = byHand.collections.posts.settings.taxonomies!;
    t.amenity = { label: 'Facilities', terms: { pool: { label: 'Pool' } } };
    const filledByHand = planPostImport(byHand, source, '2026-12-14');
    expect(filledByHand.taxonomies?.amenity).toEqual({
      label: 'Facilities',
      wordpressTaxonomy: 'amenity',
      terms: { pool: { label: 'Pool' }, garage: { label: 'Garage' }, garden: { label: 'Garden' } }
    });
  });

  it('takes a WordPress taxonomy’s terms off a post an update brings when none of the posts is filed under it any more', async () => {
    const once = imported(state, planPostImport(state, await fromExport(HAVEN, ['post', 'property']), '2026-12-14'));
    // The feature taxonomy's one term taken off the cottage: no post is filed under it now.
    const without = HAVEN.replace(filed('feature', 'garden', 'Garden'), '');
    const planned = planPostImport(once, await fromExport(without, ['post', 'property']), '2026-12-14');
    // The review says the update changes the cottage's terms of that grouping, by the grouping's name.
    const cottage = planned.posts.find((p) => p.title === 'Seaside cottage')!;
    expect(cottage.existing?.differs).toContain('groupings');
    expect(cottage.existing?.compare?.fields).toContainEqual({ label: 'Feature', here: 'Garden', incoming: '' });
    // And so does the whole comparison, asked for later: the term taken away keeps its name.
    expect(planned.termLabels.feature).toMatchObject({ garden: 'Garden' });
    expect(postImportPreview('r', planned).posts.find((p) => p.title === 'Seaside cottage')?.differs).toContain('groupings');
    const plan = selectPlan(planned, 'update');
    expect(plan.problems).toEqual([]);
    expect(plan.posts.find((p) => p.title === 'Seaside cottage')?.terms.feature).toEqual([]);
    const after = imported(once, plan);
    expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'Seaside cottage')?.terms).toEqual({
      amenity: ['garage', 'garden'],
      neighbourhood: ['kalk-bay']
    });
  });

  it('takes the last term of a taxonomy the site still registers off a post an update brings', async () => {
    const once = imported(state, planPostImport(state, await fromExport(HAVEN, ['post', 'property']), '2026-12-14'));
    // The amenities' terms all gone from the site, their taxonomy still registered with ACF.
    const gone = HAVEN.replace(
      /<wp:term><wp:term_id>\d+<\/wp:term_id><wp:term_taxonomy><!\[CDATA\[amenity\]\]>.*?<\/wp:term>/g,
      ''
    ).replace(/<category domain="amenity"[^>]*>.*?<\/category>/g, '');
    expect(gone).not.toContain('domain="amenity"');
    expect(gone).toContain('Amenities');
    const plan = selectPlan(planPostImport(once, await fromExport(gone, ['post', 'property']), '2026-12-14'), 'update');
    expect(plan.posts.find((p) => p.title === 'Seaside cottage')?.terms.amenity).toEqual([]);
    expect(plan.posts.find((p) => p.title === 'Harbour flat')?.terms.amenity).toEqual([]);
    const after = imported(once, plan);
    expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'Harbour flat')?.terms).toEqual({
      neighbourhood: ['muizenberg']
    });
  });

  it('remembers the taxonomy of a grouping made by hand it fills, though it brings no term or grouping new', async () => {
    const once = imported(state, planPostImport(state, await fromExport(HAVEN, ['post', 'property']), '2026-12-14'));
    // The amenities as though made by hand, and the flat not imported yet.
    const byHand = structuredClone(once);
    delete byHand.collections.posts.settings.taxonomies!.amenity.wordpressTaxonomy;
    const flat = Object.values(byHand.collections.posts.entries).find((e) => e.title === 'Harbour flat')!;
    delete byHand.collections.posts.entries[flat.id];
    const plan = selectPlan(planPostImport(byHand, await fromExport(HAVEN, ['post', 'property']), '2026-12-14'), 'skip');
    expect(plan.posts.map((p) => p.title)).toEqual(['Harbour flat']);
    expect(plan.taxonomies?.amenity).toMatchObject({ label: 'Amenities', wordpressTaxonomy: 'amenity' });
    // Brought by none of the posts imported, it stays the author's own.
    const elsewhere = structuredClone(byHand);
    delete elsewhere.collections.posts.settings.taxonomies!.feature.wordpressTaxonomy;
    const skipping = selectPlan(planPostImport(elsewhere, await fromExport(HAVEN, ['post', 'property']), '2026-12-14'), 'skip');
    expect(skipping.taxonomies?.feature?.wordpressTaxonomy).toBeUndefined();
  });

  it('gives a new grouping another ID when a page is in the folder its archives would take', async () => {
    const withPage = applyOperations(state, [{ type: 'page.create', title: 'Area guide', route: '/blog/neighbourhood/guide/' }]).state;
    const plan = planPostImport(withPage, await fromExport(HAVEN, ['post', 'property']), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies?.['neighbourhood-2']).toMatchObject({ label: 'Neighbourhoods', wordpressTaxonomy: 'neighbourhood' });
    expect(plan.taxonomies?.neighbourhood).toBeUndefined();
    const after = imported(withPage, plan);
    expect(Object.values(after.pages).some((p) => p.route === '/blog/neighbourhood/guide/')).toBe(true);
  });

  it('flags the archives of a site whose addresses were queries, which no folder names', async () => {
    const source = await fromDump(HAVEN, ['post', 'property'], [], '');
    const plan = planPostImport(state, source, '2026-12-14');
    expect(plan.archiveUnknown?.map((u) => [u.taxonomy, u.reason])).toEqual([
      ['amenity', 'the site’s address settings don’t say where it served them'],
      ['feature', 'the site’s address settings don’t say where it served them'],
      ['neighbourhood', 'the site’s address settings don’t say where it served them']
    ]);
  });

  it('leaves what the author filed by hand in groupings an update doesn’t fill from the site', async () => {
    // A region taxonomy the site serves at /region/ that no property is filed under, and two keys that make one ID.
    const SITE = exportOf('https://estate.example', [
      defined(4, 'location', 'millfield', 'Millfield'),
      defined(5, 'region', 'north', 'North'),
      defined(6, 'tax-feature', 'pool', 'Pool'),
      defined(7, 'tax_feature', 'garden', 'Garden'),
      item(
        11,
        'property',
        'Millfield house',
        'millfield-house',
        'https://estate.example/property/millfield-house/',
        '<p>Hi.</p>',
        filed('location', 'millfield', 'Millfield') + filed('tax_feature', 'garden', 'Garden')
      )
    ]);
    const rules: Array<[string, string]> = [
      [
        'rewrite_rules',
        ser({
          'suburb/([^/]+)/?$': 'index.php?location=$matches[1]',
          'region/([^/]+)/?$': 'index.php?region=$matches[1]',
          'pool/([^/]+)/?$': 'index.php?tax-feature=$matches[1]'
        })
      ]
    ];
    const plan = planPostImport(state, await fromDump(SITE, ['property'], rules), '2026-12-14');
    // The key the posts are filed under has the ID first; the region, which none is, makes no grouping.
    expect(Object.keys(plan.taxonomies ?? {})).toEqual(['categories', 'tags', 'location', 'tax-feature']);
    expect(plan.taxonomies?.['tax-feature']).toMatchObject({ wordpressTaxonomy: 'tax_feature' });
    const once = imported(state, plan);
    // The author's own groupings, by hand: Regions (the site's key, never filled from it) and Perks (another taxonomy's).
    const byHand = structuredClone(once);
    const t = byHand.collections.posts.settings.taxonomies!;
    t.region = { label: 'Regions', terms: { north: { label: 'North' } } };
    t.perks = { label: 'Perks', wordpressTaxonomy: 'perk', terms: { lift: { label: 'Lift' } } };
    const house = Object.values(byHand.collections.posts.entries).find((e) => e.title === 'Millfield house')!;
    house.terms = { ...house.terms, region: ['north'], perks: ['lift'] };
    const update = selectPlan(planPostImport(byHand, await fromDump(SITE, ['property'], rules), '2026-12-14'), 'update');
    expect(update.problems).toEqual([]);
    const after = imported(byHand, update);
    expect(Object.values(after.collections.posts.entries).find((e) => e.title === 'Millfield house')?.terms).toEqual({
      location: ['millfield'],
      'tax-feature': ['garden'],
      region: ['north'],
      perks: ['lift']
    });
    expect(after.collections.posts.settings.taxonomies?.region.wordpressTaxonomy).toBeUndefined();
  });

  it('gives a new grouping another ID when another collection’s pages are in its folder', async () => {
    const once = imported(state, planPostImport(state, await fromExport(HAVEN, ['post']), '2026-12-14'));
    // Pages of their own and no archive page, so nothing holds the folder's own address.
    const withAreas = applyOperations(once, [
      {
        type: 'collection.create',
        collectionId: 'areas',
        name: 'Areas',
        route: '/blog/amenity/rooms/',
        taxonomies: {},
        pages: { detail: true, archive: false }
      }
    ]).state;
    const plan = planPostImport(withAreas, await fromExport(HAVEN, ['post', 'property']), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies?.['amenity-2']).toMatchObject({ label: 'Amenities', wordpressTaxonomy: 'amenity' });
    imported(withAreas, plan);
  });

  it('gives the groupings the posts are filed under room first, and names one there is no room for', async () => {
    const keys = Array.from({ length: 11 }, (_, i) => `kind${String.fromCharCode(97 + i)}`);
    const many = exportOf('https://haven.example', [
      item(
        11,
        'property',
        'Seaside cottage',
        'seaside-cottage',
        'https://haven.example/property/seaside-cottage/',
        '<p>Hi.</p>',
        keys.map((k) => filed(k, 'one', 'One')).join('')
      )
    ]);
    const plan = planPostImport(state, await fromExport(many, ['property']), '2026-12-14');
    expect(plan.problems).toEqual([]);
    // Ten of the eleven, and no room left for an empty category or tag grouping.
    expect(Object.keys(plan.taxonomies ?? {})).toEqual(keys.slice(0, 10));
    expect(plan.skipped).toContain('The posts’ Kindk: the Posts collection has as many groupings as it can, so it has no room for Kindk.');
  });
});

describe('the old addresses of a site’s own taxonomies (#6153)', () => {
  it.each(['', '/news'])('keeps at most as many as an import keeps of any old addresses, after the posts’ (at “%s”)', async (home) => {
    const keys = ['area', 'block', 'court', 'dock', 'estate', 'field'];
    const slugs = Array.from({ length: 200 }, (_, i) => `t${i}`);
    // Four properties, each filed under a quarter of every taxonomy's 200 terms.
    const SITE = exportOf(`https://haven.example${home}`, [
      ...[0, 1, 2, 3].map((n) =>
        item(
          40 + n,
          'property',
          `Lot ${n}`,
          `lot-${n}`,
          `https://haven.example${home}/property/lot-${n}/`,
          '<p>Hi.</p>',
          keys.flatMap((k) => slugs.slice(n * 50, n * 50 + 50).map((s) => filed(k, s, `${k} ${s}`))).join('')
        )
      )
    ]);
    // The properties' own rule too, which places their old addresses in a database's dump (#6154).
    const rules = ser({
      'property/([^/]+)(?:/([0-9]+))?/?$': 'index.php?property=$matches[1]&page=$matches[2]',
      ...Object.fromEntries(keys.map((k) => [`${k}/([^/]+)/?$`, `index.php?${k}=$matches[1]`]))
    });
    const plan = planPostImport(state, await fromDump(SITE, ['property'], [['rewrite_rules', rules]]), '2026-12-14');
    expect(plan.problems).toEqual([]);
    const moved = plan.posts.filter((p) => p.redirectFrom).length;
    expect(moved).toBe(4);
    // The first thousand less the posts' are kept; the rest are named as past the budget.
    expect(plan.archiveRedirects).toHaveLength(MAX_IMPORT_REDIRECTS - moved);
    expect(plan.archiveRedirects[0].from).toBe(`${home}/area/t0/`);
    const past = plan.archiveRedirectsLost.filter(
      (r) => r.reason === `an import keeps at most ${MAX_IMPORT_REDIRECTS} old addresses working`
    );
    expect(past).toHaveLength(keys.length * slugs.length - (MAX_IMPORT_REDIRECTS - moved));
    expect(past.at(-1)?.from).toBe(`${home}/field/t199/`);
    // A site in a folder sets its lost addresses aside, for a Public URL to bring back; never those past the budget.
    const pastFrom = new Set(past.map((r) => r.from));
    expect((plan.archiveAsides ?? []).filter((r) => pastFrom.has(r.from))).toEqual([]);
  });

  it('sets aside no more than that of the addresses a website can’t redirect from, which it keeps for later', async () => {
    const keys = ['area', 'block', 'court', 'dock', 'estate', 'field'];
    // Each term's slug longer than a part of an old address can be, so its address is set aside, never redirected.
    const slug = (i: number) => `t${i}-`.padEnd(61, 'x');
    const SITE = exportOf('https://haven.example/news', [
      ...[0, 1, 2, 3].map((n) =>
        item(
          40 + n,
          'property',
          `Lot ${n}`,
          `lot-${n}`,
          `https://haven.example/news/property/lot-${n}/`,
          '<p>Hi.</p>',
          keys.flatMap((k) => Array.from({ length: 50 }, (_, i) => filed(k, slug(n * 50 + i), `${k} ${n * 50 + i}`))).join('')
        )
      )
    ]);
    const rules = ser(Object.fromEntries(keys.map((k) => [`${k}/([^/]+)/?$`, `index.php?${k}=$matches[1]`])));
    const placed = { ...state, site: { ...state.site, baseUrl: 'https://haven.example/news' } };
    const plan = planPostImport(placed, await fromDump(SITE, ['property'], [['rewrite_rules', rules]]), '2026-12-14');
    expect(plan.archiveRedirects).toEqual([]);
    expect(plan.archiveRedirectsLost.length).toBe(keys.length * 200);
    expect(plan.archiveAsides!.length + plan.posts.filter((p) => p.redirectFrom).length).toBe(MAX_IMPORT_REDIRECTS);
  });

  it('sets aside no more than that for a website published in another folder', async () => {
    const keys = ['area', 'block', 'court', 'dock', 'estate', 'field'];
    const SITE = exportOf('https://haven.example/news', [
      item(
        40,
        'property',
        'Lot',
        'lot',
        'https://haven.example/news/property/lot/',
        '<p>Hi.</p>',
        keys.flatMap((k) => Array.from({ length: 50 }, (_, i) => filed(k, `t${i}`, `${k} t${i}`))).join('')
      ),
      ...[1, 2, 3].map((n) =>
        item(
          40 + n,
          'property',
          `Lot ${n}`,
          `lot-${n}`,
          `https://haven.example/news/property/lot-${n}/`,
          '<p>Hi.</p>',
          keys.flatMap((k) => Array.from({ length: 50 }, (_, i) => filed(k, `t${n * 50 + i}`, `${k} t${n * 50 + i}`))).join('')
        )
      )
    ]);
    const rules = ser(Object.fromEntries(keys.map((k) => [`${k}/([^/]+)/?$`, `index.php?${k}=$matches[1]`])));
    const elsewhere = { ...state, site: { ...state.site, baseUrl: 'https://haven.example/preview' } };
    const plan = planPostImport(elsewhere, await fromDump(SITE, ['property'], [['rewrite_rules', rules]]), '2026-12-14');
    // Every old address is outside the folder the website is published in: kept aside, up to the budget.
    expect(plan.archiveRedirects).toEqual([]);
    expect(plan.archiveAsides).toHaveLength(MAX_IMPORT_REDIRECTS);
    expect(plan.archiveAsides?.some((r) => r.from === '/news/field/t199/')).toBe(false);
  });
});

describe('a term’s old address a post already here now has (#6153)', () => {
  it('goes on to the term’s archive, at its parents’ address or its own, and the update goes ahead', async () => {
    const at = (terms: string) =>
      exportOf('https://haven.example', [
        defined(70, 'region', 'north', 'North'),
        defined(71, 'region', 'market', 'Market', 'north'),
        item(60, 'post', 'Market report', 'market', 'https://haven.example/market/', '<p>Hi.</p>', terms)
      ]);
    const rules: Array<[string, string]> = [['rewrite_rules', ser({ 'regions/(.+?)/?$': 'index.php?region=$matches[1]' })]];
    const once = imported(state, planPostImport(state, await fromDump(at(''), ['post'], rules), '2026-12-14'));
    // Its permalink moved into the folder the site's regions are served from, where a region's own slug is too.
    const again = await fromDump(at(filed('region', 'market', 'Market')), ['post'], rules, '/regions/%postname%/');
    const planned = planPostImport(once, again, '2026-12-14');
    const post = planned.posts.find((p) => p.title === 'Market report')!;
    expect(post.redirectFrom).toBeUndefined();
    expect(post.lostReason).toBe('it is the old address of a term’s archive the import keeps');
    const plan = selectPlan(planned, 'update');
    expect(plan.updateProblems).toEqual([]);
    const after = imported(once, plan);
    const to = (from: string) => after.site.redirects?.filter((r) => r.from === from).map((r) => r.to);
    expect(to('/regions/market/')).toEqual(['/blog/region/market/']);
    expect(to('/regions/north/market/')).toEqual(['/blog/region/market/']);
  });
});

describe('a site’s own taxonomy past the most terms a grouping takes (#6153)', () => {
  it('keeps the terms with room and leaves the rest off the posts, never stopping the import', async () => {
    // Five posts, each filed under 50 suburbs of their own: 250, past the 200 a grouping takes.
    const SITE = exportOf('https://haven.example', [
      ...[0, 1, 2, 3, 4].map((n) =>
        item(
          50 + n,
          'post',
          `Market report ${n}`,
          `market-report-${n}`,
          `https://haven.example/market-report-${n}/`,
          '<p>Hi.</p>',
          Array.from({ length: 50 }, (_, i) => filed('suburb', `s${n * 50 + i}`, `Suburb ${n * 50 + i}`)).join('')
        )
      ),
      // And a header menu's link to one of the suburbs there's no room for (the dump numbers its terms from 1).
      defined(900, 'suburb', 's249', 'Suburb 249'),
      menuItem(901, 1, 'suburb', 1)
    ]);
    const rules = ser({ 'suburb/([^/]+)/?$': 'index.php?suburb=$matches[1]' });
    const plan = planPostImport(state, await fromDump(SITE, ['post'], [['rewrite_rules', rules]]), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.updateProblems).toEqual([]);
    expect(plan.skipped).toContain(
      'The posts’ Suburb: a grouping can have at most 200 terms, so 50 of the 250 new ones the posts bring are left off them, and their old addresses aren’t kept.'
    );
    expect(Object.keys(plan.taxonomies?.suburb.terms ?? {})).toHaveLength(200);
    expect(plan.posts.map((p) => p.terms.suburb?.length ?? 0)).toEqual([50, 50, 50, 50, 0]);
    expect(plan.menus![0].items[0].why).toBe('its term (Suburb 249) is one its grouping has no room for');
    expect(plan.archiveRedirects.filter((r) => r.from.startsWith('/suburb/'))).toHaveLength(200);
    const after = imported(state, plan);
    expect(Object.keys(after.collections.posts.settings.taxonomies?.suburb.terms ?? {})).toHaveLength(200);

    // Updated after the first post moved to a suburb there's no room for, and the second to one it has and one there's
    // no room for: the first keeps the suburbs it has here, the second gets the one with room, and the last post's 50
    // are still left out.
    const block = (n: number) => Array.from({ length: 50 }, (_, i) => filed('suburb', `s${n * 50 + i}`, `Suburb ${n * 50 + i}`)).join('');
    const moved = SITE.replace(block(0), filed('suburb', 's999', 'Suburb 999')).replace(
      block(1),
      filed('suburb', 's50', 'Suburb 50') + filed('suburb', 's998', 'Suburb 998')
    );
    expect(moved).not.toBe(SITE);
    const update = selectPlan(planPostImport(after, await fromDump(moved, ['post'], [['rewrite_rules', rules]]), '2026-12-14'), 'update');
    expect(update.problems).toEqual([]);
    expect(update.updateProblems).toEqual([]);
    expect(update.skipped).toContain(
      'The posts’ Suburb: a grouping can have at most 200 terms, so 52 new ones that updating the posts already here would bring are left out.'
    );
    const here = (at: ProjectState, title: string) => Object.values(at.collections.posts.entries).find((e) => e.title === title);
    expect(update.posts.find((p) => p.title === 'Market report 0')?.terms.suburb).toEqual(here(after, 'Market report 0')?.terms?.suburb);
    expect(Object.keys(update.taxonomies?.suburb.terms ?? after.collections.posts.settings.taxonomies?.suburb.terms ?? {})).toHaveLength(
      200
    );
    const again = imported(after, update);
    expect(here(again, 'Market report 0')?.terms?.suburb).toHaveLength(50);
    expect(here(again, 'Market report 1')?.terms?.suburb).toEqual(['s50']);
  });
});

describe('what a site says of its own taxonomies (#6153)', () => {
  it('reads a taxonomy’s archive folder from the first rule WordPress follows for it, and none it can’t be sure of', () => {
    const taxonomies = new Set(['location', 'tax_feature', 'region', 'zone']);
    const rules = ser({
      // The folder the front and `index.php/` make part of.
      '^blog/suburb/([^/]+)/?$': 'index.php?location=$matches[1]',
      // Two folders for one taxonomy: which its links name can't be told.
      'region/([^/]+)/?$': 'index.php?region=$matches[1]',
      'area/([^/]+)/?$': 'index.php?taxonomy=region&term=$matches[1]',
      // A folder an earlier rule took is never a later one's.
      'blog/suburb/([^/]+)/?$': 'index.php?zone=$matches[1]',
      // A query variable that isn't a taxonomy's key, and a folder with a pattern in it.
      'perks/([^/]+)/?$': 'index.php?feature=$matches[1]',
      'fe.ture/([^/]+)/?$': 'index.php?tax_feature=$matches[1]',
      'category/(.+?)/?$': 'index.php?category_name=$matches[1]'
    });
    expect([...rewriteArchives(rules, taxonomies)]).toEqual([['location', { folder: 'blog/suburb', hierarchical: false }]]);
    expect([...rewriteArchives('', taxonomies)]).toEqual([]);
    expect([...rewriteArchives('not serialized', taxonomies)]).toEqual([]);
    expect([
      ...rewriteArchives(ser({ 'index.php/feature/(.+?)/?$': 'index.php?taxonomy=tax_feature&term=$matches[1]' }), taxonomies)
    ]).toEqual([['tax_feature', { folder: 'index.php/feature', hierarchical: true }]]);
  });

  it('reads the names ACF and CPT UI registered a taxonomy with, ACF’s first, never a disabled one or WordPress’s own', () => {
    const acf = (status: string, settings: Record<string, unknown>, title = 'Title'): WordPressItem => ({
      id: '1',
      type: 'acf-taxonomy',
      status,
      password: false,
      date: '',
      dateGmt: '',
      modified: '',
      modifiedGmt: '',
      slug: 'taxonomy_1',
      parent: '',
      menuOrder: 0,
      title,
      content: ser(settings),
      excerpt: '',
      author: '',
      link: '',
      terms: [],
      meta: postMeta([])
    });
    const labels = registeredLabels(
      [
        acf('publish', { taxonomy: 'neighbourhood', labels: { name: 'Neighbourhoods' } }),
        acf('publish', { taxonomy: 'amenity', labels: {} }, 'Amenities'),
        acf('acf-disabled', { taxonomy: 'zone', labels: { name: 'Zones' } }),
        acf('publish', { taxonomy: 'region', labels: { name: 'Regions' }, active: false }),
        acf('publish', { taxonomy: 'category', labels: { name: 'Sections' } })
      ],
      ser({ neighbourhood: { label: 'Areas' }, tax_feature: { label: '<b>Features</b>' }, post_translations: { label: 'Translations' } })
    );
    expect([...labels]).toEqual([
      ['neighbourhood', 'Neighbourhoods'],
      ['amenity', 'Amenities'],
      ['tax_feature', 'Features']
    ]);
  });

  it('keeps a taxonomy called language only where the site registered it, and Polylang keeps no translations', async () => {
    const course = (extra = '', registered = true) =>
      exportOf('https://haven.example', [
        item(
          11,
          'property',
          'Seaside cottage',
          'seaside-cottage',
          'https://haven.example/property/seaside-cottage/',
          '<p>Hi.</p>',
          filed('language', 'xhosa', 'Xhosa') + extra
        ),
        ...(registered ? [acfTaxonomy(20, 'language', 'Languages taught')] : [])
      ]);
    const own = await fromExport(course(), ['property']);
    expect(own.posts[0].customTerms).toEqual({ language: [{ label: 'Xhosa', slug: 'xhosa' }] });
    expect(own.taxonomies?.map((t) => t.label)).toEqual(['Languages taught']);
    // Polylang's: a post's translations, or a posts-only export with nothing but the language.
    for (const polylang of [course(filed('post_translations', 'pll_5f2a', 'pll_5f2a')), course('', false)]) {
      const read = await fromExport(polylang, ['property']);
      expect(read.posts[0].customTerms).toBeUndefined();
      expect(read.taxonomies).toBeUndefined();
    }
    // Polylang's languages and translated terms defined as terms of their own say so too.
    for (const marker of [defined(40, 'term_language', 'pll_en', 'English'), defined(41, 'term_translations', 'pll_7c', 'pll_7c')])
      expect((await fromExport(course().replace('<item>', `${marker}<item>`), ['property'])).posts[0].customTerms).toBeUndefined();
    // And a database whose Polylang is active, whatever registered a taxonomy of that name (#6172).
    const registered = await fromDump(course(), ['property'], []);
    expect(registered.posts[0].customTerms).toEqual({ language: [{ label: 'Xhosa', slug: 'xhosa' }] });
    const active = await fromDump(course(), ['property'], [['active_plugins', ser(['polylang/polylang.php'])]]);
    expect(active.posts[0].customTerms).toBeUndefined();
    expect(active.taxonomies).toBeUndefined();
  });

  it('names a taxonomy no registration names from its key, and WooCommerce’s as the shop does', () => {
    expect(['tax_feature', 'neighbourhood', 'product_cat', 'product_tag', 'pa_colour', 'pa_shoe_size', 'pa_'].map(taxonomyLabel)).toEqual([
      'Tax feature',
      'Neighbourhood',
      'Product categories',
      'Product tags',
      'Colour',
      'Shoe size',
      'Pa'
    ]);
  });

  it('makes a term’s path from its parents within its own taxonomy', () => {
    const terms: WordPressTerm[] = [
      { id: '1', taxonomy: 'location', slug: 'western-cape', name: 'Western Cape' },
      { id: '2', taxonomy: 'location', slug: 'cape-town', name: 'Cape Town', parent: '1' },
      { id: '3', taxonomy: 'location', slug: 'kalk-bay', name: 'Kalk Bay', parent: '2' },
      { id: '4', taxonomy: 'category', slug: 'news', name: 'News', parent: '1' }
    ];
    expect(termPaths(terms, 'location')).toEqual({ 'cape-town': 'western-cape/cape-town', 'kalk-bay': 'western-cape/cape-town/kalk-bay' });
    expect(termPaths(terms, 'category')).toEqual({});
  });
});
