/**
 * A WordPress export whose posts Polylang translates (#6313): each other language's posts go to a collection of their
 * own, linked to the posts' collection as its version in that language, so a French or Arabic post keeps its language
 * and the way it is written, and the versions of each post are linked as translations of each other. A post in one
 * language alone goes to its language's collection, linked to nothing. An import of the same site finds them there.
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
import { collectionDirection, collectionLanguage, translationGroup } from '@shared/languages';
import { collectionAlternates, routeDirections, routeLanguages } from '../../src/generator/route-languages';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { checkPlan, knownPosts, planOperations, planPostImport, readerPages, selectPlan } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'posts-import-editions-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A Polylang language's term, its settings serialized as Polylang keeps them in the description. */
const language = (id: number, slug: string, name: string, locale: string, rtl: boolean) =>
  `<wp:term><wp:term_id>${id}</wp:term_id><wp:term_taxonomy>language</wp:term_taxonomy><wp:term_slug>${slug}</wp:term_slug><wp:term_name><![CDATA[${name}]]></wp:term_name><wp:term_description><![CDATA[a:3:{s:6:"locale";s:${locale.length}:"${locale}";s:3:"rtl";i:${rtl ? 1 : 0};s:9:"flag_code";s:2:"${slug}";}]]></wp:term_description></wp:term>`;
const LANGUAGES = [
  language(2, 'en', 'English', 'en_US', false),
  language(3, 'fr', 'Français', 'fr_FR', false),
  language(4, 'ar', 'العربية', 'ar', true)
].join('');

/** An item of the export: a page or post under Polylang's language `lang` and set `set`, filed under `category`. */
const item = (type: 'page' | 'post', id: number, title: string, path: string, lang: string, set?: string, category?: string) =>
  `<item><title><![CDATA[${title}]]></title><link>https://old.example${path}</link><wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>publish</wp:status><wp:post_name><![CDATA[${path.split('/').filter(Boolean).pop() ?? ''}]]></wp:post_name><wp:post_date><![CDATA[2026-11-0${(id % 9) + 1} 10:00:00]]></wp:post_date><category domain="language" nicename="${lang}"><![CDATA[${lang}]]></category>${set ? `<category domain="post_translations" nicename="${set}"><![CDATA[${set}]]></category>` : ''}${category ? `<category domain="category" nicename="${category}"><![CDATA[${category}]]></category>` : ''}<content:encoded><![CDATA[<p>${title}.</p>]]></content:encoded></item>`;

/**
 * The issue's site: Home in three languages, an oral history in English, French and Arabic sharing one set, and a story
 * told in Arabic alone, each post filed under a category of its language.
 */
const ITEMS = [
  item('page', 10, 'Home', '/', 'en', 'pll_home'),
  item('page', 11, 'Accueil', '/fr/', 'fr', 'pll_home'),
  item('page', 12, 'الرئيسية', '/ar/', 'ar', 'pll_home'),
  item('post', 20, 'Harbour voices', '/2026/11/harbour-voices/', 'en', 'pll_story', 'stories'),
  item('post', 21, 'Voix du port', '/fr/2026/11/voix-du-port/', 'fr', 'pll_story', 'recits'),
  item('post', 22, 'أصوات الميناء', '/ar/2026/11/aswat/', 'ar', 'pll_story', 'qisas'),
  item('post', 23, 'قصة الصياد', '/ar/2026/11/sayyad/', 'ar', undefined, 'qisas')
];

/** A WordPress export of `items`, with Polylang's languages, in a folder of its own. */
function exportOf(items: string[]): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel><title>Harbour</title><link>https://old.example</link><language>en-US</language><wp:wxr_version>1.2</wp:wxr_version>${LANGUAGES}${items.join('')}</channel></rss>`
  );
  return join(dir, 'export.xml');
}

const read = (file: string, s: ProjectState) => readWordPress(file, readerPages(s), undefined, knownPosts(s), true);

/** The plan's batch for `existing`, each operation as the session checks it. */
function batch(plan: ReturnType<typeof planPostImport>, existing: 'skip' | 'update' = 'skip') {
  const chosen = selectPlan(plan, existing);
  expect(chosen.problems).toEqual([]);
  return planOperations(chosen, new Map(), []).map((op) => {
    const v = validateOperation(op);
    expect(v).toMatchObject({ ok: true });
    return (v as { op: EditOperation }).op;
  });
}

