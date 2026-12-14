/**
 * The starter's sample content a project made from a WordPress site can let go of with its import (#6130), worked out
 * against the project as the import leaves it: what keeps a starter page, and what of the header and footer is the
 * author's. The review and the commit are covered in wordpress-start-discard.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import type { EditOperation } from '@shared/ops';
import type { ProjectState } from '@shared/types';
import { readWxr } from '../../src/main/posts-import/wxr';
import { wordpressSource } from '../../src/main/posts-import/wordpress-source';
import { folderLookup } from '../../src/main/posts-import/pictures';
import { checkPlan, planPostImport } from '../../src/main/posts-import/plan';
import { starterContent, starterContentAfter, type StarterContent } from '../../src/main/posts-import/starter-content';
import { menuExport } from './fixtures/posts-import/wordpress-menus';

const SAMPLE_DETAILS = ['hello@example.com', '+1 555 0134', '12 Harbor Lane, Millbrook'];
const BOOK_A_CALL = [{ label: 'Book a call', route: '/contact/' }];

const apply = (state: ProjectState, ops: unknown[]) => applyOperations(state, ops as EditOperation[]).state;

/**
 * A new Business site whose Home has none of the starter's sections, as Replace Home leaves it: their links to the
 * starter's other pages go with them.
 */
function business(): ProjectState {
  const state = createStarterState('business', 'Riverside Bakery', false);
  const home = state.pages[state.site.homePageId];
  return apply(
    state,
    home.rootIds.map((nodeId) => ({ type: 'node.remove', owner: { kind: 'page', id: home.id }, nodeId }))
  );
}

const pageAt = (state: ProjectState, route: string) => state.site.pageOrder.find((id) => state.pages[id].route === route)!;
const pagesOf = (state: ProjectState) => Object.fromEntries(Object.values(state.pages).map((p) => [p.id, { id: p.id, route: p.route }]));
const shellNode = (state: ProjectState, part: 'header' | 'footer') => state.site.shell[part].rootIds[0];
const setShell = (state: ProjectState, part: 'header' | 'footer', prop: string, value: unknown) =>
  apply(state, [{ type: 'instance.setProp', owner: { kind: 'shell', id: part }, nodeId: shellNode(state, part), prop, value }]);
const shellProps = (state: ProjectState, part: 'header' | 'footer') =>
  (state.site.shell[part].nodes[shellNode(state, part)] as unknown as { props: Record<string, unknown> }).props;
type Row = { id: string; label: string; link: { type: string; target: string } };
const rows = (state: ProjectState, part: 'header' | 'footer', prop: string) => shellProps(state, part)[prop] as Row[];
const removed = (out: StarterContent) =>
  out.operations.filter((op) => op.type === 'page.remove').map((op) => (op as { pageId: string }).pageId);

/** What the Riverside export's import lets `state` go without, as the review works it out from the project it leaves. */
async function samples(state: ProjectState): Promise<StarterContent | null> {
  const src = await wordpressSource(readWxr(menuExport(), 'export.xml'), {
    label: 'export.xml',
    pictures: folderLookup('/nowhere', '/nowhere'),
    pages: pagesOf(state),
    withPages: true,
    readFrom: 'export'
  });
  const plan = planPostImport(state, src, '2026-12-06', { check: false });
  const offered = (plan.starterPages ?? []).map((o) => o.key.slice(o.key.indexOf('>') + 1));
  const menus = plan.menus ?? [];
  let out: StarterContent | null | undefined;
  checkPlan(state, plan, { after: (after) => (out = starterContent(state, after, { offered, menus })) });
  expect(plan.problems).toEqual([]);
  expect(out).not.toBeUndefined();
  return out!;
}

