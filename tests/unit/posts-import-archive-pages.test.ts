/**
 * A WordPress site's numbered archive pages (#6286): the posts page moved from `/latest/` to the collection's index, a
 * category's and an author's archive moved under it, and their later pages (`/latest/page/3/`) kept too, each sent to
 * the page here that lists the post it listed first, and never to a page the archive here doesn't have.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStarterState } from '@catalogue/starters';
import type { ProjectState } from '@shared/types';
import { resolveRedirects } from '@shared/redirects';
import { readWxr } from '../../src/main/posts-import/wxr';
import { readDumpSite } from '../../src/main/posts-import/wordpress-dump';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { checkPlan, planOperations, planPostImport, selectPlan, type PostImportPlan } from '../../src/main/posts-import/plan';
import { applyOperations } from '@pipeline/apply';
import type { ParsedSource } from '../../src/main/posts-import/source';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { dumpOfSite } from './wordpress-dump-fixture';

const scratch = mkdtempSync(join(tmpdir(), 'posts-import-archive-pages-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const cdata = (s: string) => `<![CDATA[${s}]]>`;
const field = (k: string, v: string) => `<${k}>${cdata(v)}</${k}>`;
const filed = (nicename: string, label: string) => `<category domain="category" nicename="${nicename}">${cdata(label)}</category>`;
const category = (id: number, slug: string, name: string, parent = '') =>
  `<wp:category><wp:term_id>${id}</wp:term_id>${field('wp:category_nicename', slug)}${field('wp:category_parent', parent)}${field('wp:cat_name', name)}</wp:category>`;
const item = (id: number, type: string, title: string, slug: string, status: string, day: number, extra = '') => {
  const date = `2026-11-${String(day).padStart(2, '0')} 10:00:00`;
  return `<item>${field('title', title)}${field('link', `https://dispatch.example/${slug}/`)}${field('dc:creator', 'anika')}<wp:post_id>${id}</wp:post_id>${field('wp:post_type', type)}${field('wp:post_name', slug)}${field('wp:status', status)}${field('wp:post_date', date)}${field('wp:post_date_gmt', date)}<content:encoded>${cdata('<p>News.</p>')}</content:encoded>${extra}</item>`;
};

/** A paper of 25 published stories by Anika, all in Ferry (under Waterfront), a draft, and its Home and Latest pages. */
const stories = Array.from({ length: 25 }, (_, i) =>
  item(100 + i, 'post', `Story ${i + 1}`, `story-${i + 1}`, 'publish', 1 + i, filed('ferry', 'Ferry'))
);
const DISPATCH = `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Dispatch</title><link>https://dispatch.example</link><wp:base_site_url>https://dispatch.example</wp:base_site_url><wp:base_blog_url>https://dispatch.example</wp:base_blog_url><wp:wxr_version>1.2</wp:wxr_version><wp:author><wp:author_id>1</wp:author_id><wp:author_login>${cdata('anika')}</wp:author_login><wp:author_display_name>${cdata('Anika Shore')}</wp:author_display_name></wp:author>${[
  category(2, 'waterfront', 'Waterfront'),
  category(3, 'ferry', 'Ferry', 'waterfront'),
  ...stories,
  item(90, 'post', 'Unfinished', 'unfinished', 'draft', 28, filed('ferry', 'Ferry')),
  item(91, 'page', 'Home', 'home', 'publish', 1),
  item(92, 'page', 'Latest', 'latest', 'publish', 1)
].join('')}</channel></rss>`;

const state = createStarterState('business', 'Dispatch', false);
const pages = Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const lookup = () => {
  const dir = mkdtempSync(join(scratch, 'pictures-'));
  return folderLookup(dir, realpathSync(dir));
};

