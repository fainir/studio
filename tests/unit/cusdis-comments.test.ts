/**
 * Cusdis comments (#5802, shared/comments-cusdis.ts): the settings it takes, the addresses it loads from (Cusdis Cloud,
 * or the author's own server in its place) as the assistant's review, consent, hidden windows and the handover README
 * have them, and its client in the website and not in the editor. How it draws and changes threads in a browser is
 * cusdis-comments-browser.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { CollectionComments, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { commentHostChange, commentHostText } from '@engine/comment-review';
import { RUNTIME_DIR, generateProject } from '@generator/index';
import { commentClientFile, commentConsentHosts, commentServices } from '@generator/comments';
import {
  checkCollectionComments,
  commentAdapter,
  commentOrigins,
  commentOwnOrigins,
  forgetCommentHosts,
  rememberCommentHosts
} from '@shared/comments';
import { quietRequest } from '@shared/integrations';
import { projectHandover } from '../../src/main/handover';

const CLOUD = 'https://cusdis.com';
const HOST = 'https://cusdis.example.org';
const APP_ID = '0f2b9a4e-5c1d-4e8a-9b37-6d1f2a3c4b5e';
const on = (settings: Record<string, string> = {}): CollectionComments => ({
  provider: 'cusdis',
  enabled: true,
  clickToLoad: true,
  settings: { appId: APP_ID, ...settings }
});
const apply = (s: ProjectState, ops: EditOperation[]) => applyOperations(s, ops).state;
const journal = (value: CollectionComments | null): ProjectState =>
  apply(createStarterState('journal', 'Studio', false), [
    { type: 'collection.update', collectionId: 'journal', comments: value } as EditOperation
  ]);

afterEach(() => forgetCommentHosts());

describe('Cusdis’s settings', () => {
  it('need an App ID as Cusdis gives it, and keep a server of the author’s own as its https origin', () => {
    expect(checkCollectionComments(on())).toEqual({ ok: true, value: on() });
    expect(checkCollectionComments(on({ host: ' https://Cusdis.Example.org/ ', theme: 'dark' }))).toEqual({
      ok: true,
      value: on({ host: HOST, theme: 'dark' })
    });
    expect(checkCollectionComments(on({ appId: '' }))).toEqual({
      ok: false,
      message: 'Cusdis needs its App ID.',
      field: 'settings.appId'
    });
    // Cusdis looks the ID up exactly as written.
    for (const appId of [
      'my-blog',
      APP_ID.replace('0f2b', '0g2b'),
      APP_ID.replace('-', ''),
      APP_ID.toUpperCase(),
      APP_ID.slice(1),
      `${APP_ID.slice(0, -1)}"`
    ])
      expect(checkCollectionComments(on({ appId }))).toMatchObject({ ok: false, field: 'settings.appId' });
    for (const host of ['http://cusdis.example.org', `${HOST}/app`, 'https://localhost', 'https://10.0.0.2'])
      expect(checkCollectionComments(on({ host }))).toMatchObject({ ok: false, field: 'settings.host' });
  });

  it('take the three themes and no other', () => {
    for (const theme of ['auto', 'light', 'dark'])
      expect(checkCollectionComments(on({ theme }))).toEqual({ ok: true, value: on({ theme }) });
    expect(checkCollectionComments(on({ theme: 'sepia' }))).toEqual({
      ok: false,
      message: 'Cusdis’s Theme is one of auto, light, dark.',
      field: 'settings.theme'
    });
  });
});

describe('where Cusdis loads from', () => {
  it('is Cusdis Cloud, or the author’s own server in its place', () => {
    expect(commentOrigins(on())).toEqual([CLOUD]);
    expect(commentOrigins(on({ host: HOST }))).toEqual([HOST]);
    // Cusdis Cloud typed as the server is Cusdis Cloud still.
    expect(commentOrigins(on({ host: CLOUD }))).toEqual([CLOUD]);
    expect(commentOwnOrigins(on({ host: CLOUD }))).toEqual([]);
    expect(commentOrigins({ ...on(), enabled: false })).toEqual([]);
    expect(commentOrigins(on({ appId: 'my-blog' }))).toEqual([]);
    const own = journal(on({ host: HOST }));
    expect(commentServices(journal(on()))).toEqual([{ provider: 'cusdis', name: 'Cusdis', origins: [CLOUD] }]);
    expect(commentServices(own)).toEqual([{ provider: 'cusdis', name: 'Cusdis', origins: [HOST] }]);
    // A site with both loads from both.
    const both = apply(own, [
      { type: 'collection.create', collectionId: 'notes', name: 'Notes' },
      { type: 'entry.create', collectionId: 'notes', entryId: 'en_note', title: 'Note', publishedAt: '2026-01-02', draft: false },
      { type: 'collection.update', collectionId: 'notes', comments: on() } as EditOperation
    ]);
    expect(commentServices(both)).toEqual([{ provider: 'cusdis', name: 'Cusdis', origins: [CLOUD, HOST] }]);
  });

  it('asks visitors again when it changes, and not for the same Cusdis Cloud written out', () => {
    const cloud = commentConsentHosts(journal(on()));
    expect(commentConsentHosts(journal(on({ host: HOST })))).not.toEqual(cloud);
    expect(commentConsentHosts(journal(on({ host: CLOUD })))).toEqual(cloud);
  });

  it('is the author’s to allow when the assistant has it load from a server of their own', () => {
    const none = journal(null);
    expect(commentHostChange(none, journal(on()))).toBeNull();
    expect(commentHostChange(none, journal(on({ host: CLOUD })))).toBeNull();
    expect(commentHostChange(none, journal(on({ host: HOST })))?.added).toHaveLength(1);
    const change = commentHostChange(journal(on()), journal(on({ host: HOST })))!;
    expect(change.added).toEqual([{ collection: 'Journal', provider: 'Cusdis', hosts: [HOST] }]);
    expect(commentHostText(change)).toContain(`load Cusdis from ${HOST}`);
    expect(commentHostChange(journal(on({ host: HOST })), journal(on()))).toBeNull();
  });

  it('is left out of SiteOrigin Studio’s hidden windows, Cusdis Cloud always and the author’s server once a build has it', () => {
    expect(quietRequest(`${CLOUD}/js/cusdis.es.js`, 'script')).toBe(true);
    expect(quietRequest(`${HOST}/js/cusdis.es.js`, 'script')).toBe(false);
    rememberCommentHosts(journal(on({ host: HOST })).collections);
    expect(quietRequest(`${HOST}/js/cusdis.es.js`, 'script')).toBe(true);
    expect(quietRequest(`${CLOUD}/js/cusdis.es.js`, 'script')).toBe(true);
  });

  it('is said in the handover README, with the author’s server', () => {
    const readme = (s: ProjectState) =>
      projectHandover(
        s,
        s.site.pageOrder.map((id) => ({ tree: s.pages[id], label: s.pages[id].title }))
      );
    expect(readme(journal(on()))).toContain('- Journal: Cusdis\n');
    expect(readme(journal(on({ host: HOST })))).toContain(`- Journal: Cusdis, self-hosted at \`${HOST}\`\n`);
    for (const value of [on(), on({ host: HOST })]) expect(readme(journal(value))).not.toContain(APP_ID);
  });
});

describe('Cusdis in the generated project', () => {
  const file = `${RUNTIME_DIR}/${commentClientFile('cusdis')}`;

  it('is its client in the website, and nothing of it in the editor', () => {
    const s = journal(on({ host: HOST }));
    const files = generateProject(s);
    expect(files.get(file)).toContain(commentAdapter('cusdis')!.client);
    const pages = [...files.values()].filter((v): v is string => typeof v === 'string' && v.includes('<So_CommentRegion'));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(page).toMatch(/load=\{\(\) => import\("[^"]*\/comment-cusdis\.js"\)\}/);
      expect(page).toContain(`settings={${JSON.stringify({ appId: APP_ID, host: HOST })}}`);
    }
    const editor = generateProject(s, { instrument: true });
    expect(editor.has(file)).toBe(false);
    expect([...editor.values()].filter((v) => typeof v === 'string' && /cusdis_thread|cusdis\.es\.js/.test(v))).toEqual([]);
  });
});
