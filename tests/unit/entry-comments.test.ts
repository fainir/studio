/**
 * Comments under an entry's page (#5779, generator/comments.ts): the region a collection with comments gives its entries'
 * pages after their layout, with the thread (the collection's ID and the entry's own), the canonical address, title,
 * language and palette its provider is told of; the scripts those pages keep for it; the consent it waits for on a site
 * that asks (the banner, its fingerprint, the visitor text and the assistant's review); the editor's preview, which loads
 * no provider; and the handover README. The provider is a fixture; each shipped provider has tests of its own. How the region
 * mounts and takes the comments away in a browser is entry-comments-browser.test.ts.
 */
import { compile } from 'svelte/compiler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { CollectionComments, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { RUNTIME_DIR, entryFile, generateProject, publishedHead } from '@generator/index';
import { archiveFile } from '@generator/archive';
import { COMMENT_REGION_FILE, commentClientFile, commentServices, entryComments } from '@generator/comments';
import { showsConsent } from '@generator/privacy-consent';
import { consentChange } from '@pipeline/consent-review';
import { archivePages } from '@shared/archives';
import { isDraftEntry, siteEntries } from '@shared/collections';
import { commentThread, registerCommentAdapter } from '@shared/comments';
import { CONSENT_PURPOSE_ATTRS } from '@shared/integrations';
import { isGeneratedReadme, projectReadme } from '../../src/main/export';
import { projectHandover } from '../../src/main/handover';
import { FIXTURE_CLIENT, FIXTURE_COMMENTS, HOSTED_COMMENTS } from './fixtures/comment-adapter';

let unregister: Array<() => void> = [];
beforeAll(() => {
  unregister = [registerCommentAdapter(FIXTURE_COMMENTS), registerCommentAdapter(HOSTED_COMMENTS)];
});
afterAll(() => unregister.forEach((u) => u()));

const HOST = 'https://comments.example.com';
const REGION = `${RUNTIME_DIR}/${COMMENT_REGION_FILE}`;
const CLIENT = `${RUNTIME_DIR}/${commentClientFile('fixture-comments')}`;
const on = (more: Partial<CollectionComments> = {}, settings: Record<string, string> = {}): CollectionComments => ({
  provider: 'fixture-comments',
  enabled: true,
  clickToLoad: true,
  settings: { host: HOST, siteId: 'journal', ...settings },
  ...more
});
const apply = (s: ProjectState, ops: EditOperation[]) => applyOperations(s, ops).state;
const comments = (collectionId: string, value: CollectionComments | null): EditOperation =>
  ({ type: 'collection.update', collectionId, comments: value }) as EditOperation;
/** The Journal starter (a blog whose posts and archives are plain HTML), its posts with `value`'s comments. */
const journal = (value: CollectionComments | null = on()) =>
  apply(createStarterState('journal', 'Studio', false), [comments('journal', value)]);
const asking = (s: ProjectState) => apply(s, [{ type: 'site.update', privacyConsent: true }]);
const moduleOf = (file: string) => file.replace('+page.svelte', '+page.js');
const live = (s: ProjectState) => siteEntries(s).filter((e) => !isDraftEntry(e.entry));
/** The props the region is given on a page, by name, as written. */
function regionProps(page: string): Record<string, string> {
  const at = page.indexOf('<So_CommentRegion');
  const tag = page.slice(at, page.indexOf('/>', at));
  return Object.fromEntries([...tag.matchAll(/^\t(\w+)=\{(.*)\}$/gm)].map((m) => [m[1], m[2]]));
}
/** The fingerprint of what waits for the visitor's Analytics answer, as the published head holds it. */
const policy = (s: ProjectState) =>
  (JSON.parse(/POLICY = (\{[^}]*\})/.exec(publishedHead(s))?.[1] ?? '{}') as { analytics?: string }).analytics;

