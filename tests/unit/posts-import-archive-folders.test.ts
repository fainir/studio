/**
 * Where a WordPress export's category and tag archives were (#6294). An export names no permalink settings, so the old
 * site's own links in its posts and pages show the folders its archives were in (`/desk/`, `/subject/`); without such a
 * link, WordPress's own folders are a guess, whose addresses are kept but counted as unverified, never as working, and
 * left out of the migration record.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { knownPosts, planOperations, planPostImport, readerPages, selectPlan } from '../../src/main/posts-import/plan';
import { applyOperations } from '@pipeline/apply';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { migrationBatch } from '../../src/main/posts-import/wordpress-migration';

const scratch = mkdtempSync(join(tmpdir(), 'archive-folders-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const site = (): ProjectState => createStarterState('business', 'Harbour Dispatch', false);
const pages = (s: ProjectState) => Object.fromEntries(Object.values(s.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const cdata = (v: string) => `<![CDATA[${v}]]>`;

/** Waterfront, and Ferry and Harbour under it, as the export defines them. */
const CATEGORIES = [
  ['waterfront', ''],
  ['ferry', 'waterfront'],
  ['harbour', 'waterfront']
]
  .map(
    ([slug, parent], i) =>
      `<wp:category><wp:term_id>${i + 2}</wp:term_id><wp:category_nicename>${slug}</wp:category_nicename><wp:category_parent>${parent}</wp:category_parent><wp:cat_name>${cdata(slug)}</wp:cat_name></wp:category>`
  )
  .join('');

/** An export of `items`, with the categories' definitions unless it was exported with its posts alone (`defined`). */
function wxr(items: string[], defined = true): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version>${defined ? CATEGORIES : ''}${items.map((i) => `<item>${i}</item>`).join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}
const category = (slug: string) => `<category domain="category" nicename="${slug}">${cdata(slug)}</category>`;
const tag = (slug: string) => `<category domain="post_tag" nicename="${slug}">${cdata(slug)}</category>`;
const post = (id: number, slug: string, body: string, terms: string, link = `/2026/01/${slug}/`, type = 'post') =>
  `<title>${cdata(slug)}</title><link>https://old.example${link}</link><wp:post_id>${id}</wp:post_id><wp:post_name>${slug}</wp:post_name><wp:post_type>${type}</wp:post_type><wp:status>publish</wp:status><wp:post_date>2026-01-0${id} 00:00:00</wp:post_date><content:encoded>${cdata(body)}</content:encoded>${terms}`;

/**
 * Two stories in child categories, tagged, the first with `links` in its text; and one filed under nothing whose own
 * address ends in a tag's slug (`/2026/01/tides/`).
 */
const dispatch = (links: string[], defined = true) =>
  wxr(
    [
      post(
        1,
        'ferry-times',
        `<p>${links.map((href, i) => `<a href="https://old.example${href}">Archive ${i}</a>`).join(' ')}</p>`,
        category('ferry') + tag('weekend')
      ),
      post(2, 'harbour-walk', '<p>No links.</p>', category('harbour') + tag('weekend') + tag('tides')),
      post(3, 'tides', '<p>No links.</p>', '')
    ],
    defined
  );

async function plan(links: string[], defined = true) {
  const s = site();
  const source = await readWordPress(dispatch(links, defined), pages(s));
  const reviewed = planPostImport(s, source, '2026-11-24');
  expect(reviewed.problems).toEqual([]);
  const chosen = selectPlan(reviewed, 'skip');
  const batch = migrationBatch({
    id: 'wm_test',
    importedAt: '2026-11-24T00:00:00.000Z',
    plan: chosen,
    reviewed,
    assetIds: new Map(),
    refused: [],
    before: s
  });
  const archives = (batch?.urls ?? []).filter((u) => u.kind === 'category' || u.kind === 'tag').map((u) => [u.kind, u.from, u.status]);
  return { plan: chosen, preview: postImportPreview('r', reviewed), archives };
}

/** The project once `file` is imported into `s`, skipping the posts already here, with its pages too. */
async function imported(s: ProjectState, file: string): Promise<ProjectState> {
  const chosen = selectPlan(
    planPostImport(s, await readWordPress(file, readerPages(s), undefined, knownPosts(s), true), '2026-11-24'),
    'skip'
  );
  expect(chosen.problems).toEqual([]);
  return applyOperations(s, planOperations(chosen, new Map())).state;
}

const froms = (p: { archiveRedirects: Array<{ from: string }> }) => p.archiveRedirects.map((r) => r.from).sort();
const linksOf = (p: Awaited<ReturnType<typeof plan>>['plan']) =>
  p.posts[0].body.flatMap((b) => ('spans' in b ? b.spans : [])).flatMap((sp) => (sp.link ? [sp.link] : []));

