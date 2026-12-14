/**
 * A link to a missing section that a component's design sets, the same in every placement (#6046): its placement has
 * no field for it, so Project health says where it is set and how to repair it, never to use a Section list the
 * placement doesn't have. A link the placement fills in keeps the placement's own advice.
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, InstanceNode, NodeTree, OwnerRef, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { validateState } from '@pipeline/validate';
import { makeInstance } from '@engine/install';
import { destinationForDiagnostic, diagnosticTarget } from '../../src/renderer/src/lib/destinations';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const pageOwner = (id: string): OwnerRef => ({ kind: 'page', id });
const missing = (s: ProjectState) => validateState(s).filter((d) => d.code === 'LINK_SECTION_MISSING');
const placed = (s: ProjectState, componentId: string, tree: NodeTree = s.pages[s.site.homePageId]) =>
  Object.values(tree.nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && s.components[n.definitionId]?.componentId === componentId
  )!;
const pageNamed = (s: ProjectState, title: string) => Object.values(s.pages).find((p) => p.title === title)!;

/**
 * Home's Split hero, its button going to `#visit` with Section on this page, made into a project component with
 * Create from selection: the link stays on the hero placed in the new design, which no page here has a section for.
 */
function invitation() {
  let s = createStarterState('business', 'Harbour', false);
  const home = pageOwner(s.site.homePageId);
  const hero = placed(s, 'hero.split').id;
  s = run(
    s,
    { type: 'instance.setProp', owner: home, nodeId: hero, prop: 'primaryLabel', value: 'Plan your visit' },
    { type: 'instance.setProp', owner: home, nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'visit' } },
    { type: 'component.createFromNode', owner: home, nodeId: hero, name: 'Invitation' }
  );
  const def = Object.values(s.components).find((d) => d.name === 'Invitation')!;
  const node = Object.values(s.pages[s.site.homePageId].nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && n.definitionId === def.id
  )!;
  return { s, def, node };
}

/** Places the component at the end of a page, as inserting it there does. */
function placeOn(s: ProjectState, pageId: string, def: ComponentDefinition, props: Record<string, unknown> = {}): InstanceNode {
  const node = makeInstance(def, props);
  s.pages[pageId].nodes[node.id] = node;
  s.pages[pageId].rootIds.push(node.id);
  return node;
}

describe('a link to a missing section that a component’s design sets', () => {
  it('says the design sets it and how to repair it, and leads to the one placement', () => {
    const { s, node } = invitation();
    const [found, ...more] = missing(s);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ owner: pageOwner(s.site.homePageId), nodeId: node.id });
    expect(found.message).toBe(
      'Home: the “Plan your visit” link goes to #visit, but Home has no section with that ID. The link is set in the “Invitation” component’s design, so this placement has no setting for it. Give Home a section with the ID “visit”, or use Edit everywhere to change the link in the design to a page and one of its sections.'
    );
    expect(found.message).not.toContain('Section list');
    // Show on page selects the placement, whose Edit everywhere opens the design that sets the link.
    expect(destinationForDiagnostic(s, found)).toBeNull();
    expect(diagnosticTarget(s, found)).toEqual({ owner: pageOwner(s.site.homePageId), instancePath: [], nodeId: node.id });
  });

  it('counts every placement sharing it, reports each page lacking the section, and clears the one given it', () => {
    const { s, def, node } = invitation();
    const about = pageNamed(s, 'About');
    const other = placeOn(s, about.id, def);
    const found = missing(s);
    expect(found.map((d) => [d.owner, d.nodeId])).toEqual([
      [pageOwner(s.site.homePageId), node.id],
      [pageOwner(about.id), other.id]
    ]);
    expect(found[0].message).toContain(
      'The link is set in the “Invitation” component’s design, the same in all 2 of its placements, so this placement has no setting for it. Give Home a section with the ID “visit”,'
    );
    expect(found[1].message).toMatch(/^About: .* Give About a section with the ID “visit”, or use Edit everywhere/);
    expect(found.every((d) => !d.message.includes('Section list'))).toBe(true);
    expect(found.map((d) => diagnosticTarget(s, d))).toEqual([
      { owner: pageOwner(s.site.homePageId), instancePath: [], nodeId: node.id },
      { owner: pageOwner(about.id), instancePath: [], nodeId: other.id }
    ]);
    // Home gets the section: only About’s placement still lacks it.
    const grid = placed(s, 'features.grid');
    const fixed = run(s, { type: 'node.setContent', owner: pageOwner(s.site.homePageId), nodeId: grid.id, field: 'anchor', value: 'visit' });
    expect(missing(fixed).map((d) => d.owner)).toEqual([pageOwner(about.id)]);
  });

  it('names the page for a link to another page’s section', () => {
    const { s, def } = invitation();
    const about = pageNamed(s, 'About');
    const hero = def.tree!.nodes[def.tree!.rootIds[0]] as InstanceNode;
    hero.props.primaryLink = { type: 'page', target: about.id, anchor: 'visit' };
    expect(missing(s)[0].message).toMatch(
      /goes to #visit on About, but that page has no section with that ID\. The link is set in the “Invitation” component’s design, so this placement has no setting for it\. Give About a section with the ID “visit”, or use Edit everywhere to choose another of its sections for the link in the design\.$/
    );
  });

  it('says the same of a button the design itself holds', () => {
    const { s, def } = invitation();
    def.tree = {
      rootIds: ['go'],
      nodes: { go: { id: 'go', kind: 'link', link: { type: 'anchor', target: 'visit' }, label: 'Plan your visit', appearance: 'link' } }
    };
    expect(missing(s)[0].message).toContain('The link is set in the “Invitation” component’s design, so this placement has no setting for it.');
  });

  it('keeps the placement’s own advice for a link each placement fills in, its design’s default included', () => {
    const { s, def } = invitation();
    // The hero in the design shows the placement's own “Button link”, which starts as the design's default.
    def.properties.cta = { type: 'link', label: 'Button link', default: { type: 'anchor', target: 'visit' } };
    (def.tree!.nodes[def.tree!.rootIds[0]] as InstanceNode).props.primaryLink = { $prop: 'cta' };
    const [found] = missing(s);
    expect(found.message).toMatch(/Choose one of the page’s sections in the link’s Section list\.$/);
    expect(found.message).not.toContain('design');
    // A Split hero placed on the page itself is its own placement's to change too.
    const plain = createStarterState('business', 'Harbour', false);
    const home = pageOwner(plain.site.homePageId);
    const hero = placed(plain, 'hero.split').id;
    const linked = run(plain, { type: 'instance.setProp', owner: home, nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'nowhere' } });
    expect(missing(linked).map((d) => d.message)).toEqual([expect.stringMatching(/in the link’s Section list\.$/)]);
  });
});
