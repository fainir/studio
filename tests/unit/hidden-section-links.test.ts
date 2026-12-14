/**
 * Links to a section hidden at a size where the link still shows (#6028): the ID is in the page, so nothing else finds
 * them, and following one there does nothing. Each is a warning that names the link, the section and the sizes.
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, InstanceNode, NodeTree, OwnerRef, ProjectState, ResponsiveStyles } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { adviceValidation, validateState } from '@pipeline/validate';
import { ValidationCache } from '@engine/validation-cache';
import { hideHereEdits, renderedVisibility, type Size } from '@shared/layers';
import { treeFor } from '@shared/model';
import { destinationForDiagnostic, relatedTarget } from '../../src/renderer/src/lib/destinations';
import { hiddenSectionLinkWarnings } from '../../src/main/export';

const run = (s: ProjectState, ...ops: EditOperation[]) => applyOperations(s, ops).state;
const hiddenLinks = (s: ProjectState) => validateState(s).filter((d) => d.code === 'LINK_SECTION_HIDDEN');
const home = (s: ProjectState): OwnerRef => ({ kind: 'page', id: s.site.homePageId });
const placed = (s: ProjectState, componentId: string, tree: NodeTree = s.pages[s.site.homePageId]) =>
  Object.values(tree.nodes).find(
    (n): n is InstanceNode => n.kind === 'instance' && s.components[n.definitionId]?.componentId === componentId
  )!;

/** Hides a layer at one size only, with the edits Layers' own command makes. */
function hideOn(s: ProjectState, owner: OwnerRef, nodeId: string, size: Size): ProjectState {
  const edits = hideHereEdits(s, treeFor(s, owner)!.nodes[nodeId], size);
  return run(
    s,
    ...edits.map(({ scope, value }): EditOperation => ({ type: 'node.setStyle', owner, nodeId, scope, property: 'hidden', value }))
  );
}
/** Sets a part of a placement hidden at a size, and shown again on wide screens where that size reaches them. */
const hidePart = (s: ProjectState, nodeId: string, partId: string, size: Size) => {
  const t = structuredClone(s);
  const n = t.pages[t.site.homePageId].nodes[nodeId] as InstanceNode;
  n.overrides = { ...n.overrides, [partId]: { [size]: { hidden: true }, ...(size === 'desktop' ? { wide: { hidden: false } } : {}) } };
  return t;
};

/** Home's Split hero with its button going to the section anchored `visit`. */
function site() {
  let s = createStarterState('business', 'Harbour', false);
  const hero = placed(s, 'hero.split').id;
  const visit = placed(s, 'features.grid').id;
  s = run(
    s,
    { type: 'node.setContent', owner: home(s), nodeId: visit, field: 'anchor', value: 'visit' },
    { type: 'instance.setProp', owner: home(s), nodeId: visit, prop: 'heading', value: 'Visit and opening hours' },
    { type: 'instance.setProp', owner: home(s), nodeId: hero, prop: 'primaryLabel', value: 'Plan your visit' },
    { type: 'instance.setProp', owner: home(s), nodeId: hero, prop: 'primaryLink', value: { type: 'anchor', target: 'visit' } }
  );
  return { s, hero, visit };
}

