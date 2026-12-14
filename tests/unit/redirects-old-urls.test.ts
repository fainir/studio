/**
 * Importing a WordPress site installed in a folder before the project's Public URL is set (#5961): its old addresses
 * keep working whichever folder the website is then published in, and come back whenever the website can answer them.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { validateOperation } from '@shared/ops';
import { isParkedRedirect, oldUrlOnSite, traceRedirect } from '@shared/redirects';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { publishedState } from '@engine/published-state';
import { generateHostRedirects } from '@generator/host-redirects';
import { redirectsRead } from '../../src/agent/context';
import { readProject, stateToDocs } from '../../src/main/project/documents';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { migrationBatch } from '../../src/main/posts-import/wordpress-migration';

const OLD = 'https://harbourkitchen.example/newsletter';
const scratch = mkdtempSync(join(tmpdir(), 'redirects-old-urls-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const run = (s: ProjectState, ...operations: EditOperation[]) => applyOperations(s, operations).state;
const site = (): ProjectState => createStarterState('business', 'Harbour Kitchen', false);
const publish = (s: ProjectState, baseUrl: string) => run(s, { type: 'site.update', baseUrl });

function item(id: number, type: string, link: string, title: string, rest = ''): string {
  return `<item><title>${title}</title><link>${link}</link><dc:creator>rose</dc:creator><wp:post_id>${id}</wp:post_id><wp:status>publish</wp:status><wp:post_type>${type}</wp:post_type><wp:post_date>2025-01-01 00:00:00</wp:post_date><content:encoded><![CDATA[<p>Salt and smoke.</p>]]></content:encoded>${rest}</item>`;
}

async function source(
  OLD_SITE = OLD,
  first = `${OLD_SITE}/2025/01/01/first-supper/`,
  second = `${OLD_SITE}/newsletter/second-supper/`,
  more = ''
) {
  const file = join(scratch, 'export.xml');
  const terms =
    '<category domain="category" nicename="field-notes"><![CDATA[Field Notes]]></category><category domain="post_tag" nicename="salt"><![CDATA[Salt]]></category>';
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Harbour Kitchen</title><link>${OLD_SITE}/</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${OLD_SITE}/</wp:base_site_url><wp:base_blog_url>${OLD_SITE}/</wp:base_blog_url><wp:author><wp:author_id>7</wp:author_id><wp:author_login>rose</wp:author_login><wp:author_display_name><![CDATA[Rose]]></wp:author_display_name></wp:author>${item(1, 'post', first, first.endsWith('/assets/') ? 'Assets' : 'First supper', terms)}${item(2, 'page', `${OLD_SITE}/suppliers/`, 'Suppliers')}${item(3, 'post', second, 'Second supper', terms)}${more}</channel></rss>`
  );
  return readWordPress(file, {}, () => undefined, undefined, true);
}

/** The project once the export is imported into `state`, each operation checked as the app checks it. */
async function imported(state = site(), from = OLD, first?: string, second?: string, here: 'skip' | 'update' = 'skip') {
  const plan = selectPlan(planPostImport(state, await source(from, first, second), '2026-11-24'), here);
  expect(plan.problems).toEqual([]);
  if (from === OLD && !state.site.baseUrl) expect(plan.posts.map((p) => p.lostAddress)).toEqual([undefined, undefined]);
  const operations = planOperations(plan, new Map()).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
  return run(state, ...operations);
}

/** Every old bookmark of the site, and where it goes on the website, without the folder it is published in. */
const BOOKMARKS: Array<[path: string, to: string]> = [
  ['/newsletter/category/field-notes/', '/blog/category/field-notes/'],
  ['/newsletter/tag/salt/', '/blog/tag/salt/'],
  ['/newsletter/author/rose/', '/blog/author/rose/'],
  ['/newsletter/feed/', '/rss.xml'],
  ['/newsletter/2025/01/01/first-supper/', '/blog/first-supper/'],
  ['/newsletter/newsletter/second-supper/', '/blog/second-supper/']
];
const rulesOf = (s: ProjectState) => (generateHostRedirects(publishedState(s)) ?? '').split('\n');
const errors = (s: ProjectState) => validateState(s).filter((d) => d.severity === 'error' || d.code.startsWith('REDIRECT_'));
const redirectsAt = (s: ProjectState, oldUrl: string) => (s.site.redirects ?? []).filter((r) => r.oldUrl === oldUrl);
const redirectFrom = (s: ProjectState, oldPath: string) =>
  s.site.redirects!.find((r) => r.oldUrl === `https://harbourkitchen.example${oldPath}`)!;

