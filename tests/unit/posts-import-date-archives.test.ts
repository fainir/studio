/**
 * A WordPress site's date archives its pages link to (#6288): `/2026/03/01/`, `/2018/01/`, `/2024/` and `/2026/` come
 * in as terms of a Dates grouping, filed on the posts published that day, month or year in the site's own time zone, so
 * each has an archive here, the links reach it, and its old address goes there.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import type { LinkValue, ProjectState, RichBlock } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { checkPlan, planOperations, planPostImport, type PostImportPlan } from '../../src/main/posts-import/plan';
import { applyOperations } from '@pipeline/apply';
import { dateArchiveAt, dateArchiveFolder, dateArchiveLabel } from '../../src/main/posts-import/wordpress-dates';
import type { ParsedSource } from '../../src/main/posts-import/source';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-date-archives-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const field = (k: string, v: string) => `<${k}>${cdata(v)}</${k}>`;
/** An item filed at `local` in the site's time zone (Auckland) and at `gmt` in UTC. */
const item = (
  id: number,
  type: string,
  title: string,
  slug: string,
  local: string,
  gmt: string,
  body = '<p>News.</p>',
  status = 'publish'
) =>
  `<item>${field('title', title)}${field('link', `https://dispatch.example/${slug}/`)}<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('wp:post_name', slug)}${field('wp:status', status)}${field('wp:post_date', local)}${field('wp:post_date_gmt', gmt)}<content:encoded>${cdata(body)}</content:encoded></item>`;

const at = (path: string, text: string) => `<a href="https://dispatch.example${path}">${text}</a>`;
/** The print archive's links: a day with two posts, a month, two years, and a year with no post. */
const PRINT_ARCHIVE = `<p>${at('/2026/03/01/', 'Double issue')}, ${at('/2018/01/', 'Our first month')}, ${at('/2024/', '2024 in review')}, ${at('/2026/', 'This year')} and ${at('/2019/', '2019')}.</p>`;

