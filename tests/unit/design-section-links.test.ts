/**
 * A link to a missing section that a component's design sets, the same in every placement (#6046): its placement has
 * no field for it, so Project health says where it is set and how to repair it, never to use a Section list the
 * placement doesn't have. A link the placement fills in keeps the placement's own advice.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createElement, type Context, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, InstanceNode, LinkValue, NodeTree, OwnerRef, ProjectState } from '@shared/types';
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

/** The placement of `def` on Home. */
const placedInvitation = (s: ProjectState, def: ComponentDefinition) =>
  Object.values(s.pages[s.site.homePageId].nodes).find((n): n is InstanceNode => n.kind === 'instance' && n.definitionId === def.id)!;

/** Gives the design a button of its own going to `#visit`, the hero's button going to the top of Home instead. */
function withButton(s: ProjectState, def: ComponentDefinition) {
  const tree = def.tree!;
  (tree.nodes[tree.rootIds[0]] as InstanceNode).props.primaryLink = { type: 'page', target: s.site.homePageId };
  tree.nodes.go = { id: 'go', kind: 'link', link: { type: 'anchor', target: 'visit' }, label: 'Plan your visit', appearance: 'link' };
  tree.rootIds.push('go');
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
    // Where it finds no section, for Edit everywhere to name beside the link.
    expect(found.designLink).toEqual({
      definitionId: node.definitionId,
      fragment: 'visit',
      pages: [s.site.homePageId],
      entries: [],
      archives: []
    });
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
    const fixed = run(s, {
      type: 'node.setContent',
      owner: pageOwner(s.site.homePageId),
      nodeId: grid.id,
      field: 'anchor',
      value: 'visit'
    });
    expect(missing(fixed).map((d) => d.owner)).toEqual([pageOwner(about.id)]);
  });

  it('names the page for a link to another page’s section', () => {
    const { s, def } = invitation();
    const about = pageNamed(s, 'About');
    const hero = def.tree!.nodes[def.tree!.rootIds[0]] as InstanceNode;
    hero.props.primaryLink = { type: 'page', target: about.id, anchor: 'visit' };
    const found = missing(s);
    expect(found.map((d) => [d.owner, d.nodeId])).toEqual([[pageOwner(s.site.homePageId), placedInvitation(s, def).id]]);
    // Another page's section is none of the placing pages' own, so Edit everywhere names no page for it.
    expect(found[0].designLink).toBeUndefined();
    expect(found[0].message).toMatch(
      /goes to #visit on About, but that page has no section with that ID\. The link is set in the “Invitation” component’s design, so this placement has no setting for it\. Give About a section with the ID “visit”, or use Edit everywhere to change where the link goes in the design\.$/
    );
  });

  it('says the same of a button the design itself holds', () => {
    const { s, def } = invitation();
    withButton(s, def);
    const found = missing(s);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('The link is set in the “Invitation” component’s design, so this placement has no setting for it.');
  });

  it('names the design inside another that writes the link out, counting that design’s placements', () => {
    const { s, def, node } = invitation();
    withButton(s, def);
    // Invitation is made part of a Welcome component, whose own design places it: Home places Welcome.
    const welcome = run(s, { type: 'component.createFromNode', owner: pageOwner(s.site.homePageId), nodeId: node.id, name: 'Welcome' });
    const [found, ...more] = missing(welcome);
    expect(more).toEqual([]);
    const outer = Object.values(welcome.components).find((d) => d.name === 'Welcome')!;
    expect(found.nodeId).toBe(placedInvitation(welcome, outer).id);
    expect(found.message).toContain(
      'The link is set in the “Invitation” component’s design, so this placement has no setting for it. Give Home a section'
    );
    // A second Welcome on About: Invitation is still placed once, inside Welcome's design, and About lacks the section too.
    placeOn(welcome, pageNamed(welcome, 'About').id, outer);
    expect(missing(welcome).map((d) => d.message)).toEqual([
      expect.stringMatching(/^Home: .*“Invitation” component’s design, so this placement/),
      expect.stringMatching(/^About: .*“Invitation” component’s design, so this placement/)
    ]);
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
    const linked = run(plain, {
      type: 'instance.setProp',
      owner: home,
      nodeId: hero,
      prop: 'primaryLink',
      value: { type: 'anchor', target: 'nowhere' }
    });
    expect(missing(linked).map((d) => d.message)).toEqual([expect.stringMatching(/in the link’s Section list\.$/)]);
  });
});