/** The paper from its database, listing `perPage` posts a page (left out: never set). */
async function fromDump(perPage?: string): Promise<ParsedSource> {
  const options: Array<[string, string]> = [
    ['category_base', 'desk'],
    ['show_on_front', 'page'],
    ['page_on_front', '91'],
    ['page_for_posts', '92'],
    ...(perPage === undefined ? [] : ([['posts_per_page', perPage]] as Array<[string, string]>))
  ];
  const bytes = Buffer.from(dumpOfSite(readWxr(DISPATCH, 'export.xml'), { structure: '/%postname%/', options }), 'utf8');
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

const later = (plan: PostImportPlan) => plan.archiveRedirects.filter((r) => r.from.includes('/page/')).map((r) => [r.from, r.to]);

describe('a WordPress site’s numbered archive pages (#6286)', () => {
  it('reads how many posts a page the site listed', async () => {
    expect((await fromDump('12')).postsPerPage).toBe(12);
    expect((await fromDump()).postsPerPage).toBe(10);
    expect((await fromDump('-1')).postsPerPage).toBe(0);
    expect((await fromDump('0')).postsPerPage).toBe(1);
  });

  it('sends each later page of the posts page, a category and an author to the same page here, which the website has', async () => {
    const plan = planPostImport(state, await fromDump('10'), '2026-12-14');
    expect(plan.problems).toEqual([]);
    expect(plan.archiveRedirects).toEqual(
      expect.arrayContaining([
        { from: '/latest/', to: '/blog/' },
        { from: '/desk/waterfront/ferry/', to: '/blog/category/ferry/' },
        { from: '/author/anika/', to: '/blog/author/anika/' }
      ])
    );
    expect(later(plan)).toEqual([
      ['/latest/page/2/', '/blog/page/2/'],
      ['/latest/page/3/', '/blog/page/3/'],
      ['/desk/waterfront/ferry/page/2/', '/blog/category/ferry/page/2/'],
      ['/desk/waterfront/ferry/page/3/', '/blog/category/ferry/page/3/'],
      ['/desk/ferry/page/2/', '/blog/category/ferry/page/2/'],
      ['/desk/ferry/page/3/', '/blog/category/ferry/page/3/'],
      // Its parent's, which lists the same stories (#6285).
      ['/desk/waterfront/page/2/', '/blog/category/waterfront/page/2/'],
      ['/desk/waterfront/page/3/', '/blog/category/waterfront/page/3/'],
      ['/author/anika/page/2/', '/blog/author/anika/page/2/'],
      ['/author/anika/page/3/', '/blog/author/anika/page/3/']
    ]);
    // The migration record names each.
    expect(plan.archiveSeen?.filter((a) => a.address.endsWith('/latest/page/3/'))).toEqual([
      expect.objectContaining({ kind: 'page', status: 'redirect', route: '/latest/page/3/', to: '/blog/page/3/' })
    ]);

    // And the website sends each on to a page it has.
    const after = imported(selectPlan(plan, 'skip'));
    const { live, problems } = resolveRedirects(after, 'website');
    // Only the old feed waits, for the website's feed.
    expect(problems).toEqual([{ kind: 'pending', from: '/feed/', to: '/rss.xml' }]);
    const to = (from: string) => live.find((r) => r.from === from)?.to;
    expect(to('/latest/page/3/')).toBe('/blog/page/3/');
    expect(to('/desk/waterfront/ferry/page/2/')).toBe('/blog/category/ferry/page/2/');
    expect(to('/author/anika/page/2/')).toBe('/blog/author/anika/page/2/');
  });

  it('sends a later page to the page here that lists the post it listed first, when the page sizes differ', async () => {
    // Five a page there, so five pages, and ten here, so three: page 3 (stories 11 to 15) is page 2 here.
    const plan = planPostImport(state, await fromDump('5'), '2026-12-14');
    expect(later(plan).filter(([from]) => from.startsWith('/latest/'))).toEqual([
      ['/latest/page/2/', '/blog/'],
      ['/latest/page/3/', '/blog/page/2/'],
      ['/latest/page/4/', '/blog/page/2/'],
      ['/latest/page/5/', '/blog/page/3/']
    ]);
    // Twenty a page there: one later page, whose first post (the 21st) is on page 3 here.
    const fewer = planPostImport(state, await fromDump('20'), '2026-12-14');
    expect(later(fewer).filter(([from]) => from.startsWith('/latest/'))).toEqual([['/latest/page/2/', '/blog/page/3/']]);
    // The review counts them among those kept, and says how many a page each site lists.
    expect(postImportPreview('p', plan).archiveRedirects.numbered).toEqual({ addresses: 20, there: 5, here: 10 });
    // Every post on one page there: none later.
    const one = planPostImport(state, await fromDump('-1'), '2026-12-14');
    expect(later(one)).toEqual([]);
  });

  it('never sends a later page to one the archive here doesn’t have', async () => {
    // Three a page there, so nine pages, with the draft left out; ten here, so three, which page 9's first post (the 25th) is on.
    const plan = planPostImport(state, await fromDump('3'), '2026-12-14');
    const latest = later(plan).filter(([from]) => from.startsWith('/latest/'));
    expect(latest.map(([from]) => from)).toEqual([2, 3, 4, 5, 6, 7, 8, 9].map((n) => `/latest/page/${n}/`));
    expect(new Set(latest.map(([, to]) => to))).toEqual(new Set(['/blog/', '/blog/page/2/', '/blog/page/3/']));
    // Two a page there, so thirteen pages: the last goes to page 3 here (the 25th post), never a page 4.
    const small = planPostImport(state, await fromDump('2'), '2026-12-14');
    const last = later(small).filter(([from]) => from.startsWith('/latest/'));
    expect(last.at(-1)).toEqual(['/latest/page/13/', '/blog/page/3/']);
    expect(last.some(([, to]) => to === '/blog/page/4/')).toBe(false);
  });

  it('keeps a later page only while the archive here has it, as the posts already here are left or updated', async () => {
    // The paper imported once, before its numbered pages were kept: only the first pages' redirects.
    const first = imported(selectPlan(planPostImport(state, await fromDump('10'), '2026-12-14'), 'skip'));
    const before: ProjectState = {
      ...first,
      site: { ...first.site, redirects: (first.site.redirects ?? []).filter((r) => !r.from.includes('/page/')) }
    };
    const pageThree = (plan: PostImportPlan) => plan.archiveRedirects.find((r) => r.from === '/latest/page/3/')?.to;
    // Again, with five stories password-protected since: still listed there, drafts here once updated.
    const locked = DISPATCH.replace(/(<wp:post_id>10[0-4]<\/wp:post_id>)/g, `$1${field('wp:post_password', 'secret')}`);
    const bytes = Buffer.from(
      dumpOfSite(readWxr(locked, 'export.xml'), {
        structure: '/%postname%/',
        options: [
          ['category_base', 'desk'],
          ['show_on_front', 'page'],
          ['page_on_front', '91'],
          ['page_for_posts', '92'],
          ['posts_per_page', '10']
        ]
      }),
      'utf8'
    );
    const source = await wordpressSource(
      await readDumpSite(() =>
        (async function* () {
          yield new Uint8Array(bytes);
        })()
      ),
      { label: 'dump.sql', pictures: lookup(), pages, withPages: true, readFrom: 'dump' }
    );
    // Imported afresh, twenty are published here: two pages, so the old page 3 has none to go to.
    expect(pageThree(planPostImport(state, source, '2026-12-14'))).toBeUndefined();
    const again = planPostImport(before, source, '2026-12-14');
    // Every story is here already: skipping them, the index keeps its three pages and its old later pages with it.
    expect(pageThree(selectPlan(again, 'skip'))).toBe('/blog/page/3/');
    // Updating them leaves twenty published, two pages: page 3 would lead nowhere, so it isn't kept.
    const updating = selectPlan(again, 'update');
    expect(pageThree(updating)).toBeUndefined();
    expect(updating.archiveRedirects.find((r) => r.from === '/latest/page/2/')?.to).toBe('/blog/page/2/');
  });

  it('keeps no later pages for a collection that lists its entries in another order', async () => {
    const sorted: ProjectState = imported(selectPlan(planPostImport(state, await fromDump('10'), '2026-12-14'), 'skip'));
    const posts = sorted.collections.posts;
    const reordered: ProjectState = {
      ...sorted,
      site: { ...sorted.site, redirects: [] },
      collections: {
        ...sorted.collections,
        posts: { ...posts, settings: { ...posts.settings, archiveSort: { field: 'title', direction: 'asc' } } }
      }
    };
    expect(later(planPostImport(reordered, await fromDump('10'), '2026-12-14'))).toEqual([]);
    // Nor for one in an order of its own.
    const own: ProjectState = {
      ...reordered,
      collections: { ...sorted.collections, posts: { ...posts, settings: { ...posts.settings, entryOrder: Object.keys(posts.entries) } } }
    };
    expect(later(planPostImport(own, await fromDump('10'), '2026-12-14'))).toEqual([]);
  });

  it('sends an export’s later pages to the pages of the same number here, as many as the archive here has', async () => {
    const source = await wordpressSource(readWxr(DISPATCH, 'export.xml'), {
      label: 'export.xml',
      pictures: lookup(),
      pages,
      readFrom: 'export'
    });
    expect(source.postsPerPage).toBeUndefined();
    const plan = planPostImport(state, source, '2026-12-14');
    expect(later(plan).filter(([from]) => from.startsWith('/author/'))).toEqual([
      ['/author/anika/page/2/', '/blog/author/anika/page/2/'],
      ['/author/anika/page/3/', '/blog/author/anika/page/3/']
    ]);
  });
});
