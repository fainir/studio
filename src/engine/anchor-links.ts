import type { OwnerRef, ProjectState, SiteRedirect } from '@shared/types';
import { partsShown } from '@shared/page-shell';
import { isExternalRedirect, resolveRedirects, splitRedirectTarget } from '@shared/redirects';
import { fail, pageShell } from './tree';
import { isDraftPage } from './published-state';
import { sectionLinkUses, type PageLinkUse } from './page-links';
import { refuseSyncedHolders } from './collections';

/** The ID a section ("#team") names, as the build reads it: decoded as SvelteKit decodes IDs, else as written. */
export function fragmentOf(hash: unknown): string {
  const raw = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/** A page's address as a redirect names it: lowercase, without a trailing slash. */
const pathKey = (path: string) => path.toLowerCase().replace(/\/+$/, '');

/** The anchor a design's root shows on every placement that gives it none: its own, or the design it places. */
function designAnchor(state: ProjectState, definitionId: string, seen = new Set<string>()): string | undefined {
  if (seen.has(definitionId)) return undefined;
  seen.add(definitionId);
  const tree = state.components[definitionId]?.tree;
  const root = tree?.rootIds.length === 1 ? tree.nodes[tree.rootIds[0]] : undefined;
  if (root?.anchor) return root.anchor;
  return root?.kind === 'instance' ? designAnchor(state, root.definitionId, seen) : undefined;
}

/** A stored redirect that sends visitors to a section by its address. */
type SectionRedirect = SiteRedirect & { to: string };

/** What changing an anchor moves with it: the links and the stored redirects that reach its section by it. */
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

/**
 * What changing the anchor of a page's element from `prev` to `next` moves with it (#6023): the "on this page" links the
 * page holds itself, the links to the page with that section from any other page, the shared header or footer or an
 * entry, and the site's redirects whose own address is the page with that section. Never a link to another page's
 * element of the same ID. Null when the ID does not change, or the element is not a page's: an anchor in the shared
 * header or footer, a design or a layout shows on many pages, and what goes to it is left as it was.
 *
 * Refused, so the anchor and its links stay together, when the anchor is cleared while anything still goes to it, and
 * when something that may go to it cannot be moved with it here: an "on this page" link in the shared header or footer
 * or in a design (one value shown on many pages), a link a design or a layout holds (the design is shared by every page
 * that places it), or a redirect that reaches the page through another address. Left as it was, an element given the
 * old ID later would silently take what still goes to it.
 */
export function anchorFollowers(state: ProjectState, owner: OwnerRef, prev: string, next: string): AnchorFollowers | null {
  if (!prev || prev === next || owner.kind !== 'page') return null;
  const page = state.pages[owner.id];
  if (!page) return null;
  /** The shared header and footer as the page shows them: in its language, when a part has a version of its own. */
  const shells = new Map(partsShown(page).map((part) => [part as string, pageShell(state, page, part)]));
  /** The designs the page shows, placed on it, in the shared parts it shows, or inside another of them. */
  const placed = new Set<string>();
  const queue = [page, ...shells.values()].flatMap((tree) => Object.values(tree.nodes));
  for (let n = queue.shift(); n; n = queue.shift())
    if (n.kind === 'instance' && !placed.has(n.definitionId)) {
      placed.add(n.definitionId);
      queue.push(...Object.values(state.components[n.definitionId]?.tree?.nodes ?? {}));
    }
  const follow: PageLinkUse[] = [];
  const stuck: PageLinkUse[] = [];
  for (const use of sectionLinkUses(state, null, prev)) {
    const { link, owner: holder } = use;
    const shared = holder.kind === 'component' || holder.kind === 'template' || holder.kind === 'archive';
    if (link.type === 'page') {
      if (link.target === page.id) (shared ? stuck : follow).push(use);
    } else if (holder.kind === 'page') {
      if (holder.id === page.id) follow.push(use);
    } else if (holder.kind === 'shell') {
      const shell = shells.get(holder.id);
      if (shell && (!use.nodeId || Object.hasOwn(shell.nodes, use.nodeId))) stuck.push(use);
    } else if (holder.kind === 'component' && placed.has(holder.id)) stuck.push(use);
  }

  const route = pathKey(page.route);
  const pageRoutes = new Set(Object.values(state.pages).map((p) => pathKey(p.route)));
  // A draft can sit at an old address the website still sends on elsewhere: there the same section is another page's.
  const draft = isDraftPage(state, page);
  const redirects: SectionRedirect[] = [];
  const stuckRedirects: SectionRedirect[] = [];
  const elsewhere: SectionRedirect[] = [];
  const drafted: SectionRedirect[] = [];
  for (const r of state.site.redirects ?? []) {
    if (typeof r.to !== 'string' || isExternalRedirect(r.to)) continue;
    const { path, hash } = splitRedirectTarget(r.to);
    if (fragmentOf(hash) !== prev) continue;
    const key = pathKey(path);
    if (key === route) (draft ? drafted : redirects).push(r as SectionRedirect);
    // One that names another page goes to that page's own element; any other address may lead here through others.
    else if (!pageRoutes.has(key)) elsewhere.push(r as SectionRedirect);
  }
  if (elsewhere.length || drafted.length) {
    const here = new Set<string>();
    const away = new Set<string>();
    for (const view of ['preview', 'website'] as const)
      for (const live of resolveRedirects(state, view).live) (live.page?.id === page.id ? here : away).add(live.from.toLowerCase());
    for (const r of elsewhere) if (here.has(r.from.toLowerCase())) stuckRedirects.push(r);
    // A draft's own: followed, unless the website still sends that address on to somewhere else.
    for (const r of drafted) (away.has(r.from.toLowerCase()) ? stuckRedirects : redirects).push(r);
  }

  if (next && (follow.length || redirects.length)) {
    // An ID a design shows here without one of its own is taken too, though the page's own IDs don't list it.
    for (const tree of [page, ...shells.values()])
      for (const n of Object.values(tree.nodes))
        if (n.kind === 'instance' && !n.anchor && designAnchor(state, n.definitionId) === next)
          fail(
            `“#${next}” is already shown on this page by ${state.components[n.definitionId]?.name ?? 'a design'}. Choose another anchor.`
          );
  }

  if (stuck.length || stuckRedirects.length) {
    const n = stuck.length + stuckRedirects.length;
    fail(
      `${named(stuck, stuckRedirects)} ${n === 1 ? 'goes' : 'go'} to “#${prev}” from more than this page, so ${n === 1 ? 'it' : 'they'} can’t follow a new anchor here. Choose a section for ${n === 1 ? 'it' : 'them'} first, then change the anchor.`
    );
  }
  if (!next && (follow.length || redirects.length)) {
    const n = follow.length + redirects.length;
    fail(
      `${named(follow, redirects)} ${n === 1 ? 'goes' : 'go'} to this element by its anchor. Choose another section for ${n === 1 ? 'it' : 'them'}, or remove ${n === 1 ? 'it' : 'them'}, before clearing the anchor.`
    );
  }
  return { links: follow, redirects };
}

/**
 * Moves what reaches a page's element by the anchor `prev` to `next`, in the same edit as the anchor, so the section a
 * link chose stays chosen and undo puts both back together (anchorFollowers says what, and refuses).
 */
export function settleAnchorLinks(state: ProjectState, owner: OwnerRef, prev: string, next: string): void {
  const followers = anchorFollowers(state, owner, prev, next);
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