/** Apply the plan as the commit does, skipping the posts already here unless `existing` says to update them. */
const commit = (state: ProjectState, plan: ReturnType<typeof planPostImport>, existing: 'skip' | 'update' = 'skip') =>
  applyOperations(state, batch(plan, existing)).state;

/** Each entry's title, by collection. */
const titles = (s: ProjectState) =>
  Object.fromEntries(
    Object.entries(s.collections)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, c]) => [id, Object.values(c.entries).map((e) => e.title)])
  );
const entry = (s: ProjectState, title: string) =>
  Object.values(s.collections)
    .flatMap((c) => Object.values(c.entries))
    .find((e) => e.title === title)!;

describe('a Polylang export’s posts in their own languages (#6313)', () => {
  it('gives each other language’s posts a collection of their own, linked as translations, with each post’s versions', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', { frontPage: 'replace', settings: ['language'] });
    expect(plan.problems).toEqual([]);
    expect(plan.editions).toMatchObject({
      chosen: true,
      sets: 1,
      editions: [
        { id: 'posts-fr', name: 'Posts (French)', route: '/fr/blog/', language: 'fr-FR', create: true, posts: 1 },
        { id: 'posts-ar', name: 'Posts (Arabic)', route: '/ar/blog/', language: 'ar', create: true, posts: 2 }
      ]
    });
    // No post says it keeps a language other than its own.
    expect(plan.posts.flatMap((p) => p.notes).filter((n) => n.startsWith('Polylang'))).toEqual([]);
    const after = commit(s, plan);
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);
    expect(titles(after)).toEqual({
      posts: ['Harbour voices'],
      'posts-ar': ['أصوات الميناء', 'قصة الصياد'],
      'posts-fr': ['Voix du port']
    });
    // Each collection is in its language, and Arabic runs right to left, entry pages and all.
    const c = after.collections;
    expect(collectionLanguage(after, c['posts-fr'].settings)).toBe('fr-FR');
    expect(collectionLanguage(after, c['posts-ar'].settings)).toBe('ar');
    expect(collectionDirection(after, c['posts-ar'].settings)).toBe('rtl');
    expect(collectionLanguage(after, c.posts.settings)).toBe('en-US');
    expect(routeDirections(after)).toEqual(expect.arrayContaining([['/ar/blog/aswat', 'rtl']]));
    expect(routeLanguages(after)).toEqual(expect.arrayContaining([['/fr/blog/voix-du-port', 'fr-FR']]));
    // The collections are versions of each other, and so are the story's three posts; the Arabic-only story is no one's.
    expect(translationGroup(c['posts-fr'].settings)).toBe(translationGroup(c.posts.settings));
    expect(translationGroup(c['posts-ar'].settings)).toBe(translationGroup(c.posts.settings));
    const story = translationGroup(entry(after, 'Harbour voices'));
    expect(story).toBeTruthy();
    expect([translationGroup(entry(after, 'Voix du port')), translationGroup(entry(after, 'أصوات الميناء'))]).toEqual([story, story]);
    expect(translationGroup(entry(after, 'قصة الصياد'))).toBeUndefined();
    // Each version's page names the others for search engines, once the site has a public address.
    const published = applyOperations(after, [{ type: 'site.update', baseUrl: 'https://harbour.example' }]).state;
    const alternates = (title: string) =>
      collectionAlternates(published, `entry:${entry(published, title).id}`)
        .map((a) => `${a.language} ${a.route}`)
        .sort();
    for (const title of ['Harbour voices', 'Voix du port', 'أصوات الميناء'])
      expect(alternates(title)).toEqual([
        'ar /ar/blog/aswat/',
        'en-US /blog/harbour-voices/',
        'fr-FR /fr/blog/voix-du-port/',
        'x-default /blog/harbour-voices/'
      ]);
    expect(alternates('قصة الصياد')).toEqual([]);
    // Each keeps its old address working.
    expect(Object.fromEntries(plan.posts.map((p) => [p.title, p.redirectFrom]))).toEqual({
      'Harbour voices': '/2026/11/harbour-voices/',
      'Voix du port': '/fr/2026/11/voix-du-port/',
      'أصوات الميناء': '/ar/2026/11/aswat/',
      'قصة الصياد': '/ar/2026/11/sayyad/'
    });
    // A category's terms are its language's collection's, and its old archive goes to that collection's archive.
    expect(Object.values(c['posts-ar'].settings.taxonomies.categories.terms).map((t) => t.label)).toEqual(['qisas']);
    expect(Object.values(c['posts-fr'].settings.taxonomies.categories.terms).map((t) => t.label)).toEqual(['recits']);
    const archived = (from: string) => (after.site.redirects ?? []).find((r) => r.from === from);
    expect(archived('/category/qisas/')).toMatchObject({ to: '/ar/blog/category/qisas/', archiveOf: 'posts-ar' });
    expect(archived('/category/stories/')).toMatchObject({ to: '/blog/category/stories/', archiveOf: 'posts' });
    // The review says so too.
    expect(plan.archiveRedirects.find((r) => r.from === '/category/qisas/')).toMatchObject({
      to: '/ar/blog/category/qisas/',
      archiveOf: 'posts-ar'
    });
    // The review shows where each language's posts go.
    const preview = postImportPreview('r', plan);
    expect(preview.editions).toEqual({
      collections: [
        { name: 'Posts (French)', route: '/fr/blog/', language: 'fr-FR', create: true, posts: 1 },
        { name: 'Posts (Arabic)', route: '/ar/blog/', language: 'ar', create: true, posts: 2 }
      ],
      chosen: true,
      sets: 1
    });
    expect(preview.translations).toMatchObject({ posts: 0 });
    expect(preview.posts.map((p) => p.route)).toEqual([
      '/blog/harbour-voices/',
      '/fr/blog/voix-du-port/',
      '/ar/blog/aswat/',
      '/ar/blog/sayyad/'
    ]);
  });

  it('finds the posts in their languages’ collections when the same site is imported again', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const after = commit(
      s,
      planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', { frontPage: 'replace', settings: ['language'] })
    );
    const again = planPostImport(after, await read(exportOf(ITEMS), after), '2026-11-24');
    expect(again.problems).toEqual([]);
    // Every post is here already: no collection is offered, and each is where it is.
    expect(postImportPreview('r', again).editions).toBeUndefined();
    expect(again.editions!.editions.map((e) => [e.id, e.create, e.posts])).toEqual([
      ['posts-fr', false, 0],
      ['posts-ar', false, 0]
    ]);
    expect(again.posts.map((p) => [p.title, p.collectionId, !!p.existing])).toEqual([
      ['Harbour voices', undefined, true],
      ['Voix du port', 'posts-fr', true],
      ['أصوات الميناء', 'posts-ar', true],
      ['قصة الصياد', 'posts-ar', true]
    ]);
    for (const mode of ['skip', 'update'] as const) {
      const chosen = selectPlan(again, mode);
      checkPlan(after, chosen);
      expect(chosen.problems).toEqual([]);
    }
    const updated = commit(after, again, 'update');
    expect(titles(updated)).toEqual(titles(after));
    expect(translationGroup(entry(updated, 'Voix du port'))).toBe(translationGroup(entry(after, 'Voix du port')));
    // The site's next export adds a story in two languages, and files the French oral history under a new category.
    const more = [
      ...ITEMS.filter((x) => !x.includes('<wp:post_id>21<')),
      item('post', 21, 'Voix du port', '/fr/2026/11/voix-du-port/', 'fr', 'pll_story', 'memoire'),
      item('post', 24, 'Harbour voices, part two', '/2026/11/part-two/', 'en', 'pll_two'),
      item('post', 25, 'Suite', '/fr/2026/11/suite/', 'fr', 'pll_two')
    ];
    const next = planPostImport(updated, await read(exportOf(more), updated), '2026-11-24');
    expect(next.problems).toEqual([]);
    expect(next.editions!.editions.map((e) => [e.id, e.create, e.posts])).toEqual([
      ['posts-fr', false, 1],
      ['posts-ar', false, 0]
    ]);
    const last = commit(updated, next, 'update');
    expect(validateState(last).filter((d) => d.severity === 'error')).toEqual([]);
    expect(titles(last)['posts-fr']).toEqual(['Voix du port', 'Suite']);
    expect(Object.keys(last.collections).sort()).toEqual(['posts', 'posts-ar', 'posts-fr']);
    expect(translationGroup(entry(last, 'Suite'))).toBeTruthy();
    expect(translationGroup(entry(last, 'Suite'))).toBe(translationGroup(entry(last, 'Harbour voices, part two')));
    // The French collection has the new category its post already here is filed under once it is updated.
    const terms = last.collections['posts-fr'].settings.taxonomies.categories.terms;
    const memoire = Object.keys(terms).find((id) => terms[id].label === 'memoire');
    expect(memoire).toBeTruthy();
    expect(entry(last, 'Voix du port').terms.categories).toContain(memoire);
  });

  it('links a new post to its version an earlier import brought', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const first = [item('post', 30, 'Journal de pêche', '/fr/2026/11/journal/', 'fr', 'pll_log')];
    const before = commit(s, planPostImport(s, await read(exportOf(first), s), '2026-11-24', { settings: ['language'] }));
    expect(titles(before)).toEqual({ posts: [], 'posts-fr': ['Journal de pêche'] });
    // The English version comes later, in the collection's own language: it joins the French one.
    const next = [...first, item('post', 31, 'Fishing log', '/2026/11/log/', 'en', 'pll_log')];
    const plan = planPostImport(before, await read(exportOf(next), before), '2026-11-24');
    expect(plan.problems).toEqual([]);
    const log = plan.posts.find((p) => p.title === 'Fishing log')!;
    expect(plan.editions!.links).toEqual([{ collectionId: 'posts', entryId: log.entryId, to: entry(before, 'Journal de pêche').id }]);
    const after = commit(before, plan);
    expect(translationGroup(entry(after, 'Fishing log'))).toBeTruthy();
    expect(translationGroup(entry(after, 'Fishing log'))).toBe(translationGroup(entry(after, 'Journal de pêche')));
  });

  it('puts a language’s posts in the version of the collection already in that language', async () => {
    const s = applyOperations(createStarterState('business', 'Harbour', false), [
      { type: 'collection.create', collectionId: 'posts' },
      {
        type: 'collection.create',
        collectionId: 'journal',
        name: 'Journal',
        route: '/journal/',
        language: 'fr-FR',
        linkTranslationTo: 'posts'
      }
    ] as EditOperation[]).state;
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', { frontPage: 'replace', settings: ['language'] });
    expect(plan.problems).toEqual([]);
    expect(plan.editions!.editions.map((e) => [e.id, e.create])).toEqual([
      ['journal', false],
      ['posts-ar', true]
    ]);
    const after = commit(s, plan);
    expect(titles(after).journal).toEqual(['Voix du port']);
    // Its category is added to the journal's own.
    expect(Object.values(after.collections.journal.settings.taxonomies.categories.terms).map((t) => t.label)).toEqual(['recits']);
    expect(translationGroup(after.collections['posts-ar'].settings)).toBe(translationGroup(after.collections.posts.settings));

    // Imported again with the English post tagged, updating them: the French post is given no tag, in a grouping the
    // journal is given too.
    const tagged = ITEMS.map((i) =>
      i.includes('<wp:post_id>20<')
        ? i.replace('<content:encoded>', '<category domain="post_tag" nicename="sea"><![CDATA[sea]]></category><content:encoded>')
        : i
    );
    const again = planPostImport(after, await read(exportOf(tagged), after), '2026-11-25', {
      frontPage: 'replace',
      settings: ['language']
    });
    const updated = commit(after, again, 'update');
    expect(validateState(updated).filter((d) => d.severity === 'error')).toEqual([]);
    expect(Object.keys(updated.collections.journal.settings.taxonomies).sort()).toEqual(['categories', 'tags']);
    expect(entry(updated, 'Harbour voices').terms?.tags).toEqual(['sea']);
  });

  it('keeps an old archive address that is its language’s archive’s, and links the posts to that archive', async () => {
    const s = createStarterState('business', 'Harbour', false);
    // The French post links to its category, whose old address (a category base of "fr/blog/category") is its archive's
    // in the French collection.
    const linked = ITEMS.map((i) =>
      i.includes('<wp:post_id>21<')
        ? i.replace('<p>Voix du port.</p>', '<p>Voix du port, <a href="https://old.example/fr/blog/category/recits/">récits</a>.</p>')
        : i
    );
    const source = await read(exportOf(linked), s);
    source.wordpressFolders = { category: 'fr/blog/category', tag: 'tag', author: 'author' };
    const plan = planPostImport(s, source, '2026-11-24', { frontPage: 'replace', settings: ['language'] });
    expect(plan.problems).toEqual([]);
    expect(plan.archiveRedirects.find((r) => r.from === '/fr/blog/category/recits/')).toBeUndefined();
    expect(plan.archiveSeen?.find((a) => a.address === '/fr/blog/category/recits/')).toMatchObject({
      status: 'matched',
      archiveOf: 'posts-fr'
    });
    // The French category's archive is the French collection's, which the link goes to.
    const french = plan.posts.find((p) => p.title === 'Voix du port')!;
    expect(french.body.flatMap((b) => ('spans' in b ? b.spans : [])).flatMap((sp) => (sp.link ? [sp.link] : []))).toEqual([
      { type: 'collection', target: 'posts-fr', term: { taxonomy: 'categories', id: 'recits' } }
    ]);
    const after = commit(s, plan);
    expect(validateState(after).filter((d) => d.severity === 'error')).toEqual([]);

    // Under a category, its old address in the French archive's folders leads to its archive there, as the French
    // collection's own; in the posts' collection's, it can't lead to the French collection's archive.
    for (const [base, sent] of [
      ['fr/blog/category', { to: '/fr/blog/category/recits/', archiveOf: 'posts-fr' }],
      ['blog/category', undefined]
    ] as const) {
      const nested = await read(exportOf(linked), s);
      nested.wordpressFolders = { category: base, tag: 'tag', author: 'author' };
      nested.categoryPaths = { recits: 'mer/recits' };
      const p = planPostImport(s, nested, '2026-11-24', { frontPage: 'replace', settings: ['language'] });
      expect(p.problems).toEqual([]);
      const from = `/${base}/mer/recits/`;
      if (sent) expect(p.archiveRedirects.find((r) => r.from === from)).toMatchObject(sent);
      else expect(p.archiveRedirects.find((r) => r.from === from)).toBeUndefined();
      expect(validateState(commit(s, p)).filter((d) => d.severity === 'error')).toEqual([]);
    }
  });

  it('keeps every post in the collection, in its language, when the author unticks it', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', {
      frontPage: 'replace',
      settings: ['language'],
      editions: false
    });
    expect(plan.editions).toMatchObject({ chosen: false, links: [], sets: 0 });
    expect(plan.posts.every((p) => !p.collectionId)).toBe(true);
    expect(postImportPreview('r', plan).editions).toMatchObject({ chosen: false });
    expect(postImportPreview('r', plan).translations).toMatchObject({ posts: 3 });
    const after = commit(s, plan);
    expect(Object.keys(after.collections)).toEqual(['posts']);
    expect(Object.values(after.collections.posts.entries).every((e) => !translationGroup(e))).toBe(true);
  });

  it('can’t give the posts collections of their own when the import puts the collection in another language', async () => {
    // The posts go into a collection under the French Home the import links to Home: French once the pages are in.
    const s = applyOperations(createStarterState('business', 'Harbour', false), [
      { type: 'collection.create', collectionId: 'journal', name: 'Journal', route: '/fr/journal/' }
    ] as EditOperation[]).state;
    const plan = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', { frontPage: 'replace', collectionId: 'journal' });
    expect(plan.problems).toContainEqual(
      expect.stringContaining('Each language’s posts can’t have a collection of its own: Journal would be in French')
    );
    const kept = planPostImport(s, await read(exportOf(ITEMS), s), '2026-11-24', {
      frontPage: 'replace',
      collectionId: 'journal',
      editions: false
    });
    expect(kept.problems).toEqual([]);
  });

  it('offers no collection in Content mode, which leaves how the site is arranged alone', async () => {
    const s = createStarterState('business', 'Harbour', false);
    const content = { ...s, manifest: { ...s.manifest, editingMode: 'content' } } as ProjectState;
    const plan = planPostImport(content, await read(exportOf(ITEMS), content), '2026-11-24', { frontPage: 'replace' });
    expect(plan.editions).toBeUndefined();
    expect(plan.posts.every((p) => !p.collectionId)).toBe(true);
  });
});
