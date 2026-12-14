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
    { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'visiting-hours' } },
    { type: 'instance.setProp', owner: pageOwner(home), nodeId: hero, prop: 'secondaryLink', value: { type: 'page', target: about, anchor: 'visiting-hours' } },
    { type: 'instance.setProp', owner: pageOwner(about), nodeId: banner, prop: 'primaryLink', value: { type: 'anchor', target: 'visiting-hours' } },
    { type: 'instance.setProp', owner: pageOwner(about), nodeId: banner, prop: 'secondaryLink', value: { type: 'page', target: home, anchor: 'visiting-hours' } }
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
});
