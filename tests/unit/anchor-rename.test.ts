/**
 * A section's Anchor ID changed after links chose it (#6023): the links that went to that section follow it to its
 * new ID, in the same edit, so undo puts both back together. Links to another page's section of the same ID stay.
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { InstanceNode, LinkValue, NodeTree, OwnerRef, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { checkAuthority } from '@agent/scope';
import { guestEditProblem } from '@engine/guest-edits';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const pageOwner = (id: string): OwnerRef => ({ kind: 'page', id });
const placed = (s: ProjectState, componentId: string, tree: NodeTree) =>
  Object.values(tree.nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && s.components[n.definitionId]?.componentId === componentId
  )!;
const prop = (s: ProjectState, pageId: string, nodeId: string, name: string) =>
  (s.pages[pageId].nodes[nodeId] as InstanceNode).props[name] as LinkValue;
const anchorOf = (s: ProjectState, pageId: string, nodeId: string) => s.pages[pageId].nodes[nodeId].anchor;
const missing = (s: ProjectState) => validateState(s).filter((d) => d.code === 'LINK_SECTION_MISSING');

/**
 * Home: the Split hero's button goes to the visit section (#visiting-hours) on this page, and its second button to
 * About's own #visiting-hours. About: its team section anchored #visiting-hours, its closing banner's first button
 * going to that and its second to Home's.
 */