/** Renderer code, outside the Node type-check project: loaded by path at run time. */
const EDITOR = '../../src/renderer/src/panels/prop-editors/link-editor';
const STORE = '../../src/renderer/src/store';
let LinkEditor: FunctionComponent<{ value: LinkValue; state: ProjectState; onChange: () => void; everywhere?: boolean }>;
let StoreViewContext: Context<unknown>;
let getState: () => Record<string, unknown>;

beforeAll(async () => {
  ({ LinkEditor } = (await import(/* @vite-ignore */ EDITOR)) as { LinkEditor: typeof LinkEditor });
  const store = (await import(/* @vite-ignore */ STORE)) as {
    StoreViewContext: typeof StoreViewContext;
    useStore: { getState: typeof getState };
  };
  ({ StoreViewContext } = store);
  getState = store.useStore.getState;
});

describe('the design’s link, in Edit everywhere', () => {
  /** The editor as Edit everywhere shows it for the design, read through a view of the store as a panel's is. */
  const render = (state: ProjectState, definitionId: string) => {
    // Project health's findings arrive with the project, as the snapshot's.
    const view = {
      ...getState(),
      snapshot: { state, diagnostics: validateState(state) },
      pageId: state.site.homePageId,
      definitionMode: { definitionId, returnPageId: state.site.homePageId }
    };
    const store = { getState: () => view, getInitialState: () => view, subscribe: () => () => {} };
    return renderToStaticMarkup(
      createElement(
        StoreViewContext.Provider,
        { value: store },
        createElement(LinkEditor, { value: { type: 'anchor', target: 'visit' }, state, onChange: () => {}, everywhere: true })
      )
    );
  };

  it('says what the fixed section means, names the placing pages without it, and how to change it', () => {
    const { s, def } = invitation();
    const about = pageNamed(s, 'About');
    placeOn(s, about.id, def);
    const html = render(s, def.id);
    expect(html).toContain('>#visit</span>');
    const hint = /<div class="field-hint" id="([^"]+)" data-design-section="true">([^<]*)<\/div>/.exec(html);
    expect(hint?.[2]).toBe(
      'Each placement goes to the section with the ID “visit” on its own page. Home and About have no such section, so links to it from this design do nothing there. Give a section that ID where it’s missing, or choose Page to link to one page’s section.'
    );
    // The kind of link, and the fixed section, are described by it.
    expect(html.match(new RegExp(`aria-describedby="${hint![1]}"`, 'g'))).toHaveLength(2);
    // Home gets the section: About alone is named.
    const grid = placed(s, 'features.grid');
    const given = run(s, {
      type: 'node.setContent',
      owner: pageOwner(s.site.homePageId),
      nodeId: grid.id,
      field: 'anchor',
      value: 'visit'
    });
    expect(render(given, def.id)).toContain('About has no such section, so links to it from this design do nothing there.');
    // About gets it too: the hint says what the value means, and names no page.
    const about2 = pageNamed(given, 'About');
    const aboutGrid = makeInstance(given.components[grid.definitionId], {});
    aboutGrid.anchor = 'visit';
    given.pages[about2.id].nodes[aboutGrid.id] = aboutGrid;
    given.pages[about2.id].rootIds.push(aboutGrid.id);
    expect(render(given, def.id)).toContain(
      '>Each placement goes to the section with the ID “visit” on its own page. Give a section that ID where it’s missing'
    );
  });

  it('names the pages a design reaches through another design', () => {
    const { s, def, node } = invitation();
    const welcome = run(s, { type: 'component.createFromNode', owner: pageOwner(s.site.homePageId), nodeId: node.id, name: 'Welcome' });
    const outer = Object.values(welcome.components).find((d) => d.name === 'Welcome')!;
    placeOn(welcome, pageNamed(welcome, 'About').id, outer);
    expect(render(welcome, def.id)).toContain('Home and About have no such section, so links to it from this design do nothing there.');
  });
});