const export_ = (archive = PRINT_ARCHIVE, more = '') =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Dispatch</title><link>https://dispatch.example</link><wp:base_site_url>https://dispatch.example</wp:base_site_url><wp:base_blog_url>https://dispatch.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version>${[
    // Both filed at ten past midnight in Auckland, still the day before in UTC.
    item(11, 'post', 'Front page', 'front-page', '2026-03-01 00:10:00', '2026-02-28 11:10:00'),
    item(12, 'post', 'Back page', 'back-page', '2026-03-01 00:10:00', '2026-02-28 11:10:00'),
    item(13, 'post', 'Next morning', 'next-morning', '2026-03-02 06:00:00', '2026-03-01 17:00:00'),
    item(14, 'post', 'First edition', 'first-edition', '2018-01-15 09:00:00', '2018-01-14 20:00:00'),
    item(15, 'post', 'Winter storms', 'winter-storms', '2024-06-02 09:00:00', '2024-06-01 21:00:00'),
    item(16, 'post', 'Unfinished', 'unfinished', '2026-03-01 08:00:00', '2026-02-28 19:00:00', '<p>Later.</p>', 'draft'),
    item(30, 'page', 'Print archive', 'print-archive', '2026-11-02 10:00:00', '2026-11-01 21:00:00', archive),
    more
  ].join('')}</channel></rss>`;

const state = createStarterState('business', 'Dispatch', false);
const pages = Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const lookup = () => {
  const dir = mkdtempSync(join(scratch, 'pictures-'));
  return folderLookup(dir, realpathSync(dir));
};

const fromExport = (xml = export_()) =>
  wordpressSource(readWxr(xml, 'export.xml'), { label: 'export.xml', pictures: lookup(), pages, withPages: true, readFrom: 'export' });

async function fromDump(xml: string, structure: string): Promise<ParsedSource> {
  const bytes = Buffer.from(dumpOfSite(readWxr(xml, 'export.xml'), { structure }), 'utf8');
  const site = await readDumpSite(() =>
    (async function* () {
      yield new Uint8Array(bytes);
    })()
  );
  return wordpressSource(site, { label: 'dump.sql', pictures: lookup(), pages, withPages: true, readFrom: 'dump' });
}

/** `state` with `plan` imported, as committing it does. */
function imported(plan: PostImportPlan): ProjectState {
  checkPlan(state, plan);
  expect(plan.problems).toEqual([]);
  return applyOperations(state, planOperations(plan, new Map(plan.media.map((m) => [m.key, m.key])), [], { site: state.site })).state;
}

const links = (blocks: RichBlock[]): LinkValue[] =>
  blocks.flatMap((b) => ('spans' in b ? (b.spans ?? []).flatMap((s) => (s.link ? [s.link] : [])) : []));
const filedOn = (plan: PostImportPlan) =>
  Object.fromEntries(plan.posts.flatMap((p) => (p.terms.date?.length ? [[p.title, p.terms.date]] : [])));
const term = (id: string): LinkValue => ({ type: 'collection', target: 'posts', term: { taxonomy: 'date', id } });

describe('WordPress date archives a page links to (#6288)', () => {
  it('files each linked day, month and year on the posts published then, in the site’s own time zone', async () => {
    const plan = planPostImport(state, await fromExport(), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies?.date).toMatchObject({
      label: 'Dates',
      terms: {
        '2026-03-01': { label: '1 March 2026' },
        '2026': { label: '2026' },
        '2018-01': { label: 'January 2018' },
        '2024': { label: '2024' }
      }
    });
    expect(Object.keys(plan.taxonomies!.date.terms).sort()).toEqual(['2018-01', '2024', '2026', '2026-03-01']);
    // A draft the old site never listed is on none; nor is a year no post of the import was published in.
    expect(filedOn(plan)).toEqual({
      'Front page': ['2026-03-01', '2026'],
      'Back page': ['2026-03-01', '2026'],
      'Next morning': ['2026'],
      'First edition': ['2018-01'],
      'Winter storms': ['2024']
    });
  });

  it('keeps the old addresses and sends the page’s links to the archives here', async () => {
    const plan = planPostImport(state, await fromExport(), '2026-12-14');
    expect(plan.archiveRedirects).toEqual(
      expect.arrayContaining([
        { from: '/2026/03/01/', to: '/blog/date/2026-03-01/' },
        { from: '/2018/01/', to: '/blog/date/2018-01/' },
        { from: '/2024/', to: '/blog/date/2024/' },
        { from: '/2026/', to: '/blog/date/2026/' }
      ])
    );
    const archive = plan.pages?.find((p) => p.title === 'Print archive');
    expect(archive?.sections.flatMap(links)).toEqual([
      term('2026-03-01'),
      term('2018-01'),
      term('2024'),
      term('2026'),
      { type: 'url', target: 'https://dispatch.example/2019/' }
    ]);
    // Only the year with no post is left among the old site's addresses the review lists.
    expect(plan.oldSiteLinks.map((l) => l.url)).toEqual(['https://dispatch.example/2019/']);
  });

  it('imports the grouping, its terms and the redirects', async () => {
    const after = imported(planPostImport(state, await fromExport(), '2026-12-14'));
    const posts = after.collections.posts;
    expect(posts.settings.taxonomies?.date).toMatchObject({ label: 'Dates', wordpressTaxonomy: 'date' });
    const front = Object.values(posts.entries).find((e) => e.title === 'Front page');
    expect(front?.terms?.date).toEqual(['2026-03-01', '2026']);
    expect((after.site.redirects ?? []).filter((r) => /^\/20\d\d\//.test(r.from)).map((r) => [r.from, r.to])).toEqual(
      expect.arrayContaining([
        ['/2026/03/01/', '/blog/date/2026-03-01/'],
        ['/2018/01/', '/blog/date/2018-01/']
      ])
    );
  });

  it('reads a database’s date archives in the folder its permalinks put them in', async () => {
    const xml = export_(`<p>${at('/blog/2026/03/01/', 'Double issue')} and ${at('/2018/01/', 'not the old site’s archive')}.</p>`);
    const plan = planPostImport(state, await fromDump(xml, '/blog/%postname%/'), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(Object.keys(plan.taxonomies?.date?.terms ?? {})).toEqual(['2026-03-01']);
    expect(plan.archiveRedirects).toEqual(expect.arrayContaining([{ from: '/blog/2026/03/01/', to: '/blog/date/2026-03-01/' }]));
    expect(plan.archiveRedirects.some((r) => r.from === '/2018/01/')).toBe(false);
  });

  it('leaves a link to one of the import’s own pages at a date’s address to that page', async () => {
    const plan = planPostImport(
      state,
      await fromExport(
        export_(`<p>${at('/2024/', 'Our 2024 page')}</p>`, item(31, 'page', '2024', '2024', '2026-11-02 10:00:00', '2026-11-01 21:00:00'))
      ),
      '2026-12-14'
    );
    expect(plan.taxonomies?.date).toBeUndefined();
    expect(plan.posts.some((p) => p.terms.date)).toBe(false);
  });

  it('keeps the dates an earlier import kept when the site is imported again with fewer links', async () => {
    const after = imported(planPostImport(state, await fromExport(), '2026-12-14'));
    const again = planPostImport(after, await fromExport(export_(`<p>${at('/2026/', 'This year')}</p>`)), '2026-12-15');
    expect(again.problems).toEqual([]);
    expect(Object.fromEntries(again.posts.filter((p) => p.title.endsWith(' page')).map((p) => [p.title, p.terms.date]))).toEqual({
      'Front page': ['2026-03-01', '2026'],
      'Back page': ['2026-03-01', '2026']
    });
    // And a later import of the pages alone still sends a link to a kept date to its archive.
    const pagesOnly = await fromExport(export_(`<p>${at('/2026/03/01/', 'Double issue')}</p>`));
    const plan = planPostImport(after, { ...pagesOnly, posts: [] }, '2026-12-15');
    expect(plan.pages?.find((p) => p.title === 'Print archive')?.sections.flatMap(links)).toEqual([term('2026-03-01')]);
  });

  it('never fills a grouping of the same ID made by hand', async () => {
    const handMade = structuredClone(imported(planPostImport(state, await fromExport(export_('<p>Nothing linked.</p>')), '2026-12-14')));
    handMade.collections.posts.settings.taxonomies = {
      ...handMade.collections.posts.settings.taxonomies,
      date: { label: 'Date', terms: { soon: { label: 'Soon' } } }
    };
    const plan = planPostImport(handMade, await fromExport(), '2026-12-15');
    expect(plan.problems).toEqual([]);
    expect(plan.taxonomies?.date).toEqual({ label: 'Date', terms: { soon: { label: 'Soon' } } });
    expect(plan.taxonomies?.['date-2']).toMatchObject({ label: 'Dates', wordpressTaxonomy: 'date' });
    expect(Object.keys(plan.taxonomies?.['date-2']?.terms ?? {}).sort()).toEqual(['2018-01', '2024', '2026', '2026-03-01']);
  });

  it('adds nothing when no date archive is linked', async () => {
    const plan = planPostImport(state, await fromExport(export_('<p>Nothing linked.</p>')), '2026-12-14');
    expect(plan.taxonomies?.date).toBeUndefined();
  });
});

describe('date archive addresses', () => {
  it('finds the folder WordPress serves them from', () => {
    expect(dateArchiveFolder('/%postname%/')).toBe('');
    expect(dateArchiveFolder('/%year%/%monthnum%/%day%/%postname%/')).toBe('');
    expect(dateArchiveFolder('/blog/%postname%/')).toBe('blog');
    expect(dateArchiveFolder('/index.php/%postname%/')).toBe('index.php');
    // The post's ID among the first three tags moves them under `date/`.
    expect(dateArchiveFolder('/%post_id%/')).toBe('date');
    expect(dateArchiveFolder('/archives/%post_id%')).toBe('archives/date');
    expect(dateArchiveFolder('/%category%/%postname%/%post_id%/')).toBe('date');
    expect(dateArchiveFolder('/%category%/%postname%/%author%/%post_id%/')).toBe('');
    // A day or month first isn't read.
    expect(dateArchiveFolder('/%day%/%monthnum%/%year%/%postname%/')).toBeNull();
  });

  it('reads a day, month or year', () => {
    expect(dateArchiveAt('2026/03/01', '')).toBe('2026-03-01');
    expect(dateArchiveAt('2026/3/1', '')).toBe('2026-03-01');
    expect(dateArchiveAt('2018/01', '')).toBe('2018-01');
    expect(dateArchiveAt('2024', '')).toBe('2024');
    expect(dateArchiveAt('date/2024', 'date')).toBe('2024');
    expect(dateArchiveAt('archives/date/2026/02/28', 'archives/date')).toBe('2026-02-28');
    expect(dateArchiveAt('2024', 'date')).toBeNull();
    expect(dateArchiveAt('2026/13', '')).toBeNull();
    expect(dateArchiveAt('2026/02/30', '')).toBeNull();
    expect(dateArchiveAt('2026/03/01/page/2', '')).toBeNull();
    expect(dateArchiveAt('0000', '')).toBeNull();
    expect(dateArchiveAt('about', '')).toBeNull();
  });

  it('names them', () => {
    expect(dateArchiveLabel('2026-03-01')).toBe('1 March 2026');
    expect(dateArchiveLabel('2018-01')).toBe('January 2018');
    expect(dateArchiveLabel('2025-02-09')).toBe('9 February 2025');
    expect(dateArchiveLabel('2024')).toBe('2024');
  });
});
