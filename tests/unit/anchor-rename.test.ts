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

  it('keeps the links on the renamed section when another section takes the old ID', () => {
    const { s, home, hero, visit, story } = site();
    const reused = run(
      s,
      { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' },
      { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: 'visiting-hours' }
    );
    expect(prop(reused, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'visit' });
  });

  it('refuses to clear an anchor links still go to, naming them, and clears one nothing goes to', () => {
    const { s, home, hero, visit, story } = site();
    expect(() => run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: '' })).toThrow(
      /“Plan your visit” \(Home\).*\(About\) go to this element by its anchor “visiting-hours”\. Choose another section/
    );
    // With the hero's link sent elsewhere, About's link to Home's section still keeps it.
    const unlinked = run(s, {
      type: 'instance.setProp',
      owner: pageOwner(home),
      nodeId: hero,
      prop: 'primaryLink',
      value: { type: 'page', target: home }
    });
    expect(() => run(unlinked, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: '' })).toThrow(
      /before clearing the anchor/
    );
    // An anchor nothing goes to clears.
    const withStory = run(s, { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: 'pottery' });
    const cleared = run(withStory, { type: 'node.setContent', owner: pageOwner(home), nodeId: story, field: 'anchor', value: '' });
    expect(anchorOf(cleared, home, story)).toBeUndefined();
  });

  it('refuses a change a shared header link would split over, since it goes to the ID on every page', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    const header = t.site.shell.header;
    const button = Object.values(header.nodes).find((n) => n.kind === 'instance')!;
    (button as InstanceNode).props.ctaLink = { type: 'anchor', target: 'visiting-hours' };
    expect(() => run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' })).toThrow(
      /\(Header\) goes to “#visiting-hours” on every page that shows it/
    );
  });

  it('takes a redirect to the section with it, keeping its query, and leaves one to another page’s section', () => {
    const { s, home, visit } = site();
    const t = structuredClone(s);
    t.site.redirects = [
      { from: '/hours/', to: '/?from=old#visiting-hours' },
      { from: '/team-hours/', to: '/about/#visiting-hours' }
    ];
    const renamed = run(t, { type: 'node.setContent', owner: pageOwner(home), nodeId: visit, field: 'anchor', value: 'visit' });
    expect(renamed.site.redirects).toEqual([
      { from: '/hours/', to: '/?from=old#visit' },
      { from: '/team-hours/', to: '/about/#visiting-hours' }
    ]);
  });

  it('takes the links to an anchor in the shared footer with it, from every page', () => {
    const { s, home, about, hero, banner } = site();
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
        prop: 'secondaryLink',
        value: { type: 'page', target: home, anchor: 'find-us' }
      }
    );
    const renamed = run(linked, { type: 'node.setContent', owner: shell, nodeId: footer, field: 'anchor', value: 'directions' });
    expect(prop(renamed, home, hero, 'primaryLink')).toEqual({ type: 'anchor', target: 'directions' });
    expect(prop(renamed, about, banner, 'secondaryLink')).toEqual({ type: 'page', target: home, anchor: 'directions' });
  });
});
