/**
 * The old addresses an import kept for a WordPress site that was installed in a folder (SiteRedirect.oldUrl, #5961),
 * put where the website has them now.
 *
 * A redirect's `from` is an address of the website, which adds the folder it is published in (its Public URL's) to every
 * one. An import may come before the author says what that folder is, as starting from a WordPress site does, so such a
 * redirect also keeps the whole address the old site had, and `from` follows from it: `/newsletter/category/salt/` on a
 * website at its domain's root, `/category/salt/` on one published in `/newsletter/`. One the website can't answer is
 * set aside by its whole address (isParkedRedirect), still following its page, entry or archive, and comes back by
 * itself once the website can.
 */
import type { ProjectState, SiteRedirect } from '@shared/types';
import { archivePages, authorArchiveTail } from '@shared/archives';
import { archiveRouteOwner, collectionRoutes, keptPublishedAddresses } from '@shared/collections';
import {
  isExternalRedirect,
  isParkedRedirect,
  libraryFileAt,
  oldUrlOnSite,
  redirectRecord,
  redirectSourceProblem,
  redirectTargetKey
} from '@shared/redirects';
import { isArchiveAddressOf } from './collections';

const lower = (s: string) => s.toLowerCase();

/**
 * Whether the website can keep `r` at its address `at`: one an old address can have, that nothing of the website's own
 * is at (a page, a draft's included, an entry, an archive page or the folders kept for them, a library file, or an
 * address an export delivered). An archive's own old address can be in its folders as redirect.add has it. Worked out
 * once for every address asked about.
 */
function placeFinder(state: ProjectState): (r: SiteRedirect, at: string) => boolean {
  const held = new Set([
    ...Object.values(state.pages).map((p) => lower(p.route)),
    ...collectionRoutes(state).map((o) => lower(o.route)),
    ...archivePages(state).map((p) => lower(p.route)),
    ...keptPublishedAddresses(state).map((r) => lower(r.from))
  ]);
  return (r, at) => {
    if (redirectSourceProblem(at) || held.has(lower(at)) || libraryFileAt(state, at)) return false;
    const owner = archiveRouteOwner(state, at);
    if (owner?.kind !== 'collection') return true;
    const c = state.collections[owner.collectionId];
    return (
      r.archiveOf === owner.collectionId &&
      (!isArchiveAddressOf(c, at) || (typeof c.settings.route === 'string' && authorArchiveTail(c.settings.route, at) !== null))
    );
  };
}

/** The address of the website `r` leads to by its path, if it does (a page or an entry is followed by its ID). */
const pathOf = (r: SiteRedirect): string | undefined =>
  typeof r.to === 'string' && !isExternalRedirect(r.to) ? redirectTargetKey(r.to) : undefined;

/**
 * Put each imported old address where the website has it now: after the Public URL changes, and at the end of every batch
 * of edits, since a page that moves away leaves an address free. One already where it belongs stays, whatever was made
 * there since: what takes an address over sets it aside itself (claimRoute). No other redirect is touched, and one kept
 * at an address goes before an imported one that would come to it. None comes back to an address its own redirect leads
 * round to, as redirect.add refuses one.
 */
export function settleOldUrls(state: ProjectState): void {
  const list: unknown = state.site.redirects;
  if (!Array.isArray(list)) return;
  const wanted = list.map((item) => {
    const r = redirectRecord(item);
    if (r?.oldUrl === undefined) return undefined;
    const at = oldUrlOnSite(state.site, r.oldUrl);
    return (at === null ? isParkedRedirect(r) : lower(r.from) === lower(at)) ? undefined : { r, at };
  });
  if (!wanted.some((w) => w)) return;
  // Every address a redirect is kept at, and the address that one leads to.
  const kept = new Map<string, string | undefined>();
  list.forEach((item, i) => {
    const r = wanted[i] ? null : redirectRecord(item);
    if (r) kept.set(lower(r.from), pathOf(r));
  });
  const leadsRound = (r: SiteRedirect, at: string) => {
    const seen = new Set<string>();
    for (let to = pathOf(r); to !== undefined && !seen.has(to); to = kept.get(to)) {
      if (to === lower(at)) return true;
      seen.add(to);
    }
    return false;
  };
  let fits: ReturnType<typeof placeFinder> | undefined;
  let changed = false;
  const next = list.map((item, i) => {
    const w = wanted[i];
    if (!w) return item;
    const free = w.at !== null && !kept.has(lower(w.at)) && !leadsRound(w.r, w.at) && (fits ??= placeFinder(state))(w.r, w.at);
    const from = free ? w.at! : w.r.oldUrl!;
    if (free) kept.set(lower(from), pathOf(w.r));
    if (from === w.r.from) return item;
    changed = true;
    return { ...w.r, from };
  });
  // A list of its own: the one before is still the undo step's, with its addresses as they were (redirectKeys).
  if (changed) state.site.redirects = next as SiteRedirect[];
}