describe('issue 5961: a WordPress site in a folder imported before the Public URL is set', () => {
  it('answers every old bookmark once the website is published in the same folder', async () => {
    const s = publish(await imported(), OLD);
    for (const [from, to] of BOOKMARKS) {
      expect(rulesOf(s)).toContain(`${from} /newsletter${to} 301`);
      expect(traceRedirect(s, `https://harbourkitchen.example${from}`)?.landing).toBe(`/newsletter${to}`);
    }
    // Only the post that was in a folder of the same name there has the name twice.
    expect(rulesOf(s).filter((l) => l.startsWith('/newsletter/newsletter/') && !l.includes('second-supper'))).toEqual([]);
    expect(traceRedirect(s, `${OLD}/suppliers/`)?.end).toMatchObject({ kind: 'page', to: '/suppliers/' });
    expect(errors(s)).toEqual([]);
  });

  it('answers them at the root of the domain', async () => {
    const s = publish(await imported(), 'https://harbourkitchen.example');
    for (const [from, to] of [...BOOKMARKS, ['/newsletter/suppliers/', '/suppliers/'] as const])
      expect(rulesOf(s)).toContain(`${from} ${to} 301`);
    expect(errors(s)).toEqual([]);
  });

  it('sets them aside in another folder, says so once, and brings them back with the folder', async () => {
    const before = await imported();
    const s = publish(before, 'https://harbourkitchen.example/library');
    expect(rulesOf(s).filter((l) => l.includes('newsletter'))).toEqual([]);
    expect(s.site.redirects!.every(isParkedRedirect)).toBe(true);
    expect(errors(s)).toEqual([
      expect.objectContaining({
        code: 'REDIRECT_OUTSIDE_FOLDER',
        severity: 'warning',
        message: expect.stringMatching(/^7 old addresses .* outside \/library\//)
      })
    ]);
    expect(JSON.stringify(redirectsRead(s))).toContain('outside /library/, where the website is published');
    // The folder of the same name, spelled on, is another folder.
    expect(oldUrlOnSite({ baseUrl: 'https://harbourkitchen.example/news' }, `${OLD}/feed/`)).toBeNull();
    // Their archives are followed meanwhile, and they work from there once the website can answer them.
    const moved = run(s, { type: 'collection.update', collectionId: 'posts', route: '/journal/' });
    const back = publish(moved, OLD);
    expect(rulesOf(back)).toContain('/newsletter/category/field-notes/ /newsletter/journal/category/field-notes/ 301');
    expect(publish(s, '').site.redirects).toEqual(before.site.redirects);
  });

  it('leaves the author’s own redirects alone, one at the address an imported one would have among them', async () => {
    const own: EditOperation[] = [
      { type: 'redirect.add', from: '/category/field-notes/', to: '/about/' },
      { type: 'redirect.add', from: '/newsletter/old-menu/', to: '/about/' }
    ];
    const s = publish(run(await imported(), ...own), OLD);
    expect(s.site.redirects!.filter((r) => r.oldUrl === undefined).map((r) => r.from)).toEqual([
      '/category/field-notes/',
      '/newsletter/old-menu/'
    ]);
    expect(isParkedRedirect(redirectFrom(s, '/newsletter/category/field-notes/'))).toBe(true);
    expect(rulesOf(s)).toContain('/newsletter/category/field-notes/ /newsletter/about/ 301');
    expect(errors(s)).toEqual([]);
    // Removed, the imported one takes the address.
    const freed = run(s, { type: 'redirect.remove', from: '/category/field-notes/' });
    expect(rulesOf(freed)).toContain('/newsletter/category/field-notes/ /newsletter/blog/category/field-notes/ 301');
  });

  it('finds the addresses the new folder gives them in the same batch', async () => {
    // Free in the new folder, though the import had it until the Public URL changed.
    const s = run(
      await imported(),
      { type: 'site.update', baseUrl: OLD },
      { type: 'redirect.add', from: '/newsletter/category/field-notes/', to: '/about/' }
    );
    expect(rulesOf(s)).toContain('/newsletter/newsletter/category/field-notes/ /newsletter/about/ 301');
    expect(rulesOf(s)).toContain('/newsletter/category/field-notes/ /newsletter/blog/category/field-notes/ 301');
  });

  it('gives way to a page at the address, and works again once the page leaves it', async () => {
    const s = publish(await imported(), OLD);
    const page = run(s, { type: 'page.create', pageId: 'pg_salt0001', title: 'Salt', route: '/tag/salt/' });
    expect(isParkedRedirect(redirectFrom(page, '/newsletter/tag/salt/'))).toBe(true);
    expect(errors(page)).toEqual([]);
    const gone = run(page, { type: 'page.remove', pageId: 'pg_salt0001' });
    expect(redirectFrom(gone, '/newsletter/tag/salt/').from).toBe('/tag/salt/');
    // An imported page at its very old address, moved before the website was ever exported, keeps the bookmark.
    const suppliers = Object.values(s.pages).find((p) => p.route === '/suppliers/')!;
    expect(isParkedRedirect(redirectFrom(s, '/newsletter/suppliers/'))).toBe(true);
    const renamed = run(s, { type: 'page.update', pageId: suppliers.id, route: '/our-suppliers/' });
    expect(rulesOf(renamed)).toContain('/newsletter/suppliers/ /newsletter/our-suppliers/ 301');
  });

  it('keeps the old site’s address through an edit of where it goes', async () => {
    const s = run(publish(await imported(), OLD), { type: 'redirect.update', from: '/tag/salt/', to: '/about/' });
    expect(rulesOf(publish(s, 'https://harbourkitchen.example'))).toContain('/newsletter/tag/salt/ /about/ 301');
    const aside = publish(s, 'https://harbourkitchen.example/library');
    const { from } = redirectFrom(aside, '/newsletter/tag/salt/');
    expect(redirectFrom(run(aside, { type: 'redirect.remove', from }), '/newsletter/tag/salt/')).toBeUndefined();
  });

  it('stays aside rather than come back into a loop the author’s redirects would make with it', async () => {
    const aside = publish(await imported(), 'https://harbourkitchen.example/library');
    const { from } = redirectFrom(aside, '/newsletter/tag/salt/');
    const s = run(
      aside,
      { type: 'redirect.add', from: '/salty/', to: '/tag/salt/' },
      { type: 'redirect.update', from, to: '/salty/' },
      { type: 'site.update', baseUrl: OLD }
    );
    expect(isParkedRedirect(redirectFrom(s, '/newsletter/tag/salt/'))).toBe(true);
    expect(validateState(s).filter((d) => d.code === 'REDIRECT_LOOP')).toEqual([]);
    // Sent elsewhere, the author's own lets it back.
    const out = run(s, { type: 'redirect.update', from: '/salty/', to: '/about/' });
    expect(redirectFrom(out, '/newsletter/tag/salt/').from).toBe('/tag/salt/');
    expect(rulesOf(out)).toContain('/newsletter/tag/salt/ /newsletter/about/ 301');
  });

  it('keeps what the website could not answer yet at the import, for the Public URL that can', async () => {
    const all = [...BOOKMARKS.map(([from, to]) => [from, to]), ['/newsletter/suppliers/', '/suppliers/']];
    // Imported while the Public URL named another folder: each is set aside at once.
    const elsewhere = await imported(publish(site(), 'https://harbourkitchen.example/library'));
    expect(elsewhere.site.redirects!.map((r) => r.from).sort()).toEqual(
      all.map(([from]) => `https://harbourkitchen.example${from}`).sort()
    );
    expect(elsewhere.site.redirects!.every(isParkedRedirect)).toBe(true);
    for (const [from, to] of BOOKMARKS) expect(rulesOf(publish(elsewhere, OLD))).toContain(`${from} /newsletter${to} 301`);
    for (const [from, to] of all) expect(rulesOf(publish(elsewhere, 'https://harbourkitchen.example'))).toContain(`${from} ${to} 301`);
    // Kept once, as the author has it since, when an import brings it again.
    const again = { from: `${OLD}/feed/`, oldUrl: `${OLD}/feed/` };
    const sent = run(elsewhere, { type: 'redirect.update', from: again.from, to: '/about/' });
    expect(run(sent, { type: 'redirect.add', to: '/contact/', ...again }).site.redirects).toEqual(sent.site.redirects);

    // A folder no address of the website can have in it, though a Public URL can.
    const odd = 'https://harbourkitchen.example/my_blog';
    const s = publish(await imported(site(), odd), odd);
    for (const [from, to] of BOOKMARKS.slice(0, 5))
      expect(rulesOf(s)).toContain(`${from.replace('/newsletter', '/my_blog')} /my_blog${to} 301`);
    expect(errors(s)).toEqual([]);
  });

  it('keeps the bookmarks of a blog that had the very addresses it has here, which move with the folder', async () => {
    const old = 'https://harbourkitchen.example/blog';
    const before = await imported(site(), old, `${old}/first-supper/`);
    expect(redirectsAt(before, `${old}/first-supper/`)).toMatchObject([{ from: `${old}/first-supper/` }]);
    const s = publish(before, old);
    for (const path of ['first-supper/', 'category/field-notes/', 'tag/salt/', 'author/rose/'])
      expect(rulesOf(s)).toContain(`/blog/${path} /blog/blog/${path} 301`);
    expect(errors(s)).toEqual([]);
    // Moved before the folder is known, a post leaves no second redirect, which would be at another's address then.
    const slugged = await imported(site(), old, `${old}/first-supper/`, `${old}/blog/first-supper/`);
    const post = Object.values(slugged.collections.posts.entries).find((e) => e.title === 'First supper')!;
    const renamed = run(slugged, { type: 'entry.update', collectionId: 'posts', entryId: post.id, slug: 'dinner' });
    expect(rulesOf(renamed)).toContain('/blog/first-supper/ /blog/dinner/ 301');
    expect(rulesOf(publish(renamed, old))).toEqual(
      expect.arrayContaining(['/blog/first-supper/ /blog/blog/dinner/ 301', '/blog/blog/first-supper/ /blog/blog/second-supper/ 301'])
    );
    // One only the domain's root has room for, as the website keeps /assets/ for its own files, is kept for there.
    const inNews = old.replace('/blog', '/News/blog');
    const files = await imported(site(), old, `${old}/assets/`);
    const rename = (s: ProjectState): EditOperation => {
      const entry = Object.values(s.collections.posts.entries).find((e) => e.slug === 'assets')!;
      return { type: 'entry.update', collectionId: 'posts', entryId: entry.id, slug: 'welcome' };
    };
    const welcome = run(files, rename(files));
    expect(rulesOf(publish(welcome, 'https://harbourkitchen.example'))).toContain('/blog/assets/ /blog/welcome/ 301');
    const deeper = await imported(site(), inNews, `${inNews}/assets/`);
    expect(rulesOf(publish(run(deeper, rename(deeper)), old.replace('/blog', '/News')))).toContain(
      '/News/blog/assets/ /News/blog/welcome/ 301'
    );
    // Nor is a permalink in a category's folder lost to the archive pages the website has there until then.
    const filed = `${old}/category/recipes/supper/`;
    const under = await imported(site(), old, filed);
    expect(redirectsAt(under, filed)).toMatchObject([{ from: filed }]);
    expect(rulesOf(publish(under, old))).toContain('/blog/category/recipes/supper/ /blog/blog/first-supper/ 301');
    // With a Public URL that says the website is at the root, the addresses are the website's own: none is needed.
    const rooted = await imported(publish(site(), 'https://harbourkitchen.example'), old, `${old}/first-supper/`);
    expect(redirectsAt(rooted, `${old}/first-supper/`)).toEqual([]);
    expect(redirectsAt(rooted, `${old}/tag/salt/`)).toEqual([]);
  });

  it('keeps one outside the old site’s folder, and never stops an import for a folder it can’t spell', async () => {
    const stories = 'https://harbourkitchen.example/stories/supper/';
    const s = await imported(publish(site(), 'https://harbourkitchen.example/library'), OLD, stories);
    expect(rulesOf(publish(s, 'https://harbourkitchen.example'))).toContain('/stories/supper/ /blog/first-supper/ 301');
    for (const [home, mount, post] of [
      ['/100%25', '', '/100%25/supper/'],
      ['/News', '/news', '/news/supper/']
    ]) {
      const host = 'https://harbourkitchen.example';
      const state = mount ? publish(site(), host + mount) : site();
      const s = await imported(state, host + home, host + post);
      expect(Object.values(s.collections.posts.entries)).toHaveLength(2);
      expect(errors(s).filter((d) => d.severity === 'error')).toEqual([]);
    }
    // One the export spells otherwise than the site's own folder is kept as it spells it.
    const cased = await imported(site(), 'https://harbourkitchen.example/News', 'https://harbourkitchen.example/news/supper/');
    expect(rulesOf(publish(cased, 'https://harbourkitchen.example/news'))).toContain('/news/supper/ /news/blog/first-supper/ 301');
    // One that two posts had, but for its letters' case, goes to neither.
    const news = 'https://harbourkitchen.example/News';
    const both = await imported(publish(site(), news), news, `${news.toLowerCase()}/Supper/`, `${news.toLowerCase()}/supper/`);
    expect(rulesOf(publish(both, news.toLowerCase())).filter((l) => l.startsWith('/news/supper/'))).toEqual([]);
    // Nor when the posts are here already, and updated.
    const blog = 'https://harbourkitchen.example/blog';
    const filed = [`${blog}/category/recipes/Supper/`, `${blog}/category/recipes/supper/`];
    const updated = await imported(await imported(site(), blog), blog, filed[0], filed[1], 'update');
    expect(rulesOf(publish(updated, blog)).filter((l) => l.startsWith('/blog/category/recipes/'))).toEqual([]);
    // Set aside too, while the Public URL has the site's own spelling.
    const other = await imported(
      publish(site(), 'https://harbourkitchen.example/News'),
      'https://harbourkitchen.example/News',
      'https://harbourkitchen.example/news/supper/'
    );
    expect(rulesOf(publish(other, 'https://harbourkitchen.example/news'))).toContain('/news/supper/ /news/blog/first-supper/ 301');
  });

  it('works at a draft page’s address until it is published, whichever came first', async () => {
    const draft: EditOperation = { type: 'page.create', pageId: 'pg_salt0001', title: 'Salt', route: '/tag/salt/', draft: true };
    const url: EditOperation = { type: 'site.update', baseUrl: OLD };
    for (const batch of [
      [draft, url],
      [url, draft]
    ]) {
      const s = run(await imported(), ...batch);
      expect(rulesOf(s)).toContain('/newsletter/tag/salt/ /newsletter/blog/tag/salt/ 301');
      const live = run(s, { type: 'page.update', pageId: 'pg_salt0001', draft: false });
      expect(isParkedRedirect(redirectFrom(live, '/newsletter/tag/salt/'))).toBe(true);
      expect(errors(live)).toEqual([]);
    }
  });

  it('keeps following its archive, and whom it was kept for, through moves and renames while set aside', async () => {
    const s = publish(await imported(), OLD);
    // The collection moves to the very address an imported one had, and away again.
    const there = run(s, { type: 'collection.update', collectionId: 'posts', route: '/category/' });
    const back = run(there, { type: 'collection.update', collectionId: 'posts', route: '/journal/' });
    expect(rulesOf(publish(back, 'https://harbourkitchen.example'))).toContain(
      '/newsletter/category/field-notes/ /journal/category/field-notes/ 301'
    );
    // One at the very page a collection comes to have is its archive's address again, and an old one elsewhere.
    const moved = run(
      s,
      { type: 'collection.update', collectionId: 'posts', route: '/journal/' },
      {
        type: 'redirect.add',
        from: '/diary/category/field-notes/',
        to: '/journal/category/field-notes/',
        archiveOf: 'posts',
        oldUrl: `${OLD}/diary/category/field-notes/`
      }
    );
    const diary = run(moved, { type: 'collection.update', collectionId: 'posts', route: '/diary/' });
    expect(isParkedRedirect(redirectFrom(diary, '/newsletter/diary/category/field-notes/'))).toBe(true);
    expect(rulesOf(publish(diary, 'https://harbourkitchen.example'))).toContain(
      '/newsletter/diary/category/field-notes/ /diary/category/field-notes/ 301'
    );
    // Nor does it go with its grouping, though a term it led to was renamed first: it is there when the grouping is back.
    const tags = (id: string) => ({ tags: { label: 'Tags', terms: { [id]: { label: 'Salt' } } } });
    const library = publish(s, 'https://harbourkitchen.example/library');
    const regrouped = run(
      run(library, { type: 'collection.renameTerm', collectionId: 'posts', taxonomyId: 'tags', termId: 'salt', label: 'Sea salt' }),
      { type: 'collection.update', collectionId: 'posts', taxonomies: {} }
    );
    const id = Object.keys(regrouped.collections.posts.entries)[0];
    const returned = run(
      regrouped,
      { type: 'collection.update', collectionId: 'posts', taxonomies: tags('sea-salt') },
      { type: 'entry.update', collectionId: 'posts', entryId: id, terms: { tags: ['sea-salt'] } }
    );
    expect(errors(regrouped).filter((d) => d.severity === 'error')).toEqual([]);
    expect(rulesOf(publish(returned, OLD))).toContain('/newsletter/tag/salt/ /newsletter/blog/tag/sea-salt/ 301');
    // One at a later page of an author's archive, which has none, is nobody else's.
    const later = `${OLD}/blog/author/rose/page/2/`;
    const paged = run(library, { type: 'redirect.add', from: later, to: '/blog/tag/salt/', archiveOf: 'posts', oldUrl: later });
    expect(rulesOf(publish(paged, OLD))).toContain('/newsletter/blog/author/rose/page/2/ /newsletter/blog/tag/salt/ 301');
    // One set aside, sent to another page of the archive, is still the archive's.
    const aside = publish(s, 'https://harbourkitchen.example/library');
    const { from } = redirectFrom(aside, '/newsletter/author/rose/');
    const edited = run(aside, { type: 'redirect.update', from, to: '/blog/category/field-notes/' });
    expect(redirectFrom(edited, '/newsletter/author/rose/')).toMatchObject({ archiveOf: 'posts' });
    expect(rulesOf(publish(edited, OLD))).toContain('/newsletter/author/rose/ /newsletter/blog/category/field-notes/ 301');
  });

  it('goes to what replaces a removed post, once, though the post took its old address back first', async () => {
    const s = publish(await imported(), OLD);
    const move = run(s, { type: 'collection.update', collectionId: 'posts', route: '/newsletter/' });
    const post = Object.values(move.collections.posts.entries).find((e) => e.title === 'Second supper')!;
    expect(isParkedRedirect(redirectFrom(move, '/newsletter/newsletter/second-supper/'))).toBe(true);
    const about = Object.values(move.pages).find((p) => p.route === '/about/')!;
    const gone = run(move, { type: 'entry.remove', collectionId: 'posts', entryId: post.id, replacementPageId: about.id });
    expect(gone.site.redirects!.filter((r) => r.from === '/newsletter/second-supper/')).toEqual([
      { from: '/newsletter/second-supper/', custom: true, pageId: about.id, oldUrl: `${OLD}/newsletter/second-supper/` }
    ]);
    // In one batch: the address it took back is not kept a second time, for a redirect no import knows.
    const at = (s: ProjectState) => s.site.redirects!.filter((r) => r.oldUrl === undefined);
    const first = Object.values(s.collections.posts.entries).find((e) => e.title === 'First supper')!;
    const alias = run(s, { type: 'redirect.add', from: '/blog/supper/', entryId: first.id, oldUrl: `${OLD}/blog/supper/` });
    const once = run(
      alias,
      { type: 'entry.update', collectionId: 'posts', entryId: first.id, slug: 'supper' },
      { type: 'entry.remove', collectionId: 'posts', entryId: first.id, replacementPageId: about.id }
    );
    expect(at(once).filter((r) => r.from === '/blog/supper/')).toEqual([]);
    expect(redirectFrom(once, '/newsletter/blog/supper/')).toMatchObject({ from: '/blog/supper/', pageId: about.id });
    // One set aside there for another post is no reason to lose it.
    const second = Object.values(s.collections.posts.entries).find((e) => e.title === 'Second supper')!;
    const both = run(
      s,
      { type: 'redirect.add', from: '/blog/supper/', entryId: first.id },
      { type: 'redirect.add', from: `${OLD}/blog/supper/`, entryId: second.id, oldUrl: `${OLD}/blog/supper/` }
    );
    const other = run(
      both,
      { type: 'entry.update', collectionId: 'posts', entryId: first.id, slug: 'supper' },
      { type: 'entry.remove', collectionId: 'posts', entryId: first.id, replacementPageId: about.id }
    );
    expect(at(other)).toContainEqual({ from: '/blog/supper/', pageId: about.id });
  });

  it('goes with the published project while what it leads to does', async () => {
    const s = run(publish(await imported(), 'https://harbourkitchen.example/library'), {
      type: 'page.create',
      pageId: 'pg_draft001',
      title: 'Draft',
      route: '/draft/',
      draft: true
    });
    const live = publishedState(s);
    expect(live).not.toBe(s);
    expect(live.site.redirects).toEqual(s.site.redirects);
    const first = Object.values(s.collections.posts.entries).find((e) => e.title === 'First supper')!;
    const held = publishedState(run(s, { type: 'entry.update', collectionId: 'posts', entryId: first.id, draft: true }));
    expect(held.site.redirects!.some((r) => r.entryId === first.id)).toBe(false);
    // Nor one that names a draft's address.
    const { from } = redirectFrom(s, '/newsletter/tag/salt/');
    const told = publishedState(run(s, { type: 'redirect.update', from, to: '/draft/' }));
    expect(JSON.stringify(told.site.redirects)).not.toContain('/draft/');
    // But one naming an address that a redirect answers until its draft is published.
    const answered = run(
      s,
      { type: 'redirect.add', from: '/old-contact/', to: '/contact/' },
      { type: 'redirect.update', from, to: '/old-contact/' }
    );
    const waiting = run(answered, { type: 'page.create', pageId: 'pg_draft002', title: 'Old', route: '/old-contact/', draft: true });
    expect(publishedState(waiting).site.redirects).toContainEqual(expect.objectContaining({ from, to: '/old-contact/' }));
    // And, working, through a published project worked out without its drafts.
    const working = publishedState(publish(s, OLD));
    expect(redirectFrom(working, '/newsletter/tag/salt/').from).toBe('/tag/salt/');
  });

  it('is put right as a project whose Public URL was changed on disk is read', async () => {
    const dir = mkdtempSync(join(scratch, 'project-'));
    const before = run(await imported(), { type: 'page.create', pageId: 'pg_salt0001', title: 'Salt', route: '/salt/' });
    for (const [path, text] of stateToDocs(before)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const edit = (path: string, change: Record<string, unknown>) => {
      const file = join(dir, 'siteorigin', path);
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...change }));
    };
    const read = async () => (await readProject(dir)).state;
    edit('site.json', { baseUrl: OLD });
    expect(rulesOf(await read())).toContain('/newsletter/feed/ /newsletter/rss.xml 301');
    // A merge that brings a page to an address one is already at: the page has it.
    edit('site.json', { redirects: publish(before, OLD).site.redirects });
    edit('pages/pg_salt0001.json', { route: '/tag/salt/' });
    const merged = await read();
    expect(isParkedRedirect(redirectFrom(merged, '/newsletter/tag/salt/'))).toBe(true);
    expect(errors(merged)).toEqual([]);
    // One in place keeps it before another that was set aside and could come to it.
    const there = redirectFrom(publish(before, OLD), '/newsletter/tag/salt/');
    const twin = 'https://other.example/newsletter/tag/salt/';
    edit('pages/pg_salt0001.json', { route: '/salt/' });
    edit('site.json', { redirects: [{ ...there, from: twin, oldUrl: twin, to: '/about/' }, there] });
    expect((await read()).site.redirects!.map((r) => r.from)).toEqual([twin, '/tag/salt/']);
    // But not for a page that is gone.
    const gone = { from: '/tag/salt/', oldUrl: there.oldUrl, pageId: 'pg_gone0001' };
    edit('site.json', { redirects: [{ ...there, from: twin, oldUrl: twin, to: '/about/' }, gone] });
    expect((await read()).site.redirects!.map((r) => r.from)).toEqual(['/tag/salt/', there.oldUrl]);
    // A page with no address is still read, for the author to be told of it.
    edit('pages/pg_salt0001.json', { route: null });
    expect((await read()).pages.pg_salt0001.route).toBeNull();
  });

  it('never comes back to lead to its own whole address', async () => {
    const aside = publish(await imported(), 'https://harbourkitchen.example/library');
    const { from } = redirectFrom(aside, '/newsletter/tag/salt/');
    for (const to of [`${OLD}/tag/salt/`, `${OLD}/tag/salt`, `${OLD}/tag/s%61lt/?from=old`]) {
      const s = run(aside, { type: 'redirect.update', from, to }, { type: 'site.update', baseUrl: OLD });
      expect(rulesOf(s).filter((l) => l.startsWith('/newsletter/tag/salt'))).toEqual([]);
    }
  });

  it('reads a whole address as an address, or not at all', () => {
    const at = (oldUrl: unknown, baseUrl = '') => oldUrlOnSite({ baseUrl }, oldUrl);
    expect(at('https://old.example/%E5%A1%A9/')).toBe('/塩/');
    expect(at('https://old.example/Blog/Salt/', 'https://old.example/Blog')).toBe('/salt/');
    expect(at('https://old.example/Blog/Salt/', 'https://old.example/blog')).toBeNull();
    for (const bad of [
      7,
      '/salt/',
      'https://old.example',
      'https://old.example/?p=1',
      'https://old.example/a/#b',
      'https://old.example/%ZZ/',
      'https://me:pw@old.example/a/'
    ])
      expect(at(bad)).toBeNull();
    const damaged = site();
    damaged.site.redirects = [{ from: '/salt/', to: '/about/', oldUrl: 'https://old.example/%ZZ/' }];
    expect(errors(damaged).map((d) => d.code)).toEqual(['REDIRECT_INVALID']);
  });

  it('refuses a whole address that is not the one kept, and leaves a site at its domain’s root as it was', async () => {
    expect(() => run(site(), { type: 'redirect.add', from: '/salt/', to: '/about/', oldUrl: `${OLD}/pepper/` })).toThrow(/is not what/);
    expect(validateOperation({ type: 'redirect.add', from: '/salt/', to: '/about/', oldUrl: '/salt/' })).toMatchObject({ ok: false });
    const rooted = await source();
    rooted.siteKey = 'https://harbourkitchen.example';
    const operations = planOperations(selectPlan(planPostImport(site(), rooted, '2026-11-24'), 'skip'), new Map());
    expect(operations.some((op) => 'oldUrl' in op)).toBe(false);
    // Its deep permalinks are kept too, and where each post was is recorded with it.
    const s = run(site(), ...operations);
    expect(s.site.redirects!.map((r) => r.from)).toContain('/newsletter/2025/01/01/first-supper/');
    expect(errors(s)).toEqual([]);
  });
});

