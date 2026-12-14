/**
 * The SEO view's overview (#707): one row per page and collection entry, drafts included, with its effective title and
 * description, how each measures up, whether it repeats another document's, its sharing image and whether it is
 * hidden from search engines. Where the audit speaks (published documents search engines may list), the two agree.
 */
import { describe, expect, it } from 'vitest';
import type { SeoSubject } from '@shared/seo';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { runSeoAudit } from '@pipeline/seo-audit';
import { SEO_DESCRIPTION_RANGE, SEO_TITLE_RANGE } from '@pipeline/seo-rules';
import {
  allClear,
  lengthFinding,
  withShownLengths,
  seoOverview,
  seoOverviewProblems,
  seoTextStatus,
  type SeoOverviewRow
} from '../../src/renderer/src/lib/seo-overview';
import { lengthMeter, previewDocument, withTypedSeo } from '../../src/renderer/src/lib/seo-preview';
import { copy, run, auditSite, POST_BODY } from './fixtures/seo-site';
import { cpuTime } from './cpu-time';

const x = (n: number) => 'x'.repeat(n);
const row = (rows: SeoOverviewRow[], key: string) => rows.find((r) => r.key === key)!;
const HOME = (s: ProjectState) => `page:${s.site.homePageId}`;
const SERVICES = 'page:pg_services';
const SPRING = 'entry:posts:en_spring';
/** The posts collection's index at /blog/, which the website publishes as a page of its own (#1802). */
const BLOG = 'archive:posts';

/** The text findings the audit makes, as `{key} {code}`, and the ones the overview's listed rows make. */
const TEXT_CODES = /^SEO_(TITLE|DESCRIPTION)_(MISSING|DUPLICATE|INHERITED|LENGTH)$/;
function auditText(s: ProjectState): string[] {
  return runSeoAudit(s)
    .filter((f) => TEXT_CODES.test(f.code))
    .map((f) => {
      const key =
        f.owner!.kind === 'page'
          ? `page:${f.owner!.id}`
          : f.owner!.kind === 'collection'
            ? `archive:${f.owner!.id}${f.term ? `:${f.term.taxonomy}:${f.term.id}` : ''}`
            : `entry:posts:${f.owner!.id}`;
      return `${key} ${f.code}`;
    })
    .sort();
}
/**
 * The overview's text findings on pages and entries, whether an archive repeats another's title (#5949), and whether a
 * collection's index repeats another's description (#4212): the audit judges no other archive words.
 */
function overviewText(s: ProjectState): string[] {
  const code = {
    'title-missing': 'SEO_TITLE_MISSING',
    'title-duplicate': 'SEO_TITLE_DUPLICATE',
    'title-length': 'SEO_TITLE_LENGTH',
    'description-missing': 'SEO_DESCRIPTION_MISSING',
    'description-duplicate': 'SEO_DESCRIPTION_DUPLICATE',
    'description-inherited': 'SEO_DESCRIPTION_INHERITED',
    'description-length': 'SEO_DESCRIPTION_LENGTH'
  } as Record<string, string>;
  const archiveCode = new Set(['description-duplicate', 'description-inherited']);
  const judged = (r: SeoOverviewRow, p: string) =>
    r.subject.kind !== 'archive' || p === 'title-duplicate' || (!r.subject.term && archiveCode.has(p));
  return seoOverview(s)
    .filter((r) => r.listed)
    .flatMap((r) => r.problems.filter((p) => code[p] && judged(r, p)).map((p) => `${r.key} ${code[p]}`))
    .sort();
}