describe('a link to a section hidden where the link shows', () => {
  it('is a warning naming the link, the section and the size, leading to both', () => {
    const { s, hero, visit } = site();
    expect(hiddenLinks(s)).toEqual([]);
    const hid = hideOn(s, home(s), visit, 'desktop');
    const [found, ...more] = hiddenLinks(hid);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ severity: 'warning', owner: home(s), nodeId: hero });
    expect(found.message).toBe(
      'Home: the “Plan your visit” link goes to “Visit and opening hours” (#visit), but that section is hidden on desktop and the link is not, so visitors who follow it there don’t reach the section. Show the section there, hide the link there too, or choose another section for the link.'
    );
    expect(validateState(hid).filter((d) => d.code === 'LINK_SECTION_MISSING')).toEqual([]);
    expect(destinationForDiagnostic(hid, found)).toEqual({ kind: 'prop', owner: home(s), nodeId: hero, prop: 'primaryLink' });
    expect(relatedTarget(hid, found)).toEqual({ owner: home(s), instancePath: [], nodeId: visit });
    expect(hiddenSectionLinkWarnings(hid)).toEqual([found.message]);
  });

  it('says every size the section alone is hidden at, and none the link is hidden at too', () => {
    const { s, hero, visit } = site();
    const both = hideOn(hideOn(s, home(s), visit, 'phone'), home(s), visit, 'desktop');
    expect(hiddenLinks(both)[0].message).toContain('hidden on phone and desktop and');
    const paired = hideOn(both, home(s), hero, 'phone');
    expect(hiddenLinks(paired)[0].message).toContain('hidden on desktop and');
    expect(hiddenLinks(hideOn(paired, home(s), hero, 'desktop'))).toEqual([]);
  });

  it('leaves out a link whose own button, or a part around it, is hidden with the section', () => {
    const { s, hero, visit } = site();
    const hid = hideOn(s, home(s), visit, 'desktop');
    for (const part of ['action', 'actions', 'content', 'container'])
      expect(hiddenLinks(hidePart(hid, hero, part, 'desktop')), part).toEqual([]);
    // A part the button is not in says nothing of it.
    for (const part of ['figure', 'secondaryAction']) expect(hiddenLinks(hidePart(hid, hero, part, 'desktop')), part).toHaveLength(1);
  });

  it('counts a section inside something hidden, and leads to what hides it', () => {
    let { s } = site();
    const o = home(s);
    s = run(
      s,
      { type: 'node.insert', owner: o, parentId: null, primitive: 'stack', newNodeId: 'n_outer01' },
      { type: 'node.insert', owner: o, parentId: 'n_outer01', primitive: 'stack', newNodeId: 'n_tours01' },
      { type: 'node.setContent', owner: o, nodeId: 'n_tours01', field: 'anchor', value: 'tours' },
      { type: 'node.insert', owner: o, parentId: null, primitive: 'button', newNodeId: 'n_button1', text: 'Tours' },
      { type: 'node.setContent', owner: o, nodeId: 'n_button1', field: 'link', value: { type: 'anchor', target: 'tours' } }
    );
    s = hideOn(s, o, 'n_outer01', 'tablet');
    const [found] = hiddenLinks(s);
    expect(found.message).toContain('(#tours), but that section is hidden on tablet and');
    expect(destinationForDiagnostic(s, found)).toEqual({ kind: 'prop', owner: o, nodeId: 'n_button1', prop: 'link' });
    expect(relatedTarget(s, found)?.nodeId).toBe('n_outer01');
    // A link beside the section, inside the same hidden container, is hidden with it.
    const inside = run(s, { type: 'node.move', owner: o, nodeId: 'n_button1', parentId: 'n_outer01', index: 0 });
    expect(hiddenLinks(inside)).toEqual([]);
  });

  it('leaves out a link that may be hidden there in a way its styles at each size don’t say', () => {
    const { s, hero, visit } = site();
    const hid = structuredClone(hideOn(s, home(s), visit, 'desktop'));
    const styled = (root: ResponsiveStyles, part = 'root', nodeId = hero) => {
      const t = structuredClone(hid);
      const n = t.pages[t.site.homePageId].nodes[nodeId] as InstanceNode;
      n.overrides = { ...n.overrides, [part]: { ...n.overrides?.[part], ...root } };
      return hiddenLinks(t).length;
    };
    expect(styled({ base: { customCss: 'display: var(--hero-display);' } })).toBe(0);
    expect(styled({ desktop: { customCss: 'display: none;' }, wide: { customCss: 'display: grid;' } })).toBe(0);
    // Only where it may: a rule for phones, a hover that shows it and a display that plainly shows it hide nothing here.
    expect(styled({ phone: { customCss: 'display: var(--hero-display);' } })).toBe(1);
    expect(styled({ 'base:hover': { color: 'primary' } } as ResponsiveStyles)).toBe(1);
    expect(styled({ base: { customCss: 'display: flex;' } })).toBe(1);
    expect(styled({ 'phone:hover': { hidden: true } } as ResponsiveStyles)).toBe(1);
    // A section that may show there is no finding either, but its size's hide outlasts a container width's arrangement.
    expect(styled({ base: { customCss: 'display: var(--visit-display);' } }, 'root', visit)).toBe(0);
    expect(styled({ 'cq-narrow': { layout: 'stack' } } as ResponsiveStyles, 'root', visit)).toBe(1);
    // A show in a button's own rule undoes no custom display: the button stays hidden on wide screens.
    const wide = hideOn(s, home(s), visit, 'wide');
    expect(hiddenLinks(wide)).toHaveLength(1);
    const t = structuredClone(wide);
    const n = t.pages[t.site.homePageId].nodes[hero] as InstanceNode;
    n.overrides = { ...n.overrides, action: { base: { customCss: 'display: none;' }, wide: { hidden: false } } };
    expect(hiddenLinks(t)).toEqual([]);
  });

  it('reads a hide as the stylesheet writes it, after an arrangement of the same size', () => {
    const { s, visit } = site();
    const t = structuredClone(s);
    const n = t.pages[t.site.homePageId].nodes[visit] as InstanceNode;
    n.overrides = { root: { base: { hidden: true }, phone: { hidden: false }, desktop: { layout: 'grid' } } };
    expect(hiddenLinks(t)[0].message).toContain('hidden on tablet, desktop and wide');
  });

  it('leads to the element hiding the section at the size named, not one hiding it where the link is hidden too', () => {
    const { s } = site();
    const o = home(s);
    let t = run(
      s,
      { type: 'node.insert', owner: o, parentId: null, primitive: 'stack', newNodeId: 'n_outer01' },
      { type: 'node.insert', owner: o, parentId: 'n_outer01', primitive: 'stack', newNodeId: 'n_tours01' },
      { type: 'node.setContent', owner: o, nodeId: 'n_tours01', field: 'anchor', value: 'tours' },
      { type: 'node.insert', owner: o, parentId: null, primitive: 'button', newNodeId: 'n_button1', text: 'Tours' },
      { type: 'node.setContent', owner: o, nodeId: 'n_button1', field: 'link', value: { type: 'anchor', target: 'tours' } }
    );
    t = hideOn(hideOn(hideOn(t, o, 'n_outer01', 'desktop'), o, 'n_tours01', 'phone'), o, 'n_button1', 'phone');
    const [found] = hiddenLinks(t);
    expect(found.message).toContain('hidden on desktop and');
    expect(relatedTarget(t, found)?.nodeId).toBe('n_outer01');
  });

  it('leaves out a button whose label is only spaces, which shows nothing', () => {
    const { s, hero, visit } = site();
    const hid = run(hideOn(s, home(s), visit, 'desktop'), {
      type: 'instance.setProp',
      owner: home(s),
      nodeId: hero,
      prop: 'primaryLabel',
      value: '   '
    });
    expect(hiddenLinks(hid)).toEqual([]);
  });

  it('leaves out an ID another element shown at that size has too', () => {
    const { s, visit } = site();
    const hid = structuredClone(hideOn(s, home(s), visit, 'desktop'));
    const twin = placed(hid, 'cta.banner');
    twin.anchor = 'visit';
    expect(hiddenLinks(hid)).toEqual([]);
    expect(hiddenLinks(hideOn(hid, home(hid), twin.id, 'desktop'))).toHaveLength(1);
  });

  it('checks a link from another page, in text and in the shared header, on the website’s pages alone', () => {
    const { s, visit } = site();
    const about = s.site.pageOrder[1];
    const header = placed(s, 'shell.header', s.site.shell.header);
    const t = structuredClone(hideOn(s, home(s), visit, 'desktop'));
    const to = { type: 'page' as const, target: t.site.homePageId, anchor: 'visit' };
    (t.site.shell.header.nodes[header.id] as InstanceNode).props.links = [{ id: 'i1', label: 'Visit', link: to }];
    placed(t, 'content.media').props.body = [{ type: 'p', spans: [{ text: 'our hours', link: { type: 'anchor', target: 'visit' } }] }];
    placed(t, 'cta.banner', t.pages[about]).props.primaryLink = to;
    const found = hiddenLinks(t);
    expect(found.map((d) => `${d.owner!.kind}:${d.owner!.id}`).sort()).toEqual(
      [`page:${about}`, `page:${t.site.homePageId}`, `page:${t.site.homePageId}`, 'shell:header'].sort()
    );
    expect(found.find((d) => d.owner!.kind === 'shell')!.message).toContain('is hidden on desktop on Home and');
    expect(found.find((d) => d.message.includes('our hours'))!.message).toContain('or change the link in the text.');
    const drafted = run(t, { type: 'page.update', pageId: about, draft: true });
    expect(hiddenLinks(drafted).some((d) => d.owner!.id === about)).toBe(false);
  });

  it('names the pages a shared link’s section is hidden on, each with its sizes', () => {
    const { s, visit } = site();
    const about = s.site.pageOrder[1];
    const contact = s.site.pageOrder.map((id) => s.pages[id]).find((p) => p.route === '/contact/')!;
    let t = structuredClone(hideOn(s, home(s), visit, 'desktop'));
    placed(t, 'shell.header', t.site.shell.header).props.links = [{ id: 'i1', label: 'Visit', link: { type: 'anchor', target: 'visit' } }];
    const banner = placed(t, 'cta.banner', t.pages[about]);
    banner.anchor = 'visit';
    // Contact has the section hidden too, but not the header.
    const own = Object.values(t.pages[contact.id].nodes).find((n): n is InstanceNode => n.kind === 'instance')!;
    own.anchor = 'visit';
    t = hideOn(t, { kind: 'page', id: contact.id }, own.id, 'tablet');
    expect(hiddenLinks(t).find((d) => d.owner!.kind === 'shell')!.message).toContain(`on tablet on ${contact.title}`);
    t = structuredClone(t);
    t.pages[contact.id].showHeader = false;
    t = hideOn(t, { kind: 'page', id: about }, banner.id, 'phone');
    const found = hiddenLinks(t).filter((d) => d.owner!.kind === 'shell');
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain(`is hidden on desktop on Home and on phone on ${t.pages[about].title} and`);
  });

  it('checks an entry’s text and its collection’s layout, as each entry’s page shows them', () => {
    const { s, visit } = site();
    const posts: OwnerRef = { kind: 'template', id: 'posts' };
    const entry = (id: string, body: string): EditOperation => ({
      type: 'entry.create',
      collectionId: 'posts',
      entryId: id,
      title: `Entry ${id}`,
      publishedAt: '2026-01-12',
      draft: false,
      body: [body]
    });
    const t = run(
      s,
      { type: 'collection.create', collectionId: 'posts' },
      entry('en_one001', 'Nothing here.'),
      entry('en_two001', 'Nor here.'),
      { type: 'node.insert', owner: posts, parentId: null, primitive: 'stack', newNodeId: 'n_credits1' },
      { type: 'node.setContent', owner: posts, nodeId: 'n_credits1', field: 'anchor', value: 'credits' },
      { type: 'node.insert', owner: posts, parentId: null, primitive: 'button', newNodeId: 'n_button1', text: 'Credits' },
      { type: 'node.setContent', owner: posts, nodeId: 'n_button1', field: 'link', value: { type: 'anchor', target: 'credits' } }
    );
    expect(hiddenLinks(t)).toEqual([]);
    const [found, ...more] = hiddenLinks(hideOn(t, posts, 'n_credits1', 'phone'));
    expect(more).toEqual([]);
    expect(found.owner).toEqual(posts);
    expect(found.message).toContain('is hidden on phone on 2 collection entries and');
    expect(destinationForDiagnostic(t, found)).toMatchObject({
      kind: 'element',
      owner: posts,
      nodeId: 'n_button1',
      entryId: found.entryId
    });
    expect(found.entryId).toMatch(/^en_(one|two)001$/);
    expect(found.related).toEqual({ owner: posts, nodeId: 'n_credits1', entryId: found.entryId });
    const linked = structuredClone(hideOn(t, home(s), visit, 'desktop'));
    linked.collections.posts.entries.en_one001.body = [
      { type: 'p', spans: [{ text: 'our hours', link: { type: 'page', target: s.site.homePageId, anchor: 'visit' } }] }
    ];
    const inText = hiddenLinks(linked).filter((d) => d.owner?.kind === 'entry');
    expect(inText.map((d) => d.owner!.id)).toEqual(['en_one001']);
    expect(destinationForDiagnostic(linked, inText[0])).toMatchObject({ kind: 'entry', entryId: 'en_one001', field: 'body' });
  });

  it('is found on a page the edit left alone, and gone once the section shows', () => {
    const { s, visit } = site();
    const about = s.site.pageOrder[1];
    const linked = run(s, {
      type: 'instance.setProp',
      owner: { kind: 'page', id: about },
      nodeId: placed(s, 'cta.banner', s.pages[about]).id,
      prop: 'primaryLink',
      value: { type: 'page', target: s.site.homePageId, anchor: 'visit' }
    });
    const cache = new ValidationCache();
    const onAbout = (st: ProjectState) =>
      adviceValidation(st, cache)[0].filter((d) => d.code === 'LINK_SECTION_HIDDEN' && d.owner?.id === about).length;
    expect(onAbout(linked)).toBe(0);
    const hid = hideOn(linked, home(s), visit, 'desktop');
    expect(hid.pages[about]).toBe(linked.pages[about]);
    expect(onAbout(hid)).toBe(1);
    expect(onAbout(hideOn(linked, home(s), visit, 'phone'))).toBe(1);
    const shown = run(
      hid,
      ...(['base', 'desktop', 'wide'] as const).map((scope): EditOperation => ({
        type: 'node.setStyle',
        owner: home(s),
        nodeId: visit,
        scope,
        property: 'hidden',
        value: null
      }))
    );
    expect(onAbout(shown)).toBe(0);
  });
});