describe('a WordPress export’s category and tag archive folders (#6294)', () => {
  it('reads them from the old site’s links in the posts, keeps those addresses, and sends the links to the archives here', async () => {
    const { plan: p, preview, archives } = await plan(['/desk/waterfront/ferry/', '/subject/weekend/']);
    // Never WordPress's own folders: the site served neither from them.
    expect(froms(p)).toEqual([
      '/desk/ferry/',
      '/desk/harbour/',
      '/desk/waterfront/',
      '/desk/waterfront/ferry/',
      '/desk/waterfront/harbour/',
      '/subject/tides/',
      '/subject/weekend/'
    ]);
    expect(p.archiveRedirects.find((r) => r.from === '/desk/waterfront/ferry/')?.to).toBe('/blog/category/ferry/');
    expect(p.archiveGuessed).toBeUndefined();
    expect(linksOf(p)).toEqual([
      { type: 'collection', target: 'posts', term: { taxonomy: 'categories', id: 'ferry' } },
      { type: 'collection', target: 'posts', term: { taxonomy: 'tags', id: 'weekend' } }
    ]);
    expect(p.oldSiteLinks).toEqual([]);
    // Known moves, every one counted as working.
    expect(preview.archiveRedirects).toMatchObject({ kept: 7, pending: 0, lost: [] });
    expect(preview.archiveRedirects.unverified).toBeUndefined();
    expect(archives).toEqual(expect.arrayContaining([['category', '/desk/waterfront/ferry/', 'redirect']]));
    expect(archives).toHaveLength(7);
  });

  it('counts the addresses in WordPress’s own folders as unverified when no link shows where the archives were', async () => {
    const { plan: p, preview, archives } = await plan([]);
    // Kept, as WordPress's own folders are where most sites have them, but none is known to be the old site's.
    expect(froms(p)).toEqual([
      '/category/ferry/',
      '/category/harbour/',
      '/category/waterfront/',
      '/category/waterfront/ferry/',
      '/category/waterfront/harbour/',
      '/tag/tides/',
      '/tag/weekend/'
    ]);
    expect(p.archiveGuessed).toEqual([
      { taxonomy: 'categories', folder: '/category/' },
      { taxonomy: 'tags', folder: '/tag/' }
    ]);
    expect(preview.archiveRedirects).toMatchObject({
      kept: 0,
      pending: 0,
      lost: [],
      unverified: [
        { grouping: 'categories', folder: '/category/', addresses: 5 },
        { grouping: 'tags', folder: '/tag/', addresses: 2 }
      ]
    });
    // The migration record names only the old site's addresses: these may never have been.
    expect(archives).toEqual([]);
  });

  it('keeps the folder a link shows for one grouping, and counts the other’s guessed addresses apart', async () => {
    const { plan: p, preview, archives } = await plan(['/desk/ferry/']);
    expect(froms(p)).toEqual([
      '/desk/ferry/',
      '/desk/harbour/',
      '/desk/waterfront/',
      '/desk/waterfront/ferry/',
      '/desk/waterfront/harbour/',
      '/tag/tides/',
      '/tag/weekend/'
    ]);
    expect(preview.archiveRedirects).toMatchObject({
      kept: 5,
      unverified: [{ grouping: 'tags', folder: '/tag/', addresses: 2 }]
    });
    expect(archives.map(([kind]) => kind)).toEqual(['category', 'category', 'category', 'category', 'category']);
  });

  it('takes no folder from a link to a post’s own address, or a date’s, though it ends in a tag’s slug', async () => {
    // The second is the address a post the export left out may have had: its folder's parts are a date's.
    const { plan: p, preview } = await plan(['/2026/01/tides/', '/news/2026/02/tides/']);
    expect(froms(p).filter((f) => !f.startsWith('/category/'))).toEqual(['/tag/tides/', '/tag/weekend/']);
    expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories', 'tags']);
  });

  it('reads a later page of an archive, and its feed, as the archive’s address', async () => {
    for (const link of ['/subject/weekend/page/2/', '/subject/tides/feed/', '/subject/tides/feed/atom/']) {
      const { plan: p, preview } = await plan([link]);
      expect(froms(p).filter((f) => !f.startsWith('/category/'))).toEqual(['/subject/tides/', '/subject/weekend/']);
      expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories']);
    }
  });

  it('takes no folder from a post’s feed, though its address ends in a tag’s slug', async () => {
    const s = site();
    const source = await readWordPress(
      wxr([
        post(1, 'ferry-times', '<p><a href="https://old.example/stories/weekend/feed/">Comments</a></p>', tag('weekend')),
        post(4, 'weekend', '<p>No links.</p>', '', '/stories/weekend/')
      ]),
      pages(s)
    );
    const reviewed = planPostImport(s, source, '2026-11-24');
    expect(froms(reviewed)).toEqual(['/tag/weekend/']);
    expect(postImportPreview('r', reviewed).archiveRedirects.unverified).toEqual([{ grouping: 'tags', folder: '/tag/', addresses: 1 }]);
  });

  it('takes the tags’ folder the links show, though categories are guessed to be in it', async () => {
    const { plan: p, preview } = await plan(['/category/weekend/']);
    expect(froms(p).filter((f) => ['/category/tides/', '/category/weekend/'].includes(f))).toHaveLength(2);
    expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories']);
  });

  it('takes no tags’ folder that is the categories’ too, where WordPress reads every term as a category', async () => {
    const { plan: p, preview } = await plan(['/topics/ferry/', '/topics/weekend/']);
    expect(froms(p).filter((f) => !f.includes('/topics/'))).toEqual(['/tag/tides/', '/tag/weekend/']);
    expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['tags']);
  });

  it('reads the folders from a page already here, which updating it brings', async () => {
    const page = (body: string) => post(9, 'guide', body, '', '/guide/', 'page');
    const first = await imported(site(), wxr([page('<p>No links.</p>'), post(1, 'ferry-times', '<p>No links.</p>', '')]));
    const again = await readWordPress(
      wxr([
        page('<p>See <a href="https://old.example/desk/ferry/">the ferry</a>.</p>'),
        post(1, 'ferry-times', '<p>No links.</p>', category('ferry'))
      ]),
      readerPages(first),
      undefined,
      knownPosts(first),
      true
    );
    const reviewed = planPostImport(first, again, '2026-11-24');
    expect(reviewed.pages.find((x) => x.title === 'guide')?.existing).toBeTruthy();
    expect(froms(selectPlan(reviewed, 'update'))).toEqual(['/desk/ferry/', '/desk/waterfront/', '/desk/waterfront/ferry/']);
  });

  it('never takes the address a post already here has at the source now for a guessed archive', async () => {
    const first = await imported(site(), wxr([post(1, 'ferry-times', '<p>No links.</p>', '')]));
    // Its permalink is now where WordPress's own folder would have Ferry's archive: the archive was elsewhere.
    const moved = wxr([post(1, 'ferry-times', '<p>No links.</p>', category('ferry'), '/category/ferry/')]);
    const reviewed = planPostImport(first, await readWordPress(moved, readerPages(first), undefined, knownPosts(first)), '2026-11-24');
    const update = selectPlan(reviewed, 'update');
    expect(update.posts[0]).toMatchObject({ redirectFrom: '/category/ferry/' });
    expect(update.posts[0].lostAddress).toBeUndefined();
    expect(froms(update)).toEqual(['/category/waterfront/', '/category/waterfront/ferry/']);
  });

  it('takes no folder from links that name two for as many terms', async () => {
    const { plan: p, preview } = await plan(['/subject/weekend/', '/topics/tides/']);
    expect(froms(p).filter((f) => !f.startsWith('/category/'))).toEqual(['/tag/tides/', '/tag/weekend/']);
    expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories', 'tags']);
  });

  it('reads a category’s parents or the folder alike before its slug when the export doesn’t define it', async () => {
    // Exported with its posts alone, the export doesn't say Ferry is under Waterfront: `waterfront` may be the folder's.
    const alone = await plan(['/desk/waterfront/ferry/'], false);
    expect(froms(alone.plan).filter((f) => !f.startsWith('/tag/'))).toEqual(['/category/ferry/', '/category/harbour/']);
    expect(alone.preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories', 'tags']);
    // Another link settles it: `desk` is named for both categories, `desk/waterfront` for one.
    const settled = await plan(['/desk/waterfront/ferry/', '/desk/harbour/'], false);
    expect(froms(settled.plan).filter((f) => !f.startsWith('/tag/'))).toEqual([
      '/desk/ferry/',
      '/desk/harbour/',
      '/desk/waterfront/ferry/'
    ]);
    expect(settled.preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['tags']);
  });

  it('takes the folder the links name for the most terms', async () => {
    const { plan: p, preview } = await plan(['/subject/weekend/', '/subject/tides/', '/topics/tides/']);
    expect(froms(p).filter((f) => !f.startsWith('/category/'))).toEqual(['/subject/tides/', '/subject/weekend/']);
    expect(preview.archiveRedirects.unverified?.map((u) => u.grouping)).toEqual(['categories']);
  });
});