describe('seoOverview', () => {
  it('gives a well set-up site a row per document, each in order and with nothing to fix', () => {
    const { state } = auditSite();
    const rows = seoOverview(state);
    expect(rows.map((r) => r.key)).toEqual([HOME(state), SERVICES, BLOG, SPRING]);
    expect(rows.every((r) => r.level === 'ok' && r.problems.length === 0 && r.listed)).toBe(true);
    expect(row(rows, HOME(state))).toMatchObject({
      name: 'Home',
      address: '/',
      home: true,
      draft: false,
      noindex: false,
      collection: '',
      image: 'site'
    });
    expect(row(rows, HOME(state)).title).toEqual({
      text: 'Riverside Studio · Pottery classes and handmade work',
      chars: 52,
      status: 'good',
      fallback: false,
      duplicates: 0,
      peers: []
    });
    // An entry's title is branded with the site's name, and its description is its excerpt.
    expect(row(rows, SPRING)).toMatchObject({
      name: 'Spring pottery classes',
      collection: 'Posts',
      address: '/blog/spring-pottery-classes/'
    });
    expect(row(rows, SPRING).title).toMatchObject({ text: 'Spring pottery classes · Riverside Studio', fallback: true, status: 'good' });
    expect(row(rows, SPRING).description).toMatchObject({
      text: 'Spring wheel classes open for bookings: six weeks of throwing, trimming and glazing.',
      fallback: true
    });
    expect(seoOverviewProblems(rows)).toEqual([]);
  });

  it('warns of a title an archive shares with a post or another archive, as the audit does (#5949)', () => {
    const { state } = auditSite();
    const filed = run(
      state,
      { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'Spring', termId: 'spring' },
      { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'categories', label: 'Spring', termId: 'spring' },
      {
        type: 'entry.update',
        collectionId: 'posts',
        entryId: 'en_spring',
        terms: { tags: ['spring'], categories: ['spring'] }
      } as EditOperation
    );
    const TAG = 'archive:posts:tags:spring';
    const CATEGORY = 'archive:posts:categories:spring';
    // The default titles tell them apart, and say they are the site's wording.
    expect(row(seoOverview(filed), TAG).title).toMatchObject({
      text: 'Posts tagged Spring · Riverside Studio',
      fallback: true,
      from: 'name',
      duplicates: 0
    });
    expect(auditText(filed).filter((t) => t.endsWith('TITLE_DUPLICATE'))).toEqual([]);
    const own = (taxonomyId: string, seoTitle: string): EditOperation => ({
      type: 'collection.update',
      collectionId: 'posts',
      termSearch: { taxonomyId, termId: 'spring', seoTitle }
    });
    const words = 'spring pottery  CLASSES · Riverside Studio';
    const shared = run(filed, own('tags', words), own('categories', words));
    const rows = seoOverview(shared);
    expect(row(rows, TAG)).toMatchObject({ level: 'warning' });
    expect(row(rows, TAG).problems).toContain('title-duplicate');
    expect(row(rows, TAG).title).toMatchObject({ fallback: false, duplicates: 2 });
    expect(row(rows, CATEGORY).title).toMatchObject({ fallback: false, duplicates: 2 });
    expect(row(rows, SPRING).title.peers).toEqual(['Spring (category in Posts)', 'Spring (tag in Posts)']);
    expect(row(rows, TAG).title.peers).toEqual(['Spring (category in Posts)', 'Spring pottery classes']);
    expect(auditText(shared)).toEqual(overviewText(shared));
    expect(auditText(shared).filter((t) => t.endsWith('TITLE_DUPLICATE'))).toHaveLength(3);
    // One told apart leaves the pair; an archive search engines can't list is no one's repeat.
    const fixed = run(shared, own('tags', 'Every spring class we have run'));
    expect(auditText(fixed).filter((t) => t.endsWith('TITLE_DUPLICATE'))).toHaveLength(2);
    const hidden = run(fixed, {
      type: 'collection.update',
      collectionId: 'posts',
      termSearch: { taxonomyId: 'categories', termId: 'spring', noindex: true }
    });
    expect(auditText(hidden).filter((t) => t.endsWith('TITLE_DUPLICATE'))).toEqual([]);
    expect(row(seoOverview(hidden), SPRING).title.duplicates).toBe(0);
    // Its own row says what it would repeat once listed, as a draft's does.
    expect(row(seoOverview(hidden), CATEGORY)).toMatchObject({
      listed: false,
      title: { text: 'spring pottery CLASSES · Riverside Studio', duplicates: 1 }
    });
  });

  it('lists each published index and archive, with what the audit finds about a collection’s index as its warning (#1802)', () => {
    const { state } = auditSite();
    // The well set-up site's index at /blog/ is linked from the header, with words of fair length and the site's image.
    const blog = row(seoOverview(state), BLOG);
    expect(blog).toMatchObject({
      name: 'Posts',
      address: '/blog/',
      collection: 'Posts',
      listed: true,
      noindex: false,
      image: 'site',
      level: 'ok',
      problems: []
    });
    expect(blog.title).toMatchObject({ text: 'Posts · Riverside Studio', fallback: true, from: 'name', duplicates: 0 });
    expect(blog.description).toMatchObject({ fallback: true, from: 'site' });
    // An empty collection's index is published, and the audit warns of it: the overview counts it among those to fix.
    // Given words of its own, it doesn't show the site's description, as the posts index does (#4212).
    const empty = run(state, {
      type: 'collection.create',
      collectionId: 'events',
      name: 'Events',
      route: '/events/',
      description: 'Open days, firing nights and markets at the studio by the river.'
    });
    const audit = runSeoAudit(empty).filter((f) => f.owner?.kind === 'collection' && f.owner.id === 'events');
    expect(audit.map((f) => f.code)).toEqual(['SEO_ARCHIVE_EMPTY']);
    const rows = seoOverview(empty);
    expect(row(rows, 'archive:events')).toMatchObject({
      name: 'Events',
      address: '/events/',
      level: 'warning',
      problems: ['archive-empty']
    });
    expect(rows.filter((r) => r.level === 'warning').map((r) => r.key)).toEqual(['archive:events']);
    // Given an entry nothing links to, it is unlinked instead; linked from a page, it is fine.
    const unlinked = run(empty, {
      type: 'entry.create',
      collectionId: 'events',
      entryId: 'en_fair',
      title: 'Summer fair',
      publishedAt: '2026-06-01',
      draft: false
    });
    expect(row(seoOverview(unlinked), 'archive:events').problems).toEqual(['archive-unlinked']);
    // The finding is the index's alone: a category archive of the same collection carries none of it.
    const filed = run(
      unlinked,
      {
        type: 'collection.update',
        collectionId: 'events',
        taxonomies: { categories: { label: 'Categories', terms: { markets: { label: 'Markets' } } } }
      },
      { type: 'entry.update', collectionId: 'events', entryId: 'en_fair', terms: { categories: ['markets'] } }
    );
    const filedRows = seoOverview(filed);
    expect(row(filedRows, 'archive:events').problems).toEqual(['archive-unlinked']);
    expect(row(filedRows, 'archive:events:categories:markets').problems).not.toContain('archive-unlinked');
    const described = run(unlinked, {
      type: 'collection.update',
      collectionId: 'events',
      description: 'Markets, open days and firing nights at the studio, with dates and how to book.'
    });
    expect(row(seoOverview(described), 'archive:events').description).toMatchObject({
      fallback: false,
      text: 'Markets, open days and firing nights at the studio, with dates and how to book.'
    });
    // A category's archive is listed too, its words judged as a note at most: the audit judges no archive's words.
    const categorised = run(
      state,
      {
        type: 'collection.update',
        collectionId: 'posts',
        taxonomies: { categories: { label: 'Categories', terms: { classes: { label: 'Classes' } } } }
      },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', terms: { categories: ['classes'] } }
    );
    const classes = row(seoOverview(categorised), 'archive:posts:categories:classes');
    expect(classes).toMatchObject({ name: 'Classes', address: '/blog/category/classes/', listed: true, image: 'site' });
    expect(classes.description).toMatchObject({ fallback: true, from: 'written', duplicates: 0 });
    // Its written description is 49 characters: one length note, never a warning.
    expect(classes.description.chars).toBe(49);
    expect(classes.problems).toEqual(['description-length']);
    expect(classes.level).toBe('note');
  });

  it('warns of a page’s or post’s canonical URL that the audit warns of, as Project health does (#4109)', () => {
    const { state } = auditSite();
    const canonical = (s: ProjectState, url: string) => {
      const c = copy(s);
      c.pages.pg_services.seo = { ...c.pages.pg_services.seo, canonical: url };
      return c;
    };
    const site = state.site.baseUrl!.replace(/\/$/, '');
    const missing = canonical(state, `${site}/nowhere/`);
    expect(
      runSeoAudit(missing)
        .filter((f) => f.owner?.kind === 'page' && f.owner.id === 'pg_services')
        .map((f) => f.code)
    ).toEqual(['SEO_CANONICAL_TARGET_MISSING']);
    const services = row(seoOverview(missing), SERVICES);
    expect(services).toMatchObject({ level: 'warning', problems: ['canonical'] });
    // The finding as Project health lists it, with the way to the field that fixes it.
    expect(services.findings).toEqual([
      expect.objectContaining({
        code: 'SEO_CANONICAL_TARGET_MISSING',
        severity: 'warning',
        message: `“Services” names ${site}/nowhere/ as its canonical URL: an address where the website has no page.`,
        destination: { kind: 'pageSeo', pageId: 'pg_services', field: 'canonical' }
      })
    ]);
    expect(seoOverviewProblems(seoOverview(missing)).map((r) => r.key)).toEqual([SERVICES]);
    // Each kind of canonical finding is the same warning.
    for (const [url, code] of [
      ['not a url', 'SEO_CANONICAL_INVALID'],
      ['http://magazine.co.za/classes/', 'SEO_CANONICAL_INSECURE'],
      [`${site}/`, null]
    ] as const) {
      const r = row(seoOverview(canonical(state, url)), SERVICES);
      expect(
        r.findings.map((f) => f.code),
        url
      ).toEqual(code ? [code] : []);
      expect(r.level, url).toBe(code ? 'warning' : 'ok');
    }
    // One naming a draft, or a page that asks search engines not to list it.
    const target = run(state, { type: 'page.create', pageId: 'pg_kilns', title: 'Kiln hire', route: '/kilns/' });
    for (const [patch, code] of [
      [{ draft: true }, 'SEO_CANONICAL_TARGET_DRAFT'],
      [{ noindex: true }, 'SEO_CANONICAL_TARGET_NOINDEX']
    ] as const) {
      const r = row(seoOverview(canonical(run(target, { type: 'page.update', pageId: 'pg_kilns', ...patch }), `${site}/kilns/`)), SERVICES);
      expect(r.findings.map((f) => f.code)).toEqual([code]);
      expect(r).toMatchObject({ level: 'warning', problems: ['canonical'] });
    }
    // A draft's canonical URL is never judged: it is not on the website.
    const drafted = run(state, { type: 'page.update', pageId: 'pg_services', draft: true });
    expect(row(seoOverview(canonical(drafted, `${site}/nowhere/`)), SERVICES)).toMatchObject({ level: 'excluded', findings: [] });
    // A post's is its own.
    const post = copy(state);
    post.collections.posts.entries.en_spring.seo = { canonical: `${site}/nowhere/` };
    const rows = seoOverview(post);
    expect(row(rows, SPRING)).toMatchObject({ level: 'warning', problems: ['canonical'] });
    expect(row(rows, SPRING).findings.map((f) => f.destination)).toEqual([
      { kind: 'entry', collectionId: 'posts', entryId: 'en_spring', field: 'canonical' }
    ]);
    expect(row(rows, SERVICES).problems).toEqual([]);
    // Another website's address is the author's to name: nothing to fix.
    expect(row(seoOverview(canonical(state, 'https://magazine.co.za/classes/')), SERVICES)).toMatchObject({ level: 'ok', problems: [] });
  });

  it('warns of whatever else the audit warns of about one page or post, listed or not (#4109)', () => {
    const { state } = auditSite();
    // A post with a link to a placeholder address: Project health warns of it, and so does the overview.
    const linked = run(state, {
      type: 'entry.update',
      collectionId: 'posts',
      entryId: 'en_spring',
      body: [...POST_BODY, { type: 'p', spans: [{ text: 'Book the kilns', link: { type: 'url', target: 'https://example.com/kilns/' } }] }]
    });
    const audit = runSeoAudit(linked).filter((f) => f.owner?.kind === 'entry' && f.owner.id === 'en_spring');
    expect(audit.map((f) => f.code)).toEqual(['SEO_LINK_PLACEHOLDER']);
    expect(row(seoOverview(linked), SPRING)).toMatchObject({ level: 'warning', problems: ['readiness'], findings: audit });
    // Hidden from search engines, it is still a warning: visitors still follow the link.
    const hidden = copy(linked);
    hidden.collections.posts.entries.en_spring.seo = { ...hidden.collections.posts.entries.en_spring.seo, noindex: true };
    expect(runSeoAudit(hidden).some((f) => f.code === 'SEO_LINK_PLACEHOLDER')).toBe(true);
    const r = row(seoOverview(hidden), SPRING);
    expect(r).toMatchObject({ listed: false, noindex: true, level: 'warning', problems: ['readiness'] });
    expect(seoOverviewProblems(seoOverview(hidden)).map((o) => o.key)).toEqual([SPRING]);
    // A page nothing links to, as the audit finds it.
    const unlinked = run(state, { type: 'page.create', pageId: 'pg_kilns', title: 'Kiln hire', route: '/kilns/' });
    const kilns = row(seoOverview(unlinked), 'page:pg_kilns');
    expect(kilns.findings.map((f) => f.code)).toContain('SEO_PAGE_UNLINKED');
    expect(kilns.problems).toContain('readiness');
    // What the overview works out itself is never said twice: a page with no description is that, not a readiness finding.
    expect(kilns.findings.map((f) => f.code).filter((c) => /^SEO_(TITLE|DESCRIPTION|SOCIAL_IMAGE|HOME)_/.test(c))).toEqual([]);
    // Every warning on it is carried, a note never: two placeholder links and a link that says only “Read more”.
    const links = run(state, {
      type: 'entry.update',
      collectionId: 'posts',
      entryId: 'en_spring',
      body: [
        ...POST_BODY,
        { type: 'p', spans: [{ text: 'Book the kilns', link: { type: 'url', target: 'https://example.com/kilns/' } }] },
        { type: 'p', spans: [{ text: 'See the glazes', link: { type: 'url', target: 'https://shop.test/glazes/' } }] },
        { type: 'p', spans: [{ text: 'Read more', link: { type: 'url', target: 'https://magazine.co.za/classes/' } }] }
      ]
    });
    const audited = runSeoAudit(links).filter((f) => f.owner?.kind === 'entry' && f.owner.id === 'en_spring');
    expect(audited.map((f) => [f.code, f.severity])).toEqual(
      expect.arrayContaining([
        ['SEO_LINK_PLACEHOLDER', 'warning'],
        ['SEO_LINK_TEXT_GENERIC', 'info']
      ])
    );
    const spring = row(seoOverview(links), SPRING);
    expect(spring.problems).toEqual(['readiness']);
    expect(spring.findings.map((f) => f.code)).toEqual(['SEO_LINK_PLACEHOLDER', 'SEO_LINK_PLACEHOLDER']);
  });

  it('warns of a post’s sharing image gone from the library as the audit does, listed or not, in any collection (#4109)', () => {
    const { state } = auditSite();
    const made = run(
      state,
      { type: 'collection.create', collectionId: 'news', name: 'News', route: '/news/' },
      {
        type: 'entry.create',
        collectionId: 'news',
        entryId: 'en_kiln',
        title: 'The new kiln is lit',
        publishedAt: '2026-06-01',
        draft: false
      }
    );
    const gone = (s: ProjectState, noindex: boolean) => {
      const c = copy(s);
      c.collections.news.entries.en_kiln.seo = { ...c.collections.news.entries.en_kiln.seo, socialImage: 'img_gone', noindex };
      return c;
    };
    const key = 'entry:news:en_kiln';
    // Listed, it is the overview's own warning, said once.
    const listed = gone(made, false);
    const own = runSeoAudit(listed).filter((f) => f.code === 'SEO_SOCIAL_IMAGE_MISSING' && f.owner?.id === 'en_kiln');
    expect(own).toHaveLength(1);
    expect(own[0].destination).toBeUndefined();
    expect(row(seoOverview(listed), key)).toMatchObject({ image: 'gone', level: 'warning', findings: [] });
    expect(row(seoOverview(listed), key).problems).toContain('image-missing');
    // Hidden from search engines, the audit still warns of it: the overview takes its warning in place of its own note.
    const hidden = gone(made, true);
    expect(runSeoAudit(hidden).filter((f) => f.code === 'SEO_SOCIAL_IMAGE_MISSING' && f.owner?.id === 'en_kiln')).toHaveLength(1);
    const r = row(seoOverview(hidden), key);
    expect(r).toMatchObject({ listed: false, level: 'warning' });
    expect(r.problems).toContain('readiness');
    expect(r.problems).not.toContain('image-missing');
    expect(r.findings.map((f) => f.code)).toEqual(['SEO_SOCIAL_IMAGE_MISSING']);
  });

  it('measures titles and descriptions on the ranges the audit and the length meters use', () => {
    expect(SEO_TITLE_RANGE).toEqual({ min: 15, max: 60 });
    expect([0, 14, 15, 60, 61].map((n) => seoTextStatus(x(n), 'title').status)).toEqual(['missing', 'short', 'good', 'good', 'long']);
    expect(SEO_DESCRIPTION_RANGE).toEqual({ min: 50, max: 160 });
    expect([49, 50, 160, 161].map((n) => seoTextStatus(x(n), 'description').status)).toEqual(['short', 'good', 'good', 'long']);
    // Spaces are collapsed and an accented letter or emoji counts once, as a reader counts it.
    expect(seoTextStatus('  café   🎉 ', 'title')).toEqual({ text: 'café 🎉', chars: 6, status: 'short' });
    expect(seoTextStatus('   ', 'title').status).toBe('missing');
    // A full-width letter takes the room of two, as the audit and the meters judge it (#2214).
    expect([7, 8, 30, 31].map((n) => seoTextStatus('陶'.repeat(n), 'title'))).toEqual(
      [7, 8, 30, 31].map((n, i) => ({
        text: '陶'.repeat(n),
        chars: n,
        status: ['short', 'good', 'good', 'long'][i],
        ...(n === 31 ? { cutOn: ['desktop'] } : {})
      }))
    );
    expect([24, 25, 48, 81].map((n) => seoTextStatus('あ'.repeat(n), 'description'))).toEqual(
      [24, 25, 48, 81].map((n, i) => ({
        text: 'あ'.repeat(n),
        chars: n,
        status: ['short', 'good', 'good', 'long'][i],
        ...(n === 81 ? { cutOn: ['desktop', 'mobile'] } : {})
      }))
    );
  });

  it('says whether a long title or description still fits in results, as its length meter does (#5702)', () => {
    const said = (text: string, field: 'title' | 'description', date?: string) => lengthFinding(seoTextStatus(text, field, date), field);
    expect(said('A little list of brilliant ideas for fitting light into small city living spaces', 'title')).toBe(
      'Its search title is long at 80 characters. It fits in results, but 15 to 60 reads best.'
    );
    // The range is in the text's own characters.
    expect(said('i'.repeat(30) + '陶'.repeat(16), 'title')).toBe(
      'Its search title is long at 46 characters. It fits in results, but 12 to 44 reads best.'
    );
    expect(said('陶'.repeat(31), 'title')).toBe('Its search title is long at 31 characters, and may be cut on computers.');
    expect(said('W'.repeat(61), 'title')).toBe('Its search title is long at 61 characters, and may be cut on computers and phones.');
    expect(said('Classes', 'title')).toBe('Its search title is short at 7 characters.');
    // A dated result's date takes some of its description's room.
    const narrow = 'i'.repeat(200);
    expect(said(narrow, 'description')).toBe('Its description is long at 200 characters. It fits in results, but 50 to 160 reads best.');
    expect(said(narrow, 'description', '2 Mar 2027 — ')).toBe('Its description is long at 200 characters, and may be cut on phones.');

    // Each row agrees with the meter under the document's field, a post's date and a default title included.
    const { state, services } = auditSite();
    const set = run(
      state,
      {
        type: 'page.update',
        pageId: services,
        title: 'Little light fittings list still in little city',
        seoTitle: '',
        description: narrow
      },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', excerpt: narrow }
    );
    const rows = seoOverview(set).filter((r) => r.subject.kind !== 'archive');
    for (const r of rows)
      for (const field of ['title', 'description'] as const)
        if (r[field].status === 'long')
          expect(r[field].cutOn).toEqual(lengthMeter(field, previewDocument(set, r.subject as SeoSubject)!).cutOn);
    expect(rows.find((r) => r.subject.kind === 'page' && r.subject.pageId === services)).toMatchObject({
      title: { status: 'long', cutOn: [], fallback: true },
      description: { status: 'long', cutOn: [] }
    });
    expect(rows.find((r) => r.subject.kind === 'entry' && r.subject.entryId === 'en_spring')!.description).toMatchObject({
      status: 'long',
      cutOn: ['mobile']
    });
  });

  it('measures a length finding on the words its field shows, saved or not (#5702)', () => {
    const { state, services } = auditSite();
    const PAGE: SeoSubject = { kind: 'page', pageId: services };
    const saved = run(state, { type: 'page.update', pageId: services, seoTitle: 'i'.repeat(80) });
    const r = row(seoOverview(saved), SERVICES);
    const finding = (title?: string) =>
      lengthFinding(withShownLengths(r, previewDocument(withTypedSeo(saved, PAGE, { title }), PAGE)).title, 'title');
    expect(finding()).toBe('Its search title is long at 80 characters. It fits in results, but 15 to 60 reads best.');
    // Refused for its length, the field keeps it: the finding never says of it that the saved one fits.
    expect(finding('W'.repeat(121))).toBe('Its search title is long at 121 characters, and may be cut on computers and phones.');
    expect(finding('Classes')).toBe('Its search title is short at 7 characters.');
    // Typed back into range, the saved one's stays until it is saved.
    expect(finding('Classes and commissions')).toBe(
      'Its search title is long at 80 characters. It fits in results, but 15 to 60 reads best.'
    );
    expect(withShownLengths(r, null)).toBe(r);
  });

  it('says in the all-clear when words in range are too wide for results (#5702)', () => {
    const { state, services } = auditSite();
    const said = (seoTitle: string, description = 'Weekly wheel classes and private lessons in the studio.') => {
      const set = run(state, { type: 'page.update', pageId: services, seoTitle, description });
      expect(row(seoOverview(set), SERVICES).title.status).toBe('good');
      return allClear(previewDocument(set, { kind: 'page', pageId: services }));
    };
    expect(said('Classes and commissions')).toBe('Nothing to fix for search or sharing.');
    expect(said('W'.repeat(32))).toBe('Nothing to fix for search or sharing, though its search title may be cut on computers.');
    expect(said('W'.repeat(50))).toBe('Nothing to fix for search or sharing, though its search title may be cut on computers and phones.');
    // Cut on a computer too, a description is named; on phones alone it is left to its meter.
    const title = 'Classes and commissions';
    expect(said(title, 'あ'.repeat(70))).toBe(
      'Nothing to fix for search or sharing, though its description may be cut on computers and phones.'
    );
    expect(said(title, 'あ'.repeat(50))).toBe('Nothing to fix for search or sharing.');
    expect(said('W'.repeat(32), 'あ'.repeat(70))).toBe(
      'Nothing to fix for search or sharing, though its search title may be cut on computers, and its description may be cut on computers and phones.'
    );
    expect(allClear(null)).toBe('Nothing to fix for search or sharing.');
  });

  it('agrees with the audit on every title and description finding for published documents', () => {
    const { state, home, services } = auditSite();
    const variants: ProjectState[] = [
      state,
      run(state, { type: 'page.update', pageId: services, seoTitle: x(10), description: x(170) }),
      run(state, { type: 'page.update', pageId: services, seoTitle: state.pages[home].seo.title!.toUpperCase() }),
      run(state, { type: 'page.update', pageId: home, description: '' }, { type: 'page.update', pageId: services, description: '' }),
      run(state, { type: 'site.update', description: '' }, { type: 'page.update', pageId: services, description: '' }),
      run(state, { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', excerpt: 'Short.' }),
      run(state, {
        type: 'entry.update',
        collectionId: 'posts',
        entryId: 'en_spring',
        seoTitle: 'Classes and commissions · Riverside Studio'
      }),
      // A collection's index showing the site's description, as Home does (#4212), and one written like a page.
      run(state, { type: 'page.update', pageId: home, description: '' }),
      run(state, { type: 'collection.update', collectionId: 'posts', description: state.pages[services].seo.description! }),
      // Hidden from search engines: the audit judges neither its words nor its repeats.
      run(state, { type: 'page.update', pageId: services, noindex: true, seoTitle: state.pages[home].seo.title!, description: '' })
    ];
    for (const s of variants) expect(overviewText(s)).toEqual(auditText(s));
    // And the variants do find something, so the agreement is not two empty lists.
    expect(variants.slice(1, -1).every((s) => auditText(s).length > 0)).toBe(true);
  });

  it('flags a repeated title or description on every document involved', () => {
    const { state, home, services } = auditSite();
    const dup = run(state, {
      type: 'page.update',
      pageId: services,
      seoTitle: state.pages[home].seo.title!.toUpperCase().replace(/ /g, '  ')
    });
    const rows = seoOverview(dup);
    expect(row(rows, HOME(dup)).title.duplicates).toBe(1);
    expect(row(rows, SERVICES).title.duplicates).toBe(1);
    expect(row(rows, HOME(dup)).problems).toEqual(['title-duplicate']);
    expect(row(rows, SERVICES).level).toBe('warning');
    // Problems first, then the rest in the view's order.
    expect(rows.map((r) => r.key)).toEqual([HOME(dup), SERVICES, BLOG, SPRING]);
    // Two pages left to the site's description share it, as the posts index does, and a draft with the same words would
    // too. Home's is the site's: the others are the ones with no description of their own (#4212).
    const inherited = run(
      state,
      { type: 'page.update', pageId: home, description: '' },
      { type: 'page.update', pageId: services, description: '' },
      { type: 'page.create', pageId: 'pg_draft', title: 'Prices', route: '/prices/' },
      { type: 'page.update', pageId: 'pg_draft', draft: true, description: '' }
    );
    const shared = seoOverview(inherited);
    expect(
      [HOME(inherited), SERVICES, BLOG].map((k) => [
        row(shared, k).description.duplicates,
        row(shared, k).description.fallback,
        row(shared, k).description.from,
        row(shared, k).description.peers,
        row(shared, k).problems
      ])
    ).toEqual([
      [0, true, 'site', [], []],
      [2, true, 'site', ['Home', 'Posts'], ['description-inherited']],
      [2, true, 'site', ['Home', 'Services'], ['description-inherited']]
    ]);
    expect(row(shared, HOME(inherited)).level).toBe('ok');
    expect(row(shared, BLOG).level).toBe('warning');
    expect(row(shared, 'page:pg_draft')).toMatchObject({ level: 'excluded', problems: ['description-inherited'] });
    expect(row(shared, 'page:pg_draft').description.duplicates).toBe(3);
    // Words written alike are a repeat on both, and words written to match what Home shows repeat Home alone.
    const written = 'Wheel classes, glazing workshops and commissioned tableware, all by the river.';
    const twins = seoOverview(
      run(
        state,
        { type: 'page.update', pageId: home, description: written },
        { type: 'page.update', pageId: services, description: written }
      )
    );
    expect([HOME(state), SERVICES].map((k) => [row(twins, k).description.peers, row(twins, k).problems])).toEqual([
      [['Services'], ['description-duplicate']],
      [['Home'], ['description-duplicate']]
    ]);
    const matched = run(
      state,
      { type: 'collection.update', collectionId: 'posts', description: 'Notes from the studio: classes, firings and new work for sale.' },
      { type: 'page.update', pageId: home, description: '' },
      { type: 'page.update', pageId: services, description: state.site.description }
    );
    const matchedRows = seoOverview(matched);
    expect(row(matchedRows, HOME(matched)).problems).toEqual([]);
    expect(row(matchedRows, SERVICES)).toMatchObject({ problems: ['description-duplicate'] });
    expect(row(matchedRows, SERVICES).description).toMatchObject({ from: undefined, peers: ['Home'] });
    expect(overviewText(matched)).toEqual(auditText(matched));
  });

  it('keeps documents in different languages apart', () => {
    const { state, home, services } = auditSite();
    const s = run(state, { type: 'page.update', pageId: services, seoTitle: state.pages[home].seo.title! });
    const other = copy(s);
    other.pages[services].language = 'fr';
    expect(row(seoOverview(s), SERVICES).problems).toEqual(['title-duplicate']);
    expect(row(seoOverview(other), SERVICES).problems).toEqual([]);
  });

  it('lists drafts with a status of their own, repeating only what search engines already list', () => {
    const { state, home } = auditSite();
    const s = run(
      state,
      { type: 'page.create', pageId: 'pg_draft', title: 'Prices', route: '/prices/' },
      { type: 'page.update', pageId: 'pg_draft', draft: true, seoTitle: state.pages[home].seo.title!, description: x(20) },
      { type: 'page.create', pageId: 'pg_draft2', title: 'Prices again', route: '/prices-again/' },
      {
        type: 'page.update',
        pageId: 'pg_draft2',
        draft: true,
        seoTitle: 'A draft title of fair length',
        description: 'The same draft description, shared by two drafts and nothing else.'
      },
      { type: 'page.create', pageId: 'pg_draft3', title: 'Prices third', route: '/prices-third/' },
      {
        type: 'page.update',
        pageId: 'pg_draft3',
        draft: true,
        seoTitle: 'Another draft title, fair length',
        description: 'The same draft description, shared by two drafts and nothing else.'
      },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_draft', title: 'Winter', publishedAt: '2026-12-01', excerpt: '' }
    );
    const rows = seoOverview(s);
    const draft = row(rows, 'page:pg_draft');
    expect(draft).toMatchObject({ draft: true, listed: false, name: 'Prices' });
    // It would compete with Home's title once published; Home itself is not repeated by a draft.
    expect(draft.title.duplicates).toBe(1);
    expect(draft.problems).toEqual(['title-duplicate', 'description-length']);
    expect(row(rows, HOME(s)).problems).toEqual([]);
    // Two drafts sharing words repeat nothing search engines list.
    expect(row(rows, 'page:pg_draft2').problems).toEqual([]);
    expect(row(rows, 'page:pg_draft3').problems).toEqual([]);
    // A draft entry with no excerpt falls back to the site's description.
    const entry = row(rows, 'entry:posts:en_draft');
    expect(entry).toMatchObject({ draft: true, collection: 'Posts' });
    expect(entry.description).toMatchObject({ text: s.site.description, fallback: true });
    // The audit, which never judges drafts, still agrees on the published ones.
    expect(overviewText(s)).toEqual(auditText(s));
    expect(auditText(s)).toEqual([]);
  });

  it('says where each sharing image comes from, and when there is none', () => {
    const { state, services } = auditSite();
    const s = run(
      state,
      { type: 'page.update', pageId: services, socialImage: 'img_bowls' },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', featuredImage: 'img_bowls' }
    );
    let rows = seoOverview(s);
    expect([HOME(s), SERVICES, SPRING].map((k) => row(rows, k).image)).toEqual(['site', 'own', 'featured']);
    const gone = copy(s);
    delete gone.assets.assets.img_bowls;
    delete gone.assets.assets.img_share;
    rows = seoOverview(gone);
    expect([HOME(gone), SERVICES, SPRING].map((k) => row(rows, k).image)).toEqual(['gone', 'gone', 'gone']);
    expect(rows.every((r) => r.problems.includes('image-missing') && r.level === 'warning')).toBe(true);
    rows = seoOverview(run(state, { type: 'site.update', socialImage: null }));
    expect(rows.every((r) => r.image === 'none' && r.problems.includes('image-missing'))).toBe(true);
    // The audit rolls them up into one finding for the site; the overview flags each document it covers.
    expect(
      runSeoAudit(run(state, { type: 'site.update', socialImage: null })).filter((f) => f.code === 'SEO_SOCIAL_IMAGE_MISSING')
    ).toHaveLength(1);
  });

  it('counts the same documents without a sharing image as the audit, collection indexes and term archives included (#3099)', () => {
    const { state, services } = auditSite();
    const bare = run(state, { type: 'site.update', socialImage: null });
    // What the audit's one finding counts, and what the overview flags among the documents the website publishes.
    const counts = (s: ProjectState) => {
      const message = runSeoAudit(s).find((f) => f.code === 'SEO_SOCIAL_IMAGE_MISSING' && !f.owner)?.message ?? '';
      const published = seoOverview(s).filter((r) => !r.draft);
      return { audit: message, overview: [published.filter((r) => r.problems.includes('image-missing')).length, published.length] };
    };
    const said = ([missing, total]: number[]) =>
      missing === total ? 'The site has no sharing image.' : `${missing} of the site’s ${total} pages have no sharing image.`;
    const variants: ProjectState[] = [
      // Every page and entry has a picture of its own: only the collection's index is shared without one.
      run(
        bare,
        { type: 'page.update', pageId: services, socialImage: 'img_bowls' },
        { type: 'page.update', pageId: state.site.homePageId, socialImage: 'img_bowls' },
        { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', featuredImage: 'img_bowls' }
      ),
      run(bare, { type: 'page.update', pageId: services, socialImage: 'img_bowls' }),
      // A category's archive is shared with the site's image too.
      run(
        bare,
        {
          type: 'collection.update',
          collectionId: 'posts',
          taxonomies: { categories: { label: 'Categories', terms: { classes: { label: 'Classes' } } } }
        },
        {
          type: 'entry.update',
          collectionId: 'posts',
          entryId: 'en_spring',
          terms: { categories: ['classes'] },
          featuredImage: 'img_bowls'
        }
      )
    ];
    // An index of several pages is listed once, by its first.
    const paged = run(
      variants[0],
      { type: 'collection.update', collectionId: 'posts', pageSize: 1 },
      {
        type: 'entry.create',
        collectionId: 'posts',
        entryId: 'en_autumn',
        title: 'Autumn glazes',
        publishedAt: '2027-03-03',
        draft: false,
        excerpt: 'Autumn glaze workshops: ash, celadon and tenmoku over three Saturdays.',
        body: POST_BODY,
        featuredImage: 'img_bowls'
      }
    );
    variants.push(paged);
    for (const s of variants) {
      const { audit, overview } = counts(s);
      expect(overview[0]).toBeGreaterThan(0);
      expect(audit).toBe(said(overview));
    }
    expect(counts(variants[0]).audit).toMatch(/^1 of the site’s \d+ pages have no sharing image\.$/);
    expect(counts(paged).audit).toBe(counts(variants[0]).audit.replace(/\d+ pages/, (m) => `${parseInt(m) + 1} pages`));
    // The site's image gone from the library: the same count, said as such.
    const gone = copy(run(variants[0], { type: 'site.update', socialImage: 'img_share' }));
    delete gone.assets.assets.img_share;
    const { overview } = counts(gone);
    expect(runSeoAudit(gone).find((f) => f.code === 'SEO_SOCIAL_IMAGE_MISSING' && !f.owner)?.message).toBe(
      `The site’s sharing image is no longer in the library, so ${overview[0]} of its ${overview[1]} pages are shared without one.`
    );
  });

  it('says which documents are hidden from search engines, a problem only on Home', () => {
    const { state, home, services } = auditSite();
    const s = run(state, { type: 'page.update', pageId: services, noindex: true }, { type: 'page.update', pageId: home, noindex: true });
    const rows = seoOverview(s);
    // A document search engines can't list is kept out of search: not one of the documents with something to fix.
    expect(row(rows, SERVICES)).toMatchObject({ noindex: true, listed: false, problems: [], level: 'excluded' });
    expect(row(rows, HOME(s))).toMatchObject({ noindex: true, problems: ['home-hidden'], level: 'warning' });
    expect(runSeoAudit(s).map((f) => f.code)).toContain('SEO_HOME_NOINDEX');
    const post = row(seoOverview(run(state, { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', noindex: true })), SPRING);
    expect(post).toMatchObject({ noindex: true, listed: false, level: 'excluded' });
    expect(seoOverviewProblems(rows).map((r) => r.key)).toEqual([HOME(s)]);
  });

  it('puts warnings first, then notes, each in the view’s order', () => {
    const { state, services } = auditSite();
    const s = run(
      state,
      { type: 'page.update', pageId: services, seoTitle: x(10) },
      { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', excerpt: '' }
    );
    const noDescription = run(s, { type: 'site.update', description: '' });
    const rows = seoOverview(noDescription);
    expect(rows.map((r) => [r.key, r.level])).toEqual([
      [SPRING, 'warning'],
      [SERVICES, 'note'],
      // The index's description, written for it with no site description to use, is short: a note.
      [BLOG, 'note'],
      [HOME(s), 'ok']
    ]);
    expect(seoOverviewProblems(rows).map((r) => r.key)).toEqual([SPRING, SERVICES, BLOG]);
  });

  it('leaves out a record too damaged to read, and still lists the rest', () => {
    const { state } = auditSite();
    const damaged = copy(state);
    // A page with no address and an entry that is not one, as a project edited outside the app might have them.
    (damaged.pages as Record<string, unknown>).pg_broken = { id: 'pg_broken', title: 'Broken' };
    damaged.site.pageOrder.push('pg_broken');
    (damaged.collections.posts.entries as Record<string, unknown>).en_broken = null;
    expect(seoOverview(damaged).map((r) => r.key)).toEqual([HOME(state), SERVICES, BLOG, SPRING]);
  });

  it('leaves out a draft the resolver can’t read, where the audit never looks', () => {
    const { state } = auditSite();
    const s = copy(
      run(
        state,
        { type: 'page.create', pageId: 'pg_draft', title: 'Prices', route: '/prices/' },
        { type: 'page.update', pageId: 'pg_draft', draft: true }
      )
    );
    (s.pages.pg_draft.seo as Record<string, unknown>).socialImage = { toString: null };
    expect(() => runSeoAudit(s)).not.toThrow();
    expect(seoOverview(s).map((r) => r.key)).toEqual([HOME(state), SERVICES, BLOG, SPRING]);
  });

  it('lists a document once however often a hand-edited entry order names it', () => {
    const { state } = auditSite();
    const s = copy(run(state, { type: 'entry.update', collectionId: 'posts', entryId: 'en_spring', excerpt: 'Short.' }));
    s.collections.posts.settings.entryOrder = ['en_spring', 'en_spring'];
    const rows = seoOverview(s);
    expect(rows.map((r) => r.key)).toEqual([SPRING, HOME(state), SERVICES, BLOG]);
    expect(overviewText(s)).toEqual(auditText(s));
  });

  it('stays quick on a site with a few hundred documents', async () => {
    const { state } = auditSite();
    const ops = Array.from({ length: 300 }, (_, i) => ({
      type: 'entry.create' as const,
      collectionId: 'posts',
      entryId: `en_${i}`,
      title: `Post number ${i}`,
      publishedAt: '2026-01-01',
      draft: i % 3 === 0,
      excerpt: i % 2 ? 'The same excerpt for half of the posts, long enough to read well.' : ''
    }));
    const big = run(state, ...ops);
    let rows: SeoOverviewRow[] = [];
    expect(await cpuTime(() => (rows = seoOverview(big)))).toBeLessThan(1000);
    expect(rows).toHaveLength(304);
    // The published posts sharing an excerpt each repeat the others; the drafts among them repeat all of those.
    const shared = rows.filter(
      (r) => r.key.startsWith('entry:posts:en_') && r.key !== SPRING && r.description.text.startsWith('The same excerpt')
    );
    const listedCount = shared.filter((r) => r.listed).length;
    expect(listedCount).toBeGreaterThan(1);
    expect(shared.every((r) => r.description.duplicates === (r.listed ? listedCount - 1 : listedCount))).toBe(true);
  });
});
