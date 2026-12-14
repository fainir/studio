/**
 * An old address something else has now (#6014): a tag renamed and its old name used again gives the old address to the
 * new tag's archive. The Redirects list, Test an address, what the website is built with and what changed since the last
 * publish agree on which of the two visitors get, as entries are filed there, made drafts and restored.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectState } from '@shared/types';
import type { EditOperation } from '@shared/ops';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { publishedState, websiteRedirects } from '@engine/published-state';
import { generateProject } from '@generator/index';
import { generateHostRedirects, generateHtaccess } from '@generator/host-redirects';
import { createRedirectTracer } from '@generator/redirect-trace';
import { holderName } from '@shared/redirects';
import { withPublished } from '@shared/published';
import { deliveredEntries } from '@shared/collections';
import { deliveredArchives } from '@shared/archives';
import { changedParts } from '../../src/renderer/src/lib/published-changes';
import { unexportedSentences } from '../../src/renderer/src/lib/unexported';

vi.mock('electron', () => ({ app: { getPath: () => '', isPackaged: false } }));
const { unexportedChanges, websitePrint } = await import('../../src/main/later-edits');
const { printDigest, samePrint } = await import('../../src/main/editorial/deploy');

/** Renderer code, outside the Node type-check project: loaded by path at run time. */
const PANEL_PATH = '../../src/renderer/src/panels/RedirectsManager';
let RedirectsFields: (props: { state: ProjectState; problems: [] }) => ReturnType<typeof createElement>;
beforeAll(async () => {
  ({ RedirectsFields } = (await import(/* @vite-ignore */ PANEL_PATH)) as { RedirectsFields: typeof RedirectsFields });
});

const run = (s: ProjectState, ...ops: EditOperation[]) => ops.reduce((was, op) => applyOperations(was, [op]).state, s);
const exported = (s: ProjectState): ProjectState => {
  const live = publishedState(s);
  return { ...s, published: withPublished(s.published, live, deliveredEntries(live), deliveredArchives(live)) ?? s.published };
};
const entry = (entryId: string, over: Record<string, unknown>) =>
  ({ type: 'entry.update', collectionId: 'posts', entryId, ...over }) as EditOperation;
const CITY = '/blog/tag/city/';

/** City published, renamed to Main Gallery and published again, then a new City nothing is filed under. */
function reused(): ProjectState {
  const post = (entryId: string, title: string, tags: string[]) =>
    ({
      type: 'entry.create',
      collectionId: 'posts',
      entryId,
      title,
      publishedAt: '2026-04-01',
      draft: false,
      body: [`${title}.`],
      terms: { tags }
    }) as EditOperation;
  const s = run(
    createStarterState('business', 'Riverside Studio', false),
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'City' },
    post('en_show', 'Show', ['city']),
    post('en_directions', 'Directions', [])
  );
  return run(
    exported(
      run(exported(s), { type: 'collection.renameTerm', collectionId: 'posts', taxonomyId: 'tags', termId: 'city', label: 'Main Gallery' })
    ),
    { type: 'collection.createTerm', collectionId: 'posts', taxonomyId: 'tags', label: 'City' }
  );
}
const assigned = (s: ProjectState) => run(s, entry('en_directions', { terms: { tags: ['city'] } }));

