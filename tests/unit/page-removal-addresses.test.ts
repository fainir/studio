import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EditOperation } from '@shared/ops';
import type { LinkValue, ProjectState, SiteRedirect } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { canKeepAddress } from '@engine/apply-helpers';
import { publicationState } from '../../src/main/publication';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { deliveredEntries } from '@shared/collections';
import { withPublished } from '@shared/published';
import { liveRedirects, redirectsToPage } from '@shared/redirects';
import { NEW_HOME, planBulkPageRemoval, planPageRemoval, reviewPageRemoval } from '../../src/renderer/src/lib/page-removal';
import { ProjectSession } from '../../src/main/project/session';

/**
 * Deleting a page whose old addresses still send visitors to it (#5939): the review names them whether or not anything
 * links to the page, nothing is sent anywhere or let go until the author says, and its own address can be kept too.
 */

const apply = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
/** The project once an export has delivered it as it is now. */
const exported = (s: ProjectState): ProjectState => ({
  ...s,
  published: withPublished(s.published, s, deliveredEntries(s)) ?? s.published
});
const byTitle = (s: ProjectState, title: string) => Object.values(s.pages).find((p) => p.title === title)!;
/** Where each old address the website keeps sends visitors, as the website has it. */
const sent = (s: ProjectState) =>
  Object.fromEntries(liveRedirects(publicationState(s)).map((r) => [r.from, r.to + r.query + r.hash + (r.temporary ? ' 302' : '')]));
const errors = (s: ProjectState) => validateState(s).filter((d) => d.severity === 'error');

const OLD = '/submissions/pitch-a-feature/';
const NOW = '/contributors/pitch-a-feature/';

/** The issue's setup: an unlinked page exported, moved, and exported again at its new address. */
function pitch(redirects: SiteRedirect[] = []) {
  let s = exported(
    apply(createStarterState('business', 'Journal', false), { type: 'page.create', pageId: 'pg_pitch', title: 'Pitch', route: OLD })
  );
  s = exported(apply(s, { type: 'page.update', pageId: 'pg_pitch', route: NOW }));
  expect(s.site.redirects).toEqual([{ from: OLD, pageId: 'pg_pitch' }]);
  s.site.redirects = [...s.site.redirects!, ...redirects];
  return { s, home: s.site.homePageId, about: byTitle(s, 'About').id };
}
const remove = (s: ProjectState, rest: Partial<Extract<EditOperation, { type: 'page.remove' }>> = {}) =>
  apply(s, { type: 'page.remove', pageId: 'pg_pitch', ...rest });

describe('the addresses that lead to a page', () => {
  it('are those kept for it, those naming its address, and those reaching it through another', () => {
    const { s } = pitch([
      { from: '/campaign/', to: `${NOW}?ref=email#intro`, custom: true },
      { from: '/flyer.html', to: '/campaign/', custom: true, temporary: true },
      { from: '/short/', to: OLD, custom: true },
      { from: '/elsewhere/', to: '/about/', custom: true }
    ]);
    expect(redirectsToPage(s, 'pg_pitch').map((r) => r.from)).toEqual([OLD, '/campaign/', '/flyer.html', '/short/']);
  });

  it('include one an undone move left, which only the record of exports keeps', () => {
    const { s } = pitch();
    const undone = { ...s, site: { ...s.site, redirects: undefined } };
    expect(redirectsToPage(undone, 'pg_pitch').map((r) => r.from)).toEqual([OLD]);
  });

  it('leave a redirect a draft stands at to the page it goes to', () => {
    const { s, about } = pitch([
      { from: '/jobs/', pageId: 'pg_pitch' },
      { from: '/work-here/', to: '/jobs/', custom: true }
    ]);
    const draft = apply(s, { type: 'page.create', pageId: 'pg_jobs', title: 'Jobs', route: '/jobs/', draft: true });
    expect(redirectsToPage(draft, 'pg_jobs')).toEqual([]);
    const gone = apply(draft, { type: 'page.remove', pageId: 'pg_jobs', replacementPageId: about });
    expect(gone.site.redirects).toEqual(s.site.redirects);
  });

  it('are Home’s only when kept for the page: one naming "/" goes to whatever is there', () => {
    const { s, home } = pitch([
      { from: '/welcome/', pageId: 'pg_home' },
      { from: '/start/', to: '/', custom: true },
      { from: '/hello/', to: '/welcome/', custom: true }
    ]);
    s.site.redirects = s.site.redirects!.map((r) => (r.pageId === 'pg_home' ? { ...r, pageId: home } : r));
    expect(redirectsToPage(s, home).map((r) => r.from)).toEqual(['/welcome/', '/hello/']);
    const op = { type: 'page.remove', pageId: home, newHome: true } as const;
    expect(sent(apply(s, op))).toMatchObject({ '/welcome/': '/', '/start/': '/', '/hello/': '/' });
    const retired = sent(apply(s, { ...op, retireOldAddresses: true }));
    expect(retired).toMatchObject({ '/start/': '/' });
    expect(Object.keys(retired)).not.toEqual(expect.arrayContaining(['/welcome/']));
    expect(Object.keys(retired)).not.toEqual(expect.arrayContaining(['/hello/']));
  });
});

