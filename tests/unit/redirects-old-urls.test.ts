/**
 * Importing a WordPress site installed in a folder before the project's Public URL is set (#5961): its old addresses
 * keep working whichever folder the website is then published in, and come back whenever the website can answer them.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { readWordPress } from '../../src/main/posts-import/wxr';
import { planOperations, planPostImport, selectPlan } from '../../src/main/posts-import/plan';

const OLD = 'https://harbourkitchen.example/newsletter';
const scratch = mkdtempSync(join(tmpdir(), 'redirects-old-urls-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const run = (s: ProjectState, ...operations: EditOperation[]) => applyOperations(s, operations).state;
const site = (): ProjectState => createStarterState('business', 'Harbour Kitchen', false);
const publish = (s: ProjectState, baseUrl: string) => run(s, { type: 'site.update', baseUrl });

function item(id: number, type: string, link: string, title: string, rest = ''): string {
  return `<item><title>${title}</title><link>${link}</link><dc:creator>rose</dc:creator><wp:post_id>${id}</wp:post_id><wp:status>publish</wp:status><wp:post_type>${type}</wp:post_type><wp:post_date>2025-01-01 00:00:00</wp:post_date><content:encoded><![CDATA[<p>Salt and smoke.</p>]]></content:encoded>${rest}</item>`;
}

async function source() {
  const file = join(scratch, 'export.xml');
  const terms =
    '<category domain="category" nicename="field-notes"><![CDATA[Field Notes]]></category><category domain="post_tag" nicename="salt"><![CDATA[Salt]]></category>';
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>Harbour Kitchen</title><link>${OLD}/</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${OLD}/</wp:base_site_url><wp:base_blog_url>${OLD}/</wp:base_blog_url><wp:author><wp:author_id>7</wp:author_id><wp:author_login>rose</wp:author_login><wp:author_display_name><![CDATA[Rose]]></wp:author_display_name></wp:author>${item(1, 'post', `${OLD}/2025/01/01/first-supper/`, 'First supper', terms)}${item(2, 'page', `${OLD}/suppliers/`, 'Suppliers')}${item(3, 'post', `${OLD}/newsletter/second-supper/`, 'Second supper', terms)}</channel></rss>`
  );
  return readWordPress(file, {}, () => undefined, undefined, true);
}

/** The project once the export is imported into `state`, each operation checked as the app checks it. */
async function imported(state = site()): Promise<ProjectState> {
  const plan = selectPlan(planPostImport(state, await source(), '2026-11-24'), 'skip');
  expect(plan.problems).toEqual([]);
  expect(plan.posts.map((p) => p.lostAddress)).toEqual([undefined, undefined]);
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
