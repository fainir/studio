import type { OwnerRef, ProjectState } from '@shared/types';
import { partsShown } from '@shared/page-shell';
import { isExternalRedirect, splitRedirectTarget } from '@shared/redirects';
import { allTrees, fail } from './tree';
import { sectionLinkUses, type PageLinkUse } from './page-links';
import { refuseSyncedHolders } from './collections';

/** An anchor ID as a link or an address stores it: without its "#". */
const bare = (v: unknown) => (typeof v === 'string' ? v.replace(/^#/, '') : '');

/** A page's address as redirects are compared with it: lowercase, without a trailing slash. */
const pathKey = (path: string) => path.toLowerCase().replace(/\/+$/, '');

/** Names a few links by their words and where they are, and counts the rest. */
function named(uses: PageLinkUse[], redirects: string[] = []): string {
  const all = [...uses.map((u) => `“${u.label}” (${u.where})`), ...redirects.map((from) => `the old address ${from}`)];
  const shown = all.slice(0, 3).join(', ');
  return all.length > 3 ? `${shown} and ${all.length - 3} more` : shown;
}

/**
 * What changing the anchor `prev` of the node `nodeId` in `owner` to `next` does to what goes to it (#6023): the links
 * and redirects that reach that node by it follow it to `next` in the same edit, so the section a link chose stays
 * chosen and undo puts both back together, and never one that reaches another page's section of the same ID.
 *
 * Refused when the anchor is cleared while anything still goes to it, or when a link reaches it on some pages and
 * something else of that ID on others (an "on this page" link in the shared header or footer): one stored value
 * cannot follow it on some pages and stay on others, and left as it was, a section given the old ID later would
 * silently take its links.
 *
 * A page's section or element and one in the shared header or footer are settled; an anchor inside a component's
 * design or a collection's layout shows on every page that places it, and is left as it was.
 */
export function settleAnchorLinks(state: ProjectState, owner: OwnerRef, nodeId: string, prev: string, next: string): void {
  if (!prev || prev === next) return;
  const follow: PageLinkUse[] = [];
  const split: PageLinkUse[] = [];
  /** Redirects whose address reaches the node by its anchor. */
  let reaches: (path: string) => boolean;
  if (owner.kind === 'page') {
    const page = state.pages[owner.id];
    if (!page) return;
    const shown = new Set<string>(partsShown(page));
    for (const use of sectionLinkUses(state, page.id, prev)) {
      if (use.link.type === 'page') follow.push(use);
      // "On this page" goes to the page that shows the link: this page's own, or the shared header's or footer's here.
      else if (use.owner.kind === 'page' && use.owner.id === page.id) follow.push(use);
      else if (use.owner.kind === 'shell' && shown.has(use.owner.id)) split.push(use);
    }
    const route = pathKey(page.route);
    reaches = (path) => pathKey(path) === route;
  } else if (owner.kind === 'shell') {
    // A shared part's anchor is its own across every page, except in a version of the part for another language,
    // which keeps it: which pages a link reaches either one on is not settled here.
    const twin = allTrees(state).some(({ owner: o, tree }) =>
      Object.values(tree.nodes).some((n) => n.anchor === prev && !(o.kind === owner.kind && o.id === owner.id && n.id === nodeId))
    );
    for (const use of sectionLinkUses(state, null, prev)) (twin ? split : follow).push(use);
    reaches = () => !twin;
  } else return;

  const redirects = (state.site.redirects ?? []).filter((r): r is typeof r & { to: string } => {
    if (typeof r.to !== 'string' || isExternalRedirect(r.to)) return false;
    const { path, hash } = splitRedirectTarget(r.to);
    return bare(hash) === prev && reaches(path);
  });
  if (split.length)
    fail(
      `${named(split)} ${split.length === 1 ? 'goes' : 'go'} to “#${prev}” on every page that shows ${split.length === 1 ? 'it' : 'them'}, and reach${split.length === 1 ? 'es' : ''} a different element on some of those pages. Choose a section for ${split.length === 1 ? 'that link' : 'those links'} first, then change the anchor.`
    );
  if (!next && (follow.length || redirects.length)) {
    const n = follow.length + redirects.length;
    fail(
      `${named(
        follow,
        redirects.map((r) => r.from)
      )} ${n === 1 ? 'goes' : 'go'} to this element by its anchor “${prev}”. Choose another section for ${n === 1 ? 'it' : 'them'}, or remove ${n === 1 ? 'it' : 'them'}, before clearing the anchor.`
    );
  }
  refuseSyncedHolders(state, follow, `“#${prev}”`);
  for (const { link } of follow) {
    if (link.type === 'anchor') link.target = next;
    else link.anchor = next;
  }
  for (const r of redirects) {
    const { path, query } = splitRedirectTarget(r.to);
    r.to = `${path}${query}#${next}`;
  }
}
