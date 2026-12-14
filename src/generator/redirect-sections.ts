/**
 * The sections redirects send visitors to (#5729): an address of the site a redirect names can carry a section
 * (`/about/#team`), and the website's build follows every redirect page's link to it, stopping on one whose page has
 * no element with that ID, as it stops on any link to a missing section. So a redirect's section is checked against
 * the IDs its page will render (pageIds, as Project health checks the links in pages), and one the editor cannot read
 * before the build (on a collection entry's or archive's page) is said to be unchecked rather than found.
 */
import type { PageDoc, ProjectState, SiteRedirect } from '@shared/types';
import { isExternalRedirect, redirectRecords, resolveRedirects, splitRedirectTarget } from '@shared/redirects';
import { isFileAddress } from '@shared/routes';
import { RSS_HREF } from '@shared/rss-files';
import { isDraftPage } from '@engine/published-state';
import { pageIds, walkRendered, type Visit } from './checks';

/**
 * What the website has for a redirect's section: the page has an element with that ID (`present`), has none
 * (`missing`), or the editor cannot tell before the build (`unknown`). `id` is the ID as the build reads it.
 */
export type RedirectSection = { status: 'present' | 'missing'; id: string; page: PageDoc } | { status: 'unknown'; id: string };

/** Where a redirect ends: its address, and the page there when it is one. */
export type SectionPlace = { to: string; page?: PageDoc };

/**
 * The ID a section ("#team") names, as the build reads it: decoded as SvelteKit decodes the IDs and links it compares
 * (decodeURI), else as written. Null when there is none ("" or "#").
 */
export function sectionId(hash: string): string | null {
  const raw = hash.replace(/^#/, '');
  if (!raw) return null;
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

/**
 * A check of redirects' sections against one project state: each page's IDs are worked out once, however many
 * redirects lead to it. Null for no section, and for an end whose sections the build never checks: another site's
 * address, or the site's feed.
 */
export function createSectionCheck(state: ProjectState): (place: SectionPlace, hash: string) => RedirectSection | null {
  const known = new Map<string, Set<string>>();
  const computing = new Map<string, boolean>();
  return (place, hash) => {
    const id = sectionId(hash);
    if (id === null || isExternalRedirect(place.to) || place.to === RSS_HREF) return null;
    const page = place.page;
    if (!page || !Object.hasOwn(state.pages, page.id)) return { status: 'unknown', id };
    // The top of the page is always there: browsers and the build both take #top for it.
    if (id.toLowerCase() === 'top') return { status: 'present', id, page };
    let ids = known.get(page.id);
    // In a panel a component keeps in the page hidden, an ID is in the HTML the build reads all the same.
    if (!ids) known.set(page.id, (ids = pageIds(state, page.id, undefined, true)));
    if (ids.has(id)) return { status: 'present', id, page };
    // The project's own code can write an ID it works out as it renders, which only the build sees.
    let open = computing.get(page.id);
    if (open === undefined) computing.set(page.id, (open = computesIds(state, page)));
    return open ? { status: 'unknown', id } : { status: 'missing', id, page };
  };
}

/** An `id` attribute whose value markup works out (`id={anchor}`, `id="part-{i}"`): IDs the editor cannot read. */
const COMPUTED_ID = /\sid\s*=\s*(?:\{|"[^"]*\{|'[^']*\{)/;

/**
 * Whether a page, or the shared header or footer around it, renders a code component of the project's own that works
 * out an ID as it renders. A theme's are known (pageIds reads the IDs they write), and anyone's literal IDs are read.
 */
function computesIds(state: ProjectState, page: PageDoc): boolean {
  let found = false;
  const visit: Visit = {
    kept: true,
    code: (def) => {
      if (!found && def.owner !== 'theme' && COMPUTED_ID.test(def.source ?? '')) found = true;
    }
  };
  for (const tree of [state.site.shell.header, page, state.site.shell.footer]) walkRendered(state, tree, visit);
  return found;
}

/**
 * A redirect whose section its page does not have: its old address, the page, the section's ID, where it sends
 * visitors (with the query and section), and which redirect names the section (`by`: itself, or one further along a
 * chain). `file` is true for a file's old address, which the host sends on with no page of its own for the build to
 * follow.
 */
export type MissingRedirectSection = { from: string; to: string; id: string; page: PageDoc; by: string; file: boolean };

/**
 * The redirects the website keeps that send visitors to a section their page does not have, in the order they are
 * kept. One ending at a draft is left out of the website, and one ending at a collection entry or archive page can't
 * be checked before the build: neither is listed.
 */
export function missingRedirectSections(state: ProjectState): MissingRedirectSection[] {
  const list = redirectRecords(state);
  // Only an address a redirect names can carry a section.
  if (!list.some((r) => r.to?.includes('#'))) return [];
  const first = new Map<string, SiteRedirect>();
  for (const r of list) if (!first.has(r.from.toLowerCase())) first.set(r.from.toLowerCase(), r);
  const check = createSectionCheck(state);
  const out: MissingRedirectSection[] = [];
  for (const r of resolveRedirects(state, 'website').live) {
    if (!r.hash || !r.page || isDraftPage(state, r.page)) continue;
    const found = check({ to: r.to, page: r.page }, r.hash);
    if (found?.status !== 'missing') continue;
    out.push({
      from: r.from,
      to: r.to + r.query + r.hash,
      id: found.id,
      page: r.page,
      by: sectionNamer(r.rule, r.hops, first),
      file: isFileAddress(r.from)
    });
  }
  return out;
}

/**
 * Which redirect along a way names the section visitors are sent to: the last one on it that names one, since a
 * section named nearer the end wins (see shared/redirects.ts).
 */
function sectionNamer(rule: SiteRedirect, hops: number, rules: Map<string, SiteRedirect>): string {
  let at = rule;
  let by = rule.from;
  for (let i = 0; i < hops && at.to !== undefined; i++) {
    const next = rules.get(splitRedirectTarget(at.to).path.toLowerCase());
    if (!next) break;
    at = next;
    if (at.to !== undefined && splitRedirectTarget(at.to).hash.length > 1) by = at.from;
  }
  return by;
}
