import type { FirstStepsOutcome, VisitorActionRecord } from '@shared/first-steps';
import type { ProjectSnapshot } from '@shared/api';
import type { ProjectState } from '@shared/types';
import { visitorRoute, visitorSetUp, type VisitorHost, type VisitorRoute } from '@pipeline/visitor-action';
import { getState, saveLocal, setState } from '../store';

/**
 * Get started's route to the site's main visitor action (#5878), as the editor keeps it: worked out once for each
 * change of the project, its record or its host, however many parts of the editor read it, and changed in the project's
 * workspace file alone. Nothing here sends a form.
 */

/** The host the project publishes to, as its publish status last said. */
export function visitorHostOf(snap: Pick<ProjectSnapshot, 'publishStatus'> | null | undefined): VisitorHost | null {
  const t = snap?.publishStatus?.hostTarget;
  return t ? { provider: t.provider, ...(t.url ? { url: t.url } : {}), ...(t.checkFailed ? { checkFailed: t.checkFailed } : {}) } : null;
}

let last: { args: unknown[]; route: VisitorRoute } | null = null;

/** The route for these, the last one worked out again when nothing it reads changed (a walk of every form on the site). */
export function routeFor(
  state: ProjectState,
  record: VisitorActionRecord | undefined,
  outcome: FirstStepsOutcome | undefined,
  host: VisitorHost | null
): VisitorRoute {
  const args = [state, record, outcome, host?.provider, host?.url, host?.checkFailed];
  if (last && last.args.every((a, i) => a === args[i])) return last.route;
  const route = visitorRoute(state, record, outcome, host);
  last = { args, route };
  return route;
}

/** The route for the open project, or null without a Get started record. */
export function currentRoute(): VisitorRoute | null {
  const s = getState();
  const r = s.firstSteps;
  const state = s.snapshot?.state;
  return r && state ? routeFor(state, r.visitor, r.outcome, visitorHostOf(s.snapshot)) : null;
}

/** Change the visitor action's record, in the editor and the project's workspace file. */
export function updateVisitor(patch: Partial<VisitorActionRecord>) {
  const now = getState().firstSteps;
  if (!now) return;
  const visitor = { ...now.visitor, ...patch };
  for (const k of Object.keys(visitor) as Array<keyof VisitorActionRecord>) if (visitor[k] === undefined) delete visitor[k];
  const next = { ...now, visitor };
  setState({ firstSteps: next });
  saveLocal({ firstSteps: next });
}

/**
 * A practice send in Preview finished on the page `pageId` of the project opened as `opening`: a rehearsal of the goal,
 * for its destinations as they are, once every place of it can send and the page shows one of them (a page's own, or
 * one the header, the footer or a layout shares). It sends nothing and proves nothing reached anyone.
 */
export function noteFormPractised(opening: string | undefined, pageId: string | null | undefined) {
  const s = getState();
  if (!opening || s.snapshot?.workspaceKey !== opening || !s.firstSteps) return;
  const route = currentRoute();
  if (!route?.goal || !visitorSetUp(route.stage)) return;
  if (!route.places.some((p) => p.shared || (p.owner.kind === 'page' && p.owner.id === pageId))) return;
  if (s.firstSteps.visitor?.rehearsed !== route.print) updateVisitor({ rehearsed: route.print });
}

/**
 * The owner's word that a real one reached them (an inbox, or their list), kept for the goal's destinations as they are
 * now: a change of where it sends asks for a fresh test. Returns the confirmation it replaced (`was`), for an Undo, or
 * null when nothing was recorded.
 */
export function confirmVisitorAction(opening: string | undefined): { was: VisitorActionRecord['confirmed'] } | null {
  const s = getState();
  if (!opening || s.snapshot?.workspaceKey !== opening || !s.firstSteps) return null;
  const route = currentRoute();
  if (!route?.goal || !visitorSetUp(route.stage)) return null;
  const was = s.firstSteps.visitor?.confirmed;
  updateVisitor({ confirmed: { print: route.print, at: new Date().toISOString() } });
  return { was };
}
