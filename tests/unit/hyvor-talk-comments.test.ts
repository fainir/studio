/**
 * Hyvor Talk comments (#5799, shared/comments-hyvor-talk.ts): the settings it takes, pasted embed code included, where it
 * loads from as consent, hidden windows and the handover README have it, and its client in the website and not in the
 * editor. How it draws and changes threads in a browser is hyvor-talk-comments-browser.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { CollectionComments, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { commentHostChange } from '@engine/comment-review';
import { RUNTIME_DIR, generateProject } from '@generator/index';
import { commentClientFile, commentConsentHosts, commentServices } from '@generator/comments';
import { checkCollectionComments, commentAdapter, commentOrigins } from '@shared/comments';
import { quietRequest } from '@shared/integrations';
import { projectHandover } from '../../src/main/handover';

const HYVOR = 'https://talk.hyvor.com';
const on = (settings: Record<string, string> = {}): CollectionComments => ({
  provider: 'hyvor-talk',
  enabled: true,
  clickToLoad: true,
  settings: { websiteId: '1234', ...settings }
});
const apply = (s: ProjectState, ops: EditOperation[]) => applyOperations(s, ops).state;
const journal = (value: CollectionComments | null): ProjectState =>
  apply(createStarterState('journal', 'Studio', false), [
    { type: 'collection.update', collectionId: 'journal', comments: value } as EditOperation
  ]);

describe('Hyvor Talk’s settings', () => {
  it('need a numeric Website ID', () => {
    expect(checkCollectionComments(on())).toEqual({ ok: true, value: on() });
    expect(checkCollectionComments(on({ websiteId: '' }))).toEqual({
      ok: false,
      message: 'Hyvor Talk needs its Website ID.',
      field: 'settings.websiteId'
    });
    for (const websiteId of ['my-blog', '0', '012', '12.5', '-4', '1e3', '1'.repeat(16), 'YOUR_WEBSITE_ID'])
      expect(checkCollectionComments(on({ websiteId }))).toMatchObject({ ok: false, field: 'settings.websiteId' });
  });

  it('keep the Website ID out of pasted embed code', () => {
    for (const pasted of [
      '<script async src="https://talk.hyvor.com/embed/embed.js" type="module"></script>\n<hyvor-talk-comments website-id="1234" page-id=""></hyvor-talk-comments>',
      "<hyvor-talk-comments website-id = '1234'></hyvor-talk-comments>",
      'website-id=1234',
      '<Comments websiteId={1234} />',
      '<!-- <hyvor-talk-comments website-id="999"> --><hyvor-talk-comments website-id="1234">'
    ])
      expect(checkCollectionComments(on({ websiteId: pasted }))).toEqual({ ok: true, value: on() });
    // Two sites, or none, say nothing of which is meant.
    for (const pasted of [
      '<hyvor-talk-comments website-id="1"></hyvor-talk-comments><hyvor-talk-comments website-id="2">',
      '<hyvor-talk-comments website-id="YOUR_WEBSITE_ID">',
      '<hyvor-talk-comments data-website-id="1234">',
      '<hyvor-talk-comments website-id=123-456>'
    ])
      expect(checkCollectionComments(on({ websiteId: pasted }))).toMatchObject({ ok: false, field: 'settings.websiteId' });
  });

  it('take the three loading modes and no other, and keep the ID of a pasted embed as the collection’s', () => {
    for (const loading of ['default', 'manual', 'lazy'])
      expect(checkCollectionComments(on({ loading }))).toEqual({ ok: true, value: on({ loading }) });
    expect(checkCollectionComments(on({ loading: 'eager' }))).toMatchObject({ ok: false, field: 'settings.loading' });
    const s = journal(on({ websiteId: '<hyvor-talk-comments website-id="1234">' }));
    expect(s.collections.journal.settings.comments?.settings).toEqual({ websiteId: '1234' });
  });

  it('come with a link to set the service up', () => {
    expect(commentAdapter('hyvor-talk')?.setup?.url).toMatch(/^https:\/\/hyvor\.com\//);
  });
});

describe('where Hyvor Talk loads from', () => {
  it('is its own origin, counted for consent, left out of hidden windows, and no address for the author to allow', () => {
    expect(commentOrigins(on())).toEqual([HYVOR]);
    expect(commentServices(journal(on()))).toEqual([{ provider: 'hyvor-talk', name: 'Hyvor Talk', origins: [HYVOR] }]);
    expect(commentConsentHosts(journal(on()))).toEqual([`hyvor-talk ${HYVOR}`]);
    expect(quietRequest(`${HYVOR}/embed/embed.js`, 'script')).toBe(true);
    expect(commentHostChange(journal(null), journal(on()))).toBeNull();
  });

  it('is said in the handover README', () => {
    const s = journal(on());
    const readme = projectHandover(
      s,
      s.site.pageOrder.map((id) => ({ tree: s.pages[id], label: s.pages[id].title }))
    );
    expect(readme).toContain('- Journal: Hyvor Talk\n');
  });
});

describe('Hyvor Talk in the generated project', () => {
  const file = `${RUNTIME_DIR}/${commentClientFile('hyvor-talk')}`;
  const regions = (s: ProjectState) =>
    [...generateProject(s).values()].filter((v): v is string => typeof v === 'string' && v.includes('<So_CommentRegion'));

  it('is its client in the website, and nothing of it in the editor', () => {
    const s = journal(on());
    const files = generateProject(s);
    expect(files.get(file)).toContain(`${HYVOR}/embed/embed.js`);
    expect(regions(s).length).toBeGreaterThan(0);
    for (const page of regions(s)) expect(page).toMatch(/load=\{\(\) => import\("[^"]*\/comment-hyvor-talk\.js"\)\}/);
    const editor = generateProject(s, { instrument: true });
    expect(editor.has(file)).toBe(false);
    expect([...editor.values()].filter((v) => typeof v === 'string' && /talk\.hyvor\.com|hyvor-talk-comments/.test(v))).toEqual([]);
  });

  it('keeps an entry’s thread as its address changes', () => {
    const s = journal(on());
    const entryId = Object.keys(s.collections.journal.entries)[0];
    const renamed = apply(s, [{ type: 'entry.update', collectionId: 'journal', entryId, slug: 'a-new-address' } as EditOperation]);
    const ids = (state: ProjectState) =>
      regions(state)
        .map((page) => /entryId=\{("[^"]+")\}/.exec(page)![1])
        .sort();
    expect(ids(renamed)).toEqual(ids(s));
    expect(ids(renamed)).toContain(JSON.stringify(entryId));
  });
});