/** The words of the list's row for an old address. */
const rowText = (state: ProjectState, from: string) =>
  renderToStaticMarkup(createElement(RedirectsFields, { state, problems: [] }))
    .split('data-row="')
    .find((part) => part.startsWith(`${from}"`))!
    .replace(/<button.*$/s, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ');

/** Whether the website redirects City's address, asked of the list, the tester and the files it is built with: each must say the same. */
function redirects(s: ProjectState): boolean {
  const live = publishedState(s);
  const said = [
    !rowText(s, CITY).includes('Not in use'),
    createRedirectTracer(s)(CITY)!.hops.length > 0,
    websiteRedirects(s).live.some((r) => r.from === CITY),
    (generateHostRedirects(live) ?? '').includes(`${CITY} `),
    (generateHtaccess(live) ?? '').includes('blog/tag/city'),
    !generateProject(live).get('src/routes/blog/tag/city/+page.svelte')!.includes('Directions')
  ];
  expect(new Set(said).size, JSON.stringify(said)).toBe(1);
  return said[0];
}

describe('a tag using an old tag’s address again', () => {
  it('leaves the redirect working until a published post is filed under it, and again once none is', () => {
    const s = reused();
    expect(redirects(s)).toBe(true);
    expect(rowText(s, CITY)).toContain('Recorded when it moved, permanent (301)');
    const taken = assigned(s);
    expect(redirects(taken)).toBe(false);
    const drafted = run(taken, entry('en_directions', { draft: true }));
    expect(redirects(drafted)).toBe(true);
    expect(redirects(run(drafted, entry('en_directions', { draft: false })))).toBe(false);
    expect(redirects(run(taken, entry('en_directions', { terms: { tags: [] } })))).toBe(true);
  });

  it('says in the list what visitors see there and why, never promising a redirect', () => {
    const text = rowText(assigned(reused()), CITY);
    expect(text).toContain('would send visitors to');
    expect(text).toContain(
      'Not in use: visitors see the “City” archive of Posts at this address, which takes precedence. The redirect works again if nothing else is here.'
    );
    expect(text).toMatch(/permanent \(301\) when in use/);
    // The redirect is kept for when the address is free, so it is no fault.
    expect(validateState(assigned(reused())).filter((d) => d.code.startsWith('REDIRECT'))).toEqual([]);
  });

  it('is said before the next publish, once, and is never a change by itself', () => {
    const before = websitePrint(reused());
    const after = assigned(reused());
    const changes = unexportedChanges(before, websitePrint(after))!;
    expect(changes.shared).toContainEqual({ kind: 'address', route: CITY, name: 'the “City” archive of Posts' });
    expect(changedParts(changes)[0]).toEqual({
      key: `address:${CITY}`,
      label: CITY,
      kind: 'Visitors see the “City” archive of Posts here, not its redirect',
      target: { kind: 'redirect', from: CITY }
    });
    expect(unexportedSentences({ ...changes, path: '/out', exportedAt: '2026-12-01T10:00:00.000Z' }).changed).toMatch(
      /^Changed since then: what visitors see at \/blog\/tag\/city\/ \(the “City” archive of Posts, not its redirect\)/
    );
    // Published so, the next change does not say it again.
    const later = run(after, entry('en_show', { title: 'Showing' }));
    expect(unexportedChanges(websitePrint(after), websitePrint(later))!.shared).toEqual([]);
    // Nothing filed there any more: the address redirects again, which is no takeover.
    expect(unexportedChanges(websitePrint(after), before)!.shared.filter((p) => p.kind === 'address')).toEqual([]);
  });

  it('follows from the rest of a website’s print, so it never tells two of the same website apart', async () => {
    const print = websitePrint(assigned(reused()));
    const { [`taken:${CITY}`]: taken, ...rest } = print;
    expect(taken).toBeDefined();
    expect(unexportedChanges(rest, print)).toBeNull();
    expect(samePrint(rest, print)).toBe(true);
    expect(await printDigest(rest)).toBe(await printDigest(print));
  });
});

describe('what else can have an old address', () => {
  const withRedirects = (s: ProjectState, redirects: ProjectState['site']['redirects']): ProjectState => ({
    ...s,
    site: { ...s.site, redirects }
  });

  it('names a published entry, and a draft one that keeps visitors from finding anything', () => {
    const s = withRedirects(reused(), [{ from: '/blog/directions/', to: '/about/', custom: true }]);
    expect(rowText(s, '/blog/directions/')).toContain('Not in use: visitors see “Directions” at this address');
    const drafted = run(s, entry('en_directions', { draft: true }));
    expect(rowText(drafted, '/blog/directions/')).toContain(
      'Not in use: the draft “Directions” has this address, so visitors see the not-found page'
    );
    expect(createRedirectTracer(drafted)('/blog/directions/')).toMatchObject({ hops: [], end: { kind: 'entry', draft: true } });
    expect(Object.keys(websitePrint(drafted)).filter((k) => k.startsWith('taken:'))).toEqual([]);
  });

  it('gives the address back to an archive where the redirect there leads to a draft page', () => {
    const s = withRedirects(
      run(
        reused(),
        { type: 'page.create', pageId: 'pg_draft01', title: 'Plans' },
        { type: 'page.update', pageId: 'pg_draft01', draft: true }
      ),
      [{ from: '/blog/', pageId: 'pg_draft01', custom: true }]
    );
    expect(createRedirectTracer(s)('/blog/')).toMatchObject({ hops: [], end: { kind: 'archive', to: '/blog/' } });
    const { live, overruled } = websiteRedirects(s);
    expect(live).toEqual([]);
    expect(overruled.map((o) => [o.from, holderName(s, o.by)])).toEqual([['/blog/', 'the index of Posts']]);
    expect(rowText(s, '/blog/')).toContain('Not in use: visitors see the index of Posts');
    // With no archive there, it waits for the draft as any other does.
    const away = withRedirects(s, [{ from: '/old-plans/', pageId: 'pg_draft01', custom: true }]);
    expect(createRedirectTracer(away)('/old-plans/')).toMatchObject({ end: { kind: 'page', draft: true } });
    expect(websiteRedirects(away).overruled).toEqual([]);
  });

  it('sends another old address leading there to what has it now', () => {
    const s = run(assigned(reused()), { type: 'redirect.add', from: '/old-city/', to: CITY });
    expect(websiteRedirects(s).live.map((r) => [r.from, r.to, r.hops])).toContainEqual(['/old-city/', CITY, 0]);
  });
});
