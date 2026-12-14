/**
 * A WordPress export from a site Polylang translates (#6173): each page keeps the language Polylang files it under, so
 * Arabic runs right to left, and the pages of each of its sets of versions are linked as translations, so each lists the
 * others in its head, unless the author unticks that. Posts are in their collection's language, and say so when Polylang
 * has them in another. No version a set doesn't have is ever made.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { validateOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { collectionLanguage, pageDirection, pageLanguage, translationGroup } from '@shared/languages';
import { pageAlternates, routeDirections, routeLanguages } from '@generator/index';
import { readWordPress, readWxr } from '../../src/main/posts-import/wxr';
import { checkPlan, knownPosts, planOperations, planPostImport, readerPages, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { polylangCode } from '../../src/main/posts-import/polylang';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'posts-import-polylang-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A Polylang language's term, its settings serialized as Polylang keeps them in the description. */
const language = (id: number, slug: string, name: string, locale: string, rtl: boolean) =>
  `<wp:term><wp:term_id>${id}</wp:term_id><wp:term_taxonomy>language</wp:term_taxonomy><wp:term_slug>${slug}</wp:term_slug><wp:term_name><![CDATA[${name}]]></wp:term_name><wp:term_description><![CDATA[a:3:{s:6:"locale";s:${locale.length}:"${locale}";s:3:"rtl";i:${rtl ? 1 : 0};s:9:"flag_code";s:2:"${slug}";}]]></wp:term_description></wp:term>`;
const LANGUAGES = [
  language(2, 'en', 'English', 'en_US', false),
  language(3, 'fr', 'Français', 'fr_FR', false),
  language(4, 'ar', 'العربية', 'ar', true)
].join('');

/** An item of the export: a page or post (published unless `status` says), under Polylang's language `lang` and set `set`. */
const item = (type: 'page' | 'post', id: number, title: string, path: string, lang: string, set?: string, status = 'publish') =>
  `<item><title><![CDATA[${title}]]></title><link>https://old.example${path}</link><wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>${status}</wp:status><wp:post_name><![CDATA[${path.split('/').filter(Boolean).pop() ?? ''}]]></wp:post_name><wp:post_date><![CDATA[2026-11-0${(id % 9) + 1} 10:00:00]]></wp:post_date><category domain="language" nicename="${lang}"><![CDATA[${lang}]]></category>${set ? `<category domain="post_translations" nicename="${set}"><![CDATA[${set}]]></category>` : ''}<content:encoded><![CDATA[<p>${title}.</p>]]></content:encoded></item>`;

/**
 * The issue's site: Home, Visit and an article in English, French and Arabic, and a Shop page in English and French
 * alone, each set of versions sharing a `post_translations` term.
 */
const ITEMS = [
  item('page', 10, 'Home', '/', 'en', 'pll_home'),
  item('page', 11, 'Accueil', '/fr/', 'fr', 'pll_home'),
  item('page', 12, 'الرئيسية', '/ar/', 'ar', 'pll_home'),
  item('page', 13, 'Visit', '/visit/', 'en', 'pll_visit'),
  item('page', 14, 'Visiter', '/fr/visiter/', 'fr', 'pll_visit'),
  item('page', 15, 'زيارة', '/ar/ziyara/', 'ar', 'pll_visit'),
  item('page', 16, 'Shop', '/shop/', 'en', 'pll_shop'),
  item('page', 17, 'Boutique', '/fr/boutique/', 'fr', 'pll_shop'),
  item('post', 20, 'Harbour news', '/2026/11/harbour-news/', 'en', 'pll_news'),
  item('post', 21, 'Nouvelles du port', '/fr/2026/11/nouvelles/', 'fr', 'pll_news'),
  item('post', 22, 'أخبار الميناء', '/ar/2026/11/akhbar/', 'ar', 'pll_news')
];

/** A WordPress export of `items`, with Polylang's languages, in a folder of its own. */
function exportOf(items: string[], terms = LANGUAGES): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Harbour</title><link>https://old.example</link><language>en-US</language><wp:wxr_version>1.2</wp:wxr_version>${terms}${items.join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const read = (file: string, s: ProjectState) => readWordPress(file, readerPages(s), undefined, knownPosts(s), true);

