/**
 * Where a Help section can take the person (#5812): the editor destinations an article names (shared/help-docs/
 * destinations.ts), each with what it does here. A destination only ever goes somewhere: it opens a dialog at the place
 * the section is about and stops, so nothing is imported, chosen, saved or restored until the person does it there.
 *
 * Only the names Studio knows are ever followed, whatever an article or a reply holds, and each is followed where it
 * belongs: Welcome's import guide on Welcome, Import and Saved versions in a project open on this computer. Whether one
 * can be followed is asked when it is shown (`destinationBlocked`, what lasts while the project stays as it is open) and
 * again as it is followed and after every wait in between (`followDestination`): the project, the person's role, what
 * is open and what is still being saved or read may all have changed by then. A destination never takes the place of
 * a dialog other than the one that offered it.
 */
import { isHelpDestination, type HelpDestination } from '@shared/help-docs/destinations';
import type { ImportPlatformId } from '@shared/import-routes';
import { openDialogs } from '../components/ui';
import { getConfirm, getState, setState, type Modal, type State } from '../store';
import { saveOpenPost } from './post-draft';

/** Where a destination is offered: Welcome, a project's editor, or another computer's live session in the viewer. */
export type DestinationSurface = 'welcome' | 'project' | 'viewer';

/**
 * Why a destination can't be followed now. Lasting while the project stays as it is: it is the host's (`host`, in a
 * live session), the project can't be changed here (`readOnly`), or the editor is being viewed as another role
 * (`viewAs`). For a moment: an import is starting, being read or waiting to open (`busy`), the entry being written couldn't be saved
 * (`unsaved`), or another dialog is open (`dialog`). `gone`: what offered it has closed or moved on, and nothing is said.
 */
export type DestinationBlock = 'host' | 'readOnly' | 'viewAs' | 'busy' | 'unsaved' | 'dialog' | 'gone';

/** Where each destination belongs. */
const HOME: Record<HelpDestination, Exclude<DestinationSurface, 'viewer'>> = {
  'import.wordpress': 'project',
  'welcome.wordpress': 'welcome',
  'history.versions': 'project'
};

/**
 * The destination `names` offer on `surface`: the first one Studio knows that belongs there (a project's are offered in
 * the viewer too, where they say they are the host's). Anything else, including a name that isn't a string, is null.
 */
export function offeredDestination(names: unknown, surface: DestinationSurface): HelpDestination | null {
  if (!Array.isArray(names)) return null;
  for (const name of names) {
    if (typeof name !== 'string' || !isHelpDestination(name)) continue;
    const home = HOME[name];
    if (home === surface || (surface === 'viewer' && home === 'project')) return name;
  }
  return null;
}

/** The store as a destination reads it. */
type Seen = Pick<State, 'snapshot' | 'remote' | 'leaving' | 'viewAs'>;

/**
 * Why `name` can't be followed from `surface` while the project stays as it is open, or null when it may be. Asked as
 * the destination is shown, so what it says lasts: a moment's reason is said only once the person follows it.
 */
export function destinationBlocked(name: HelpDestination, surface: DestinationSurface, s: Seen): DestinationBlock | null {
  if (HOME[name] === 'welcome') return surface === 'welcome' ? null : 'gone';
  // Imports read files on the project's own computer, and saved versions are kept in its folder (#1964).
  if (surface === 'viewer' || s.remote.phase !== 'idle') return 'host';
  const snap = s.snapshot;
  if (!snap || s.leaving) return 'gone';
  if (s.viewAs && s.viewAs.opening === snap.workspaceKey) return 'viewAs';
  // A project open read-only can't be imported into, but its saved versions can still be looked at.
  if (snap.readOnly && name === 'import.wordpress') return 'readOnly';
  return null;
}

/** An import the project already has under way, or about to open (lib/wordpress-start.ts): one at a time. */
function importUnderWay(s: Pick<State, 'snapshot' | 'postRead' | 'wordpressImport' | 'platformStart'>): boolean {
  const opening = s.snapshot?.workspaceKey;
  if (!opening) return false;
  return s.postRead?.opening === opening || s.wordpressImport?.opening === opening || s.platformStart?.opening === opening;
}

