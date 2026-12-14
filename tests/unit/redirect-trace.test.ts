/**
 * Test an address (#4551): any address followed on the website, redirect by redirect, to where visitors land, as the
 * website's own rules (resolveRedirects) have it.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { liveRedirects, traceRedirect } from '@shared/redirects';
import { publishedState } from '@engine/published-state';
import { createRedirectTracer } from '@generator/redirect-trace';
import { generateProject } from '@generator/index';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;

function site() {
  return run(
    createStarterState('business', 'Riverside Studio', false),
    { type: 'page.create', pageId: 'pg_pricing01', title: 'Pricing', route: '/pricing/' },
    { type: 'page.create', pageId: 'pg_docs00001', title: 'Docs', route: '/docs/' },
    { type: 'page.create', pageId: 'pg_draft0001', title: 'Soon', route: '/soon/' },
    { type: 'page.update', pageId: 'pg_draft0001', draft: true }
  );
}

const hops = (s: ProjectState, input: string) => traceRedirect(s, input)?.hops.map((h) => [h.from, h.to, h.temporary]);

describe('traceRedirect', () => {
  it('follows a chain hop by hop, and lands where the website sends visitors in one redirect', () => {
    const s = run(
      site(),
      { type: 'redirect.add', from: '/c/', to: '/docs/#guide' },
      { type: 'redirect.add', from: '/b/', to: '/c/?v=2', temporary: true },
      { type: 'redirect.add', from: '/a/', to: '/b/' }
    );
    const t = traceRedirect(s, 'https://old.example.com/A?ref=mail#top')!;
    expect(t.path).toBe('/A/');
    expect(hops(s, '/a/')).toEqual([
      ['/a/', '/b/', false],
      ['/b/', '/c/?v=2', true],
      ['/c/', '/docs/#guide', false]
    ]);
    expect(t.end).toMatchObject({ kind: 'page', to: '/docs/', title: 'Docs', draft: false });
    // The query a redirect names replaces the visitor's; so does the section. One temporary makes the whole way temporary.
    expect(t.landing).toBe('/docs/?v=2#guide');
    expect(t.temporary).toBe(true);
    // The website agrees.
    const live = liveRedirects(publishedState(s)).find((r) => r.from === '/a/')!;
    expect(live.to + live.query + live.hash).toBe(t.landing);
    // A visitor's own query and section go along where no redirect names one.
    const plain = run(site(), { type: 'redirect.add', from: '/old/', pageId: 'pg_pricing01' });
    expect(traceRedirect(plain, '/old/?ref=mail#plans')).toMatchObject({
      hops: [{ from: '/old/', to: '/pricing/', title: 'Pricing', temporary: false }],
      landing: '/pricing/?ref=mail#plans',
      temporary: false
    });
  });

  it('says where a way ends nowhere: a loop, nothing there yet, or a draft', () => {
    const s = run(
      site(),
      { type: 'redirect.add', from: '/gone/', to: '/nowhere/' },
      { type: 'redirect.add', from: '/later/', to: '/soon/' },
      { type: 'redirect.add', from: '/x/', to: '/y/' }
    );
    // A loop made by hand (the operations refuse one): every address round it, and the way in.
    const looped: ProjectState = {
      ...s,
      site: {
        ...s.site,
        redirects: [...(s.site.redirects ?? []), { from: '/y/', custom: true, to: '/x/' }, { from: '/in/', custom: true, to: '/x/' }]
      }
    };
    expect(traceRedirect(looped, '/in/')).toMatchObject({
      end: { kind: 'loop', cycle: ['/x/', '/y/'] },
      hops: [{ from: '/in/' }, { from: '/x/' }, { from: '/y/' }]
    });
    expect(traceRedirect(looped, '/in/')!.landing).toBeUndefined();
    expect(traceRedirect(s, '/gone')).toMatchObject({ end: { kind: 'missing', to: '/nowhere/' } });
    expect(traceRedirect(s, '/later/')).toMatchObject({ end: { kind: 'page', title: 'Soon', draft: true } });
    expect(traceRedirect(s, '/later/')!.landing).toBeUndefined();
  });

  it('says what is at an address with no redirect, and takes another site’s address as the end', () => {
    const s = run(site(), { type: 'redirect.add', from: '/shop/', to: 'https://shop.example.com/cart' });
    expect(traceRedirect(s, '/shop/?a=1#b')).toMatchObject({
      end: { kind: 'external', to: 'https://shop.example.com/cart' },
      landing: 'https://shop.example.com/cart'
    });
    expect(traceRedirect(s, '/pricing')).toMatchObject({ hops: [], end: { kind: 'page', title: 'Pricing', draft: false } });
    expect(traceRedirect(s, '/soon/')).toMatchObject({ hops: [], end: { kind: 'page', draft: true } });
    expect(traceRedirect(s, '/nothing-here/')).toMatchObject({ hops: [], end: { kind: 'none' } });
    expect(traceRedirect(s, '   ')).toBeNull();
  });

  it('reads an address of the site’s own public URL within its sub-path', () => {
    const s = run(
      site(),
      { type: 'site.update', baseUrl: 'https://riverside.example.com/studio' },
      { type: 'redirect.add', from: '/old/', pageId: 'pg_docs00001' }
    );
    expect(traceRedirect(s, 'https://riverside.example.com/studio/old/')).toMatchObject({
      path: '/old/',
      end: { kind: 'page', title: 'Docs' }
    });
  });

  it('answers an old file’s address only as spelled, as the host’s rules and the server match it', () => {
    const s = run(site(), { type: 'redirect.add', from: '/Brochure.pdf', pageId: 'pg_docs00001' });
    expect(traceRedirect(s, '/Brochure.pdf')).toMatchObject({ end: { kind: 'page', title: 'Docs' } });
    expect(traceRedirect(s, '/brochure.pdf')).toMatchObject({ hops: [], end: { kind: 'none' } });
  });

  it('lands under the site’s sub-path, and says an address of its host outside it is not the website’s', () => {
    const s = run(
      site(),
      { type: 'site.update', baseUrl: 'https://riverside.example.com/studio' },
      { type: 'redirect.add', from: '/old/', pageId: 'pg_docs00001' }
    );
    expect(traceRedirect(s, '/old/?a=1')!.landing).toBe('/studio/docs/?a=1');
    expect(traceRedirect(s, 'https://riverside.example.com/old/')).toMatchObject({
      hops: [],
      end: { kind: 'outside', base: 'https://riverside.example.com/studio' }
    });
  });

  it('says the site’s feed is at its own address once the website has one', () => {
    const s = run(
      site(),
      { type: 'site.update', baseUrl: 'https://riverside.example.com' },
      { type: 'collection.create', collectionId: 'posts' },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_kiln', title: 'New kiln', publishedAt: '2026-04-01', draft: false }
    );
    expect(traceRedirect(s, '/rss.xml')).toMatchObject({ hops: [], end: { kind: 'feed', to: '/rss.xml' } });
    expect(traceRedirect(site(), '/rss.xml')).toMatchObject({ end: { kind: 'none' } });
  });

  it('says a collection’s archive page is at its own address, with no redirect', () => {
    const s = run(site(), { type: 'collection.create', collectionId: 'posts' });
    const blog = s.collections.posts.settings.route as string;
    expect(traceRedirect(s, blog)).toMatchObject({ hops: [], end: { kind: 'archive', to: blog } });
  });

  it('answers as the exported website does where an archive takes an address back once drafts are left out', () => {
    let s = run(
      site(),
      { type: 'collection.create', collectionId: 'posts' },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_kiln', title: 'New kiln', publishedAt: '2026-04-01', draft: false }
    );
    s = structuredClone(s);
    const blog = s.collections.posts.settings.route as string;
    // The second keeps the archive page from its address, so the first is kept there; the website, worked out again
    // without the draft, gives the address back to the archive page.
    s.site.redirects = [
      { from: blog, to: 'https://example.com/', custom: true },
      { from: blog, pageId: 'pg_pricing01', custom: true }
    ];
    expect(traceRedirect(s, blog)).toMatchObject({ end: { kind: 'external' } });
    expect(createRedirectTracer(s)(blog)).toMatchObject({ hops: [], end: { kind: 'archive', to: blog } });
    // So it is where the redirect the first reading follows leads nowhere.
    const nowhere = structuredClone(s);
    nowhere.site.redirects![0] = { from: blog, to: '/missing/', custom: true };
    expect(traceRedirect(nowhere, blog)).toMatchObject({ end: { kind: 'missing' } });
    expect(createRedirectTracer(nowhere)(blog)).toMatchObject({ hops: [], end: { kind: 'archive', to: blog } });
    // A redirect leading nowhere with no archive to take its address still says why.
    // (site() has a draft, so the published state is worked out.)
    const lost = run(site(), { type: 'redirect.add', from: '/gone/', to: '/nowhere/' });
    expect(createRedirectTracer(lost)('/gone/')).toMatchObject({ end: { kind: 'missing', to: '/nowhere/' } });
    // Where the website agrees, the way as the author made it is kept, hop by hop.
    const chain = run(site(), { type: 'redirect.add', from: '/b/', to: '/docs/' }, { type: 'redirect.add', from: '/a/', to: '/b/' });
    expect(createRedirectTracer(chain)('/a/')!.hops).toHaveLength(2);
  });
});

describe('Test an address and the files the generator writes (#5727)', () => {
  const posts = () =>
    run(
      site(),
      { type: 'site.update', baseUrl: 'https://riverside.example.com' },
      { type: 'collection.create', collectionId: 'posts' },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_kiln', title: 'New kiln', publishedAt: '2026-04-01', draft: false }
    );
  const end = (s: ProjectState, input: string) => createRedirectTracer(s)(input)!.end;

  it('answers the sitemap, robots.txt, llms.txt and a collection’s feed as the website has them, and nothing else', () => {
    const s = run(posts(), { type: 'site.update', llmsFull: true, markdownMirrors: true });
    const files = generateProject(publishedState(s));
    const about = Object.values(s.pages).find((p) => !p.draft && p.route !== '/')!.route;
    const written = ['/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/manifest.webmanifest', `${about}index.html.md`];
    for (const path of written) {
      expect(files.has(`static${path}`), path).toBe(true);
      expect(end(s, path), path).toMatchObject({ kind: 'file', to: path, generated: true });
    }
    expect(end(s, '/sitemap.xml')).toMatchObject({ title: 'sitemap' });
    expect(files.has('static/rss/posts.xml')).toBe(true);
    expect(end(s, '/rss/posts.xml')).toMatchObject({ kind: 'feed', to: '/rss/posts.xml', title: 'Posts RSS feed' });
    expect(end(s, '/rss.xml')).toMatchObject({ kind: 'feed', to: '/rss.xml' });
    // The address a draft has gets no Markdown copy, nor does a collection with no feed of its own.
    expect(files.has('static/soon/index.html.md')).toBe(false);
    expect(end(s, '/soon/index.html.md')).toEqual({ kind: 'none' });
    expect(files.has('static/rss/news.xml')).toBe(false);
    expect(end(s, '/rss/news.xml')).toEqual({ kind: 'none' });
    // Only as spelled, and never an address that is not there.
    expect(end(s, '/Sitemap.xml')).toEqual({ kind: 'none' });
    expect(end(s, '/sitemap.xml/')).toEqual({ kind: 'none' });
    expect(end(s, '/never-was.xml')).toEqual({ kind: 'none' });
    // A full address of the site, under its sub-path, is the same file.
    const mounted = run(s, { type: 'site.update', baseUrl: 'https://riverside.example.com/studio' });
    expect(end(mounted, 'https://riverside.example.com/studio/sitemap.xml')).toMatchObject({ kind: 'file', to: '/sitemap.xml' });
  });

  it('leaves out the files the website goes without', () => {
    // No public URL: no sitemap and no feeds, while robots.txt and llms.txt are still there.
    const local = run(site(), { type: 'collection.create', collectionId: 'posts' });
    const files = generateProject(publishedState(local));
    expect(files.has('static/sitemap.xml')).toBe(false);
    expect(end(local, '/sitemap.xml')).toEqual({ kind: 'none' });
    expect(end(local, '/rss/posts.xml')).toEqual({ kind: 'none' });
    expect(end(local, '/robots.txt')).toMatchObject({ kind: 'file', generated: true });
    expect(end(local, '/llms.txt')).toMatchObject({ kind: 'file', generated: true });
    // A post that is only a draft gives its collection no feed.
    const drafted = run(posts(), { type: 'entry.update', collectionId: 'posts', entryId: 'en_kiln', draft: true });
    expect(generateProject(publishedState(drafted)).has('static/rss/posts.xml')).toBe(false);
    expect(end(drafted, '/rss/posts.xml')).toEqual({ kind: 'none' });
    // Hidden from search engines: no sitemap, llms.txt or Markdown copies.
    const hidden = run(posts(), { type: 'site.update', noindex: true, markdownMirrors: true, llmsFull: true });
    const kept = generateProject(publishedState(hidden));
    for (const path of ['/sitemap.xml', '/llms.txt', '/llms-full.txt', '/index.html.md']) {
      expect(kept.has(`static${path}`), path).toBe(false);
      expect(end(hidden, path), path).toEqual({ kind: 'none' });
    }
  });

  it('follows the author’s own settings for llms.txt and a collection’s feed', () => {
    const off = run(posts(), { type: 'site.update', llmsTxt: false }, { type: 'collection.update', collectionId: 'posts', rss: false });
    const files = generateProject(publishedState(off));
    for (const path of ['/llms.txt', '/rss/posts.xml', '/rss.xml']) {
      expect(files.has(`static${path}`), path).toBe(false);
      expect(end(off, path), path).toEqual({ kind: 'none' });
    }
  });

  it('answers a held site with the files of its holding page alone', () => {
    const open = run(posts(), { type: 'site.update', markdownMirrors: true });
    for (const path of ['/rss/posts.xml', '/llms.txt', '/index.html.md', '/sitemap.xml'])
      expect(end(open, path).kind, path).not.toBe('none');
    const soon = run(open, { type: 'site.update', visibility: 'coming-soon' });
    for (const path of ['/rss/posts.xml', '/llms.txt', '/index.html.md']) expect(end(soon, path), path).toEqual({ kind: 'none' });
    expect(end(soon, '/robots.txt')).toMatchObject({ kind: 'file', generated: true });
    // In Maintenance its server answers every other address with the holding page, the sitemap included.
    const held = run(open, { type: 'site.update', visibility: 'maintenance', noindex: false });
    for (const path of ['/rss/posts.xml', '/llms.txt', '/sitemap.xml', '/manifest.webmanifest'])
      expect(end(held, path), path).toEqual({ kind: 'none' });
    for (const path of ['/robots.txt', '/favicon.ico']) expect(end(held, path), path).toMatchObject({ kind: 'file', generated: true });
  });

  it('takes a file whose ending is too long for an old file’s address only as it was asked for', () => {
    const s = posts();
    expect(end(s, '/manifest.webmanifest')).toMatchObject({ kind: 'file', to: '/manifest.webmanifest', title: 'web app manifest' });
    expect(end(s, '/manifest.webmanifest?v=2')).toMatchObject({ kind: 'file', to: '/manifest.webmanifest' });
    expect(end(s, 'manifest.webmanifest#top')).toMatchObject({ kind: 'file', to: '/manifest.webmanifest' });
    expect(end(s, '/manifest.webmanifest/')).toEqual({ kind: 'none' });
    expect(end(s, 'https://riverside.example.com/manifest.webmanifest/%2e')).toEqual({ kind: 'none' });
    expect(end(s, '/favicon.ico')).toMatchObject({ kind: 'file', title: 'favicon (favicon.ico)' });
  });
});