describe('an entry page of a collection with comments', () => {
  it('shows the region after the layout, told the thread, address, title, language and palette, and keeps its scripts', () => {
    const s = journal();
    const files = generateProject(s);
    const [first, second] = live(s);
    const page = files.get(entryFile(first.route))!;
    // After everything the layout shows, and before only the article's own styles.
    const region = page.indexOf('<So_CommentRegion');
    expect(region).toBeGreaterThan(page.indexOf('</svelte:head>'));
    expect(page.slice(page.indexOf('/>', region) + 2).trim()).toMatch(/^(?:<style>[\s\S]*<\/style>)?$/);
    expect(page).toContain(`import So_CommentRegion from "../../../lib/siteorigin/runtime/${COMMENT_REGION_FILE}";`);
    expect(regionProps(page)).toEqual({
      provider: '"Fixture Comments"',
      load: `() => import("../../../lib/siteorigin/runtime/${commentClientFile('fixture-comments')}")`,
      collectionId: '"journal"',
      entryId: JSON.stringify(first.entry.id),
      url: 'null',
      title: JSON.stringify(first.entry.title),
      language: '"en"',
      scheme: '"light"',
      settings: JSON.stringify({ host: HOST, siteId: 'journal' }),
      clickToLoad: 'true'
    });
    // Each entry its own thread.
    expect(regionProps(files.get(entryFile(second.route))!).entryId).toBe(JSON.stringify(second.entry.id));
    // The region and the provider's client are in the website; the client is the adapter's own module.
    expect(files.get(REGION)).toContain('const ASKS = !dev && false;');
    expect(files.get(CLIENT)).toContain(FIXTURE_CLIENT);
    // Entry pages keep their scripts, so the region mounts and is taken away; the archives stay plain HTML.
    for (const { route } of live(s)) expect(files.has(moduleOf(entryFile(route))), route).toBe(false);
    for (const { route } of archivePages(s)) expect(files.get(moduleOf(archiveFile(route))), route).toContain('export const csr = false;');
    // Both the region and the page are Svelte that compiles, for the browser and the server.
    for (const generate of ['client', 'server'] as const) {
      compile(files.get(REGION)!, { filename: COMMENT_REGION_FILE, generate, runes: true });
      compile(page, { filename: '+page.svelte', generate, runes: true });
    }
  });

  it('shows none for comments turned off, a setting that can’t be used, a draft, or a collection without entry pages', () => {
    const plain = generateProject(journal(null));
    const cases: Array<[string, ProjectState]> = [
      ['off', journal(on({ enabled: false }))],
      [
        'unknown provider',
        (() => {
          const s = structuredClone(journal(null));
          s.collections.journal.settings.comments = { ...on(), provider: 'gone' };
          return s;
        })()
      ],
      [
        'missing setting',
        (() => {
          const s = structuredClone(journal(null));
          s.collections.journal.settings.comments = on({}, { siteId: '' });
          return s;
        })()
      ]
    ];
    for (const [name, s] of cases) {
      const files = generateProject(s);
      for (const { route } of siteEntries(s)) {
        expect(files.get(entryFile(route)), name).not.toContain('So_CommentRegion');
        expect(files.get(moduleOf(entryFile(route))), name).toBe(plain.get(moduleOf(entryFile(route))));
      }
      expect(files.has(REGION), name).toBe(false);
      expect(files.has(CLIENT), name).toBe(false);
      expect(commentServices(s), name).toEqual([]);
    }
    // No entry pages: nothing to show them on.
    const pageless = structuredClone(journal());
    pageless.collections.journal.settings.pages = { ...pageless.collections.journal.settings.pages!, detail: false };
    expect(entryComments(pageless, 'journal', live(journal())[0].entry.id)).toBeNull();
    expect(generateProject(pageless).has(REGION)).toBe(false);
    // A draft's page shows none on the website: it never goes there. Its preview shows where they go.
    const s = journal();
    const draft = apply(s, [{ type: 'entry.update', collectionId: 'journal', entryId: live(s)[0].entry.id, draft: true }]);
    const route = siteEntries(draft).find((e) => isDraftEntry(e.entry))!.route;
    expect(generateProject(draft).get(entryFile(route))).not.toContain('So_CommentRegion');
    expect(generateProject(draft, { instrument: true }).get(entryFile(route))).toContain(
      '<So_CommentRegion provider={"Fixture Comments"} />'
    );
    // With every entry a draft, the region is still the project's own file, which the preview's copy stands in for (a
    // file the preview alone had would go as obsolete); the website has no provider's client.
    const drafts = structuredClone(s);
    for (const e of Object.values(drafts.collections.journal.entries)) e.draft = true;
    const [site, preview] = [generateProject(drafts), generateProject(drafts, { instrument: true })];
    expect(site.has(REGION)).toBe(true);
    expect(preview.get(REGION)).toContain('The editor doesn’t load them.');
    expect(preview.get(entryFile(route))).toContain(
      `import So_CommentRegion from "../../../lib/siteorigin/runtime/${COMMENT_REGION_FILE}";`
    );
    expect(site.has(CLIENT)).toBe(false);
  });

  it('keeps an entry’s thread when its address changes, and tells its provider its canonical address', () => {
    const s = apply(journal(), [{ type: 'site.update', baseUrl: 'https://studio.example/blog' }]);
    const [first] = live(s);
    const before = regionProps(generateProject(s).get(entryFile(first.route))!);
    expect(before.url).toBe(JSON.stringify(`https://studio.example/blog${first.route}/`.replace(/\/\/$/, '/')));
    const moved = apply(s, [{ type: 'entry.update', collectionId: 'journal', entryId: first.entry.id, slug: 'a-new-address' }]);
    const entry = siteEntries(moved).find((e) => e.entry.id === first.entry.id)!;
    expect(entry.route).not.toBe(first.route);
    const after = regionProps(generateProject(moved).get(entryFile(entry.route))!);
    expect([after.collectionId, after.entryId]).toEqual([before.collectionId, before.entryId]);
    expect(after.url).toContain('a-new-address');
    expect(commentThread('journal', first.entry.id)).toBe(`journal/${first.entry.id}`);
    // An address the author gives as canonical is the one the provider is told.
    const canonical = structuredClone(s);
    canonical.collections.journal.entries[first.entry.id].seo = { canonical: 'https://elsewhere.example/post' };
    expect(regionProps(generateProject(canonical).get(entryFile(first.route))!).url).toBe('"https://elsewhere.example/post"');
  });

  it('tells the region how to read the palette: a site with one says which, a site with two follows the page', () => {
    const s = journal();
    const route = entryFile(live(s)[0].route);
    expect(regionProps(generateProject(s).get(route)!).scheme).toBe('"light"');
    for (const mode of ['system', 'toggle'] as const) {
      const two = structuredClone(s);
      two.tokens.colorSchemeMode = mode;
      expect(regionProps(generateProject(two).get(route)!).scheme).toBe(JSON.stringify(mode));
    }
    const dark = structuredClone(s);
    dark.tokens.overrides['color.background'] = '#101418';
    expect(regionProps(generateProject(dark).get(route)!).scheme).toBe('"dark"');
    // A see-through background shows what is under it, which the site can't say: light.
    for (const seeThrough of ['#0000000d', '#000000f0']) {
      dark.tokens.overrides['color.background'] = seeThrough;
      expect(regionProps(generateProject(dark).get(route)!).scheme, seeThrough).toBe('"light"');
    }
  });
});