describe('the starter’s sample content an import from WordPress lets go of (#6130)', () => {
  it('takes each starter page before the pages it links to, with the header’s button and the footer’s sample details', () => {
    const state = business();
    const out = starterContent(state, state)!;
    expect(out.preview).toEqual({
      pages: [
        { title: 'About', route: '/about/' },
        { title: 'Contact', route: '/contact/' }
      ],
      buttons: BOOK_A_CALL,
      contact: SAMPLE_DETAILS,
      kept: []
    });
    expect(removed(out)).toEqual([pageAt(state, '/about/'), pageAt(state, '/contact/')]);
    // Contact first in Pages: About, whose “Contact the studio” leads to it, still goes before it.
    const reordered = structuredClone(state);
    reordered.site.pageOrder = [state.site.homePageId, pageAt(state, '/contact/'), pageAt(state, '/about/')];
    const again = starterContent(reordered, reordered)!;
    expect(again.preview.pages.map((p) => p.route)).toEqual(['/about/', '/contact/']);
    expect(again.preview.kept).toEqual([]);
    expect(Object.values(apply(reordered, again.operations).pages).map((p) => p.route)).toEqual(['/']);
  });

  it('leaves the starter’s page an imported one can take the place of to that choice, with the pages it links to (#3097)', async () => {
    // The Riverside export has a page at /about/: kept beside it, the starter's About still leads to its Contact.
    const out = (await samples(business()))!;
    expect(out.preview).toEqual({
      pages: [],
      buttons: [],
      contact: SAMPLE_DETAILS,
      kept: [{ title: 'Contact', route: '/contact/', reason: '“Contact the studio” on About leads to it' }]
    });
  });

  it('keeps the starter’s page a WordPress menu the review offers leads to', () => {
    const state = business();
    const contact = pageAt(state, '/contact/');
    const menus = [
      { id: '30', name: 'Main', locations: [], items: [{ id: '1', label: 'Contact', link: { type: 'page', target: contact } }] }
    ];
    const out = starterContent(state, state, { menus: menus as never })!;
    expect(out.preview.kept).toEqual([{ title: 'Contact', route: '/contact/', reason: 'The WordPress menu “Main” has a link to it' }]);
    // Its button stays with it.
    expect(out.preview).toMatchObject({ pages: [{ title: 'About', route: '/about/' }], buttons: [] });
  });

  it('keeps the starter’s page the not-found page leads to', () => {
    const state = business();
    const about = pageAt(state, '/about/');
    const linked = apply(state, [{ type: 'site.update', notFoundLinks: [{ label: 'Our story', link: { type: 'page', target: about } }] }]);
    const out = starterContent(linked, linked)!;
    // And About, which stays, keeps the Contact its own link leads to.
    expect(out.preview.kept).toEqual([
      { title: 'About', route: '/about/', reason: 'The not-found page leads to it' },
      { title: 'Contact', route: '/contact/', reason: '“Contact the studio” on About leads to it' }
    ]);
    expect(out.preview).toMatchObject({ pages: [], buttons: [], contact: SAMPLE_DETAILS });
  });

  it('never takes a page an imported one can take the place of, whichever way that is chosen (#3097)', () => {
    const state = business();
    const out = starterContent(state, state, { offered: [pageAt(state, '/contact/')] })!;
    expect(out.preview.pages).toEqual([{ title: 'About', route: '/about/' }]);
    expect(out.preview.kept).toEqual([]);
  });

  it('takes no page but those it is given, when the import that commits works it out again', () => {
    const state = business();
    const about = pageAt(state, '/about/');
    const out = starterContent(state, state, { only: new Set([about]) })!;
    expect(removed(out)).toEqual([about]);
    // The button to Contact, which stays, stays with it.
    expect(out.preview).toMatchObject({ pages: [{ title: 'About', route: '/about/' }], buttons: [], kept: [] });
  });

  it('keeps every link of a header the author has changed, with the pages they lead to', () => {
    const state = business();
    const about = pageAt(state, '/about/');
    // The header's About renamed: the header is the author's, and its links and its button stay as they are.
    const renamed = setShell(
      state,
      'header',
      'links',
      rows(state, 'header', 'links').map((r) => (r.link.target === about ? { ...r, label: 'Meet the team' } : r))
    );
    const out = starterContent(renamed, renamed)!;
    expect(out.preview).toMatchObject({ pages: [], buttons: [], contact: SAMPLE_DETAILS });
    expect(out.preview.kept).toEqual([
      { title: 'About', route: '/about/', reason: '“Meet the team” in the header leads to it' },
      { title: 'Contact', route: '/contact/', reason: expect.stringMatching(/ in the header leads to it$/) }
    ]);
    const after = apply(renamed, out.operations);
    expect(rows(after, 'header', 'links')).toEqual(rows(renamed, 'header', 'links'));
    expect(
      Object.values(after.pages)
        .map((p) => p.route)
        .sort()
    ).toEqual(['/', '/about/', '/contact/']);
  });

  it('keeps a footer the author has changed as it is, contact rows and all', () => {
    const state = business();
    // The author's own row, and only Home left in its menu: the starter's pages go, and its rows stay.
    let changed = setShell(state, 'footer', 'contact', [
      ...rows(state, 'footer', 'contact'),
      { id: 'i_own', label: 'Harbour Road, Kalk Bay', link: { type: 'none', target: '' } }
    ]);
    changed = setShell(changed, 'footer', 'links', rows(changed, 'footer', 'links').slice(0, 1));
    const out = starterContent(changed, changed)!;
    expect(out.preview).toMatchObject({
      pages: [
        { title: 'About', route: '/about/' },
        { title: 'Contact', route: '/contact/' }
      ],
      contact: []
    });
    expect(rows(apply(changed, out.operations), 'footer', 'contact')).toEqual(rows(changed, 'footer', 'contact'));
  });

  it('never takes a row out of a menu, even one that shows a sample detail, as a WordPress menu chosen for it might', () => {
    const before = business();
    const email = rows(before, 'footer', 'contact').find((r) => r.label === 'hello@example.com')!;
    const links = [...rows(before, 'footer', 'links'), { ...email, id: 'i_mail', label: 'Write to us' }];
    const after = setShell(before, 'footer', 'links', links);
    const out = starterContent(before, after)!;
    expect(out.operations.some((op) => (op as { prop?: string }).prop === 'links')).toBe(false);
    expect(rows(apply(after, out.operations), 'footer', 'links').map((r) => r.label)).toEqual(['Home', 'Write to us']);
    expect(rows(apply(after, out.operations), 'footer', 'contact')).toEqual([]);
  });

  it('clears the footer’s tagline when it still says the starter’s description the import cleared', () => {
    const before = business();
    const said = shellProps(before, 'footer').tagline;
    expect(said).toBe(before.site.description);
    const cleared = apply(before, [{ type: 'site.update', description: '' }]);
    // Clearing the description leaves the footer saying it.
    expect(shellProps(cleared, 'footer').tagline).toBe(said);
    const out = starterContent(before, cleared)!;
    expect(out.preview.tagline).toBe(said);
    expect(shellProps(apply(cleared, out.operations), 'footer').tagline).toBe('');
    // With a description of the old site's, the footer says that, and nothing is left to clear.
    const told = apply(before, [{ type: 'site.update', description: 'Ateliers de boulangerie.' }]);
    expect(starterContent(before, told)!.preview.tagline).toBeUndefined();
    // Cleared by the author before the import, the description no longer says what the footer's sample is: the starter's does.
    expect(starterContent(cleared, cleared)?.preview.tagline).toBeUndefined();
    expect(starterContent(cleared, cleared, { starterDescription: said as string })!.preview.tagline).toBe(said);
  });

  it('leaves out what the engine refuses, and says why the pages it would take stay', () => {
    const state = business();
    const header = shellNode(state, 'header');
    // A header the engine won't change, as the starter made it otherwise: its button and its links to the pages stay.
    const locked = apply(state, [{ type: 'node.setLocked', owner: { kind: 'shell', id: 'header' }, nodeId: header, locked: true }]);
    const out = starterContent(state, locked)!;
    expect(out.preview).toMatchObject({ pages: [], buttons: [], contact: SAMPLE_DETAILS });
    expect(out.preview.kept).toEqual([
      { title: 'About', route: '/about/', reason: expect.stringMatching(/^It can’t be removed now: .*lock/i) },
      // Its own link keeps Contact, which goes after it.
      { title: 'Contact', route: '/contact/', reason: '“About” links to it' }
    ]);
    // What it does offer, the engine takes.
    expect(rows(apply(locked, out.operations), 'footer', 'contact')).toEqual([]);
  });

  it('works out again what an import that differs from the one checked leaves, never more than it listed', () => {
    const state = business();
    const about = pageAt(state, '/about/');
    const offer = starterContent(state, state)!;
    expect(offer.pageIds).toEqual([about, pageAt(state, '/contact/')]);
    // The import that commits sends an old address to About, which the one checked had not: what was listed is refused.
    const importing = [{ type: 'redirect.add', from: '/our-story/', pageId: about }] as EditOperation[];
    expect(() => apply(state, [...importing, ...offer.operations])).toThrow();
    const again = starterContentAfter(state, importing, offer, {});
    const after = apply(state, [...importing, ...again]);
    // About stays with the address that leads to it, and Contact with About's own link; the sample details go.
    expect(
      Object.values(after.pages)
        .map((p) => p.route)
        .sort()
    ).toEqual(['/', '/about/', '/contact/']);
    expect(rows(after, 'footer', 'contact')).toEqual([]);
    // Nothing the review didn't list: a page left out of it stays, whatever the import that commits leaves.
    expect(removed({ ...offer, operations: starterContentAfter(state, [], { ...offer, pageIds: [about] }, {}) })).toEqual([about]);
    // An import that is refused itself takes nothing with it.
    expect(starterContentAfter(state, [{ type: 'page.remove', pageId: 'nowhere' } as EditOperation], offer, {})).toEqual([]);
  });

  it('has nothing to take from a Blank site', async () => {
    const blank = createStarterState('blank', 'Riverside Bakery', false);
    expect(starterContent(blank, blank)).toBeNull();
    expect(await samples(blank)).toBeNull();
  });
});