describe('what hides a placement inside a component’s design', () => {
  const hide: ResponsiveStyles = { desktop: { hidden: true }, wide: { hidden: false } };
  const grid: ResponsiveStyles = { desktop: { layout: 'grid' } };
  const design = (rootIds: string[], nodes: object, parts = {}) =>
    ({ kind: 'managed', parts, variantAxes: {}, properties: {}, tree: { rootIds, nodes } }) as unknown as ComponentDefinition;
  const at = (
    own: { inner?: ResponsiveStyles; node?: ResponsiveStyles; root?: ResponsiveStyles; part?: ResponsiveStyles },
    outer = 'outer'
  ) => {
    const nested = { id: 'nest', kind: 'instance', definitionId: 'inner', styles: own.node, overrides: own.root && { root: own.root } };
    const inner = design(['in'], { in: { id: 'in', kind: 'element', children: [], styles: own.inner } });
    const def = {
      ...design(['out'], { out: { id: 'out', kind: 'element', children: ['nest'] }, nest: nested }, { cta: { nodeId: 'nest' } }),
      id: outer
    };
    const inst = { id: 'placed', kind: 'instance', definitionId: outer, overrides: own.part && { cta: own.part } };
    return renderedVisibility({ components: { inner, [outer]: def } } as unknown as ProjectState, nested as unknown as InstanceNode, {
      def,
      inst: inst as unknown as InstanceNode
    }).hiddenAt;
  };

  it('is the strongest of its design’s, the design around it’s, its own override’s and the page’s rules', () => {
    expect(at({ inner: hide })).toEqual(['desktop']);
    expect(at({ node: hide })).toEqual(['desktop']);
    expect(at({ node: hide, root: grid })).toEqual([]);
    expect(at({ node: grid, root: hide })).toEqual(['desktop']);
    expect(at({ root: hide, part: grid })).toEqual([]);
    expect(at({ root: grid, part: hide })).toEqual(['desktop']);
    // As strong, the component written later in the stylesheet wins, whatever the size its rule is for.
    const all: ResponsiveStyles = { base: { layout: 'grid' } };
    expect(at({ inner: hide, node: all })).toEqual([]);
    expect(at({ inner: hide, node: all }, 'earlier')).toEqual(['desktop']);
  });
});
