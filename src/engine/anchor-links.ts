import type { GraphNode, OwnerRef, ProjectState, SiteRedirect } from '@shared/types';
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
 * The ID an anchor edit of `node` to `value` changes what it renders from and to: a placement without an anchor of
 * its own renders its design's, and takes it back when its own is cleared.
 */
export function anchorChange(state: ProjectState, node: GraphNode, value: string): { prev: string; next: string } {
  const inherited = node.kind === 'instance' ? renderedAnchor(state, { ...node, anchor: undefined }) : '';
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

/**
 * Where the node `nodeId` of `owner` renders its ID: the pages whose HTML holds it, whether links in its own tree
 * always render beside it (a design's or a layout's), and what to do with a link that reaches it from anywhere else
 * (an entry's text, a layout, another design): follow it where the ID is the site's own, split where another element
 * keeps it too, and leave it where it never reaches the node.
 */
function reachOf(
  state: ProjectState,
  owner: OwnerRef,
  nodeId: string,
  prev: string
): { pages: Set<string>; ownTree: boolean; elsewhere: 'follow' | 'split' | 'leave' } | null {
  if (owner.kind === 'page') return state.pages[owner.id] ? { pages: new Set([owner.id]), ownTree: false, elsewhere: 'leave' } : null;
  if (owner.kind === 'shell') {
    const part = owner.id as 'header' | 'footer';
    // The part's anchor is its own across the site, except in a version of the part for another language, which keeps it.
    const twin = allTrees(state).some(({ owner: o, tree }) =>
      Object.values(tree.nodes).some((n) => n.anchor === prev && !(sameHolder(o, owner) && n.id === nodeId))
    );
    return { pages: new Set(pagesShowing(state, part, nodeId).map((p) => p.id)), ownTree: false, elsewhere: twin ? 'split' : 'follow' };
  }
  if (owner.kind === 'component') {
    const def = state.components[owner.id];
    if (!def?.tree) return null;
    // A design's root renders the placement's own anchor in place of its own.
    const root = def.tree.rootIds[0] === nodeId;
    const pages = new Set<string>();
    const shows = (n: GraphNode) => n.kind === 'instance' && n.definitionId === def.id && !(root && n.anchor);
    for (const p of Object.values(state.pages)) if (Object.values(p.nodes).some(shows)) pages.add(p.id);
    for (const part of ['header', 'footer'] as const)
      for (const n of Object.values(state.site.shell[part].nodes))
        if (shows(n)) for (const p of pagesShowing(state, part, n.id)) pages.add(p.id);
    return { pages, ownTree: true, elsewhere: 'leave' };
  }
  // A collection's layout shows on its entries' pages: only the links it holds itself are known to render beside it.
  return { pages: new Set(), ownTree: true, elsewhere: 'leave' };
}

/**
 * What changing the anchor of the node `nodeId` in `owner` from `prev` to `next` moves with it (#6023): the links and
 * redirects that reach that node by `prev`, never one that reaches another page's element of the same ID. Null when
 * the ID does not change.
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
  /** How a link that renders on `shown` pages reaches the node: on all of them, some of them, or none. */
  const across = (shown: string[]) => {
    const hits = shown.filter((id) => pages.has(id)).length;
    return hits === 0 ? 'leave' : hits === shown.length ? 'follow' : 'split';
  };
  for (const use of sectionLinkUses(state, null, prev)) {
    const { link, owner: holder } = use;
    if (link.type === 'page') sort(use, pages.has(link.target) ? 'follow' : 'leave');
    else if (reach.ownTree && sameHolder(holder, owner)) sort(use, 'follow');
    // "On this page" goes to the page that shows the link: its own, or each one that shows the header or footer holding it.
    else if (holder.kind === 'page') sort(use, pages.has(holder.id) ? 'follow' : 'leave');
    else if (holder.kind === 'shell' && use.nodeId) {
      const shown = pagesShowing(state, holder.id as 'header' | 'footer', use.nodeId).map((p) => p.id);
      sort(use, shown.length ? across(shown) : reach.elsewhere);
    } else if (holder.kind === 'component' && reach.elsewhere === 'leave') {
      // A design's link shows on every page that places it.
      const placed = Object.values(state.pages).filter((p) =>
        Object.values(p.nodes).some((n) => n.kind === 'instance' && n.definitionId === holder.id)
      );
      sort(use, placed.length ? across(placed.map((p) => p.id)) : 'leave');
    } else sort(use, reach.elsewhere);
  }

  // Redirects are followed to where they end, so one through an older address is found too; the stored rule whose
  // address carries the section is the one that changes.
  const stored = (state.site.redirects ?? []).filter((r): r is SectionRedirect => typeof r.to === 'string');
  const redirects = new Set<SectionRedirect>();
  const splitRedirects: SectionRedirect[] = [];
  for (const live of resolveRedirects(state).live) {
    if (fragmentOf(live.hash) !== prev) continue;
    const how = live.page ? (pages.has(live.page.id) ? 'follow' : 'leave') : reach.elsewhere;
    if (how === 'leave') continue;
    const along = new Set([live.from, ...live.via].map((a) => a.toLowerCase()));
    for (const r of stored)
      if (along.has(r.from.toLowerCase()) && fragmentOf(splitRedirectTarget(r.to).hash) === prev)
        how === 'follow' ? redirects.add(r) : splitRedirects.push(r);
  }

  if (split.length || splitRedirects.length) {
    const n = split.length + splitRedirects.length;
    fail(
      `${named(split, splitRedirects)} ${n === 1 ? 'goes' : 'go'} to “#${prev}” on more than one page, and reach${n === 1 ? 'es' : ''} a different element on some of them. Choose a section for ${n === 1 ? 'it' : 'them'} first, then change the anchor.`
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