describe('the editor’s preview of comments', () => {
  it('names the provider where they go and loads none of its code', () => {
    const s = asking(journal());
    const dev = generateProject(s, { instrument: true });
    const page = dev.get(entryFile(live(s)[0].route))!;
    expect(page).toContain('<So_CommentRegion provider={"Fixture Comments"} />');
    expect(page).not.toContain(HOST);
    expect(page).not.toContain('import(');
    const region = dev.get(REGION)!;
    expect(region).toContain('show here on your published site. The editor doesn’t load them.');
    expect(region).toContain('aria-label="Comments"');
    for (const never of ['import(', 'fetch', 'mount', 'consent', 'fixture-comments', HOST]) expect(region).not.toContain(never);
    expect(dev.has(CLIENT)).toBe(false);
    expect([...dev.values()].some((f) => f.includes(FIXTURE_CLIENT))).toBe(false);
    compile(region, { filename: COMMENT_REGION_FILE, generate: 'client', runes: true });
  });
});

describe('consent for comments', () => {
  it('shows the banner on a site whose only outside code is comments, and makes the region wait for a yes', () => {
    const s = asking(journal());
    expect(showsConsent(asking(journal(null)))).toBe(false);
    expect(showsConsent(s)).toBe(true);
    // The region reads the visitor's answer itself: no tag waits in the head, only the script that asks.
    expect(publishedHead(s)).toContain('data-so-consent-ui');
    expect(publishedHead(s)).not.toContain('<template');
    const files = generateProject(s);
    // The layout shows the banner and the Privacy settings button (on the website, never under `vite dev`).
    const layout = files.get('src/routes/+layout.svelte')!;
    expect(layout).toContain('<section class="so-consent"');
    expect(layout).toContain('data-so-consent="settings"');
    expect(generateProject(asking(journal(null))).get('src/routes/+layout.svelte')).not.toContain('so-consent');
    expect(files.get(REGION)).toContain('const ASKS = !dev && true;');
    expect(files.get(REGION)).toContain('data-so-consent="open"');
    // They go by the visitor's Analytics answer, as embedded widgets do, whatever a site with advertising asks besides.
    expect(files.get(REGION)).toContain(`getAttribute('${CONSENT_PURPOSE_ATTRS.analytics}') === 'accept'`);
    // The consent script gives focus back to the region whose button opened the banner.
    expect(publishedHead(s)).toContain('[data-so-comments]');
    // Comments on a draft-only collection wait for nothing: no page shows them.
    const drafts = structuredClone(s);
    for (const e of Object.values(drafts.collections.journal.entries)) e.draft = true;
    expect(showsConsent(drafts)).toBe(false);
  });

  it('asks again for another provider or another address, never for another collection, title or click-to-load', () => {
    const s = asking(journal());
    const base = policy(s);
    expect(base).toMatch(/^[0-9a-f]{16}$/);
    expect(policy(asking(journal(on({}, { host: 'https://talk.example.org' }))))).not.toBe(base);
    const hosted = asking(journal({ provider: 'hosted-comments', enabled: true, clickToLoad: true, settings: { shortname: 'studio' } }));
    expect(policy(hosted)).not.toBe(base);
    // Another provider at the very same addresses asks again too.
    const twin = registerCommentAdapter({ ...FIXTURE_COMMENTS, id: 'twin-comments', name: 'Twin Comments' });
    try {
      expect(policy(asking(journal(on({ provider: 'twin-comments' }))))).not.toBe(base);
    } finally {
      twin();
    }
    expect(policy(asking(journal(on({ clickToLoad: false }))))).toBe(base);
    const [first] = live(s);
    expect(policy(apply(s, [{ type: 'entry.update', collectionId: 'journal', entryId: first.entry.id, title: 'Renamed' }]))).toBe(base);
    const second = apply(s, [
      { type: 'collection.create', collectionId: 'notes', name: 'Notes' },
      { type: 'entry.create', collectionId: 'notes', entryId: 'en_note', title: 'Note', publishedAt: '2026-01-02', draft: false },
      comments('notes', on({}, { siteId: 'notes' }))
    ]);
    expect(commentServices(second)).toEqual([
      { provider: 'fixture-comments', name: 'Fixture Comments', origins: ['https://cdn.fixture-comments.example', HOST] }
    ]);
    expect(policy(second)).toBe(base);
  });

  it('gives visitors the comments’ words only on a site that shows them, and the consent note only where it asks', () => {
    const text = (s: ProjectState) => generateProject(s).get(`${RUNTIME_DIR}/visitor-text.js`)!;
    const none = text(journal(null));
    for (const key of ['commentsTitle', 'commentsLoad', 'commentsFrom', 'commentsConsent']) expect(none).not.toContain(key);
    const free = text(journal());
    expect(free).toContain('"commentsTitle": "Comments"');
    expect(free).toContain('"commentsLoad": "Load comments"');
    expect(free).toContain('"commentsFrom": "Comments are provided by {provider}."');
    expect(free).not.toContain('commentsConsent');
    expect(text(asking(journal()))).toContain('"commentsConsent": "Comments are provided by {provider}.');
  });

  it('is asked of the author before the assistant stops it, naming each provider and the addresses it loads from', () => {
    const s = asking(journal());
    const off = (state: ProjectState) => consentChange(state, apply(state, [{ type: 'site.update', privacyConsent: false }]));
    expect(off(asking(journal(null)))).toBeNull();
    const change = off(s)!;
    expect(change.loads).toEqual(['comments from Fixture Comments (https://cdn.fixture-comments.example, https://comments.example.com)']);
    expect(off(asking(journal(on({}, { host: 'https://talk.example.org' }))))!.key).not.toBe(change.key);
    // A batch that turns comments off with consent releases nothing.
    expect(consentChange(s, apply(s, [{ type: 'site.update', privacyConsent: false }, comments('journal', null)]))).toBeNull();
  });
});

