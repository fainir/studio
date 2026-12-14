/**
 * The WordPress migration scorecard (#5783): each address the project's imports found, as the website would answer it
 * now, whatever the import noted of it.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import type { WordpressMigrationUrl } from '@shared/wordpress-migration';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { hasMigrationScorecard, migrationParity, type ParityRow } from '@generator/migration-parity';
import { entryRoute, siteEntries } from '@shared/collections';
import { atScheduleMoment } from '@shared/generation-day';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;

const site = () =>
  run(
    createStarterState('business', 'Riverside Studio', false),
    { type: 'page.create', pageId: 'pg_pricing01', title: 'Pricing', route: '/pricing/' },
    { type: 'page.create', pageId: 'pg_draft0001', title: 'Soon', route: '/soon/' },
    { type: 'page.update', pageId: 'pg_draft0001', draft: true }
  );
const post = (from: string): WordpressMigrationUrl => ({ kind: 'post', from, status: 'unmapped' });
let batches = 0;
const imported = (s: ProjectState, ...froms: string[]) =>
  run(s, {
    type: 'wordpressMigration.record',
    batch: { id: `wm_test${++batches + 1000}`, importedAt: '2026-12-01T10:00:00.000Z', items: [], urls: froms.map(post) }
  } as EditOperation);
const rowOf = (s: ProjectState, from: string): Partial<ParityRow> | undefined => {
  const found = migrationParity(s)!.rows.find((r) => r.from === from);
  if (!found) return undefined;
  const { url: _url, kind: _kind, from: _from, ...rest } = found;
  return rest;
};
/** How `from` fares in `s`, as if an import had found it. */
const fares = (s: ProjectState, from: string) => rowOf(imported(s, from), from);