/** What a destination is followed from. */
export interface DestinationContext {
  surface: DestinationSurface;
  /** What focus goes back to once the destination's dialog closes: what opened the one offering it. */
  opener: HTMLElement | null;
  /** The dialog that offered it, which the destination takes the place of (Studio Help); null when none did. */
  replacing: Modal;
  /** Whether what offered it still stands as it did when it was followed: the same dialog, at the same place. */
  still: () => boolean;
  /** Welcome's guide to other platforms, opened at one with its row focused; false when Welcome can't show it now. */
  openWelcomeGuide?: (platform: ImportPlatformId, opener: HTMLElement | null) => boolean;
}

/** Where Help (or, later, an answer) is shown, which says where its sections can take the person. */
export interface HelpHere {
  surface: DestinationSurface;
  /** On Welcome: its guide to other platforms, opened at one (DestinationContext). */
  openWelcomeGuide?: DestinationContext['openWelcomeGuide'];
}

/** Whether a dialog other than the one that offered the destination is open, or a question is asked or waiting. */
function otherDialog(replacing: Modal): boolean {
  if (getConfirm()) return true;
  const modal = getState().modal;
  if (replacing ? modal !== replacing : modal) return true;
  return openDialogs.length > (replacing ? 1 : 0);
}

/** Why `name` can't be followed this moment, or null when it can. */
function blockedNow(name: HelpDestination, ctx: DestinationContext): DestinationBlock | null {
  if (!ctx.still()) return 'gone';
  const s = getState();
  const lasting = destinationBlocked(name, ctx.surface, s);
  if (lasting) return lasting;
  if (otherDialog(ctx.replacing)) return 'dialog';
  if (importUnderWay(s)) return 'busy';
  return null;
}

/**
 * Follow `name` from `ctx`: its dialog opens in place of the one that offered it, at the place it is about, focused,
 * with focus going back to `ctx.opener` once it closes. Answers null once it has, or why it couldn't, and then nothing
 * has changed: the offering dialog stays as it was.
 */
export async function followDestination(name: unknown, ctx: DestinationContext): Promise<DestinationBlock | null> {
  // Only a name Studio knows, offered where it belongs: never one read from anywhere else.
  if (typeof name !== 'string' || !isHelpDestination(name) || offeredDestination([name], ctx.surface) !== name) return 'gone';
  const before = blockedNow(name, ctx);
  if (before) return before;
  // Welcome declines while a project is on its way, which is about to take its place: there is nothing to say.
  if (name === 'welcome.wordpress') return ctx.openWelcomeGuide?.('wordpress', ctx.opener) ? null : 'gone';
  const opening = getState().snapshot!.workspaceKey;
  if (name === 'history.versions') {
    // Saved versions to look at: saving one, or restoring, is the person's to do there. The entry being written is
    // saved first, as for Import, and everything is asked again once it has been.
    const saved = await saveOpenPost().catch(() => false);
    const after = getState().snapshot?.workspaceKey === opening ? blockedNow(name, ctx) : 'gone';
    if (after) return after;
    if (!saved) return 'unsaved';
    setState({ modal: { kind: 'history', tab: 'versions', opening, opener: ctx.opener, focus: 'tab' } });
    return null;
  }
  // The whole site's Import, WordPress's row open and focused: the person still chooses the file and reviews it. The
  // entry being written is saved first, and everything is asked again after that and after the dialog's code loads.
  const { importIntoSite } = await import('./actions');
  const ready = () => getState().snapshot?.workspaceKey === opening && !blockedNow(name, ctx);
  if (!ready()) return blockedNow(name, ctx) ?? 'gone';
  // A save that throws, rather than saying it couldn't save, is a save that didn't happen.
  const opened = await importIntoSite('wordpress', { opener: ctx.opener, replacing: ctx.replacing, still: ready }).catch(
    () => 'unsaved' as const
  );
  if (opened === 'opened') return null;
  if (getState().snapshot?.workspaceKey !== opening) return 'gone';
  if (opened === 'unsaved' || opened === 'busy' || opened === 'readOnly') return blockedNow(name, ctx) ?? opened;
  return blockedNow(name, ctx) ?? 'dialog';
}