describe('issue 6121: a page whose old address has an accent', () => {
  it.each([
    ['a folder', OLD, '/newsletter/café-du-port/'],
    ['the root of its host', 'https://harbourkitchen.example', '/café-du-port/']
  ])('is counted as keeping it, on a site in %s', async (_where, from, old) => {
    const cafe = item(4, 'page', `${from}/caf%C3%A9-du-port/`, 'Café du Port', '<wp:post_name>caf%c3%a9-du-port</wp:post_name>');
    const state = site();
    const plan = selectPlan(planPostImport(state, await source(from, undefined, undefined, cafe), '2026-11-24'), 'skip');
    const page = plan.pages.find((p) => p.title === 'Café du Port')!;
    expect(page).toMatchObject({ route: '/cafe-du-port/', redirectFrom: old });
    expect(page.lostAddress).toBeUndefined();
    expect(page.notes.filter((n) => n.includes('can’t keep working'))).toEqual([]);
    expect(postImportPreview('review', plan).pageAddresses).toEqual({ kept: 2, pending: 0, lost: 0 });

    const s = publish(run(state, ...planOperations(plan, new Map())), from);
    expect(traceRedirect(s, `${from}/caf%C3%A9-du-port/`)?.end).toMatchObject({ kind: 'page', to: '/cafe-du-port/' });
    expect(errors(s)).toEqual([]);
  });

  it('issue 6120: takes a permalink spelled with its accents apart for the page’s own address, as the website does', async () => {
    const at = 'https://harbourkitchen.example';
    // "ガイド" with its sound mark apart in the permalink, and in one letter in its slug.
    const guide = item(
      4,
      'page',
      `${at}/%E3%82%AB%E3%82%99%E3%82%A4%E3%83%89/`,
      'Guide',
      '<wp:post_name>%e3%82%ac%e3%82%a4%e3%83%89</wp:post_name>'
    );
    const state = site();
    const plan = selectPlan(planPostImport(state, await source(at, undefined, undefined, guide), '2026-11-24'), 'skip');
    const page = plan.pages.find((p) => p.title === 'Guide')!;
    expect(page).toMatchObject({ route: '/\u30ac\u30a4\u30c9/' });
    expect(page.redirectFrom).toBeUndefined();
    expect(page.lostAddress).toBeUndefined();
    const s = run(state, ...planOperations(plan, new Map()));
    expect(s.pages[page.pageId].route).toBe('/\u30ac\u30a4\u30c9/');
    expect(errors(publish(s, at))).toEqual([]);
  });

  it('issue 6120: names a tag archive spelled with its accents apart as left out, beside the one the website keeps', async () => {
    const at = 'https://harbourkitchen.example';
    const tag = (slug: string) => `<category domain="post_tag" nicename="${slug}"><![CDATA[Café]]></category>`;
    const post = (id: number, slug: string) => item(id, 'post', `${at}/supper-${id}/`, `Supper ${id}`, tag(slug));
    const file = join(scratch, 'tags-6120.xml');
    writeFileSync(
      file,
      `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Harbour Kitchen</title><link>${at}/</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${at}/</wp:base_site_url><wp:base_blog_url>${at}/</wp:base_blog_url>${post(11, 'caf%c3%a9')}${post(12, 'cafe%cc%81').replace('<p>Salt and smoke.</p>', `<p><a href="${at}/tag/cafe%CC%81/">More</a></p>`)}</channel></rss>`
    );
    const state = site();
    const plan = selectPlan(planPostImport(state, await readWordPress(file, {}, () => undefined, undefined, true), '2026-11-24'), 'skip');
    const tags = (plan.archiveSeen ?? []).filter((a) => a.kind === 'tag');
    expect(tags.map((a) => [a.address, a.status])).toEqual([
      ['/tag/caf\u00e9/', 'redirect'],
      ['/tag/cafe\u0301/', 'unmapped']
    ]);
    expect(tags[1].reason).toBe('some hosts read it and /tag/caf\u00e9/, another of the old site’s addresses, as one address');
    const batch = migrationBatch({
      id: 'wm_test6120',
      importedAt: '2026-12-01T10:00:00.000Z',
      plan,
      reviewed: plan,
      assetIds: new Map(),
      refused: [],
      before: state
    })!;
    expect(batch.urls.filter((u) => u.kind === 'tag').map((u) => [u.from, u.status])).toEqual([
      ['/tag/caf\u00e9/', 'redirect'],
      ['/tag/cafe\u0301/', 'unmapped']
    ]);
    // Each lost address is the review's once, linked to or not, brought by the post filed under that spelling's tag.
    expect(plan.archiveRedirectsLost.map((r) => r.from)).toEqual(['/tag/cafe\u0301/']);
    expect(plan.archiveLostSources['/tag/cafe\u0301/']).toEqual([plan.posts[1].key]);
    // A redirect the site keeps already at the second spelling, leading to its archive, goes on working there.
    const replan = async (to: string) =>
      planPostImport(
        run(state, { type: 'redirect.add', from: '/tag/cafe\u0301/', to }),
        await readWordPress(file, {}, () => undefined, undefined, true),
        '2026-11-24'
      );
    const archive = tags[1].to!;
    const again = await replan(archive);
    expect((again.archiveSeen ?? []).filter((a) => a.kind === 'tag').map((a) => [a.address, a.status, a.to])).toEqual([
      ['/tag/caf\u00e9/', 'unmapped', expect.any(String)],
      ['/tag/cafe\u0301/', 'existing', archive]
    ]);
    expect(again.archiveRedirectsLost.map((r) => r.from)).toEqual(['/tag/caf\u00e9/']);
    // One leading anywhere else doesn't serve the archive: both spellings are left out.
    const elsewhere = await replan('/contact/');
    expect((elsewhere.archiveSeen ?? []).filter((a) => a.kind === 'tag').map((a) => [a.address, a.status])).toEqual([
      ['/tag/caf\u00e9/', 'unmapped'],
      ['/tag/cafe\u0301/', 'unmapped']
    ]);
    expect(elsewhere.archiveRedirectsLost.map((r) => r.from)).toEqual(['/tag/caf\u00e9/', '/tag/cafe\u0301/']);
    // One leading to the archive goes on working though a redirect saved at the archive's own address says otherwise:
    // the website serves the archive there.
    const only = join(scratch, 'tags-6120-apart.xml');
    writeFileSync(only, readFileSync(file, 'utf8').replace(post(11, 'caf%c3%a9'), ''));
    const first = planPostImport(state, await readWordPress(only, {}, () => undefined, undefined, true), '2026-11-24');
    const imported = run(state, ...planOperations(first, new Map()));
    const live = (first.archiveSeen ?? []).find((a) => a.address === '/tag/cafe\u0301/')!.to!;
    expect((imported.site.redirects ?? []).map((r) => [r.from, r.to])).toContainEqual(['/tag/cafe\u0301/', live]);
    const hidden = structuredClone(imported);
    hidden.site.redirects = [...(hidden.site.redirects ?? []), { from: live, to: '/contact/' }];
    const behind = planPostImport(hidden, await readWordPress(file, {}, () => undefined, undefined, true), '2026-11-24');
    expect((behind.archiveSeen ?? []).filter((a) => a.kind === 'tag').map((a) => [a.address, a.status])).toEqual([
      ['/tag/caf\u00e9/', 'unmapped'],
      ['/tag/cafe\u0301/', 'existing']
    ]);
    // What the import makes is what saving allows: one redirect, at the first spelling.
    const s = run(state, ...planOperations(plan, new Map()));
    expect((s.site.redirects ?? []).filter((r) => r.from.startsWith('/tag/'))).toMatchObject([{ from: '/tag/caf\u00e9/' }]);
  });

  it('issue 6120: credits every post that brings an archive spelling left out, a category’s and a tag’s at one address', async () => {
    const at = 'https://harbourkitchen.example';
    const term = (domain: string, slug: string) => `<category domain="${domain}" nicename="${slug}"><![CDATA[Café]]></category>`;
    const file = join(scratch, 'shared-base-6120.xml');
    writeFileSync(
      file,
      `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Harbour Kitchen</title><link>${at}/</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${at}/</wp:base_site_url><wp:base_blog_url>${at}/</wp:base_blog_url>${item(21, 'post', `${at}/one/`, 'One', term('category', 'caf%c3%a9'))}${item(22, 'post', `${at}/two/`, 'Two', term('category', 'cafe%cc%81'))}${item(23, 'post', `${at}/three/`, 'Three', term('post_tag', 'cafe%cc%81'))}</channel></rss>`
    );
    // Categories and tags in one folder on the old site, so both terms spelled apart have one address there.
    const source = {
      ...(await readWordPress(file, {}, () => undefined, undefined, true)),
      wordpressFolders: { category: 'topics', tag: 'topics', author: 'author' }
    };
    const plan = planPostImport(site(), source, '2026-11-24');
    const apart = (plan.archiveSeen ?? []).filter((a) => a.address === '/topics/cafe\u0301/');
    expect(apart).toHaveLength(1);
    expect(apart[0].status).toBe('unmapped');
    const bringing = plan.posts.filter((p) => p.title !== 'One').map((p) => p.key);
    expect([...apart[0].keys].sort()).toEqual([...bringing].sort());
    expect([...plan.archiveLostSources['/topics/cafe\u0301/']].sort()).toEqual([...bringing].sort());
  });

  const cafePage = (link: string) => item(4, 'page', link, 'Café du Port', '<wp:post_name>cafe-du-port</wp:post_name>');

  const warns = (address: string) => expect.stringContaining(`Its old address (${address}) can’t keep working`);

  it('still warns about an address no rule can hold', async () => {
    const state = site();
    const more = cafePage(`${OLD}/caf%C3%A9-%26-co/`);
    const plan = selectPlan(planPostImport(state, await source(OLD, undefined, undefined, more), '2026-11-24'), 'skip');
    const page = plan.pages.find((p) => p.title === 'Café du Port')!;
    expect(page.redirectFrom).toBeUndefined();
    expect(page.lostAddress).toBe('/newsletter/café-&-co/');
    expect(page.notes).toContainEqual(warns('/newsletter/café-&-co/'));
    expect(postImportPreview('review', plan).pageAddresses).toEqual({ kept: 1, pending: 0, lost: 1 });
    const s = run(state, ...planOperations(plan, new Map()));
    expect((s.site.redirects ?? []).filter((r) => r.from.includes('-co'))).toEqual([]);
  });

  it('keeps an accented address a page already here has been given since', async () => {
    const at = 'https://harbourkitchen.example';
    const first = selectPlan(planPostImport(site(), await source(at, undefined, undefined, cafePage(`${at}/cafe/`)), '2026-11-24'), 'skip');
    const state = run(site(), ...planOperations(first, new Map()));
    const plan = selectPlan(
      planPostImport(state, await source(at, undefined, undefined, cafePage(`${at}/le-caf%C3%A9/`)), '2026-11-25'),
      'update'
    );
    const page = plan.pages.find((p) => p.title === 'Café du Port')!;
    expect(page).toMatchObject({ redirectFrom: '/le-café/' });
    expect(page.lostAddress).toBeUndefined();
    const s = run(state, ...planOperations(plan, new Map()));
    expect(traceRedirect(publish(s, at), `${at}/le-caf%C3%A9/`)?.end).toMatchObject({ kind: 'page', to: page.route });
  });

  it('still warns about an address no rule can hold that a page already here has been given since', async () => {
    const at = 'https://harbourkitchen.example';
    const first = selectPlan(planPostImport(site(), await source(at, undefined, undefined, cafePage(`${at}/cafe/`)), '2026-11-24'), 'skip');
    const state = run(site(), ...planOperations(first, new Map()));
    const plan = selectPlan(
      planPostImport(state, await source(at, undefined, undefined, cafePage(`${at}/caf%C3%A9-%26-co/`)), '2026-11-25'),
      'update'
    );
    const page = plan.pages.find((p) => p.title === 'Café du Port')!;
    expect(page.redirectFrom).toBeUndefined();
    expect(page.notes).toContainEqual(warns('/café-&-co/'));
    expect(() => run(state, ...planOperations(plan, new Map()))).not.toThrow();
  });
});
