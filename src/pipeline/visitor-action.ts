/**
 * The main thing a visitor does on a new site (#5878): send the owner a message from a contact form, or sign up from a
 * signup form. Get started offers a short route to make it work: the goal (asked when the site has both kinds of form),
 * every place the website shows a form of that kind, shared parts and collection layouts included, whether each can
 * send and where to, and how far the owner has got, from connected through a practice send in Preview, exported files
 * and a published site, to the owner's own word that a real one reached them. Nothing here sends anything.
 */
import { archivePages } from '@shared/archives';
import { siteEntries } from '@shared/collections';
import { FORM_SERVICES, formNoun, formUnsendable, NEWSLETTER_PROVIDERS, newsletterDestination } from '@shared/form-contract';
import type { FirstStepsOutcome, VisitorActionRecord, VisitorGoal } from '@shared/first-steps';
import type { HostingFormPage } from '@shared/hosting';
import { pagesShowing } from '@shared/page-shell';
import type { OwnerRef, ProjectState } from '@shared/types';
import { publishedState } from '@engine/published-state';
import { formPageAt, hostInSentence, pagesRunsForms, sendsNowhereOn, serviceOf, websiteForms, type WebsiteForm } from './website-forms';

/** The goals in the order they are offered: a message to the owner first, as a first publish's next steps test it. */
export const VISITOR_GOALS: readonly VisitorGoal[] = ['contact', 'signup'];

/** The kind of goal a form serves: a sign-up from a signup form, a message from any other. */
export const goalOf = (f: Pick<WebsiteForm, 'def'>): VisitorGoal => (formNoun(f.def) === 'signup form' ? 'signup' : 'contact');

/** One place the website shows a form of the goal: a page, the shared header or footer, or a collection's layout. */
export interface VisitorPlace {
  /** The tree and the node there that holds the form, as Project health leads to it. */
  owner: OwnerRef;
  nodeId: string;
  /** Whether that node is the form itself, whose settings open; else a component whose design holds it. */
  direct: boolean;
  /** The page's title, Header or Footer, or the layout's name. */
  label: string;
  /** How many of the website's pages show it: one for a page, more for a shared part or a layout. */
  pages: number;
  /** Whether it is shared by several pages: the header, the footer, or a collection's layout. */
  shared: boolean;
  /** A page a visitor opens to reach it, when the website has one. */
  at: { title: string; route: string } | null;
  /** Why visitors can't send it yet, in a few words, or null once they can. */
  problem: string | null;
  /** Where it sends, in a few words, so a place kept apart on purpose (another list, another inbox) is seen as such. */
  destination: string;
  /** Its destination as a fingerprint: provider and the settings that say where to. */
  print: string;
}

/** How far the owner has got with the goal, from the furthest that holds. */
export type VisitorStage =
  /** The site shows both kinds of form, and the owner hasn't chosen which matters most. */
  | 'choose'
  /** A place can't send yet. */
  | 'setup'
  /** Every place can send; nothing tried yet. */
  | 'ready'
  /** A practice send in Preview, which never leaves the editor. */
  | 'rehearsed'
  /** The website's files exported: they still have to be put on a host. */
  | 'exported'
  /** Pushed to a Git repository: a host still has to build it. */
  | 'pushed'
  /** Live at a host whose check after publishing failed: a test waits for the site to answer. */
  | 'unverified'
  /** Live: a real test is the owner's to send and to confirm. */
  | 'live'
  /** The owner said a real one reached them, for the destinations as they are now. */
  | 'confirmed'
  /** The owner confirmed one, but where it sends changed since: a fresh test is due. */
  | 'changed';

/** The route as it stands. */
export interface VisitorRoute {
  /** The kinds of form the website shows, in VISITOR_GOALS order. */
  goals: VisitorGoal[];
  /** The goal the route follows: the owner's choice, or the only kind there is. Null to choose, or with no form. */
  goal: VisitorGoal | null;
  places: VisitorPlace[];
  /** The goal's destinations as one fingerprint, what a confirmation is kept against. '' with no goal. */
  print: string;
  stage: VisitorStage;
}

