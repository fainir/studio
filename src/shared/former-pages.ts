/**
 * Links a redesign carried over to a page the new site has no match for (engine/redesign.ts, #5933). Each keeps the ID of
 * the page it went to, and the manifest keeps what that page was, so the author can be told and can choose another.
 */
import type { FormerPage, ProjectState } from './types';

/** The page of the earlier site that `id` names, while this site has no page with that ID; undefined for any other ID. */
export function formerPage(state: Pick<ProjectState, 'pages' | 'manifest'>, id: string): FormerPage | undefined {
  if (Object.hasOwn(state.pages, id)) return undefined;
  const kept: unknown = state.manifest?.formerPages;
  if (!kept || typeof kept !== 'object' || !Object.hasOwn(kept, id)) return undefined;
  const page = (kept as Record<string, Partial<FormerPage> | null>)[id];
  return page && typeof page.title === 'string' && typeof page.route === 'string' ? { title: page.title, route: page.route } : undefined;
}

/** This site's page at `route`, whatever its capitals, if it has one: what a redesign matches an earlier site's page by. */
export function pageAtAddress(state: Pick<ProjectState, 'pages'>, route: string): string | undefined {
  const wanted = route.toLowerCase();
  return Object.values(state.pages).find((p) => p.route.toLowerCase() === wanted)?.id;
}
