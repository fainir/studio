import type { GraphNode, NodeTree, OwnerRef, ProjectState, SiteRedirect } from '@shared/types';
import { pagesShowing } from '@shared/page-shell';
import { resolveRedirects, splitRedirectTarget } from '@shared/redirects';
import { allTrees, fail } from './tree';
import { sectionLinkUses, type LinkHolder, type PageLinkUse } from './page-links';
import { refuseSyncedHolders } from './collections';

/** The ID a section ("#team") names, as the build reads it: decoded as SvelteKit decodes IDs, else as written. */
function fragmentOf(hash: unknown): string {
  const raw = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/**
 * The ID a node renders with: its own anchor, or for a placement without one, the anchor its design's root carries
 * (`so_id ?? anchor`, through designs whose root is another placement).
 */
function renderedAnchor(state: ProjectState, n: GraphNode, depth = 0): string {
  if (n.anchor) return n.anchor;
  if (n.kind !== 'instance' || depth > 10) return '';
  const def = state.components[n.definitionId];
  const root = def?.kind === 'managed' ? def.tree?.nodes[def.tree.rootIds[0]] : undefined;
  return root ? renderedAnchor(state, root, depth + 1) : '';
}

/**
 * The ID an anchor edit of `node` in `tree` to `value` changes what it renders from and to. A placement without an
 * anchor of its own renders its design's, and takes it back when its own is cleared: counted only while it is the one
 * element of its tree that renders that ID, since links to an ID two elements render cannot say which they chose.
 */
export function anchorChange(state: ProjectState, tree: NodeTree, node: GraphNode, value: string): { prev: string; next: string } {
  let inherited = node.kind === 'instance' ? renderedAnchor(state, { ...node, anchor: undefined }) : '';
  if (inherited && Object.values(tree.nodes).some((n) => n.id !== node.id && renderedAnchor(state, n) === inherited)) inherited = '';
  return { prev: node.anchor || inherited, next: value || inherited };
}

/** A stored redirect that sends visitors to the section by its address. */
type SectionRedirect = SiteRedirect & { to: string };

/** What changing an anchor moves with it: the links and the stored redirects that reach its element by it. */
export interface AnchorFollowers {
  links: PageLinkUse[];
  redirects: SectionRedirect[];
}

/** Names a few links and redirects by their words and where they are, and counts the rest. */
export function named(uses: PageLinkUse[], redirects: readonly SiteRedirect[] = []): string {
  const all = [...uses.map((u) => `“${u.label}” (${u.where})`), ...redirects.map((r) => `the old address ${r.from}`)];
  const shown = all.slice(0, 3).join(', ');
  return all.length > 3 ? `${shown} and ${all.length - 3} more` : shown;
}

const sameHolder = (a: LinkHolder, b: OwnerRef) => a.kind === b.kind && a.id === b.id;

/** Whether a collection's entry or archive pages, which show the shared header and footer, exist. */
const collectionPages = (state: ProjectState) =>
  Object.values(state.collections ?? {}).some((c) => Object.keys(c?.entries ?? {}).length > 0 || !!c?.settings?.archiveTemplate);

/**
 * Where the node `nodeId` of `owner` renders its ID: the site's pages whose HTML holds it, and what to do with a link
 * whose pages cannot be told (an entry's text, a layout, a design): follow it where the ID is the site's own, refuse
 * where another element keeps it too, and leave it where it never reaches the node. Null for an anchor inside a design
 * or a layout, which shows wherever it is placed: what goes to it is left as it was.
 */
function reachOf(
  state: ProjectState,
  owner: OwnerRef,
  nodeId: string,
  prev: string
): { pages: Set<string>; elsewhere: 'follow' | 'split' | 'leave'; entryPages: boolean } | null {
  if (owner.kind === 'page') return state.pages[owner.id] ? { pages: new Set([owner.id]), elsewhere: 'leave', entryPages: false } : null;
  if (owner.kind !== 'shell') return null;
  // The part's anchor is its own across the site, except in a version of the part for another language, which keeps it.
  const twin = allTrees(state).some(({ owner: o, tree }) =>
    Object.values(tree.nodes).some((n) => n.anchor === prev && !(sameHolder(o, owner) && n.id === nodeId))
  );
  return {
    pages: new Set(pagesShowing(state, owner.id as 'header' | 'footer', nodeId).map((p) => p.id)),
    elsewhere: twin ? 'split' : 'follow',
    entryPages: !twin
  };
}

/**
 * What changing the anchor of the node `nodeId` in `owner` from `prev` to `next` moves with it (#6023): the links and
 * redirects that reach that node by `prev`, never one that reaches another page's element of the same ID. Null when
 * the ID does not change, or the node is in a design or a layout.
 *
 * Refused when the anchor is cleared while anything still goes to it, or when one stored link reaches it on some pages
 * and another element of that ID on others (an "on this page" link in the shared header or footer, or in a design
 * placed on its page): one value cannot follow it on some pages and stay on others, and left as it was, an element
 * given the old ID later would silently take its links.
 */
export function anchorFollowers(state: ProjectState, owner: OwnerRef, nodeId: string, prev: string, next: string): AnchorFollowers | null {
  if (!prev || prev === next) return null;
  const reach = reachOf(state, owner, nodeId, prev);
  if (!reach) return null;
  const { pages } = reach;
  const follow: PageLinkUse[] = [];
  const split: PageLinkUse[] = [];
  const sort = (use: PageLinkUse, how: 'follow' | 'split' | 'leave') => {
    if (how === 'follow') follow.push(use);
    else if (how === 'split') split.push(use);
  };
  /** How a link that renders on `shown` pages (and on entry pages, with `entries`) reaches the node: all, some or none. */
  const across = (shown: string[], entries = false) => {
    const hits = shown.filter((id) => pages.has(id)).length;
    if (entries && !reach.entryPages) return hits ? 'split' : 'leave';
    return hits === 0 ? 'leave' : hits === shown.length ? 'follow' : 'split';
  };
  /** The pages a design's placements show on, directly on a page or in the shared header or footer. */
  const placedOn = (definitionId: string) => {
    const out = new Set<string>();
    let shell = false;
    for (const p of Object.values(state.pages))
      if (Object.values(p.nodes).some((n) => n.kind === 'instance' && n.definitionId === definitionId)) out.add(p.id);
    for (const part of ['header', 'footer'] as const)
      for (const n of Object.values(state.site.shell[part].nodes))
        if (n.kind === 'instance' && n.definitionId === definitionId) {
          shell = true;
          for (const p of pagesShowing(state, part, n.id)) out.add(p.id);
        }
    return { ids: [...out], shell };
  };
  const entries = collectionPages(state);
  for (const use of sectionLinkUses(state, null, prev)) {
    const { link, owner: holder } = use;
    if (link.type === 'page') sort(use, pages.has(link.target) ? 'follow' : 'leave');
    // "On this page" goes to the page that shows the link: its own, or each one that shows the header or footer holding it.
    else if (holder.kind === 'page') sort(use, pages.has(holder.id) ? 'follow' : 'leave');
    else if (holder.kind === 'shell' && use.nodeId) {
      const shown = pagesShowing(state, holder.id as 'header' | 'footer', use.nodeId).map((p) => p.id);
      sort(use, shown.length || entries ? across(shown, entries) : reach.elsewhere);
    } else if (holder.kind === 'component') {
      // A design's own link is the design's: one it shows beside the node is never moved for it, only refused.
      const placed = placedOn(holder.id);
      const how = across(placed.ids, placed.shell && entries);
      sort(use, how === 'leave' ? 'leave' : 'split');
    } else sort(use, reach.elsewhere);
  }

  // Redirects are followed to where they end, in the editor and on the website, so one through an older address is
  // found too; each stored rule along the way whose address carries the section changes.
  const carrying = new Map<string, SectionRedirect[]>();
  for (const r of state.site.redirects ?? [])
    if (typeof r.to === 'string' && fragmentOf(splitRedirectTarget(r.to).hash) === prev) {
      const key = r.from.toLowerCase();
      carrying.set(key, [...(carrying.get(key) ?? []), r as SectionRedirect]);
    }
  const redirects = new Set<SectionRedirect>();
  const splitRedirects = new Set<SectionRedirect>();
  if (carrying.size)
    for (const view of ['preview', 'website'] as const)
      for (const live of resolveRedirects(state, view).live) {
        if (fragmentOf(live.hash) !== prev) continue;
        const how = live.page ? (pages.has(live.page.id) ? 'follow' : 'leave') : reach.elsewhere;
        if (how === 'leave') continue;
        for (const a of [live.from, ...live.via])
          for (const r of carrying.get(a.toLowerCase()) ?? []) (how === 'follow' ? redirects : splitRedirects).add(r);
      }

  if (split.length || splitRedirects.size) {
    const n = split.length + splitRedirects.size;
    fail(
      `${named(split, [...splitRedirects])} ${n === 1 ? 'goes' : 'go'} to “#${prev}” on more than one page, and reach${n === 1 ? 'es' : ''} a different element on some of them. Choose a section for ${n === 1 ? 'it' : 'them'} first, then change the anchor.`
    );
  }
  if (!next && (follow.length || redirects.size)) {
    const n = follow.length + redirects.size;
    fail(
      `${named(follow, [...redirects])} ${n === 1 ? 'goes' : 'go'} to this element by its anchor. Choose another section for ${n === 1 ? 'it' : 'them'}, or remove ${n === 1 ? 'it' : 'them'}, before clearing the anchor.`
    );
  }
  return { links: follow, redirects: [...redirects] };
}

/**
 * Moves what reaches the node `nodeId` of `owner` by the anchor `prev` to `next`, in the same edit as the anchor, so
 * the section a link chose stays chosen and undo puts both back together (anchorFollowers says what, and refuses).
 */
export function settleAnchorLinks(state: ProjectState, owner: OwnerRef, nodeId: string, prev: string, next: string): void {
  const followers = anchorFollowers(state, owner, nodeId, prev, next);
  if (!followers) return;
  refuseSyncedHolders(state, followers.links, `“#${prev}”`);
  for (const { link } of followers.links) {
    if (link.type === 'anchor') link.target = next;
    else link.anchor = next;
  }
  for (const r of followers.redirects) {
    const { path, query } = splitRedirectTarget(r.to);
    r.to = `${path}${query}#${next}`;
  }
}