describe('migrationParity', () => {
  it('counts the items an import brought with an old address no one confirmed, until an import knows it (#6154)', () => {
    const item = (pageId: string, unverified: boolean) => ({
      key: `wp:${pageId}`,
      target: { kind: 'page', pageId },
      seo: {},
      ...(unverified ? { unverifiedAddress: true } : {})
    });
    const record = (s: ProjectState, items: unknown[], urls: WordpressMigrationUrl[] = []) =>
      run(s, {
        type: 'wordpressMigration.record',
        batch: { id: `wm_test${++batches + 1000}`, importedAt: '2026-12-01T10:00:00.000Z', items, urls }
      } as EditOperation);
    const first = record(site(), [item('pg_pricing01', true), item('pg_draft0001', true)]);
    const parity = migrationParity(first)!;
    expect([parity.unverified, parity.rows]).toEqual([2, []]);
    // Imported again with its address known, one is counted among the URLs instead.
    const again = record(first, [item('pg_pricing01', false)], [{ kind: 'page', from: '/event/pricing/', status: 'unmapped' }]);
    expect([migrationParity(again)!.unverified, migrationParity(again)!.rows.length]).toEqual([1, 1]);
  });

  it('finds an address served as it was, sent on, or lost, and counts each', () => {
    const s = imported(
      run(
        site(),
        { type: 'redirect.add', from: '/old-prices/', pageId: 'pg_pricing01' },
        { type: 'redirect.add', from: '/sale/', pageId: 'pg_pricing01', temporary: true }
      ),
      '/',
      '/pricing/',
      '/old-prices/',
      '/sale/',
      '/gone/'
    );
    const parity = migrationParity(s)!;
    expect(parity.counts).toEqual({ matched: 2, redirected: 2, unmapped: 1 });
    expect(parity.imports).toBe(1);
    expect(rowOf(s, '/pricing/')).toEqual({ outcome: 'matched', to: '/pricing/', title: 'Pricing' });
    expect(rowOf(s, '/old-prices/')).toEqual({ outcome: 'redirected', to: '/pricing/', title: 'Pricing', status: 301 });
    expect(rowOf(s, '/sale/')).toEqual({ outcome: 'redirected', to: '/pricing/', title: 'Pricing', status: 302 });
    expect(rowOf(s, '/gone/')).toEqual({ outcome: 'unmapped', reason: 'none' });
  });

  it('follows a chain to its end, temporary when any step is, also with drafts left out of the website', () => {
    const s = run(
      site(),
      { type: 'redirect.add', from: '/b/', pageId: 'pg_pricing01', temporary: true },
      { type: 'redirect.add', from: '/a/', to: '/b/' }
    );
    expect(fares(s, '/a/')).toEqual({
      outcome: 'redirected',
      to: '/pricing/',
      title: 'Pricing',
      status: 302,
      via: { first: '/b/', hops: 1 }
    });
    // The first step temporary, the last lasting; and a chain that ends at a draft.
    const first = run(
      site(),
      { type: 'redirect.add', from: '/d/', pageId: 'pg_pricing01' },
      { type: 'redirect.add', from: '/c/', to: '/d/', temporary: true },
      { type: 'redirect.add', from: '/f/', to: '/soon/' },
      { type: 'redirect.add', from: '/e/', to: '/f/' }
    );
    expect(fares(first, '/c/')).toMatchObject({ outcome: 'redirected', status: 302 });
    expect(fares(first, '/d/')).toMatchObject({ outcome: 'redirected', status: 301 });
    expect(fares(first, '/e/')).toMatchObject({ outcome: 'unmapped', reason: 'draft' });
  });

  describe('an address another item now answers (#6100)', () => {
    const forItem = (s: ProjectState, urls: WordpressMigrationUrl[]) =>
      run(s, {
        type: 'wordpressMigration.record',
        batch: { id: `wm_test${++batches + 1000}`, importedAt: '2026-12-01T10:00:00.000Z', items: [], urls }
      } as EditOperation);
    const inscriptions = (s: ProjectState) =>
      forItem(run(s, { type: 'page.create', pageId: 'pg_inscript1', title: 'Inscriptions', route: '/inscriptions/' }), [
        {
          kind: 'page',
          from: '/inscriptions/',
          status: 'matched',
          target: { kind: 'page', pageId: 'pg_inscript1' },
          to: '/inscriptions/',
          title: 'Inscriptions'
        }
      ]);

    it('stays clean for the item itself, renamed with its redirect or retitled', () => {
      const s = inscriptions(site());
      expect(rowOf(s, '/inscriptions/')).toEqual({ outcome: 'matched', to: '/inscriptions/', title: 'Inscriptions' });
      const retitled = run(s, { type: 'page.update', pageId: 'pg_inscript1', title: 'Places' });
      expect(rowOf(retitled, '/inscriptions/')).toEqual({ outcome: 'matched', to: '/inscriptions/', title: 'Places' });
      const moved = run(
        s,
        { type: 'page.update', pageId: 'pg_inscript1', route: '/places/' },
        { type: 'redirect.add', from: '/inscriptions/', pageId: 'pg_inscript1' }
      );
      expect(rowOf(moved, '/inscriptions/')).toEqual({ outcome: 'redirected', to: '/places/', title: 'Inscriptions', status: 301 });
      expect(migrationParity(moved)!.replaced).toBe(0);
    });

    it('names the item imported and where it is when another page takes its address, still counted as working', () => {
      const moved = run(
        inscriptions(site()),
        { type: 'page.update', pageId: 'pg_inscript1', route: '/places/' },
        { type: 'redirect.add', from: '/inscriptions/', pageId: 'pg_inscript1' }
      );
      const taken = run(moved, { type: 'page.update', pageId: 'pg_pricing01', route: '/inscriptions/' });
      expect(rowOf(taken, '/inscriptions/')).toEqual({
        outcome: 'matched',
        to: '/inscriptions/',
        title: 'Pricing',
        expected: { item: 'page', title: 'Inscriptions', at: '/places/' }
      });
      const parity = migrationParity(taken)!;
      expect([parity.counts.matched, parity.counts.unmapped, parity.replaced]).toEqual([1, 0, 1]);
      // Deleted, it is named by the title the import recorded, which outlasts it; a record without one names its kind.
      const gone = run(taken, { type: 'page.remove', pageId: 'pg_inscript1' });
      expect(rowOf(gone, '/inscriptions/')).toEqual({
        outcome: 'matched',
        to: '/inscriptions/',
        title: 'Pricing',
        expected: { item: 'page', gone: true, title: 'Inscriptions' }
      });
      const untitled = forItem(run(site(), { type: 'page.update', pageId: 'pg_pricing01', route: '/old-about/' }), [
        { kind: 'page', from: '/old-about/', status: 'matched', target: { kind: 'page', pageId: 'pg_removed01' }, to: '/old-about/' }
      ]);
      expect(rowOf(untitled, '/old-about/')?.expected).toEqual({ item: 'page', gone: true });
      // A record whose title is only spaces names none.
      const blank = forItem(run(site(), { type: 'page.update', pageId: 'pg_pricing01', route: '/old-blank/' }), [
        {
          kind: 'page',
          from: '/old-blank/',
          status: 'matched',
          target: { kind: 'page', pageId: 'pg_removed02' },
          to: '/old-blank/',
          title: '   '
        }
      ]);
      expect(rowOf(blank, '/old-blank/')?.expected).toEqual({ item: 'page', gone: true });
    });

    it('flags a query sent to the home page in place of the draft post it named, and publishes nothing', () => {
      const base = run(
        site(),
        { type: 'collection.create', collectionId: 'posts' },
        { type: 'entry.create', collectionId: 'posts', entryId: 'en_draft13', title: 'Thirteen', draft: true },
        { type: 'redirect.add', from: '/newsletter/', to: '/' }
      );
      const s = forItem(base, [
        {
          kind: 'post',
          from: '/newsletter/?p=13',
          status: 'redirect',
          target: { kind: 'entry', collectionId: 'posts', entryId: 'en_draft13' }
        },
        { kind: 'page', from: '/newsletter/?page_id=10', status: 'redirect', target: { kind: 'page', pageId: 'pg_draft0001' } },
        { kind: 'page', from: '/newsletter/', status: 'redirect', target: { kind: 'page', pageId: base.site.homePageId } }
      ]);
      const { collection, entry } = { collection: s.collections.posts, entry: s.collections.posts.entries.en_draft13 };
      expect(rowOf(s, '/newsletter/?p=13')).toMatchObject({
        outcome: 'redirected',
        status: 301,
        expected: { item: 'post', title: 'Thirteen', at: entryRoute(collection, entry), draft: true }
      });
      expect(rowOf(s, '/newsletter/?page_id=10')).toMatchObject({
        outcome: 'redirected',
        expected: { item: 'page', title: 'Soon', at: '/soon/', draft: true }
      });
      // The home page itself, imported for the old front page, is what it was imported for.
      expect(rowOf(s, '/newsletter/')).not.toHaveProperty('expected');
      expect(migrationParity(s)!.replaced).toBe(2);
      expect([s.collections.posts.entries.en_draft13.draft, s.pages.pg_draft0001.draft]).toEqual([true, true]);
    });

    it('calls a post whose time is ahead scheduled, not a draft, when a redirect sends its address elsewhere', () => {
      const at = Date.parse('2030-01-01T09:00:00.000Z');
      const s = forItem(
        run(
          site(),
          { type: 'collection.create', collectionId: 'posts' },
          {
            type: 'entry.create',
            collectionId: 'posts',
            entryId: 'en_kiln',
            title: 'New kiln',
            draft: false,
            publishAt: new Date(at).toISOString()
          },
          { type: 'redirect.add', from: '/kiln/', pageId: 'pg_pricing01' }
        ),
        [{ kind: 'post', from: '/kiln/', status: 'redirect', target: { kind: 'entry', collectionId: 'posts', entryId: 'en_kiln' } }]
      );
      expect(atScheduleMoment(at - 1000, () => rowOf(s, '/kiln/')?.expected)).toEqual({
        item: 'post',
        title: 'New kiln',
        at: entryRoute(s.collections.posts, s.collections.posts.entries.en_kiln),
        scheduled: true
      });
      expect(atScheduleMoment(at + 1000, () => rowOf(s, '/kiln/')?.expected)).toEqual({
        item: 'post',
        title: 'New kiln',
        at: entryRoute(s.collections.posts, s.collections.posts.entries.en_kiln)
      });
    });
  });

  it('counts a draft unmapped until it is published, and an address a redirect keeps there as sent on', () => {
    const s = imported(run(site(), { type: 'redirect.add', from: '/later/', to: '/soon/' }), '/soon/', '/later/');
    expect(rowOf(s, '/soon/')).toEqual({ outcome: 'unmapped', reason: 'draft', to: '/soon/', title: 'Soon' });
    expect(rowOf(s, '/later/')).toEqual({ outcome: 'unmapped', reason: 'draft', to: '/soon/', title: 'Soon' });
    const published = run(s, { type: 'page.update', pageId: 'pg_draft0001', draft: false });
    expect(rowOf(published, '/soon/')).toMatchObject({ outcome: 'matched' });
    expect(rowOf(published, '/later/')).toMatchObject({ outcome: 'redirected', status: 301 });
    expect(migrationParity(published)!.counts).toEqual({ matched: 1, redirected: 1, unmapped: 0 });
  });

  it('counts a scheduled entry unmapped until its time', () => {
    const at = Date.parse('2030-01-01T09:00:00.000Z');
    const s = run(
      site(),
      { type: 'collection.create', collectionId: 'posts' },
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'en_kiln',
        title: 'New kiln',
        draft: false,
        publishAt: new Date(at).toISOString()
      }
    );
    const { collection, entry } = siteEntries(s)[0];
    const from = entryRoute(collection, entry)!;
    const found = imported(s, from);
    expect(atScheduleMoment(at - 1000, () => rowOf(found, from))).toMatchObject({ outcome: 'unmapped', reason: 'scheduled' });
    expect(atScheduleMoment(at + 1000, () => rowOf(found, from))).toMatchObject({ outcome: 'matched', title: entry.title });
  });

  it('reads an address within the folder the website is published in now', () => {
    const s = run(
      site(),
      { type: 'site.update', baseUrl: 'https://riverside.example.com/blog' },
      { type: 'redirect.add', from: '/old/', pageId: 'pg_pricing01' }
    );
    expect(fares(s, '/blog/pricing/')).toMatchObject({ outcome: 'matched', to: '/blog/pricing/' });
    expect(fares(s, '/blog/old/')).toMatchObject({ outcome: 'redirected', to: '/blog/pricing/', status: 301 });
    const chained = run(s, { type: 'redirect.add', from: '/older/', to: '/old/' });
    expect(fares(chained, '/blog/older/')).toMatchObject({ to: '/blog/pricing/', via: { first: '/blog/old/', hops: 1 }, status: 301 });
    const longer = run(chained, { type: 'redirect.add', from: '/oldest/', to: '/older/' });
    expect(fares(longer, '/blog/oldest/')).toMatchObject({ via: { first: '/blog/older/', hops: 2 } });
    expect(fares(s, '/blog/')).toMatchObject({ outcome: 'matched', to: '/blog/' });
    expect(fares(s, '/blog')).toMatchObject({ outcome: 'matched', to: '/blog/' });
    expect(fares(s, '/pricing/')).toEqual({ outcome: 'unmapped', reason: 'outside' });
    expect(fares(s, '/blogs/pricing/')).toEqual({ outcome: 'unmapped', reason: 'outside' });
    // The same import, the website moved to its host's root since.
    const root = run(imported(s, '/pricing/', '/blog/pricing/'), { type: 'site.update', baseUrl: 'https://riverside.example.com' });
    expect(rowOf(root, '/pricing/')).toMatchObject({ outcome: 'matched' });
    expect(rowOf(root, '/blog/pricing/')).toEqual({ outcome: 'unmapped', reason: 'none' });
  });

  it('never takes what a query names for the page at its path', () => {
    expect(fares(site(), '/?p=42')).toEqual({ outcome: 'unmapped', reason: 'query' });
    expect(fares(site(), '/pricing/?feed=rss2')).toEqual({ outcome: 'unmapped', reason: 'query' });
    // A redirect at the path answers it whatever the query, which goes along.
    const s = run(site(), { type: 'redirect.add', from: '/index.php', pageId: 'pg_pricing01' });
    expect(fares(s, '/index.php?p=42')).toMatchObject({ outcome: 'redirected', to: '/pricing/?p=42' });
  });

  it('finds a file’s address an import recorded with a final slash', () => {
    const s = run(site(), { type: 'redirect.add', from: '/offer.html', pageId: 'pg_pricing01' });
    expect(fares(s, '/offer.html/')).toMatchObject({ outcome: 'redirected', to: '/pricing/', status: 301 });
  });

  it('reads the project, never what the import noted', () => {
    const s = run(site(), {
      type: 'wordpressMigration.record',
      batch: {
        id: 'wm_noted001',
        importedAt: '2026-12-01T10:00:00.000Z',
        items: [],
        urls: [
          { kind: 'page', from: '/moved-since/', status: 'matched', to: '/moved-since/' },
          { kind: 'post', from: '/dropped/', status: 'redirect', to: '/pricing/' }
        ]
      }
    } as EditOperation);
    expect(migrationParity(s)!.counts).toEqual({ matched: 0, redirected: 0, unmapped: 2 });
  });

  it('reads a site in Coming soon as it will be once public', () => {
    const s = imported(run(site(), { type: 'site.update', visibility: 'coming-soon' }), '/pricing/');
    expect(rowOf(s, '/pricing/')).toMatchObject({ outcome: 'matched' });
    const kept = run(
      site(),
      { type: 'site.update', visibility: 'coming-soon', baseUrl: 'https://riverside.example.com' },
      { type: 'redirect.add', from: '/old/', pageId: 'pg_pricing01' }
    );
    expect(fares(kept, '/old/')).toMatchObject({ outcome: 'redirected' });
    expect(fares(kept, '/sitemap.xml')).toMatchObject({ outcome: 'matched' });
  });

  it('says why a redirect arrives nowhere, and takes another site’s address as a place', () => {
    const s = run(
      site(),
      { type: 'redirect.add', from: '/lost/', to: '/nowhere/' },
      { type: 'redirect.add', from: '/shop/', to: 'https://shop.example.com/cart' },
      { type: 'redirect.add', from: '/feed/', to: '/rss.xml' }
    );
    const looped: ProjectState = {
      ...s,
      site: {
        ...s.site,
        redirects: [...(s.site.redirects ?? []), { from: '/x/', custom: true, to: '/y/' }, { from: '/y/', custom: true, to: '/x/' }]
      }
    };
    expect(fares(looped, '/lost/')).toEqual({ outcome: 'unmapped', reason: 'missing', to: '/nowhere/' });
    // Spelled as the redirect is, it would be lost all the same.
    expect(fares(looped, '/Lost/')).toEqual({ outcome: 'unmapped', reason: 'missing', to: '/nowhere/' });
    expect(fares(looped, '/x/')).toEqual({ outcome: 'unmapped', reason: 'loop' });
    expect(fares(looped, '/feed/')).toEqual({ outcome: 'unmapped', reason: 'feed-url', to: '/rss.xml' });
    expect(fares(looped, '/Feed/')).toEqual({ outcome: 'unmapped', reason: 'case', to: '/feed/' });
    expect(fares(looped, '/shop/')).toMatchObject({ outcome: 'redirected', to: 'https://shop.example.com/cart', status: 301 });
  });

  it('names the gap that keeps the feed away from a redirect to it (#6098)', () => {
    const feed = run(
      site(),
      { type: 'redirect.add', from: '/feed/', to: '/rss.xml' },
      { type: 'collection.create', collectionId: 'posts' }
    );
    const posted = run(feed, { type: 'entry.create', collectionId: 'posts', entryId: 'en_levain', title: 'Levain', draft: false });
    // A published post is there already: only the address is missing.
    expect(fares(posted, '/feed/')).toEqual({ outcome: 'unmapped', reason: 'feed-url', to: '/rss.xml' });
    const addressed = { type: 'site.update', baseUrl: 'https://riverside.example.com' } as const;
    expect(fares(run(posted, addressed), '/feed/')).toMatchObject({ outcome: 'redirected', to: '/rss.xml', status: 301 });
    // An address and no post the feed lists, though a collection it leaves out has a published one.
    const unlisted = run(
      feed,
      addressed,
      { type: 'collection.create', collectionId: 'notes' },
      { type: 'collection.update', collectionId: 'notes', rss: false },
      { type: 'entry.create', collectionId: 'notes', entryId: 'en_note', title: 'Note', draft: false }
    );
    expect(fares(unlisted, '/feed/')).toEqual({ outcome: 'unmapped', reason: 'feed-entries', to: '/rss.xml' });
    // A folder alone is no address the feed can name its posts by.
    expect(fares(run(posted, { type: 'site.update', baseUrl: '/handbook' }), '/handbook/feed/')).toMatchObject({ reason: 'feed-url' });
    // An archive that only a draft is filed under still waits for a post, not for the feed's address.
    const filed = run(
      feed,
      { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'categories', label: 'Internal' },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_secret', title: 'Secret', draft: true },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_secret', terms: { categories: ['internal'] } },
      { type: 'redirect.add', from: '/category/internal/', to: '/blog/category/internal/', archiveOf: 'posts' }
    );
    expect(fares(filed, '/category/internal/')).toMatchObject({ reason: 'pending' });
    // Neither a chain on the way nor the query a redirect names hides that it leads to the feed.
    const asked = run(
      site(),
      { type: 'redirect.add', from: '/comments/', to: '/rss.xml?from=old' },
      { type: 'redirect.add', from: '/older/', to: '/comments/' }
    );
    expect(fares(asked, '/older/')).toEqual({ outcome: 'unmapped', reason: 'feed-url', to: '/rss.xml?from=old' });
  });

  it('reads escapes as the website does, and takes one that differs in capitals for another address', () => {
    const s = run(site(), { type: 'page.create', pageId: 'pg_japan0001', title: 'News', route: '/お知らせ/' });
    const matched = fares(s, `${encodeURI('/お知らせ').toLowerCase()}/`);
    expect(matched).toEqual({ outcome: 'matched', to: '/お知らせ/', title: 'News' });
    expect(fares(s, `${encodeURI('/何もない')}/`)).toEqual({ outcome: 'unmapped', reason: 'none' });
    expect(fares(s, '/pricing')).toEqual({ outcome: 'matched', to: '/pricing/', title: 'Pricing' });
    expect(fares(s, '/Pricing/')).toEqual({ outcome: 'unmapped', reason: 'case', to: '/pricing/' });
    // Publishing the draft would not answer it either.
    expect(fares(s, '/Soon/')).toEqual({ outcome: 'unmapped', reason: 'case', to: '/soon/' });
    const kept = run(site(), { type: 'redirect.add', from: '/old-prices/', pageId: 'pg_pricing01' });
    expect(fares(kept, '/Old-Prices/')).toEqual({ outcome: 'unmapped', reason: 'case', to: '/old-prices/' });
  });

  it('lists an address several imports found once, as the latest has it', () => {
    const once = run(site(), {
      type: 'wordpressMigration.record',
      batch: {
        id: 'wm_first001',
        importedAt: '2026-12-01T10:00:00.000Z',
        items: [],
        // One import found an address twice: as the post there, and as an archive.
        urls: [post('/pricing/'), { kind: 'category', from: '/pricing/', status: 'unmapped' }, post('/gone/')]
      }
    } as EditOperation);
    const twice = run(once, {
      type: 'wordpressMigration.record',
      batch: {
        id: 'wm_second01',
        importedAt: '2026-12-02T10:00:00.000Z',
        items: [],
        urls: [{ kind: 'page', from: '/gone/', status: 'unmapped' }, post('/new/')]
      }
    } as EditOperation);
    const parity = migrationParity(twice)!;
    expect(parity.imports).toBe(2);
    expect(parity.rows.map((r) => [r.from, r.kind])).toEqual([
      ['/pricing/', 'post'],
      ['/gone/', 'page'],
      ['/new/', 'post']
    ]);
  });

  it('shows none for a project with no WordPress import, nor once dismissed, which changes nothing else', () => {
    expect(migrationParity(site())).toBeNull();
    expect(hasMigrationScorecard(site())).toBe(false);
    const s = imported(run(site(), { type: 'redirect.add', from: '/old/', pageId: 'pg_pricing01' }), '/old/');
    const dismissed = run(s, { type: 'wordpressMigration.manage', action: 'dismiss' });
    expect(migrationParity(dismissed)).toBeNull();
    const { wordpressMigration: _was, ...before } = s;
    const { wordpressMigration: _now, ...after } = dismissed;
    expect(after).toEqual(before);
    expect(migrationParity(run(dismissed, { type: 'wordpressMigration.manage', action: 'restore' }))).toEqual(migrationParity(s));
    expect(migrationParity(imported(dismissed, '/pricing/'))!.imports).toBe(2);
  });

  it('indexes the website once for a whole migration', () => {
    const froms = Array.from({ length: 20000 }, (_, i) => `/2019/05/post-${i}/`);
    const s = imported(site(), ...froms);
    let reads = 0;
    const pages = new Proxy(s.pages, { ownKeys: (t) => (reads++, Reflect.ownKeys(t)) });
    expect(migrationParity({ ...s, pages })!.counts.unmapped).toBe(20000);
    expect(reads).toBeLessThan(100);
  });
});