/** The host the project publishes to, as the editor last heard from it. */
export interface VisitorHost {
  provider: string;
  /** The live site's address, once published there. */
  url?: string;
  /** What the check at the host found after the last publish, when it didn't pass. */
  checkFailed?: string;
}

/** The kinds of form the published website shows. */
export function visitorGoals(state: ProjectState): VisitorGoal[] {
  const kinds = new Set(websiteForms(publishedState(state)).map(goalOf));
  return VISITOR_GOALS.filter((g) => kinds.has(g));
}

const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Where a form sends, as a fingerprint and in words: its service or newsletter provider and what says where to. */
function destinationOf(f: WebsiteForm): { print: string; words: string } {
  const provider = serviceOf(f);
  const newsletter = NEWSLETTER_PROVIDERS.get(provider);
  if (newsletter) {
    const values = newsletter.settings.map((s) => trimmed(f.props[s.prop]));
    const named = newsletterDestination(f.def, f.props)?.texts.filter(Boolean) ?? [];
    return {
      print: JSON.stringify([newsletter.id, ...values]),
      words: named.length ? `${newsletter.label}, ${named.join(', ')}` : newsletter.label
    };
  }
  const service = typeof provider === 'string' && Object.hasOwn(FORM_SERVICES, provider) ? FORM_SERVICES[provider] : undefined;
  const value = service ? trimmed(f.props[service.prop]) : '';
  const print = JSON.stringify([typeof provider === 'string' ? provider : '', value]);
  if (provider === 'endpoint') {
    try {
      const u = new URL(value);
      return { print, words: `${u.host}${u.pathname === '/' ? '' : u.pathname}` };
    } catch {
      return { print, words: 'A form endpoint' };
    }
  }
  // A Web3Forms key is public by design: its last characters tell two inboxes apart.
  if (provider === 'web3forms') return { print, words: value ? `Web3Forms, key ending ${value.slice(-4)}` : 'Web3Forms' };
  if (provider === 'netlify') return { print, words: value ? `Netlify Forms, “${value}”` : 'Netlify Forms' };
  if (provider === 'builtin') return { print, words: value ? `The site’s own server, “${value}”` : 'The site’s own server' };
  return { print, words: 'No form service' };
}

/** Why a form can't send, in the route's few words: as its own `ready` reads it, or as its host can't take it. */
function problemOf(f: WebsiteForm, live: ProjectState, provider: string | null): string | null {
  if (provider && sendsNowhereOn(f, provider, live.site)) {
    const host = hostInSentence(provider);
    return serviceOf(f) === 'builtin'
      ? `The built-in form handler needs a server, and this site publishes to ${host} as a static site`
      : `Netlify Forms can’t receive messages on ${host}`;
  }
  const why = formUnsendable(f.def, f.props, { ...live.site, pagesForms: !!provider && pagesRunsForms(provider, live.site) });
  if (!why) return null;
  if (why.startsWith('it is not connected')) return 'Not connected yet';
  const words = why.replace(/^it /, '');
  return `${words[0].toUpperCase()}${words.slice(1)}`;
}

/** How many of the website's pages show a tree: the pages that show a shared part, a layout's entries, an archive's pages. */
function pagesOf(live: ProjectState, owner: OwnerRef, nodeId: string, entries: ReturnType<typeof siteEntries>): number {
  if (owner.kind === 'shell') return pagesShowing(live, owner.id as 'header' | 'footer', nodeId).length + entries.length;
  if (owner.kind === 'template') return entries.filter((e) => e.collection.settings.id === owner.id).length;
  if (owner.kind === 'archive') return archivePages(live).filter((a) => a.collectionId === owner.id).length;
  return 1;
}

/**
 * Every place the published website shows a form of `goal`, in the website's order, each once however many times it
 * renders there (a list's rows, a design placed twice), and not ready while any of them can't send. `provider` is the
 * host the project publishes to, whose limits a form's service has to meet.
 */