function site() {
  let s = createStarterState('business', 'Harbour', false);
  const home = s.site.homePageId;
  const about = Object.values(s.pages).find((p) => p.title === 'About')!.id;
  const hero = placed(s, 'hero.split', s.pages[home]).id;
  const visit = placed(s, 'features.grid', s.pages[home]).id;
  const story = placed(s, 'content.media', s.pages[home]).id;
  const team = placed(s, 'team.grid', s.pages[about]).id;
  const banner = placed(s, 'cta.banner', s.pages[about]).id;
  s = run(
    s,
    { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visiting-hours' },
    { type: 'node.setContent', owner: pageOwner(about), nodeId: team, field: 'anchor', value: 'visiting-hours' },
    { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'primaryLabel', value: 'Plan your visit' },
    {
      type: 'instance.setProp',
      owner: pageOwner(home),
      nodeId: hero,
      prop: 'primaryLink',
      value: { type: 'anchor', target: 'visiting-hours' }
    },
    {
      type: 'instance.setProp',
      owner: pageOwner(home),
      nodeId: hero,
      prop: 'secondaryLink',
      value: { type: 'page', target: about, anchor: 'visiting-hours' }
    },
    {
      type: 'instance.setProp',
      owner: pageOwner(about),
      nodeId: banner,
      prop: 'primaryLink',
      value: { type: 'anchor', target: 'visiting-hours' }
    },
    {
      type: 'instance.setProp',
      owner: pageOwner(about),
      nodeId: banner,
      prop: 'secondaryLink',
      value: { type: 'page', target: home, anchor: 'visiting-hours' }
    }
  );
  return { s, home, about, hero, visit, story, team, banner };
}

describe('changing a section’s Anchor ID', () => {
  it('takes the links to that section with it, and leaves another page’s section of the same ID alone', () => {
    const { s, home, about, hero, visit, team, banner } = site();
    expect(missing(s)).toEqual([]);
    const renamed = run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    expect(anchorOf(renamed, home, visit)).toBe('visit');
    expect(prop(renamed, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visit' });
    expect(prop(renamed, about, banner, 'secondaryLink')).toEqual({ type: 'page', target: home, anchor: 'visit' });
    // About's own #visiting-hours is a different section, which kept its ID, and so did the links to it.
    expect(anchorOf(renamed, about, team)).toBe('visiting-hours');
    expect(prop(renamed, home, hero, 'secondaryLink')).toEqual({ type: 'page', target: about, anchor: 'visiting-hours' });
    expect(prop(renamed, about, banner, 'primaryLink')).toEqual({ type: 'anchor', target: 'visiting-hours' });
    expect(missing(renamed)).toEqual([]);
    // The edit before it is untouched: undo returns both the ID and the link.
    expect(prop(s, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visiting-hours' });
  });

  it('keeps the links on the renamed section when another section takes the old ID in a later edit', () => {
    const { s, home, hero, visit, story } = site();
    const renamed = run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    const reused = run(renamed, {
      type: 'node.setContent',
      owner: pageOwner(home),
      nodeId: story,
      field: 'anchor',
      value: 'visiting-hours'
    });
    expect(anchorOf(reused, home, story)).toBe('visiting-hours');
    expect(anchorOf(reused, home, visit)).toBe('visit');
    expect(prop(reused, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visit' });
  });

  it('refuses to clear an anchor links still go to, naming them, and clears one only another page’s links name', () => {
    const { s, home, about, hero, visit, team, banner } = site();
    const clear = (t: ProjectState) =>
      run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: '' });
    expect(() => clear(s)).toThrow(
      /^“Plan your visit” \(Home\), “Text link destination” \(About\) go to this element by its anchor\. Choose another section/
    );
    // With the hero's link sent elsewhere, About's link to Home's section still keeps it.
    const heroElsewhere = run(s, {
      type: 'instance.setProp',
      owner: pageOwner(home),
      nodeId: hero,
      prop: 'primaryLink',
      value: { type: 'page', target: home }
    });
    expect(() => clear(heroElsewhere)).toThrow(/^“Text link destination” \(About\) goes to this element by its anchor/);
    // With that gone too, only links to About's own #visiting-hours are left: they never reach Home's, which clears.
    const cleared = clear(
      run(heroElsewhere, {
        type: 'instance.setProp',
        owner: pageOwner(about),
        nodeId: banner,
        prop: 'secondaryLink',
        value: { type: 'page', target: home }
      })
    );
    expect(anchorOf(cleared, home, visit)).toBeUndefined();
    expect(anchorOf(cleared, about, team)).toBe('visiting-hours');
    expect(prop(cleared, home, hero, 'secondaryLink')).toEqual({ type: 'page', target: about, anchor: 'visiting-hours' });
  });

  it('refuses to clear an anchor a redirect still sends visitors to', () => {
    const { s, home, story } = site();
    const t = run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: 'pottery' });
    t.site.redirects = [{ from: '/bowls/', to: '/#pottery' }];
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: '' })).toThrow(
      /^the old address \/bowls\/ goes to this element by its anchor/
    );
  });

  it('refuses a change a shared header link would split over, since it goes to the ID on every page', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    const header = t.site.shell.header;
    const button = Object.values(header.nodes).find((n) => n.kind === 'instance')!;
    (button as InstanceNode).props.ctaLink = { type: 'anchor', target: 'visiting-hours' };
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' })).toThrow(
      /^“Book a call” \(Header\) goes to “#visiting-hours” on more than one page/
    );
  });

  it('takes redirects to the section with it, through an older address too, and leaves the others', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    t.site.redirects = [
      { from: '/hours/', to: '/?from=old#visiting-hours' },
      { from: '/opening/', to: '/old-home/?c=1#visiting-hours' },
      { from: '/old-home/', pageId: home },
      { from: '/team-hours/', to: '/about/#visiting-hours' },
      { from: '/gallery/', to: '/#top' }
    ];
    const renamed = run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    expect(renamed.site.redirects).toEqual([
      { from: '/hours/', to: '/?from=old#visit' },
      { from: '/opening/', to: '/old-home/?c=1#visit' },
      { from: '/old-home/', pageId: home },
      { from: '/team-hours/', to: '/about/#visiting-hours' },
      { from: '/gallery/', to: '/#top' }
    ]);
  });

  it('takes the links to an anchor in the shared footer with it, on the pages that show the footer', () => {
    const { s, home, about, hero, banner } = site();
    const contact = Object.values(s.pages).find((p) => p.title === 'Contact')!.id;
    const details = placed(s, 'contact.details', s.pages[contact]).id;
    const footer = s.site.shell.footer.rootIds[0];
    const shell: OwnerRef = { kind: 'shell', id: 'footer' };
    const linked = run(
      s,
      { type: 'node.setContent', owner: shell, nodeId: footer, field: 'anchor', value: 'find-us' },
      { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'find-us' } },
      {
        type: 'instance.setProp',
        owner: pageOwner(about),
        nodeId: banner,
        prop: 'primaryLink',
        value: { type: 'anchor', target: 'find-us' }
      },
      {
        type: 'instance.setProp',
        owner: pageOwner(home),
        nodeId: hero,
        prop: 'secondaryLink',
        value: { type: 'page', target: about, anchor: 'find-us' }
      },
      // Contact shows no footer: what it calls #find-us is never the footer's.
      { type: 'page.update', pageId: contact, showFooter: false },
      {
        type: 'instance.setProp',
        owner: pageOwner(contact),
        nodeId: details,
        prop: 'actionLink',
        value: { type: 'anchor', target: 'find-us' }
      },
      {
        type: 'instance.setProp',
        owner: pageOwner(about),
        nodeId: banner,
        prop: 'secondaryLink',
        value: { type: 'page', target: contact, anchor: 'find-us' }
      }
    );
    const renamed = run(linked, { type: 'node.setContent', owner: shell, nodeId: footer, field: 'anchor', value: 'directions' });
    expect(renamed.site.shell.footer.nodes[footer].anchor).toBe('directions');
    expect(prop(renamed, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'directions' });
    expect(prop(renamed, about, banner, 'primaryLink')).toEqual({ type: 'anchor', target: 'directions' });
    expect(prop(renamed, home, hero, 'secondaryLink')).toEqual({ type: 'page', target: about, anchor: 'directions' });
    expect(prop(renamed, contact, details, 'actionLink')).toEqual({ type: 'anchor', target: 'find-us' });
    expect(prop(renamed, about, banner, 'secondaryLink')).toEqual({ type: 'page', target: contact, anchor: 'find-us' });
  });

  it('follows an anchor a placement takes from its design while it is the one that shows it, overridden and cleared', () => {
    const { s, home, hero } = site();
    const made = applyOperations(s, [{ type: 'component.create', name: 'Menu' }]);
    const def = made.results[0].definitionId as string;
    const root = made.state.components[def].tree!.rootIds[0];
    const t = run(
      made.state,
      { type: 'node.setContent', owner: { kind: 'component', id: def }, nodeId: root, field: 'anchor', value: 'menu' },
      { type: 'node.insert', owner: pageOwner(home), parentId: null, index: 1, newNodeId: 'n_menu', definitionId: def },
      { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'menu' } }
    );
    const link = (x: ProjectState) => prop(x, home, hero, 'primaryLink');
    const own = run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: 'n_menu', field: 'anchor', value: 'today' });
    expect(link(own)).toEqual({ type: 'anchor', target: 'today' });
    // Cleared, the placement shows its design's anchor again, and the link goes back with it.
    const back = run(own, { type: 'node.setContent', owner: pageOwner(home), nodeId: 'n_menu', field: 'anchor', value: '' });
    expect(link(back)).toEqual({ type: 'anchor', target: 'menu' });
    // With a second placement showing the same ID, giving it one of its own never takes the first one's link.
    const twice = run(t, {
      type: 'node.insert',
      owner: pageOwner(home),
      parentId: null,
      index: 2,
      newNodeId: 'n_menu2',
      definitionId: def
    });
    const second = run(twice, { type: 'node.setContent', owner: pageOwner(home), nodeId: 'n_menu2', field: 'anchor', value: 'lunch' });
    expect(link(second)).toEqual({ type: 'anchor', target: 'menu' });
  });

  it('is beyond a run limited to the page when links elsewhere would follow it', () => {
    const { s, home, about, visit, story } = site();
    const scope = { kind: 'page' as const, pageId: home, label: 'Home' };
    const rename: EditOperation = { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' };
    expect(checkAuthority(s, [rename], scope)).toMatch(/^node\.setContent anchor also changes “Text link destination” \(About\)/);
    expect(checkAuthority(s, [rename], { kind: 'page', pageId: about, label: 'About' })).toMatch(/changes something outside About/);
    // One only the page's own links go to stays within it.
    const own = run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: 'pottery' });
    expect(
      checkAuthority(own, [{ type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: 'bowls' }], scope)
    ).toBeNull();
    expect(checkAuthority(s, [rename], { kind: 'site' })).toBeNull();
    // A selection holds only its own layers: the hero's link to the selected section is outside it.
    const selected = { kind: 'selection' as const, owner: pageOwner(home), nodeId: visit, label: 'the selected section' };
    const local = run(s, {
      type: 'instance.setProp',
      owner: pageOwner(about),
      nodeId: placed(s, 'cta.banner', s.pages[about]).id,
      prop: 'secondaryLink',
      value: { type: 'page', target: about }
    });
    expect(checkAuthority(local, [rename], selected)).toMatch(/^node\.setContent anchor also changes “Plan your visit” \(Home\)/);
  });

  it('is the host’s when a redirect would move with it, in a live session', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    t.site.redirects = [{ from: '/hours/', to: '/#visiting-hours' }];
    const after = run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    expect(guestEditProblem(t, after)).toMatch(/^The old address \/hours\/ sends visitors to this section, and only the host/);
    expect(
      guestEditProblem(s, run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' }))
    ).toBeNull();
  });
});