describe('the handover README’s comments', () => {
  const trees = (s: ProjectState) => s.site.pageOrder.map((id) => ({ tree: s.pages[id], label: s.pages[id].title }));

  it('names each collection with comments, its provider and its self-hosted address, and nothing else of its settings', () => {
    expect(projectHandover(journal(null), [])).not.toContain('### Comments');
    expect(projectHandover(journal(on({ enabled: false })), [])).not.toContain('### Comments');
    const s = apply(journal(on({}, { theme: 'secret-theme-name' })), [
      { type: 'collection.create', collectionId: 'notes', name: 'Notes' },
      comments('notes', { provider: 'hosted-comments', enabled: true, clickToLoad: false, settings: { shortname: 'studio-notes' } })
    ]);
    const section = projectHandover(s, trees(s));
    expect(section).toContain(
      [
        '### Comments',
        '',
        'The comments under each collection’s entries, by the service that shows them. The service’s account holds the comments and their moderation, and a self-hosted one runs on a server of its own, so both must be handed over too:',
        '',
        `- Journal: Fixture Comments, self-hosted at \`${HOST}\``,
        '- Notes: Hosted Comments (no entry is published yet, so no page shows them)',
        ''
      ].join('\n')
    );
    for (const never of ['secret-theme-name', 'studio-notes', 'journal’s']) expect(section).not.toContain(never);
    // A collection whose entries have no pages of their own keeps its comments' account all the same.
    const pageless = structuredClone(s);
    pageless.collections.journal.settings.pages = { ...pageless.collections.journal.settings.pages!, detail: false };
    expect(projectHandover(pageless, trees(pageless))).toContain(
      `- Journal: Fixture Comments, self-hosted at \`${HOST}\` (the collection has no entry pages, so no page shows them)`
    );
    expect(section.indexOf('### Comments')).toBeLessThan(section.indexOf('### External data sources'));
    const readme = projectReadme('Studio', false, undefined, true, true, null, false, false, section);
    expect(isGeneratedReadme(readme)).toBe(true);
  });
});