export function visitorPlaces(state: ProjectState, goal: VisitorGoal, provider: string | null = null): VisitorPlace[] {
  const live = publishedState(state);
  const entries = siteEntries(live);
  const byPlace = new Map<string, VisitorPlace>();
  for (const f of websiteForms(live)) {
    if (goalOf(f) !== goal) continue;
    const at = `${f.owner.kind}:${f.owner.id}:${f.nodeId}`;
    const problem = problemOf(f, live, provider);
    const was = byPlace.get(at);
    // One of its rows or copies that can't send is the place's problem.
    if (was) {
      was.problem ??= problem;
      continue;
    }
    const { print, words } = destinationOf(f);
    const pages = pagesOf(live, f.owner, f.nodeId, entries);
    byPlace.set(at, {
      owner: f.owner,
      nodeId: f.nodeId,
      direct: f.direct,
      label: f.label,
      pages,
      shared: f.owner.kind !== 'page',
      at: f.at,
      problem,
      destination: words,
      print
    });
  }
  return [...byPlace.values()];
}

/** The goal's destinations as one fingerprint, the same whichever place or order they are in. */
export function visitorPrint(goal: VisitorGoal, places: readonly VisitorPlace[]): string {
  return JSON.stringify([goal, ...[...new Set(places.map((p) => p.print))].sort()]);
}

/** The goal the route follows: the owner's choice while the site still shows that kind, else the only kind it shows. */
export function chosenGoal(goals: readonly VisitorGoal[], record: VisitorActionRecord | undefined): VisitorGoal | null {
  if (record?.goal && goals.includes(record.goal)) return record.goal;
  return goals.length === 1 ? goals[0] : null;
}

/**
 * How far the owner has got: choosing and setting up first, since nothing else can work before; then the owner's own
 * word that a real one arrived, for the destinations it was given for; then how far the site got, from the furthest.
 */
export function visitorStage(
  route: Pick<VisitorRoute, 'goal' | 'places' | 'print'>,
  record: VisitorActionRecord | undefined,
  outcome: FirstStepsOutcome | undefined,
  host: VisitorHost | null
): VisitorStage {
  if (!route.goal) return 'choose';
  if (!route.places.length || route.places.some((p) => p.problem)) return 'setup';
  if (record?.confirmed) return record.confirmed.print === route.print ? 'confirmed' : 'changed';
  if (host?.url && host.checkFailed) return 'unverified';
  if (outcome === 'live' || host?.url) return 'live';
  if (outcome === 'pushed') return 'pushed';
  if (outcome === 'exported') return 'exported';
  return record?.rehearsed === route.print ? 'rehearsed' : 'ready';
}

/** The route for the project as it is now. */
export function visitorRoute(
  state: ProjectState,
  record: VisitorActionRecord | undefined,
  outcome: FirstStepsOutcome | undefined,
  host: VisitorHost | null
): VisitorRoute {
  const goals = visitorGoals(state);
  const goal = chosenGoal(goals, record);
  const places = goal ? visitorPlaces(state, goal, host?.provider ?? null) : [];
  const print = goal ? visitorPrint(goal, places) : '';
  return { goals, goal, places, print, stage: visitorStage({ goal, places, print }, record, outcome, host) };
}

/** Whether every place of the goal can send: what ticks the step. */
export const visitorSetUp = (stage: VisitorStage): boolean => stage !== 'choose' && stage !== 'setup';

/**
 * The live page to send a real one from, on the site at `url`: the first place that can send and that a visitor opens,
 * the live site's own address when that is it. Null with no such place.
 */
export function visitorLivePage(
  goal: VisitorGoal,
  places: readonly VisitorPlace[],
  url: string,
  site: ProjectState['site']
): HostingFormPage | null {
  const place = places.find((p) => !p.problem && p.at);
  if (!place?.at) return null;
  return formPageAt({ form: goal, ...place.at }, url, site) ?? { form: goal, title: place.at.title, url };
}