/** Apply the plan as the commit does, skipping the pages and posts already here unless `existing` says to update them. */
function commit(state: ProjectState, plan: ReturnType<typeof planPostImport>, existing: 'skip' | 'update' = 'skip') {
  const chosen = selectPlan(plan, existing);
  expect(chosen.problems).toEqual([]);
  const ops = planOperations(chosen, new Map(), []).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
  return applyOperations(state, ops).state;
}

const at = (s: ProjectState, route: string) => Object.values(s.pages).find((p) => p.route === route)!;

describe('a Polylang export’s languages and translations (#6173)', () => {
  it('reads each page’s and post’s language from its locale, and its set of versions', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const source = await read(exportOf(ITEMS), s);
    expect(source.pages!.map((p) => [p.from, p.language, p.translationSet])).toEqual([
      ['Home', 'en-US', 'pll_home'],
      ['Accueil', 'fr-FR', 'pll_home'],
      ['الرئيسية', 'ar', 'pll_home'],
      ['Visit', 'en-US', 'pll_visit'],
      ['Visiter', 'fr-FR', 'pll_visit'],
      ['زيارة', 'ar', 'pll_visit'],
      ['Shop', 'en-US', 'pll_shop'],
      ['Boutique', 'fr-FR', 'pll_shop']
    ]);
    expect(source.posts.map((p) => [p.from, p.language])).toEqual([
      ['Harbour news', 'en-US'],
      ['Nouvelles du port', 'fr-FR'],
      ['أخبار الميناء', 'ar']
    ]);
    // An export without the language terms' settings gives each language as Polylang's code for it.
    const bare = await read(exportOf(ITEMS.slice(0, 3), ''), s);
    expect(bare.pages!.map((p) => p.language)).toEqual(['en', 'fr', 'ar']);
    // The site a review keeps converts to the same languages (#3699).
    const keep = join(mkdtempSync(join(scratch, 'kept-')), 'site.bin');
    const file = exportOf(ITEMS);
    const first = await readWordPress(file, readerPages(s), undefined, knownPosts(s), true, undefined, undefined, { keep });
    const again = await readWordPress(file, readerPages(s), undefined, knownPosts(s), true, undefined, undefined, {
      from: { file: keep, ...first.kept! }
    });
    expect(again.pages!.map((p) => [p.language, p.translationSet])).toEqual(source.pages!.map((p) => [p.language, p.translationSet]));
    expect(
      readWxr(`<?xml version="1.0"?><rss xmlns:wp="w"><channel><wp:wxr_version>1.2</wp:wxr_version>${LANGUAGES}</channel></rss>`, 'x').terms
    ).toContainEqual(expect.objectContaining({ taxonomy: 'language', slug: 'ar', description: expect.stringContaining('"rtl";i:1') }));
  });

  it('takes a locale written with underscores, a region or a variant, and falls back to the slug', () => {
    expect(polylangCode({ slug: 'de', description: 'a:1:{s:6:"locale";s:12:"de_DE_formal";}' })).toBe('de-DE-formal');
    expect(polylangCode({ slug: 'pt', description: 'damaged' })).toBe('pt');
    expect(polylangCode({ slug: 'not a code', description: '' })).toBeUndefined();
    // Each as it is usually written: Polylang's Sindhi is `snd`, which is `sd` and so right to left, and `iw` is `he`.
    expect(polylangCode({ slug: 'not a code', description: 'a:2:{s:6:"locale";s:3:"snd";s:3:"rtl";i:1;}' })).toBe('sd');
    expect(polylangCode({ slug: 'IW', description: '' })).toBe('he');
  });

  it('keeps every page’s language and direction, links each set’s pages, and never makes a missing version', async () => {
    const s = createStarterState('business', 'Harbour', false);
    // As the issue's import did: the site takes the export's language, and the old front page replaces Home's sections.
    // Every post stays in the one collection (#6313 gives each language's a collection of its own otherwise).
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', {
      frontPage: 'replace',
      settings: ['language'],
      editions: false
    });
    const after = commit(s, plan);
    expect(after.site.language).toBe('en-US');
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
    const home = after.pages[after.site.homePageId];
    expect(home.title).toBe('Home');
    const lang = (route: string) => pageLanguage(after.site, at(after, route));
    expect(['/', '/fr/', '/ar/', '/visit/', '/fr/visiter/', '/ar/ziyara/', '/shop/', '/fr/boutique/'].map(lang)).toEqual([
      'en-US',
      'fr-FR',
      'ar',
      'en-US',
      'fr-FR',
      'ar',
      'en-US',
      'fr-FR'
    ]);
    // Arabic runs right to left, and the website says so for each Arabic address.
    expect(pageDirection(after.site, at(after, '/ar/ziyara/'))).toBe('rtl');
    expect(routeDirections(after)).toEqual(
      expect.arrayContaining([
        ['/ar', 'rtl'],
        ['/ar/ziyara', 'rtl']
      ])
    );
    expect(routeLanguages(after)).toEqual(
      expect.arrayContaining([
        ['/fr/visiter', 'fr-FR'],
        ['/ar/ziyara', 'ar']
      ])
    );
    // Each set is one translation group: Home's versions with Home, which the English front page went into.
    const group = (route: string) => translationGroup(at(after, route));
    expect(group('/')).toBeTruthy();
    expect([group('/fr/'), group('/ar/')]).toEqual([group('/'), group('/')]);
    expect([group('/fr/visiter/'), group('/ar/ziyara/')]).toEqual([group('/visit/'), group('/visit/')]);
    expect(group('/fr/boutique/')).toBe(group('/shop/'));
    expect(new Set([group('/'), group('/visit/'), group('/shop/')]).size).toBe(3);
    // Each version lists the others in its head, and the two-language page only its two: no Arabic Shop is made up.
    const published = applyOperations(after, [{ type: 'site.update', baseUrl: 'https://harbour.example' }]).state;
    const alternates = (route: string) =>
      pageAlternates(published, at(published, route))
        .map((a) => `${a.language} ${a.route}`)
        .sort();
    for (const route of ['/visit/', '/fr/visiter/', '/ar/ziyara/'])
      expect(alternates(route)).toEqual(['ar /ar/ziyara/', 'en-US /visit/', 'fr-FR /fr/visiter/', 'x-default /visit/']);
    expect(alternates('/fr/')).toEqual(['ar /ar/', 'en-US /', 'fr-FR /fr/', 'x-default /']);
    expect(alternates('/fr/boutique/')).toEqual(['en-US /shop/', 'fr-FR /fr/boutique/', 'x-default /shop/']);
    expect(Object.values(after.pages).filter((p) => p.route.startsWith('/ar/'))).toHaveLength(2);
    // A post is in its collection's language: the French and Arabic ones say they can't keep theirs, and link to nothing.
    const notes = plan.posts.map((p) => p.notes.filter((n) => n.startsWith('Polylang')));
    expect(notes[0]).toEqual([]);
    expect(notes[1]).toEqual([
      'Polylang has it in French (France), but a post is in its collection’s language, so it is in English (United States) here and isn’t linked to its versions in other languages.'
    ]);
    expect(notes[2]).toHaveLength(1);
    expect(Object.values(after.collections.posts.entries).every((e) => !translationGroup(e))).toBe(true);
    // The review shows the languages, the sets it links, and the posts that keep the collection's language.
    expect(postImportPreview('r', plan).translations).toEqual({
      languages: [
        { language: 'en-US', pages: 3, posts: 1 },
        { language: 'fr-FR', pages: 3, posts: 1 },
        { language: 'ar', pages: 2, posts: 1 }
      ],
      linked: true,
      sets: 3,
      pages: 8,
      posts: 2
    });

    // Importing the same export again links nothing more: the sets are already linked.
    const again = planPostImport(after, await read(exportOf(ITEMS), after), '2026-11-24');
    expect(again.translations!.links).toEqual([]);
    expect(commit(after, again).pages).toEqual(after.pages);
  });

  it('keeps each page’s language and direction when the author leaves its versions unlinked', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', { frontPage: 'replace', translations: false });
    // The review still offers to link them, and plans no link: what it checks is what Import makes.
    expect(plan.translations).toMatchObject({ linked: false, links: [], sets: 3, pages: 8 });
    expect(postImportPreview('r', plan).translations).toMatchObject({ linked: false, sets: 3 });
    expect(plan.pages.flatMap((p) => p.notes).filter((n) => n.includes('aren’t linked'))).toEqual([]);
    const apart = commit(s, plan);
    expect(Object.values(apart.pages).some((p) => translationGroup(p))).toBe(false);
    expect(pageLanguage(apart.site, at(apart, '/fr/visiter/'))).toBe('fr-FR');
    expect(pageDirection(apart.site, at(apart, '/ar/'))).toBe('rtl');
    expect(pageDirection(apart.site, at(apart, '/ar/ziyara/'))).toBe('rtl');
  });

  it('leaves a set unlinked, saying why, when a version would share a language with a translation Home has', async () => {
    // Home is already linked to a French page of the project's own.
    const s = applyOperations(createStarterState('business', 'Harbour', false), [
      { type: 'page.create', pageId: 'pg_fr', title: 'Accueil ancien', route: '/ancien/', language: 'fr-FR' }
    ]).state;
    const linked = applyOperations(s, [{ type: 'page.update', pageId: 'pg_fr', linkTranslationTo: s.site.homePageId }]).state;
    const plan = planPostImport(linked, await read(exportOf(ITEMS), linked), '2026-11-24', { frontPage: 'replace' });
    const after = commit(linked, plan);
    // Home's set is left as it was, and each of its imported pages says why; the other sets are linked.
    expect(translationGroup(at(after, '/fr/'))).toBeUndefined();
    expect(translationGroup(at(after, '/ar/'))).toBeUndefined();
    expect(translationGroup(after.pages.pg_fr)).toBe(translationGroup(after.pages[after.site.homePageId]));
    expect(plan.pages.find((p) => p.route === '/fr/')!.notes).toContainEqual(
      expect.stringMatching(
        /^Polylang has it as a translation of “Home”, “الرئيسية”, but they aren’t linked as translations here: “Accueil ancien” and “Accueil” would both be in French \(France\)\./
      )
    );
    expect(translationGroup(at(after, '/ar/ziyara/'))).toBe(translationGroup(at(after, '/visit/')));
    // Every page still has its language.
    expect(pageLanguage(after.site, at(after, '/ar/'))).toBe('ar');
    // Left apart by the author, no set is linked, and none says why it isn't.
    const apart = planPostImport(linked, await read(exportOf(ITEMS), linked), '2026-11-24', { frontPage: 'replace', translations: false });
    expect(apart.pages.flatMap((p) => p.notes).filter((n) => n.includes('aren’t linked'))).toEqual([]);
  });
  it('links pages already translations of each other to one set alone, leaving another that would join them too', async () => {
    const s = createStarterState('business', 'Harbour', false);
    // An earlier import linked the English and French pages.
    const earlier = [
      item('page', 30, 'Our story', '/our-story/', 'en', 'pll_x'),
      item('page', 31, 'À propos', '/a-propos/', 'fr', 'pll_x')
    ];
    const before = commit(s, planPostImport(s, await read(exportOf(earlier), s), '2026-11-24'));
    expect(translationGroup(at(before, '/a-propos/'))).toBe(translationGroup(at(before, '/our-story/')));
    // This export puts each in a set of its own with an Arabic version: linking both would give them two Arabic pages.
    const next = [
      item('page', 30, 'Our story', '/our-story/', 'en', 'pll_a'),
      item('page', 32, 'حول', '/hawl/', 'ar', 'pll_a'),
      item('page', 31, 'À propos', '/a-propos/', 'fr', 'pll_b'),
      item('page', 33, 'نبذة', '/nubdha/', 'ar', 'pll_b')
    ];
    const plan = planPostImport(before, await read(exportOf(next), before), '2026-11-24');
    expect(plan.problems).toEqual([]);
    for (const mode of ['skip', 'update'] as const) {
      const chosen = selectPlan(plan, mode);
      checkPlan(before, chosen);
      expect(chosen.problems).toEqual([]);
    }
    const after = commit(before, plan, 'update');
    expect(translationGroup(at(after, '/hawl/'))).toBe(translationGroup(at(after, '/our-story/')));
    expect(translationGroup(at(after, '/nubdha/'))).toBeUndefined();
    expect(plan.pages.find((p) => p.route === '/nubdha/')!.notes).toContainEqual(
      expect.stringContaining('but they aren’t linked as translations here: some of them are already translations of other pages.')
    );
  });

  it('lets a set join pages already translations of each other when another set that would join them is refused', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const earlier = [
      item('page', 30, 'Our story', '/our-story/', 'en', 'pll_x'),
      item('page', 31, 'À propos', '/a-propos/', 'fr', 'pll_x')
    ];
    const before = commit(s, planPostImport(s, await read(exportOf(earlier), s), '2026-11-24'));
    // The first set would give them a second French page, and is refused; the second set's Arabic page joins them.
    const next = [
      item('page', 30, 'Our story', '/our-story/', 'en', 'pll_a'),
      item('page', 34, 'Notre histoire', '/notre-histoire/', 'fr', 'pll_a'),
      item('page', 31, 'À propos', '/a-propos/', 'fr', 'pll_b'),
      item('page', 32, 'حول', '/hawl/', 'ar', 'pll_b')
    ];
    const plan = planPostImport(before, await read(exportOf(next), before), '2026-11-24');
    expect(plan.problems).toEqual([]);
    const after = commit(before, plan, 'update');
    expect(translationGroup(at(after, '/hawl/'))).toBe(translationGroup(at(after, '/our-story/')));
    expect(translationGroup(at(after, '/notre-histoire/'))).toBeUndefined();
  });

  it.each([
    ['publishing', 'draft', 'publish'],
    ['drafting', 'publish', 'draft']
  ])('leaves Home’s set unlinked when %s a version of it would put two linked collections in one language', async (_, was, now) => {
    // An earlier import brought the Arabic Home, which makes no language section while it is a draft.
    const s = createStarterState('business', 'Harbour', false);
    const drafted = commit(
      s,
      planPostImport(s, await read(exportOf([item('page', 12, 'الرئيسية', '/ar/', 'ar', 'pll_home', was)]), s), '2026-11-24')
    );
    expect(!!at(drafted, '/ar/').draft).toBe(was === 'draft');
    // A collection under it, in the site's language, is linked to an Arabic one.
    const here = applyOperations(drafted, [
      { type: 'collection.create', collectionId: 'news', name: 'News', route: '/ar/news/' },
      { type: 'collection.create', collectionId: 'akhbar', name: 'Akhbar', route: '/akhbar/', language: 'ar' },
      { type: 'collection.update', collectionId: 'news', linkTranslationTo: 'akhbar' }
    ] as EditOperation[]).state;
    // The English front page goes into Home, and the Arabic Home is published either before or after updating it: while
    // it is, /ar/news/ would be Arabic too once it is linked to Home.
    const next = [item('page', 10, 'Home', '/', 'en', 'pll_home'), item('page', 12, 'الرئيسية', '/ar/', 'ar', 'pll_home', now)];
    const plan = planPostImport(here, await read(exportOf(next), here), '2026-11-24', { frontPage: 'replace' });
    expect(plan.problems).toEqual([]);
    expect(plan.translations).toMatchObject({ links: [], sets: 0 });
    for (const mode of ['skip', 'update'] as const) {
      const chosen = selectPlan(plan, mode);
      checkPlan(here, chosen);
      expect(chosen.problems).toEqual([]);
    }
    expect(plan.pages.find((p) => p.route === '/ar/')!.notes).toContainEqual(
      expect.stringContaining('linking them would put two linked collections or posts in the same language')
    );
  });

  it('names the language a collection under a linked version of Home has, in a post’s note', async () => {
    // The posts go into a collection under the French Home, which the import links to Home: French, as its posts are.
    const s = applyOperations(createStarterState('business', 'Harbour', false), [
      { type: 'collection.create', collectionId: 'journal', name: 'Journal', route: '/fr/journal/' }
    ] as EditOperation[]).state;
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', {
      frontPage: 'replace',
      collectionId: 'journal',
      editions: false
    });
    const notes = plan.posts.map((p) => p.notes.filter((n) => n.startsWith('Polylang')));
    expect(notes[1]).toEqual([]);
    expect(notes[0]).toEqual([
      'Polylang has it in English (United States), but a post is in its collection’s language, so it is in French (France) here and isn’t linked to its versions in other languages.'
    ]);
    const after = commit(s, plan);
    expect(translationGroup(at(after, '/fr/'))).toBe(translationGroup(after.pages[after.site.homePageId]));
    expect(collectionLanguage(after, after.collections.journal.settings)).toBe('fr-FR');
  });

  it('links nothing in Content mode, which leaves how the site is arranged alone', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const content = { ...s, manifest: { ...s.manifest, editingMode: 'content' } } as ProjectState;
    const plan = planPostImport(content, await read(exportOf(ITEMS), content), '2026-11-24', { frontPage: 'replace' });
    expect(plan.translations).toMatchObject({ linked: false, links: [] });
  });

  it('offers no link between pages an earlier import left apart, which skipping what is here leaves as they are', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const visit = ITEMS.slice(3, 6);
    const apart = commit(s, planPostImport(s, await read(exportOf(visit), s), '2026-11-24', { translations: false }));
    const again = planPostImport(apart, await read(exportOf(visit), apart), '2026-11-24');
    expect(again.translations).toMatchObject({ links: [], sets: 0 });
  });
});
