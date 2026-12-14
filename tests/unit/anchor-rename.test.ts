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

  it('refuses a change a shared header link would miss, since it goes to the ID on every page', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    const header = t.site.shell.header;
    const button = Object.values(header.nodes).find((n) => n.kind === 'instance')!;
    (button as InstanceNode).props.ctaLink = { type: 'anchor', target: 'visiting-hours' };
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' })).toThrow(
      /^“Book a call” \(Header\) goes to “#visiting-hours” from more than this page/
    );
  });

  it('takes redirects to the section with it, leaves those to another page’s, and refuses one through another address', () => {
    const { s, home, about, visit } = site();
    const t = structuredClone(s);
    t.site.redirects = [
      { from: '/hours/', to: '/?from=old#visiting-hours' },
      { from: '/team-hours/', to: '/about/#visiting-hours' },
      { from: '/gallery/', to: '/#top' }
    ];
    const rename: EditOperation = { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' };
    expect(run(t, rename).site.redirects).toEqual([
      { from: '/hours/', to: '/?from=old#visit' },
      { from: '/team-hours/', to: '/about/#visiting-hours' },
      { from: '/gallery/', to: '/#top' }
    ]);
    // One through an address that leads to another page goes to that page's section, and is left.
    const other = structuredClone(t);
    const via = [
      { from: '/staff/', to: '/old-about/#visiting-hours' },
      { from: '/old-about/', pageId: about }
    ];
    other.site.redirects = [...(other.site.redirects ?? []), ...via];
    expect(run(other, rename).site.redirects?.slice(3)).toEqual(via);
    // An address that is no page's may lead here through another redirect: it is not moved blindly.
    t.site.redirects = [
      ...(t.site.redirects ?? []),
      { from: '/opening/', to: '/old-home/#visiting-hours' },
      { from: '/old-home/', pageId: home }
    ];
    expect(() => run(t, rename)).toThrow(/^the old address \/opening\/ goes to “#visiting-hours” from more than this page/);
  });
  it('leaves an anchor in the shared footer, and what goes to it, as they were', () => {
    const { s, home, hero } = site();
    const footer = s.site.shell.footer.rootIds[0];
    const shell: OwnerRef = { kind: 'shell', id: 'footer' };
    const linked = run(
      s,
      { type: 'node.setContent', owner: shell, nodeId: footer, field: 'anchor', value: 'find-us' },
      { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'find-us' } }
    );
    const renamed = run(linked, { type: 'node.setContent', owner: shell, nodeId: footer, field: 'anchor', value: 'directions' });
    expect(renamed.site.shell.footer.nodes[footer].anchor).toBe('directions');
    expect(prop(renamed, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'find-us' });
  });

  it('refuses an anchor a design already shows on the page, so the links never move to it', () => {
    const { s, home, hero, visit } = site();
    const made = applyOperations(s, [{ type: 'component.create', name: 'Menu' }]);
    const def = made.results[0].definitionId as string;
    const root = made.state.components[def].tree!.rootIds[0];
    const t = run(
      made.state,
      { type: 'node.setContent', owner: { kind: 'component', id: def }, nodeId: root, field: 'anchor', value: 'menu' },
      { type: 'node.insert', owner: pageOwner(home), parentId: null, index: 0, newNodeId: 'n_menu', definitionId: def }
    );
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'menu' })).toThrow(
      /^“#menu” is already shown on this page by Menu/
    );
    expect(prop(t, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visiting-hours' });
    // Also through a design whose root places the one that shows it.
    const wrapped = structuredClone(t);
    const placement = wrapped.pages[home].nodes.n_menu;
    wrapped.components.d_wrap = {
      ...structuredClone(wrapped.components[def]),
      id: 'd_wrap',
      name: 'Wrap',
      tree: { rootIds: ['w_root'], nodes: { w_root: { ...structuredClone(placement), id: 'w_root' } } }
    };
    (wrapped.pages[home].nodes.n_menu as { definitionId: string }).definitionId = 'd_wrap';
    expect(() => run(wrapped, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'menu' })).toThrow(
      /^“#menu” is already shown on this page by Wrap/
    );
  });

  it('leaves a component’s own data that only looks like a link to the section', () => {
    const { s, home, hero, visit } = site();
    const t = structuredClone(s);
    const data = { type: 'anchor', target: 'visiting-hours', note: 'Opening hours' };
    (t.pages[home].nodes[hero] as { props: Record<string, unknown> }).props.extra = data;
    const after = run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    expect((after.pages[home].nodes[hero] as { props: Record<string, unknown> }).props.extra).toEqual(data);
    expect(prop(after, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visit' });
  });

  it('refuses a change a link held in a design would miss', () => {
    const { s, home, visit } = site();
    const made = applyOperations(s, [{ type: 'component.create', name: 'Promo' }]);
    const def = made.results[0].definitionId as string;
    const t = structuredClone(
      run(made.state, { type: 'node.insert', owner: pageOwner(home), parentId: null, index: 1, newNodeId: 'n_promo', definitionId: def })
    );
    const tree = t.components[def].tree!;
    tree.nodes.n_go = {
      id: 'n_go',
      kind: 'link',
      name: 'Go',
      label: 'Opening hours',
      link: { type: 'anchor', target: 'visiting-hours' }
    } as never;
    (tree.nodes[tree.rootIds[0]] as { children: string[] }).children.push('n_go');
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' })).toThrow(
      /^“Opening hours” \(Promo\) goes to “#visiting-hours” from more than this page/
    );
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
    expect(guestEditProblem(t, after)).toMatch(/^A redirect sends visitors to \/ with a section, and only the host/);
    expect(
      guestEditProblem(s, run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' }))
    ).toBeNull();
    // Two redirects that trade sections leave the same targets in the list, and are still the host's to change.
    const both = structuredClone(t);
    both.site.redirects = [
      { from: '/hours/', to: '/#visiting-hours' },
      { from: '/story/', to: '/#visit' }
    ];
    const traded = structuredClone(both);
    traded.site.redirects = [
      { from: '/hours/', to: '/#visit' },
      { from: '/story/', to: '/#visiting-hours' }
    ];
    expect(guestEditProblem(both, traded)).toMatch(/only the host/);
    // An imported rule is itself by its whole old address, as the import kept it, letter case included.
    const imported = structuredClone(t);
    imported.site.redirects = [
      { from: '/legacy/', to: '/#visiting-hours', oldUrl: 'https://old.example/legacy/' },
      { from: 'https://old.example/LEGACY/', to: '/about/', oldUrl: 'https://old.example/LEGACY/' }
    ];
    const retargeted = structuredClone(imported);
    retargeted.site.redirects![0] = { ...imported.site.redirects[0], to: '/#visit' } as (typeof imported.site.redirects)[0];
    expect(guestEditProblem(imported, retargeted)).toMatch(/only the host/);
    // Also when a page in the same batch takes over another old address, and the list is one shorter.
    both.site.redirects.unshift({ from: '/menu/', to: '/about/' });
    expect(guestEditProblem(both, traded)).toMatch(/only the host/);
    // A rule that goes, and one that comes for the address a page leaves, change no section.
    expect(
      guestEditProblem(both, {
        ...both,
        site: { ...both.site, redirects: [{ from: '/old/', pageId: home }, ...both.site.redirects.slice(1)] }
      })
    ).toBeNull();
  });
});