describe('removing the page', () => {
  it('is refused while its old addresses have nowhere to go and were not let go', () => {
    const { s } = pitch();
    expect(() => remove(s)).toThrow(/1 old address \(\/submissions\/pitch-a-feature\/\) sends visitors to "Pitch"/);
  });

  it('lets every old address go, those through another too, and nothing else', () => {
    const { s, about } = pitch([
      { from: '/campaign/', to: `${NOW}?ref=email`, custom: true },
      { from: '/flyer/', to: '/campaign/', custom: true },
      { from: '/elsewhere/', to: '/about/', custom: true }
    ]);
    expect(sent(remove(s, { retireOldAddresses: true }))).toEqual({ '/elsewhere/': '/about/' });
    // Links can go to a replacement while the old addresses are let go.
    expect(sent(remove(s, { replacementPageId: about, retireOldAddresses: true }))).toEqual({ '/elsewhere/': '/about/' });
  });

  it('keeps one let go from going back to another page an export once had there', () => {
    const { s, about } = pitch();
    const before = { ...s, published: { ...s.published!, pages: { ...s.published!.pages, [OLD]: about } } };
    const after = remove(before, { retireOldAddresses: true });
    expect(sent(after)).toEqual({});
  });

  it('sends every old address to the replacement, with its query, how long it lasts, and a section the page has', () => {
    const { s, about } = pitch([
      { from: '/plain/', to: NOW, custom: true, temporary: true },
      { from: '/campaign/', to: `${NOW}?ref=email#no-such-section`, custom: true },
      { from: '/flyer/', to: '/campaign/', custom: true }
    ]);
    const after = remove(s, { replacementPageId: about });
    expect(after.site.redirects).toEqual([
      { from: OLD, pageId: about },
      { from: '/plain/', pageId: about, custom: true, temporary: true },
      { from: '/campaign/', to: '/about/?ref=email', custom: true },
      { from: '/flyer/', to: '/campaign/', custom: true }
    ]);
    expect(sent(after)).toEqual({
      [OLD]: '/about/',
      '/plain/': '/about/ 302',
      '/campaign/': '/about/?ref=email',
      '/flyer/': '/about/?ref=email'
    });
    expect(errors(after)).toEqual([]);
  });

  it('keeps a section the replacement has and lets go of one it lacks, wherever on the way it is named', () => {
    const { s, about } = pitch([
      { from: '/top/', to: `${NOW}#main`, custom: true },
      { from: '/flyer/', to: `${OLD}#intro`, custom: true },
      { from: '/poster/', to: `${OLD}?ref=poster#main`, custom: true }
    ]);
    for (const rest of [{}, { keepAddress: true as const }]) {
      const after = sent(remove(s, { replacementPageId: about, ...rest }));
      expect(after).toMatchObject({ '/top/': '/about/#main', '/flyer/': '/about/', '/poster/': '/about/?ref=poster#main' });
    }
    expect(sent(remove(s, { replacementPageId: about, sectionsToTop: true }))).toMatchObject({
      '/top/': '/about/',
      '/flyer/': '/about/',
      '/poster/': '/about/?ref=poster'
    });
  });

  it('never sends old addresses to a draft, which the website leaves out', () => {
    const { s } = pitch([{ from: '/campaign/', to: `${NOW}?ref=email`, custom: true }]);
    const draft = apply(s, { type: 'page.create', pageId: 'pg_jobs', title: 'Jobs', route: '/jobs/', draft: true });
    expect(() => remove(draft, { replacementPageId: 'pg_jobs' })).toThrow(/2 old addresses .*"Jobs" is a draft they cannot be sent to/);
    expect(() => remove(draft, { replacementPageId: 'pg_jobs', retireOldAddresses: true, keepAddress: true })).toThrow(
      /"Jobs" is a draft, so \/contributors\/pitch-a-feature\/ cannot send visitors to it/
    );
    // None is kept for the draft either, to come back once it is published.
    expect(remove(draft, { replacementPageId: 'pg_jobs', retireOldAddresses: true }).site.redirects).toBeUndefined();
  });

  it('lets go of a section the next Home lacks from addresses that name "/"', () => {
    const { s, home, about } = pitch([
      { from: '/people/', to: '/?tab=people#team', custom: true },
      { from: '/top/', to: '/#main', custom: true },
      { from: '/via/', to: '/people/#main', custom: true },
      { from: '/crew/', to: '/top/#staff', custom: true }
    ]);
    const next = { '/people/': '/?tab=people', '/top/': '/#main', '/via/': '/?tab=people#main', '/crew/': '/#main' };
    for (const rest of [
      { newHome: true as const },
      { newHome: true as const, retireOldAddresses: true as const },
      { replacementPageId: about }
    ]) {
      const after = apply(s, { type: 'page.remove', pageId: home, ...rest });
      expect(sent(after)).toMatchObject(next);
      expect(after.site.redirects).toContainEqual({ from: '/crew/', to: '/top/', custom: true });
      expect(errors(after)).toEqual([]);
    }
  });

  it('takes redirects naming the address of the page that becomes Home along with it', () => {
    const { s, home, about } = pitch([
      { from: '/company/', to: '/about/', custom: true },
      { from: '/people/', to: '/about/?tab=people#main', custom: true, temporary: true }
    ]);
    const after = apply(s, { type: 'page.remove', pageId: home, replacementPageId: about });
    expect(after.site.redirects).toContainEqual({ from: '/company/', pageId: about, custom: true });
    expect(sent(after)).toMatchObject({ '/company/': '/', '/people/': '/?tab=people#main 302' });
  });

  it('never makes a page with a password the Home page, open to everyone', () => {
    const { s, home, about } = pitch();
    const locked = apply(s, { type: 'page.update', pageId: about, passwordProtected: true });
    expect(() => apply(locked, { type: 'page.remove', pageId: home, replacementPageId: about })).toThrow(/"About" asks for a password/);
  });

  it('keeps its own address working too, whatever happens to the old ones', () => {
    const { s, about } = pitch([{ from: '/campaign/', to: `${NOW}?ref=email`, custom: true }]);
    const both = remove(s, { replacementPageId: about, keepAddress: true });
    expect(sent(both)).toEqual({ [OLD]: '/about/', '/campaign/': '/about/?ref=email', [NOW]: '/about/' });
    expect(both.site.redirects).toContainEqual({ from: '/campaign/', to: `${NOW}?ref=email`, custom: true });
    expect(errors(both)).toEqual([]);
    expect(sent(remove(s, { replacementPageId: about, keepAddress: true, retireOldAddresses: true }))).toEqual({ [NOW]: '/about/' });
  });

  it('refuses to keep an address no export had, Home’s, or one with nowhere to go', () => {
    const { s, home, about } = pitch();
    const never = apply(s, { type: 'page.create', pageId: 'pg_new', title: 'New' });
    expect(canKeepAddress(never, 'pg_new')).toBe(false);
    expect(() => apply(never, { type: 'page.remove', pageId: 'pg_new', replacementPageId: home, keepAddress: true })).toThrow(
      /never exported with “New” there/
    );
    expect(canKeepAddress(s, home)).toBe(false);
    expect(() => apply(s, { type: 'page.remove', pageId: home, replacementPageId: about, keepAddress: true })).toThrow(/always has a page/);
    expect(canKeepAddress(s, 'pg_pitch')).toBe(true);
    expect(() => remove(s, { retireOldAddresses: true, keepAddress: true })).toThrow(/Choose the page/);
  });

  it('is undone and redone in one step, the rules as they were', async () => {
    const { s, about } = pitch([
      { from: '/campaign/', to: `${NOW}?ref=email`, custom: true, temporary: true },
      { from: '/flyer/', to: '/campaign/', custom: true }
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'so-page-addresses-'));
    dirs.push(dir);
    const session = await ProjectSession.create(dir, s);
    const keep = () => JSON.parse(JSON.stringify({ site: session.state.site, pages: session.state.pages }));
    for (const choice of [{ replacementPageId: about, keepAddress: true as const }, { retireOldAddresses: true as const }]) {
      const before = keep();
      const r = await session.apply(
        { operations: [{ type: 'page.remove', pageId: 'pg_pitch', ...choice }], expectedRevision: session.revision },
        { label: 'Delete page Pitch' }
      );
      expect(r.ok).toBe(true);
      const after = keep();
      expect(after.site.redirects).not.toEqual(before.site.redirects);
      expect((await session.undo()).ok).toBe(true);
      expect(keep()).toEqual(before);
      expect((await session.redo()).ok).toBe(true);
      expect(keep()).toEqual(after);
      expect((await session.undo()).ok).toBe(true);
    }
  });
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the delete dialog’s plan', () => {
  const plan = (s: ProjectState, to: Parameters<typeof planPageRemoval>[2], addresses?: Parameters<typeof planPageRemoval>[4]) =>
    planPageRemoval(s, 'pg_pitch', to, new Map(), addresses).operations;

  it('names the old addresses of a page nothing links to, and sends them nowhere until the author says', () => {
    const { s, home, about } = pitch();
    const review = reviewPageRemoval(s, 'pg_pitch', undefined);
    expect(review.uses).toEqual([]);
    expect(review.addresses).toEqual([OLD]);
    // Home, which the dialog once sent them to without saying.
    expect(plan(s, home)).toBeNull();
    expect(plan(s, undefined, { old: 'forward' })).toBeNull();
    expect(plan(s, about, { old: 'forward' })).toEqual([{ type: 'page.remove', pageId: 'pg_pitch', replacementPageId: about }]);
    expect(plan(s, home, { old: 'retire' })).toEqual([{ type: 'page.remove', pageId: 'pg_pitch', retireOldAddresses: true }]);
    expect(plan(s, undefined, { old: 'retire', keep: true })).toBeNull();
    expect(plan(s, about, { old: 'retire', keep: true })).toEqual([
      { type: 'page.remove', pageId: 'pg_pitch', replacementPageId: about, retireOldAddresses: true, keepAddress: true }
    ]);
  });

  it('asks the same when pages link to it, and of Home', () => {
    const { s, home, about } = pitch();
    const header = s.site.shell.header.rootIds[0];
    const linked = apply(s, {
      type: 'instance.setProp',
      owner: { kind: 'shell', id: 'header' },
      nodeId: header,
      prop: 'ctaLink',
      value: { type: 'page', target: 'pg_pitch' } satisfies LinkValue
    });
    expect(reviewPageRemoval(linked, 'pg_pitch', about).uses).toHaveLength(1);
    expect(plan(linked, about)).toBeNull();
    expect(plan(linked, about, { old: 'retire' })).toEqual([
      { type: 'page.remove', pageId: 'pg_pitch', replacementPageId: about, retireOldAddresses: true }
    ]);
    const welcome = apply(s, { type: 'redirect.add', from: '/welcome/', pageId: home });
    expect(planPageRemoval(welcome, home, NEW_HOME, new Map()).operations).toBeNull();
    expect(planPageRemoval(welcome, home, NEW_HOME, new Map(), { old: 'retire' }).operations).toEqual([
      { type: 'page.remove', pageId: home, newHome: true, retireOldAddresses: true }
    ]);
  });

  it('names every old address of the pages deleted together', () => {
    const { s, home } = pitch([{ from: '/campaign/', to: NOW, custom: true }]);
    const extra = apply(s, { type: 'page.create', pageId: 'pg_new', title: 'New' });
    const bulk = planBulkPageRemoval(extra, ['pg_pitch', 'pg_new'], home);
    expect(bulk.addresses).toEqual([OLD, '/campaign/']);
    expect(sent(applyOperations(extra, bulk.operations!).state)).toEqual({ [OLD]: '/', '/campaign/': '/' });
    // The address of one page going was another's by the last export: it is that one's once the first has gone.
    const swapped = { ...extra, published: { ...extra.published!, pages: { ...extra.published!.pages, [NOW]: 'pg_new' } } };
    const both = planBulkPageRemoval(swapped, ['pg_pitch', 'pg_new'], home);
    expect(both.addresses).toEqual([OLD, '/campaign/', NOW]);
    expect(sent(applyOperations(swapped, both.operations!).state)).toEqual({ [OLD]: '/', '/campaign/': '/', [NOW]: '/' });
  });
});
